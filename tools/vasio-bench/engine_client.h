#pragma once

// Minimal client of the local TimoxVasio control API (127.0.0.1 only).
// Include this header in exactly one translation unit, before <windows.h>.

#include <httplib.h>
#include "nlohmann/json.hpp"

#include <atomic>
#include <chrono>
#include <cstdint>
#include <random>
#include <string>
#include <thread>

class EngineClient {
public:
    explicit EngineClient(int port) : port_(port) {}

    int port() const noexcept { return port_; }

    bool get(const std::string& path, nlohmann::json& body, std::string& error) const {
        httplib::Client api("127.0.0.1", port_);
        api.set_connection_timeout(1, 0);
        api.set_read_timeout(5, 0);
        const auto response = api.Get(path);
        return decode(response, path, body, error);
    }

    bool put(const std::string& path, const nlohmann::json& request,
        nlohmann::json& body, std::string& error) const {
        httplib::Client api("127.0.0.1", port_);
        api.set_connection_timeout(1, 0);
        api.set_read_timeout(10, 0);
        const auto response = api.Put(path, request.dump(), "application/json");
        return decode(response, path, body, error);
    }

    // Sends one WebSocket command and waits for its acknowledgement.
    bool command(const std::string& name, const nlohmann::json& payload,
        nlohmann::json& result, std::string& error) const {
        httplib::Headers headers{{"Sec-WebSocket-Protocol", "vasio.api.v1"}};
        httplib::ws::WebSocketClient socket(
            "ws://127.0.0.1:" + std::to_string(port_) + "/api/v1/ws", headers);
        if (!socket.is_valid()) { error = "URL WebSocket invalide"; return false; }
        socket.set_connection_timeout(2, 0);
        socket.set_read_timeout(10, 0);
        if (!socket.connect()) { error = "connexion WebSocket au moteur impossible"; return false; }
        const auto id = requestId();
        nlohmann::json request = {{"id", id}, {"command", name}};
        if (!payload.is_null()) request["payload"] = payload;
        if (!socket.send(request.dump())) {
            error = "envoi de " + name + " impossible";
            socket.close();
            return false;
        }
        const auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(15);
        std::string message;
        while (std::chrono::steady_clock::now() < deadline) {
            const auto read = socket.read(message);
            if (read == httplib::ws::Timeout) continue;
            if (read != httplib::ws::Text) break;
            nlohmann::json envelope = nlohmann::json::parse(message, nullptr, false);
            if (envelope.is_discarded() || envelope.value("id", std::string()) != id) continue;
            socket.close();
            if (!envelope.value("success", false)) {
                error = name + " refusé : " + envelope.dump();
                return false;
            }
            result = envelope.value("result", nlohmann::json::object());
            if (result.contains("accepted") && !result.value("accepted", false)) {
                error = name + " non accepté : " + envelope.dump();
                return false;
            }
            return true;
        }
        socket.close();
        error = "aucun accusé de réception pour " + name;
        return false;
    }

    bool applyConfiguration(const nlohmann::json& configuration, std::string& error) const {
        nlohmann::json result;
        return command("configuration.apply", configuration, result, error);
    }

private:
    static bool decode(const httplib::Result& response, const std::string& path,
        nlohmann::json& body, std::string& error) {
        if (!response) {
            error = "moteur injoignable (" + path + ") : " + httplib::to_string(response.error());
            return false;
        }
        if (response->status < 200 || response->status >= 300) {
            error = path + " a répondu HTTP " + std::to_string(response->status) + " : " + response->body;
            return false;
        }
        body = nlohmann::json::parse(response->body, nullptr, false);
        if (body.is_discarded()) { error = path + " a renvoyé un JSON invalide"; return false; }
        return true;
    }

    static std::string requestId() {
        static std::atomic<std::uint32_t> sequence{0};
        std::random_device device;
        return "vasio-bench-" + std::to_string(device()) + "-" + std::to_string(++sequence);
    }

    int port_;
};
