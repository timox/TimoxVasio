// The real Control client against a local HTTP/WebSocket server: same test for WinHTTP and Linux.
#ifdef _WIN32
#include <httplib.h> // before windows.h
#endif
#include <timoxvasio/control.h>
#include <httplib.h>
#include <csignal>
#include <atomic>
#include <iostream>
#include <thread>

using timoxvasio::Json;
static void check(bool ok, const char* name) { if (!ok) throw std::runtime_error(name); }
template<class F> static std::string failure(F action) {
    try { action(); } catch (const std::exception& error) { return error.what(); }
    return {};
}

int main() try {
    httplib::Server server;
    std::string path, body, type, protocol;
    std::mutex mutex;
    std::condition_variable arrived;
    std::vector<Json> published;
    std::atomic<int> stateReads{0};
    server.Get("/api/v1/state",[&](const auto&, auto& response) {
        ++stateReads;
        response.set_content(R"({"apiVersion":"2.0","routingPublishNoReply":true})","application/json");
    });
    server.Get("/api/v1/midi",[&](const httplib::Request& request, auto& response) {
        path = request.target;
        response.set_content(R"({"ports":[]})","application/json");
    });
    server.Put("/api/v1/midi/clock",[&](const httplib::Request& request, auto& response) {
        body = request.body; type = request.get_header_value("Content-Type");
        if (Json::parse(body).value("bpm",0) > 300) {
            response.status = 400;
            response.set_content(R"({"code":"INVALID","message":"Tempo invalide"})","application/json");
        } else response.set_content(body,"application/json");
    });
    server.WebSocket("/api/v1/ws",[&](const httplib::Request& request, httplib::ws::WebSocket& socket) {
        protocol = request.get_header_value("Sec-WebSocket-Protocol");
        std::string text;
        while (socket.read(text)) {
            const auto message = Json::parse(text);
            const auto command = message.at("command").get<std::string>();
            if (!message.contains("id")) {
                { std::lock_guard<std::mutex> lock(mutex); published.push_back(message); }
                arrived.notify_all();
                continue;
            }
            if (command == "drop") return;
            // Events may arrive between a command and its reply.
            socket.send(R"({"event":"engine.status","payload":{}})");
            Json reply{{"id",message.at("id")},{"success",command != "refuse"}};
            if (command == "refuse") reply["error"] = {{"code","CONFLICT"},{"message","Revision"}};
            else reply["result"] = {{"echo",message.value("payload",Json(nullptr))}};
            socket.send(reply.dump());
        }
    },[](const std::vector<std::string>& offered) { return offered.empty() ? std::string{} : offered.front(); });
    const auto port = server.bind_to_any_port("127.0.0.1");
    check(port > 0,"bind");
#ifndef _WIN32
    std::signal(SIGPIPE,SIG_DFL); // the server had ignored it: the client must not rely on that
#endif
    std::thread listener([&]{ server.listen_after_bind(); });
    server.wait_until_ready();
    struct Stop { httplib::Server& server; std::thread& thread; ~Stop(){ server.stop(); thread.join(); } } stop{server,listener};
    {
        timoxvasio::Control control(static_cast<unsigned short>(port));
        check(failure([&]{ control.command("client.routing.publish",{{"revision",3}}); }) == "Use one-way publish()","acknowledged publication is forbidden");
        control.publish({{"revision",3}});
        {
            std::unique_lock<std::mutex> lock(mutex);
            check(arrived.wait_for(lock,std::chrono::seconds(5),[&]{ return !published.empty(); }),"publication received");
            check(published.size() == 1 && published.at(0).at("payload").at("revision") == 3,"one publication without id");
            check(stateReads == 0,"publish must not read state");
        }
        check(control.state().at("apiVersion") == "2.0" && stateReads == 1,"state only on explicit request");
        control.monitorMidi({"port \xC3\xA9&"},{{"a/b",7}});
        check(path == "/api/v1/midi?observe=1&monitor=%70%6F%72%74%20%C3%A9%26&after=7:%61%2F%62","MIDI ids stay encoded");
        check(control.setMidiClock({{"bpm",125}}).at("bpm") == 125 && type == "application/json","PUT body");
        check(failure([&]{ control.setMidiClock({{"bpm",999}}); }) == "HTTP 400 Tempo invalide","HTTP error detail");
        const std::string large(200000,'x'); // spans several receive buffers
        check(control.command("echo",{{"text",large}}).at("echo").at("text") == large,"command and large reply");
        check(protocol == "vasio.api.v1","subprotocol");
        check(failure([&]{ control.command("refuse"); }) == "CONFLICT: Revision","command error");
        check(failure([&]{ control.command("drop"); }) == timoxvasio::detail::responseLost,"lost reply is reported, never retried");
    }
    timoxvasio::Control absent(1);
    check(failure([&]{ absent.state(); }) == timoxvasio::detail::unavailable,"engine unavailable");
    std::cout << "Control client: HTTP, MIDI ids, commands, events, errors and publication passed\n";
    return 0;
} catch (const std::exception& error) {
    std::cerr << "Failed: " << error.what() << '\n';
    return 1;
}
