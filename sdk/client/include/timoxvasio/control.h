#pragma once
#ifdef _WIN32
#include <timoxvasio/detail/transport_winhttp.h>
#else
#include <timoxvasio/detail/transport_posix.h>
#endif
#include <nlohmann/json.hpp>
#include <chrono>
#include <string>
#include <map>
#include <vector>
#include <stdexcept>
namespace timoxvasio {
using Json=nlohmann::json;
class Control {
    detail::Transport transport;
    bool capabilitiesKnown = false, noReply = false;
    unsigned long long serial = 0;
public:
    explicit Control(unsigned short port = 52525):transport(port) {}
private:
    Json http(const std::string& path, const Json* payload = nullptr) {
        const auto data = payload ? payload->dump() : std::string{};
        if (data.size() > detail::maxMessage) throw std::runtime_error("Request too large");
        const auto reply = transport.request(path, payload ? &data : nullptr);
        if (reply.status != 200) {
            const auto error = Json::parse(reply.body,nullptr,false);
            const auto detail = error.is_object() ? error.value("message",error.value("code","")) : "";
            throw std::runtime_error("HTTP " + std::to_string(reply.status) + " " + detail);
        }
        return Json::parse(reply.body);
    }
    static std::string encodeId(const std::string& id) {
        if (id.empty()) throw std::invalid_argument("Empty MIDI port id");
        constexpr char hex[] = "0123456789ABCDEF";
        std::string encoded;
        for (unsigned char c : id) {
            encoded += '%';
            encoded += hex[c >> 4];
            encoded += hex[c & 15];
        }
        return encoded;
    }
public:
    // Observation leaves the current monitor selection unchanged.
    Json midi() { return http("/api/v1/midi?observe=1"); }
    Json monitorMidi(const std::vector<std::string>& ports,
                     const std::map<std::string,unsigned long long>& after = {}) {
        std::string path = "/api/v1/midi?observe=1";
        if (ports.empty()) path += "&monitor=";
        for (const auto& id : ports) path += "&monitor=" + encodeId(id);
        for (const auto& cursor : after)
            path += "&after=" + std::to_string(cursor.second) + ":" + encodeId(cursor.first);
        return http(path);
    }
    Json replaceMidiConfiguration(const Json& value) { return http("/api/v1/midi/configuration",&value); }
    Json setMidiClock(const Json& value) { return http("/api/v1/midi/clock",&value); }
    Json learnMidiClock(const Json& value) { return http("/api/v1/midi/clock/learn",&value); }

    Json state() {
        auto result=http("/api/v1/state");
        if(result.value("apiVersion","")!="2.0")throw std::runtime_error("API 2.0 required");
        noReply=result.value("routingPublishNoReply",false);
        capabilitiesKnown=true;
        return result;
    }
    // Keep a publication socket open for the lifetime of the publishing client.
    void publish(const Json& payload) {
        if (!capabilitiesKnown) state();
        if (noReply) send(Json{{"command","client.routing.publish"},{"payload",payload}});
        else command("client.routing.publish", payload);
    }

    // Inspect one HTTP snapshot. The application decides when to read it.
    static Json publicationStatus(const Json& snapshot, const Json& report) {
        const auto matches = [&](const Json& item) {
            for (auto key : {"clientId", "processId", "processStart", "revision"})
                if (!item.contains(key) || item.at(key) != report.at(key)) return false;
            return true;
        };
        for (const auto& item : snapshot.at("clientRoutings")) {
            if (!matches(item)) continue;
            for (const auto& driver : snapshot.at("virtualDrivers")) {
                if (driver.value("id","") != "TimoxVasio") continue;
                for (const auto& client : driver.at("clients")) {
                    if (client.at("pid") != report.at("processId") ||
                        client.at("processStart") != report.at("processStart")) continue;
                    if (client.value("routingConfiguration","") == "unpublished") continue;
                    return Json{{"published",true},
                        {"routingConfiguration",client.value("routingConfiguration","published")},
                        {"buffersReady",client.value("buffersReady",Json(nullptr))},
                        {"activity",client.value("activity",Json(nullptr))}};
                }
            }
        }
        if (snapshot.contains("clientRoutingErrors"))
            for (const auto& item : snapshot.at("clientRoutingErrors"))
                if (matches(item)) return Json{{"published",false},{"error",item.at("error")}};
        return Json{{"published",false}};
    }

    Json testOutput(const std::string& driverId) {
        const auto result = command("wasapi.output.test", {{"driverId",driverId}});
        if (result.value("driverId","") != driverId) throw std::runtime_error("Unexpected playback device");
        return result;
    }
    Json apply(const Json& configuration) { return command("configuration.apply", configuration); }

    // Synchronous control operations only. Use one Control per thread.
    Json command(const std::string& name, const Json& payload = nullptr) {
        const auto id = "sdk-" + std::to_string(++serial);
        Json envelope{{"id",id},{"command",name}};
        if (!payload.is_null()) envelope["payload"] = payload;
        send(envelope);
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(20);
        for (;;) {
            const auto left = std::chrono::duration_cast<std::chrono::milliseconds>(deadline - std::chrono::steady_clock::now());
            std::string message;
            if (left.count() <= 0 || !transport.receive(message, left)) break;
            const auto reply=Json::parse(message);
            if (reply.value("id","")!=id) continue; // asynchronous event
            if (!reply.value("success",false)) {
                const auto& error = reply.at("error");
                throw std::runtime_error(error.value("code","ERROR") + ": " + error.value("message","Command failed"));
            }
            return reply.at("result");
        }
        throw std::runtime_error("Command timed out. Check engine state before retrying.");
    }
private:
    void send(const Json& envelope) {
        const auto text = envelope.dump();
        if (text.size() > detail::maxMessage) throw std::runtime_error("Command too large");
        transport.send(text);
    }
};
} // namespace timoxvasio
