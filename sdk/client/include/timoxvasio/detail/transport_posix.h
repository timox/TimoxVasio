#pragma once
// HTTP and WebSocket over cpp-httplib, bundled in vendor. Used by control.h; not a public interface.
#ifndef CPPHTTPLIB_SEND_FLAGS
#define CPPHTTPLIB_SEND_FLAGS MSG_NOSIGNAL // a closed connection throws, it must not kill the host program
#endif
#include <httplib.h>
#include <timoxvasio/detail/reply.h>
#include <chrono>
#include <memory>
#include <stdexcept>
#include <string>
namespace timoxvasio::detail {
class Transport {
    unsigned short port;
    httplib::Client http;
    std::unique_ptr<httplib::ws::WebSocketClient> socket;
    void connect() {
        auto next = std::make_unique<httplib::ws::WebSocketClient>(
            "ws://127.0.0.1:" + std::to_string(port) + "/api/v1/ws?events=",
            httplib::Headers{{"Sec-WebSocket-Protocol","vasio.api.v1"}});
        next->set_connection_timeout(3);
        next->set_write_timeout(5);
        next->set_read_timeout(20);
        next->set_websocket_ping_interval(0); // no background thread: a lost peer ends the next exchange
        if (!next->connect()) throw std::runtime_error("WebSocket upgrade failed");
        socket = std::move(next);
    }
public:
    explicit Transport(unsigned short value):port(value),http("127.0.0.1",value) {
        http.set_connection_timeout(3);
        http.set_write_timeout(5);
        http.set_read_timeout(20);
        http.set_path_encode(false);
        http.set_payload_max_length(maxMessage);
    }
    // GET without a body, PUT with one. The path is ASCII and already percent-encoded.
    Reply request(const std::string& path, const std::string* data) {
        const auto result = data ? http.Put(path,*data,"application/json") : http.Get(path);
        if (!result) throw std::runtime_error(unavailable);
        return {result->status,result->body};
    }
    void send(const std::string& text) {
        if (!socket) connect();
        if (!socket->send(text)) throw std::runtime_error(sendFailed);
    }
    // One complete text message, or false when none arrived in time.
    bool receive(std::string& message, std::chrono::milliseconds limit) {
        socket->set_read_timeout(limit);
        const auto result = socket->read(message);
        if (result == httplib::ws::ReadResult::Timeout) return false;
        if (result != httplib::ws::ReadResult::Text) throw std::runtime_error(responseLost);
        return true;
    }
};
}
