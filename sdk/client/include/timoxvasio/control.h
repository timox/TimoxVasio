#pragma once
#include <windows.h>
#include <winhttp.h>
#include <nlohmann/json.hpp>
#include <string>
#include <map>
#include <vector>
#include <stdexcept>
namespace timoxvasio {
using Json=nlohmann::json;
struct Internet {
    HINTERNET h=nullptr;
    Internet()=default;
    explicit Internet(HINTERNET value):h(value){if(!h)throw std::runtime_error("WinHTTP open failed");}
    ~Internet(){if(h)WinHttpCloseHandle(h);}
    Internet(const Internet&)=delete;
    Internet& operator=(const Internet&)=delete;
};
class Control {
    Internet session, connection, socket;
    bool capabilitiesKnown = false, noReply = false;
    unsigned long long serial = 0;
    static void configure(HINTERNET request) {
        DWORD policy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
        if (!WinHttpSetOption(request,WINHTTP_OPTION_REDIRECT_POLICY,&policy,sizeof(policy)) ||
            !WinHttpSetTimeouts(request,3000,3000,5000,20000))
            throw std::runtime_error("Cannot configure loopback request");
    }
public:
    explicit Control(unsigned short port = 52525):session(WinHttpOpen(L"TimoxVasioClient/1.3",WINHTTP_ACCESS_TYPE_NO_PROXY,
        WINHTTP_NO_PROXY_NAME,WINHTTP_NO_PROXY_BYPASS,0)),
        connection(WinHttpConnect(session.h,L"127.0.0.1",static_cast<INTERNET_PORT>(port),0)) {}
private:
    Json http(const wchar_t* path, const Json* payload = nullptr) {
        auto data = payload ? payload->dump() : std::string{};
        if (data.size() > 16*1024*1024) throw std::runtime_error("Request too large");
        const auto length = static_cast<DWORD>(data.size());
        Internet request(WinHttpOpenRequest(connection.h,payload ? L"PUT" : L"GET",path,nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,WINHTTP_FLAG_ESCAPE_DISABLE_QUERY));
        configure(request.h);
        if(!WinHttpSendRequest(request.h,payload ? L"Content-Type: application/json" : nullptr,
                payload ? static_cast<DWORD>(-1) : 0, payload ? data.data() : nullptr,length,length,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("Engine unavailable. Start TimoxVasio and check the local API port.");
        DWORD status=0,size=sizeof(status);
        if(!WinHttpQueryHeaders(request.h,WINHTTP_QUERY_STATUS_CODE|WINHTTP_QUERY_FLAG_NUMBER,
            nullptr,&status,&size,nullptr))throw std::runtime_error("Missing engine HTTP status");
        std::string body;
        char buffer[8192];DWORD n=0;
        do { if(!WinHttpReadData(request.h,buffer,sizeof(buffer),&n))throw std::runtime_error("HTTP read failed");
            body.append(buffer,n);if(body.size()>16*1024*1024)throw std::runtime_error("HTTP state exceeds bound");
        }while(n);
        if (status != 200) {
            const auto error = Json::parse(body,nullptr,false);
            const auto detail = error.is_object() ? error.value("message",error.value("code","")) : "";
            throw std::runtime_error("HTTP " + std::to_string(status) + " " + detail);
        }
        return Json::parse(body);
    }
    static std::wstring encodeId(const std::string& id) {
        if (id.empty()) throw std::invalid_argument("Empty MIDI port id");
        constexpr wchar_t hex[] = L"0123456789ABCDEF";
        std::wstring encoded;
        for (unsigned char c : id) {
            encoded += L'%';
            encoded += hex[c >> 4];
            encoded += hex[c & 15];
        }
        return encoded;
    }
public:
    // Observation leaves the current monitor selection unchanged.
    Json midi() { return http(L"/api/v1/midi?observe=1"); }
    Json monitorMidi(const std::vector<std::string>& ports,
                     const std::map<std::string,unsigned long long>& after = {}) {
        std::wstring path = L"/api/v1/midi?observe=1";
        if (ports.empty()) path += L"&monitor=";
        for (const auto& id : ports) path += L"&monitor=" + encodeId(id);
        for (const auto& cursor : after)
            path += L"&after=" + std::to_wstring(cursor.second) + L":" + encodeId(cursor.first);
        return http(path.c_str());
    }
    Json replaceMidiConfiguration(const Json& value) { return http(L"/api/v1/midi/configuration",&value); }
    Json setMidiClock(const Json& value) { return http(L"/api/v1/midi/clock",&value); }
    Json learnMidiClock(const Json& value) { return http(L"/api/v1/midi/clock/learn",&value); }

    Json state() {
        auto result=http(L"/api/v1/state");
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
        std::string message;
        const auto deadline = GetTickCount64() + 20000;
        while (GetTickCount64() < deadline) {
            char buffer[8192]; DWORD n=0; WINHTTP_WEB_SOCKET_BUFFER_TYPE type;
            const auto err=WinHttpWebSocketReceive(socket.h,buffer,sizeof(buffer),&n,&type);
            if (err || type==WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE)
                throw std::runtime_error("Command response lost. Check engine state before retrying.");
            message.append(buffer,n);
            if (message.size()>16*1024*1024) throw std::runtime_error("WebSocket message exceeds bound");
            if (type!=WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE) continue;
            const auto reply=Json::parse(message);
            message.clear();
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
        if (!socket.h) connect();
        auto text = envelope.dump();
        if (text.size() > 16*1024*1024) throw std::runtime_error("Command too large");
        if (WinHttpWebSocketSend(socket.h,WINHTTP_WEB_SOCKET_UTF8_MESSAGE_BUFFER_TYPE,
                text.data(),static_cast<DWORD>(text.size())) != NO_ERROR)
            throw std::runtime_error("Command send failed. Check engine state before retrying.");
    }
    void connect() {
        Internet request(WinHttpOpenRequest(connection.h,L"GET",L"/api/v1/ws?events=",nullptr,
            WINHTTP_NO_REFERER,WINHTTP_DEFAULT_ACCEPT_TYPES,0));
        configure(request.h);
        if(!WinHttpSetOption(request.h,WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET,nullptr,0) ||
            !WinHttpSendRequest(request.h,L"Sec-WebSocket-Protocol: vasio.api.v1\r\n",DWORD(-1),nullptr,0,0,0) ||
            !WinHttpReceiveResponse(request.h,nullptr))throw std::runtime_error("WebSocket upgrade failed");
        socket.h=WinHttpWebSocketCompleteUpgrade(request.h,0);
        if(!socket.h)throw std::runtime_error("WebSocket upgrade refused");
    }
};
} // namespace timoxvasio
