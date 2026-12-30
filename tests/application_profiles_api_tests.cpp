#include <httplib.h>
#include <nlohmann/json.hpp>

#include "audio_controller.h"
#include "control_api_server.h"
#include "vasio_client_manager.h"
#include "engine_diagnostics.h"
#include "live_engine_guard.h"

#include <windows.h>

#include <algorithm>
#include <atomic>
#include <cstdio>
#include <memory>
#include <string>
#include <vector>

// Inject test clients without scanning or attaching to other ASIO processes on this machine.
struct IsolatedAsioClients {
    static bool reservation(VasioClientManager& clients) {
        std::lock_guard<std::mutex> lock(clients.mutex_);
        clients.prepared_[123] = {100, {16, 8}};
        if (clients.TakePreparedLocked(124, 100, 101) || clients.TakePreparedLocked(123, 99, 101) ||
            clients.TakePreparedLocked(123, 100, 98)) return false;
        const auto first = clients.TakePreparedLocked(123, 100, 101);
        if (!first || first->first != 16 || first->second != 8 || clients.TakePreparedLocked(123, 100, 101)) return false;
        clients.prepared_[123] = {102, {8, 8}};
        const auto next = clients.TakePreparedLocked(123, 102, 103);
        return next && next->first == 8;
    }
    static void reserve(VasioClientManager& clients, std::uint32_t pid, std::uint64_t start, bool enabled) {
        std::lock_guard<std::mutex> lock(clients.mutex_);
        if (enabled) clients.reserved_.insert({pid, start});
        else clients.reserved_.erase({pid, start});
    }
    static void attach(VasioClientManager& clients, std::uint32_t pid,
            const std::shared_ptr<AudioClientMapping>& mapping) {
        std::lock_guard<std::mutex> lock(clients.mutex_);
        clients.clients_.push_back({{1, pid, L"scsynth.exe"}, mapping, mapping});
    }
    static void detach(VasioClientManager& clients, std::uint32_t pid) {
        std::lock_guard<std::mutex> lock(clients.mutex_);
        clients.clients_.erase(std::remove_if(clients.clients_.begin(), clients.clients_.end(),
            [pid](const auto& client) { return client.info.processId == pid; }), clients.clients_.end());
    }
};

namespace {
// ASIO replacement for configuration tests: an attached client may start its
// clock, but no real device or audio callback is needed for route restoration.
class OneChannelClock final : public AudioClockHost {
public:
    std::vector<AudioClockDeviceInfo> enumerate() const override {
        return {{L"replacement", "One-channel replacement"}};
    }
    bool open(const std::wstring& id, void*, AudioClockCapabilities& caps, std::string& error) override {
        if (id != L"replacement") { error = "Unknown fake device"; return false; }
        caps_ = {};
        caps_.inputChannels = caps_.outputChannels = 1;
        caps_.minBufferFrames = 16;
        caps_.maxBufferFrames = 512;
        caps_.preferredBufferFrames = 64;
        caps_.bufferGranularity = -1;
        caps_.currentSampleRate = 48000;
        caps_.supportedSampleRates = {48000, 96000};
        caps = caps_;
        return true;
    }
    bool setSampleRate(double rate, std::string&) override { caps_.currentSampleRate = rate; return true; }
    bool refreshCapabilities(AudioClockCapabilities& caps, std::string&) override { caps = caps_; return true; }
    bool consumeSampleRateChange() noexcept override { return false; }
    AudioClockTimingCounters consumeTimingCounters() noexcept override { return {}; }
    void setStageMeasurementsEnabled(bool) noexcept override {}
    StageTimingCounters consumeOutputCopyStageCounters() noexcept override { return {}; }
    bool start(std::uint32_t, const std::vector<std::uint32_t>&,
        const std::vector<std::uint32_t>&, AudioClockProcessCallback, void*, std::string&) override {
        return true;
    }
    void stop() noexcept override {}
    void close() noexcept override {}
private:
    AudioClockCapabilities caps_;
};

bool require(bool condition, const char* message) {
    if (!condition) std::fprintf(stderr, "FAIL: %s\n", message);
    return condition;
}

std::wstring tempPath(const wchar_t* suffix) {
    wchar_t directory[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory)) return {};
    return std::wstring(directory) + L"TimoxVasio-profile-api-test-" +
        std::to_wstring(GetCurrentProcessId()) + suffix;
}

bool checkDormantMetadata(httplib::Client& client,
        const std::string& destination = "virtual:TimoxVasio:424242@1:input:1",
        std::uint32_t expectedPid = 424242, const std::string& expectedStart = "1") {
    const auto response = client.Get("/api/v1/state");
    if (!response || response->status != 200) return require(false, "dormant routing state is available");
    const auto payload = nlohmann::json::parse(response->body);
    const auto& ports = payload.at("routeEndpoints");
    const auto& physical = ports.at("physical:unplugged:input:2");
    const auto& app = ports.at(destination);
    return require(physical.at("driverId") == "unplugged" && physical.at("channel") == 2 &&
        physical.at("stereoPairId") == "stereo:physical:unplugged:input:1-2" &&
        app.at("processId") == expectedPid && app.at("processStart") == expectedStart && app.at("kind") == "virtual-input",
        "dormant routes expose structured endpoints");
}
}

int wmain(int argc, wchar_t** argv) {
#ifndef TIMOX_ISOLATED_API_TESTS
    if (LiveTimoxEngineRunning()) {
        std::fputs("SKIP: a TimoxVasio engine is running; this test would detach its live clients.\n", stderr);
        return kSkipLiveEngine;
    }
#endif
    // Idle child: a live process standing for an ASIO client or a plug-in process in the fixtures.
    if (argc == 2 && std::wstring(argv[1]) == L"--idle-child") { Sleep(60000); return 0; }
    // Plug-in process: starts an idle child (the relay) and writes its PID to standard output.
    if (argc == 2 && std::wstring(argv[1]) == L"--plugin-child") {
        std::wstring line = L"\"" + std::wstring(argv[0]) + L"\" --idle-child";
        std::vector<wchar_t> buffer(line.begin(), line.end());
        buffer.push_back(L'\0');
        STARTUPINFOW startup{}; startup.cb = sizeof(startup);
        PROCESS_INFORMATION child{};
        if (!CreateProcessW(nullptr, buffer.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr,
                &startup, &child)) return 1;
        DWORD written = 0;
        WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), &child.dwProcessId, sizeof(child.dwProcessId), &written, nullptr);
        CloseHandle(child.hThread);
        CloseHandle(child.hProcess);
        Sleep(60000);
        return 0;
    }
    const auto configPath = tempPath(L"-configuration.json");
    const auto profilesPath = tempPath(L"-profiles.json");
    if (configPath.empty() || profilesPath.empty()) return 2;
    DeleteFileW(configPath.c_str());
    DeleteFileW(profilesPath.c_str());

    VasioClientManager clients;
    AudioController controller(clients, configPath, profilesPath,
        [] { return std::make_unique<OneChannelClock>(); });
    if (!controller.Start()) return 3;

    EngineDiagnostics diagnostics;
    std::string error;
    if (!diagnostics.Initialize(tempPath(L"-logs"), error)) return 3;

    std::atomic<bool> stopRequested{false};
    ControlApiServer api(clients, controller, diagnostics, [&] { stopRequested.store(true); });
    std::uint16_t port = 0;
    if (!api.Start(0, port, error)) {
        std::fprintf(stderr, "API server failed to start: %s\n", error.c_str());
        controller.Stop();
        return 4;
    }

    httplib::Client client("127.0.0.1", port);
    bool passed = require(IsolatedAsioClients::reservation(clients),
        "ASIO preparation follows the exact launcher once and allows shrinking");
    const auto initialState = client.Get("/api/v1/state");
#ifdef TIMOX_STANDALONE_LINK
    const auto linkAudio=client.Get("/api/v1/link/audio");
    passed=require(linkAudio && linkAudio->status==200 && nlohmann::json::parse(linkAudio->body).at("audio").is_null(),
        "Link Audio is publicly readable with no GUI or active client") && passed;
    const auto invalidLinkAudio=client.Put("/api/v1/link/audio",R"({"op":"open","frames":0,"revision":0})","application/json");
    passed=require(invalidLinkAudio && invalidLinkAudio->status==400,"Link Audio invalid block size is rejected by public API") && passed;
    const auto staleLinkAudio=client.Put("/api/v1/link/audio",R"({"op":"close","revision":1})","application/json");
    passed=require(staleLinkAudio && staleLinkAudio->status==409,"Link Audio stale revision is rejected by public API") && passed;
    const auto joinedLink=client.Put("/api/v1/link",R"({"standalone":true})","application/json");
    passed=require(joinedLink && joinedLink->status==200,"Standalone Link is controlled through the public API") && passed;
    const auto scheduledLink=client.Put("/api/v1/link",R"({"startOnBar":true})","application/json");
    passed=require(scheduledLink && scheduledLink->status==200,"Public API schedules the SDK downbeat") && passed;
    if(scheduledLink && scheduledLink->status==200){
        const auto timeline=nlohmann::json::parse(scheduledLink->body);
        const auto observed=std::stoll(timeline.at("observedAtUs").get<std::string>());
        const auto at=std::stoll(timeline.at("transportAtUs").get<std::string>());
        passed=require(timeline.at("quantum")==4 && at>observed &&
            at==std::stoll(timeline.at("nextQuantumAtUs").get<std::string>()),
            "Scheduled transport and observed first beat share the SDK clock") && passed;
    }
    const auto cancelledLink=client.Put("/api/v1/link",R"({"startOnBar":false})","application/json");
    passed=require(cancelledLink && cancelledLink->status==200,"Public API cancels the pending downbeat") && passed;
    const auto leftLink=client.Put("/api/v1/link",R"({"standalone":false})","application/json");
    passed=require(leftLink && leftLink->status==200,"Public API releases its standalone Link participant") && passed;
#endif
    passed = require(initialState && initialState->status == 200 &&
        nlohmann::json::parse(initialState->body).contains("configuredRoutes"),
        "GET state exposes saved routes separately from active routes") && passed;
    if (initialState && initialState->status == 200) {
        const auto state = nlohmann::json::parse(initialState->body);
        const auto& routing = state.at("capabilities").at("routing");
        const auto& destinations = routing.at("routeCompatibility").at("physical-input");
        passed = require(state.at("apiVersion") == "2.0" &&
            routing.at("softwareClock").at("sampleRate").at("minimum") == 8000 &&
            std::find(destinations.begin(), destinations.end(), "virtual-input") != destinations.end() &&
            std::find(destinations.begin(), destinations.end(), "physical-output") != destinations.end(),
            "GET state advertises software limits and supported route directions under API 2.0") && passed;
    }
    // This mode exercises the HTTP contract without attaching the shared ASIO client manager.
    if (argc == 2 && std::wstring(argv[1]) == L"--routing-metadata-only") {
        AudioControllerConfiguration dormant;
        dormant.clockSource = AudioClockSource::Software;
        dormant.sampleRate = 96000;
        dormant.bufferFrames = 128;
        dormant.routes.push_back({"saved-hardware", "physical:unplugged:input:2",
            "virtual:TimoxVasio:424242@1:input:1", 0.0, false});
        passed = require(controller.ApplyConfiguration(dormant).success, "fixture retains absent hardware route") && passed;
        passed = checkDormantMetadata(client) && passed;
        api.Stop();
        controller.Stop();
        DeleteFileW(configPath.c_str());
        DeleteFileW(profilesPath.c_str());
        if (passed) std::puts("PASS: routing capabilities and dormant endpoint metadata are available over HTTP.");
        return passed ? 0 : 1;
    }
    passed = require(initialState && initialState->status == 200 &&
        nlohmann::json::parse(initialState->body).at("bufferHealth").is_null(),
        "GET state reports no physical buffer observation before callbacks") && passed;
    passed = require(initialState && initialState->status == 200 &&
        nlohmann::json::parse(initialState->body).at("performanceMeasurements") ==
            nlohmann::json{{"enabled", false}, {"sampleEveryCallbacks", 16}, {"window", nullptr}},
        "GET state exposes disabled measurements with a null window") && passed;
    passed = require(initialState && initialState->status == 200 &&
        nlohmann::json::parse(initialState->body).at("testSignal") ==
            nlohmann::json{{"active", false}, {"frequencyHz", 1000}, {"levelDbfs", -30}},
        "GET state exposes the fixed test-signal source state") && passed;
    const auto ssl12EngineRoute = client.Get("/api/v1/devices/ssl12");
    passed = require(ssl12EngineRoute && ssl12EngineRoute->status == 404,
        "SSL 12 controls are not part of the core engine API") && passed;
    const auto midiRoute = client.Get("/api/v1/midi");
#if defined(TIMOX_ENGINE_MIDI)
    passed = require(midiRoute && midiRoute->status == 503 &&
        nlohmann::json::parse(midiRoute->body)["code"] == "MIDI_UNAVAILABLE",
        "MIDI API reports an unavailable patchbay without hiding the route") && passed;
#else
    passed = require(midiRoute && midiRoute->status == 404, "the non-MIDI fixture does not expose a MIDI route") && passed;
#endif
    const auto diagnosticState = client.Get("/api/v1/diagnostics?limit=10");
    passed = require(diagnosticState && diagnosticState->status == 200 &&
        nlohmann::json::parse(diagnosticState->body)["level"] == "info",
        "GET diagnostics returns the current level and entries") && passed;
    const auto debugLevel = client.Put("/api/v1/diagnostics", R"({"level":"debug"})", "application/json");
    passed = require(debugLevel && debugLevel->status == 200 &&
        nlohmann::json::parse(debugLevel->body)["level"] == "debug",
        "PUT diagnostics persists debug level") && passed;
    const auto invalidLimit = client.Get("/api/v1/diagnostics?limit=501");
    passed = require(invalidLimit && invalidLimit->status == 400,
        "GET diagnostics rejects an out of range limit") && passed;
    httplib::Headers websocketHeaders{{"Sec-WebSocket-Protocol", "vasio.api.v1"}};
    httplib::ws::WebSocketClient websocket("ws://127.0.0.1:" + std::to_string(port) + "/api/v1/ws", websocketHeaders);
    websocket.set_read_timeout(2);
    passed = require(static_cast<bool>(websocket.connect()), "WebSocket accepts the documented subprotocol") && passed;
    std::string websocketMessage;
    {
        // A subscription receives only its events: a saved recovery update and the measurement windows.
        httplib::ws::WebSocketClient subscribed("ws://127.0.0.1:" + std::to_string(port) +
            "/api/v1/ws?events=connection.recovery.changed,audio.performance", websocketHeaders);
        subscribed.set_read_timeout(2);
        if (subscribed.connect()) {
            std::set<std::string> names;
            std::uint64_t initialRevision = 0, pushedRevision = 0;
            bool saved = false;
            for (int message = 0; message < 16 && !(pushedRevision && names.count("audio.performance")); ++message) {
                if (subscribed.read(websocketMessage) != httplib::ws::Text) break;
                const auto event = nlohmann::json::parse(websocketMessage);
                const auto name = event.value("event", std::string{});
                names.insert(name);
                if (name == "connection.recovery.changed") {
                    const auto revision = event["payload"]["connectionRecoveryRevision"].get<std::uint64_t>();
                    if (!saved) {
                        initialRevision = revision;
                        const auto put = client.Put("/api/v1/connection-recovery", R"({"hardwareTransfer":null})", "application/json");
                        saved = put && put->status == 200;
                    } else if (revision > initialRevision) pushedRevision = revision;
                }
            }
            passed = require(saved && pushedRevision == initialRevision + 1,
                "a saved connection-recovery update pushes connection.recovery.changed") && passed;
            passed = require(names.count("audio.performance") == 1,
                "a subscriber to audio.performance receives the measurement windows") && passed;
            passed = require(std::all_of(names.begin(), names.end(), [](const std::string& name) {
                return name == "connection.recovery.changed" || name == "audio.performance"; }),
                "?events= delivers only the subscribed events") && passed;
            subscribed.close();
        } else passed = require(false, "WebSocket accepts an events subscription") && passed;
    }
    if (websocket.is_open()) {
        // Events are pushed at any time: a reply is recognized by its id, not by its position.
        const auto acknowledged = [&](const std::string& id) {
            for (int message = 0; message < 32; ++message) {
                if (websocket.read(websocketMessage) != httplib::ws::Text) return false;
                const auto response = nlohmann::json::parse(websocketMessage);
                if (response.value("id", std::string{}) == id) return response.value("success", false);
            }
            return false;
        };
        for (bool enabled : {true, false}) {
            const std::string id = enabled ? "sync-on" : "sync-off";
            const nlohmann::json selectMode = {{"id", id}, {"command", "asio.sync.set"},
                {"payload", {{"enabled", enabled}}}};
            passed = require(websocket.send(selectMode.dump()) && acknowledged(id),
                "ASIO mode can be selected before opening clients") && passed;
            const auto response = client.Get("/api/v1/state");
            passed = require(response && response->status == 200 &&
                nlohmann::json::parse(response->body).at("engine").at("asioSyncRequested") == enabled,
                "same engine reports the selected ASIO mode") && passed;
        }
        passed = require(websocket.send(R"({"id":"measure-on","command":"performance.measurements.set","payload":{"enabled":true}})"),
            "WebSocket accepts stage measurement enable") && passed;
        passed = require(acknowledged("measure-on"), "stage measurement enable is acknowledged") && passed;
        const auto measuringState = client.Get("/api/v1/state");
        passed = require(measuringState && measuringState->status == 200 &&
            nlohmann::json::parse(measuringState->body)["performanceMeasurements"]["enabled"] == true &&
            nlohmann::json::parse(measuringState->body)["performanceMeasurements"]["window"].is_null(),
            "stage measurement enable does not invent a physical observation") && passed;
        passed = require(websocket.send(R"({"id":"measure-repeat","command":"performance.measurements.set","payload":{"enabled":true}})"),
            "WebSocket accepts repeated stage measurement enable") && passed;
        passed = require(acknowledged("measure-repeat"), "repeated stage measurement enable is acknowledged") && passed;
        passed = require(websocket.send(R"({"id":"measure-off","command":"performance.measurements.set","payload":{"enabled":false}})"),
            "WebSocket accepts stage measurement disable") && passed;
        passed = require(acknowledged("measure-off"), "stage measurement disable is acknowledged") && passed;
        // PWAR/RTP network client: payload validation goes through the API before any launch.
        const auto errorCode = [&](const std::string& id) {
            for (int message = 0; message < 32; ++message) {
                if (websocket.read(websocketMessage) != httplib::ws::Text) return std::string{};
                const auto response = nlohmann::json::parse(websocketMessage);
                if (response.value("id", std::string{}) == id)
                    return response.value("success", true) ? std::string("success") : response["error"].value("code", std::string{});
            }
            return std::string{};
        };
        const std::string pwarPayload = R"("localAddress":"0.0.0.0","localPort":8321,"peerAddress":"192.0.2.1","peerPort":8321,"maxQueueMs":100)";
        passed = require(websocket.send(R"({"id":"pwar-udp","command":"pwar.client.start","payload":{)" + pwarPayload +
            R"(,"protocol":"udp"}})"), "WebSocket accepts a PWAR client start request") && passed;
        passed = require(errorCode("pwar-udp") == "INVALID_PWAR_CLIENT_CONFIGURATION", "an unknown network protocol is refused") && passed;
        // A non-IPv4 peer passes payload validation but is refused by the supervisor before any launch,
        // so no real client starts; an idle engine must not block the start either.
        const std::string unlaunchable = R"("localAddress":"0.0.0.0","localPort":8321,"peerAddress":"not-an-address","peerPort":8321,"maxQueueMs":100)";
        for (const std::string protocol : {std::string(), std::string(R"(,"protocol":"pwar")"), std::string(R"(,"protocol":"rtp")")}) {
            passed = require(websocket.send(R"({"id":"pwar-ok","command":"pwar.client.start","payload":{)" + unlaunchable +
                protocol + "}}"), "WebSocket accepts a valid PWAR client start request") && passed;
            passed = require(errorCode("pwar-ok") == "PWAR_CLIENT_START_FAILED",
                "pwar, rtp and an absent protocol pass API validation without waiting for a running engine") && passed;
        }
        const auto pwarClient = client.Get("/api/v1/pwar/client");
        passed = require(pwarClient && pwarClient->status == 200 &&
            nlohmann::json::parse(pwarClient->body)["client"].contains("protocol"),
            "GET /api/v1/pwar/client reports the network protocol") && passed;
        passed = require(websocket.send(R"({"id":"reset-test","command":"engine.reset"})"),
            "WebSocket accepts a driver reset request") && passed;
        bool resetAcknowledged = false;
        for (int attempt = 0; attempt < 8; ++attempt) {
            if (websocket.read(websocketMessage) != httplib::ws::Text) break;
            const auto response = nlohmann::json::parse(websocketMessage);
            if (response.value("id", std::string{}) == "reset-test") {
                resetAcknowledged = response.value("success", false);
                break;
            }
        }
        passed = require(resetAcknowledged,
            "driver reset is acknowledged without changing saved configuration") && passed;
        passed = require(websocket.send(R"({"id":"stop-test","command":"engine.stop"})"),
            "WebSocket accepts an engine.stop request") && passed;
        bool stopAcknowledged = false;
        for (int attempt = 0; attempt < 8; ++attempt) {
            if (websocket.read(websocketMessage) != httplib::ws::Text) break;
            const auto response = nlohmann::json::parse(websocketMessage);
            if (response.value("id", std::string{}) == "stop-test") {
                stopAcknowledged = response.value("success", false);
                break;
            }
        }
        passed = require(stopAcknowledged,
            "engine.stop stops audio while no client is attached") && passed;
        const auto stillServing = client.Get("/api/v1/state");
        passed = require(stillServing && stillServing->status == 200,
            "engine.stop keeps the control API available") && passed;
        passed = require(websocket.send(R"({"id":"start-test","command":"engine.start"})"),
            "WebSocket accepts an engine.start request") && passed;
        bool startAcknowledged = false;
        for (int attempt = 0; attempt < 8; ++attempt) {
            if (websocket.read(websocketMessage) != httplib::ws::Text) break;
            const auto response = nlohmann::json::parse(websocketMessage);
            if (response.value("id", std::string{}) == "start-test") {
                startAcknowledged = response.value("success", false);
                break;
            }
        }
        passed = require(startAcknowledged,
            "engine.start is acknowledged after audio stop") && passed;
        passed = require(!stopRequested.load(), "engine.stop does not shut down the API process") && passed;
        const auto clockCommand = [&](const nlohmann::json& request) {
            // Other clients can queue any number of events while this socket is idle.
            if (websocket.send(request.dump())) {
                const auto deadline = GetTickCount64() + 3000;
                while (GetTickCount64() < deadline && websocket.read(websocketMessage) == httplib::ws::Text) {
                    const auto reply = nlohmann::json::parse(websocketMessage);
                    if (reply.value("id", std::string{}) == request.at("id")) return reply;
                }
            }
            std::fprintf(stderr, "No reply to %s\n", request.at("id").dump().c_str());
            passed = false;
            return nlohmann::json::object();
        };
        auto routingReport = nlohmann::json{
            {"clientId", "scmixer"}, {"processId", GetCurrentProcessId()},
            {"processName", "scsynth.exe"}, {"revision", 1},
            // Shape emitted by timox/SCMixer engine/src/runtime/timoxvasio-client.js.
            {"sources", nlohmann::json::array({nlohmann::json{{"id", "source-1"}, {"name", "Source 1"},
                {"inputChannels", {9, 10}}, {"gain", 0.75}, {"mute", false}}})},
            {"outputs", nlohmann::json::array({
                nlohmann::json{{"id", "master"}, {"name", "Master"}, {"outputChannels", {1, 2}}, {"gain", 1.0}},
                nlohmann::json{{"id", "cue"}, {"name", "Cue"}, {"outputChannels", {3, 4}}, {"gain", 0.8}}})},
            {"routes", nlohmann::json::array({
                nlohmann::json{{"sourceId", "source-1"}, {"outputId", "master"}, {"gain", 1.0}},
                nlohmann::json{{"sourceId", "source-1"}, {"outputId", "cue"}, {"gain", 0.25}}})}};
        const auto publishAndObserve = [&](httplib::ws::WebSocketClient& publisher, const nlohmann::json& report) {
            const nlohmann::json envelope{{"command", "client.routing.publish"}, {"payload", report}};
            if (!publisher.send(envelope.dump())) return nlohmann::json::object();
            const auto deadline = GetTickCount64() + 3000;
            while (GetTickCount64() < deadline) {
                if (publisher.read(websocketMessage) != httplib::ws::Text) continue;
                const auto message = nlohmann::json::parse(websocketMessage);
                passed = require(!message.contains("id"), "publication has no response envelope") && passed;
                if (message.value("event", std::string{}) != "client.routing.changed") continue;
                const auto& state = message.at("payload");
                const auto matches = [&](const nlohmann::json& item) {
                    return item.at("clientId") == report.at("clientId") && item.at("processId") == report.at("processId") &&
                        item.value("processStart", std::string{}) == report.value("processStart", std::string{}) &&
                        item.at("revision") == report.at("revision");
                };
                for (const auto& item : state.at("clientRoutingErrors"))
                    if (matches(item)) return nlohmann::json{{"success", false}, {"error", item.at("error")}};
                for (const auto& item : state.at("clientRoutings"))
                    if (matches(item)) return nlohmann::json{{"success", true}};
            }
            return nlohmann::json::object();
        };
        // An id is not a valid publish envelope. The error rejects it without applying a publication.
        const auto invalidEnvelope = clockCommand({{"id", "invalid-publish-envelope"}, {"command", "client.routing.publish"}, {"payload", routingReport}});
        passed = require(!invalidEnvelope.value("success", true) &&
            invalidEnvelope.value("error", nlohmann::json{}).value("code", std::string{}) == "INVALID_CLIENT_ROUTING",
            "ConAPI refuses an acknowledged publication envelope") && passed;
        const auto unattachedRouting = publishAndObserve(websocket, routingReport);
        passed = require(!unattachedRouting.value("success", true) &&
            unattachedRouting.value("error", nlohmann::json{}).value("code", std::string{}) == "CLIENT_NOT_ATTACHED",
            "ConAPI publication rejects a process that is not an attached Timox ASIO client") && passed;

        wchar_t systemDirectory[MAX_PATH]{};
        const auto systemLength = GetSystemDirectoryW(systemDirectory, MAX_PATH);
        // The fixture runs this executable again as an idle child (a console-less timeout.exe exits at once).
        wchar_t selfPath[MAX_PATH]{};
        const auto selfLength = GetModuleFileNameW(nullptr, selfPath, MAX_PATH);
        const std::wstring selfFile(selfPath, selfLength);
        const std::wstring selfBase = selfFile.substr(selfFile.find_last_of(L'\\') + 1);
        std::string selfName;
        for (const auto character : selfBase) selfName += static_cast<char>(character); // ASCII file name
        std::wstring command = L"\"" + selfFile + L"\" --idle-child";
        std::vector<wchar_t> commandLine(command.begin(), command.end());
        commandLine.push_back(L'\0');
        STARTUPINFOW startup{}; startup.cb = sizeof(startup);
        PROCESS_INFORMATION routingProcess{};
        const BOOL childStarted = systemLength > 0 && systemLength < MAX_PATH && CreateProcessW(nullptr,
            commandLine.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr, &startup, &routingProcess);
        passed = require(childStarted != FALSE, "ConAPI fixture starts a temporary attached-client process") && passed;
        std::unique_ptr<AudioClientMapping> routingClientMapping;
        bool routingClientManagerStarted = false;
        if (childStarted) {
            routingClientMapping = AudioClientMapping::CreateClient(1, routingProcess.dwProcessId, 48000, 256);
            AudioClientMapping::ChannelMask clientInputs{}, clientOutputs{};
            clientInputs[0] = std::uint64_t{3} << 8;
            clientOutputs[0] = std::uint64_t{15};
            passed = require(routingClientMapping && routingClientMapping->SetActiveChannels(clientInputs, clientOutputs),
                "ConAPI fixture exposes real shared-memory ASIO channel maps") && passed;
            routingClientManagerStarted = clients.Start();
            passed = require(routingClientManagerStarted, "client discovery starts for the ConAPI fixture") && passed;
            bool attached = false;
            for (int attempt = 0; attempt < 60 && !attached; ++attempt) {
                const auto attachedClients = clients.GetClientSnapshots();
                attached = std::any_of(attachedClients.begin(), attachedClients.end(), [&](const auto& item) {
                    return item.info.processId == routingProcess.dwProcessId && item.mapping && item.mapping->EngineAttached();
                });
                if (!attached) Sleep(50);
            }
            if (attached) passed = require(!clients.SelectSync(true),
                "ASIO mode stays locked while a client owns its buffers") && passed;
            passed = require(attached, "client manager attaches the temporary process through the Timox shared mapping") && passed;
            if (attached) {
                routingReport["processId"] = routingProcess.dwProcessId;
                routingReport["processName"] = selfName;
                httplib::ws::WebSocketClient routingWebSocket("ws://127.0.0.1:" + std::to_string(port) + "/api/v1/ws?events=client.routing.changed", websocketHeaders);
                routingWebSocket.set_read_timeout(0, 100000);
                passed = require(static_cast<bool>(routingWebSocket.connect()), "ConAPI publisher opens a separate WebSocket") && passed;
                if (routingWebSocket.is_open()) {
                    const auto routingCommand = [&](const nlohmann::json& request, bool* changedEvent = nullptr) {
                        if (request.at("command") == "client.routing.publish") {
                            const auto outcome = publishAndObserve(routingWebSocket, request.at("payload"));
                            if (changedEvent) *changedEvent = outcome.value("success", false);
                            return outcome;
                        }
                        if (!routingWebSocket.send(request.dump())) return nlohmann::json{};
                        const auto deadline = GetTickCount64() + 3000;
                        while (GetTickCount64() < deadline) {
                            if (routingWebSocket.read(websocketMessage) != httplib::ws::Text) continue;
                            const auto message = nlohmann::json::parse(websocketMessage);
                            if (message.value("id", std::string{}) == request.at("id")) return message;
                        }
                        return nlohmann::json{};
                    };
                    routingReport["displayName"] = "Host - Track 1";
                    const auto clientMetadata = [&]() {
                        const auto response = client.Get("/api/v1/state");
                        if (!response || response->status != 200) return nlohmann::json{};
                        const auto body = nlohmann::json::parse(response->body);
                        for (const auto& item : body["virtualDrivers"][0]["clients"])
                            if (item["pid"] == routingProcess.dwProcessId) return item;
                        return nlohmann::json{};
                    };
                    auto metadata = clientMetadata();
                    passed = require(metadata.value("timoxAware", true) == false &&
                        metadata.at("routingConfiguration") == "unpublished" && !metadata.at("buffersReady").get<bool>() &&
                        metadata.value("inputPorts", nlohmann::json::array()).size() == metadata["announcedInputChannels"] &&
                        metadata["inputPorts"][0]["isOpen"] == false,
                        "classic clients expose configured ports separately from open channels") && passed;
                    auto rename = nlohmann::json{{"id", "rename-classic"}, {"command", "client.port.rename"},
                        {"payload", {{"processId", routingProcess.dwProcessId}, {"processStart", metadata["processStart"]},
                            {"direction", "output"}, {"channel", 1}, {"name", "My master"}}}};
                    passed = require(routingCommand(rename).value("success", false), "API renames a classic client's port") && passed;
                    metadata = clientMetadata();
                    passed = require(metadata["outputPorts"][0]["name"] == "My master" &&
                        metadata["outputPorts"][0]["nameSource"] == "manual" && metadata["timoxAware"] == false,
                        "manual renaming does not make a classic client aware") && passed;
                    rename["id"] = "rename-stale";
                    rename["payload"]["processStart"] = "1";
                    passed = require(!routingCommand(rename).value("success", true), "renaming rejects a reused PID") && passed;
                    routingReport["outputs"][0]["active"] = false;
                    routingReport["outputs"][0]["hostSide"] = "replacesTrackOutput";
                    bool publishedEvent = false;
                    const auto acceptedRouting = routingCommand({{"command", "client.routing.publish"}, {"payload", routingReport}}, &publishedEvent);
                    if (!acceptedRouting.value("success", false)) std::fprintf(stderr, "publish reply: %s\n", acceptedRouting.dump().c_str());
                    passed = require(acceptedRouting.value("success", false),
                        "ConAPI accepts a full topology from an attached Timox ASIO process") && passed;
                    passed = require(publishedEvent, "ConAPI publication reaches WebSocket subscribers as client.routing.changed") && passed;
                    metadata = clientMetadata();
                    passed = require(metadata["timoxAware"] == true && metadata["outputPorts"][0]["name"] == "Master" &&
                        metadata["outputPorts"][0]["nameSource"] == "client",
                        "a routing publication makes the client aware and replaces manual port names") && passed;
                    const auto publishedState = client.Get("/api/v1/state");
                    if (publishedState && publishedState->status == 200) {
                        const auto reports = nlohmann::json::parse(publishedState->body)["clientRoutings"];
                        passed = require(reports.size() == 1 && reports[0] == routingReport && reports[0]["sources"][0]["inputChannels"] == nlohmann::json::array({9, 10}) &&
                            reports[0]["outputs"].size() == 2 &&
                            reports[0]["outputs"][0]["outputChannels"] == nlohmann::json::array({1, 2}) &&
                            reports[0]["outputs"][1]["id"] == "cue" &&
                            reports[0]["outputs"][1]["outputChannels"] == nlohmann::json::array({3, 4}) &&
                            reports[0]["routes"].size() == 2 && reports[0]["routes"][1]["outputId"] == "cue",
                            "state retains the SCMixer source, master/cue buses and internal routes") && passed;
                    } else passed = false;
                    auto managed = routingReport;
                    managed["manageInputs"] = true;
                    managed["processStart"] = metadata["processStart"];
                    const auto publish = [&](const nlohmann::json& report, bool reject = false) {
                        const auto result = publishAndObserve(routingWebSocket, report);
                        return result.contains("success") && result.value("success", false) != reject;
                    };
                    auto rejected = managed;
                    rejected["processStart"] = "1";
                    rejected["revision"] = 2;
                    passed = require(publish(rejected, true), "state explains rejected one-way publication") && passed;
                    for (unsigned highest : {16u, 10u, 0u}) {
                        managed["revision"] = 20u - highest;
                        if (highest) managed["sources"][0]["inputChannels"] = {highest-1, highest};
                        else {
                            managed["sources"] = nlohmann::json::array();
                            managed["routes"] = nlohmann::json::array();
                        }
                        const bool found = publish(managed);
                        const auto updated = clientMetadata();
                        const auto wanted = highest ? nlohmann::json::array({highest-1, highest}) : nlohmann::json::array();
                        passed = require(found &&
                            updated.at("publishedInputs") == wanted &&
                            updated.at("routingConfiguration") == "configured" &&
                            updated.at("buffersReady") == (highest != 16) &&
                            updated.at("announcedInputChannels") == (highest ? highest : 1u) &&
                            updated.at("missingInputs") == (highest == 16 ? wanted : nlohmann::json::array()) &&
                            updated.at("inputChannels") == nlohmann::json::array({9,10}),
                            "publication grows and shrinks without claiming the host opened missing buffers") && passed;
                    }
                    const auto pid = routingProcess.dwProcessId;
                    const auto start = routingClientMapping->ProcessCreationTime();
                    passed = require(clients.SetClientChannels(pid, start, 256, 8), "reserve 256/8") && passed;
                    IsolatedAsioClients::reserve(clients, pid, start, true);
                    unsigned revision = 20;
                    for (unsigned count : {8u,16u,8u,0u,4u}) {
                        auto channels = nlohmann::json::array();
                        if (count == 4) channels = {1,2,255,256};
                        else for (unsigned n = 1; n <= count; ++n) channels.push_back(n);
                        managed["revision"] = ++revision;
                        managed["sources"] = nlohmann::json::array();
                        if (count) {
                            managed["sources"] = routingReport["sources"];
                            managed["sources"][0]["inputChannels"] = channels;
                        }
                        const bool found = publish(managed);
                        const auto current = clientMetadata();
                        passed = require(found && current.at("publishedInputs") == channels &&
                            current.at("announcedInputChannels") == 256 && current.at("announcedOutputChannels") == 8 &&
                            current.at("inputChannels") == nlohmann::json::array({9,10}),
                            "reserved client keeps 256/8 and real buffers across sparse publications") && passed;
                    }
                    IsolatedAsioClients::reserve(clients, pid, start, false);
                    for (const int count : {128, 256, 257}) {
                        auto capacityReport = routingReport;
                        capacityReport["revision"] = count + 10;
                        capacityReport["sources"] = nlohmann::json::array();
                        capacityReport["routes"] = nlohmann::json::array();
                        for (int index = 0; index < count; ++index) {
                            auto source = routingReport["sources"][0];
                            source["id"] = "strip-" + std::to_string(index);
                            source["inputChannels"] = count == 128
                                ? nlohmann::json::array({index * 2 + 1, index * 2 + 2})
                                : nlohmann::json::array({index % 256 + 1});
                            capacityReport["sources"].push_back(source);
                        }
                        const auto reply = routingCommand({{"command", "client.routing.publish"}, {"payload", capacityReport}});
                        passed = require(reply.value("success", false) == (count <= 256),
                            "ConAPI accepts 128 stereo/256 mono strips and rejects 257 strips") && passed;
                        if (count > 256) passed = require(reply.value("error", nlohmann::json{}).value("code", std::string{}) == "INVALID_CLIENT_ROUTING",
                            "over-capacity publication fails validation before revision processing") && passed;
                    }
                    routingReport["revision"] = 300;
                    passed = require(routingCommand({{"command", "client.routing.publish"},
                        {"payload", routingReport}}).value("success", false), "restore original routing after capacity checks") && passed;
                    auto invalidChannels = routingReport;
                    invalidChannels["sources"][0]["inputChannels"] = {257};
                    const auto invalidChannelsReply = routingCommand({{"command", "client.routing.publish"}, {"payload", invalidChannels}});
                    passed = require(!invalidChannelsReply.value("success", true) &&
                        invalidChannelsReply.value("error", nlohmann::json{}).value("code", std::string{}) == "INVALID_CLIENT_ROUTING",
                        "ConAPI rejects channels outside the Timox ASIO range") && passed;
                    auto mismatchedProcess = routingReport;
                    mismatchedProcess["processName"] = "scsynth.exe";
                    mismatchedProcess["revision"] = 301;
                    const auto mismatchedProcessReply = routingCommand({{"command", "client.routing.publish"}, {"payload", mismatchedProcess}});
                    passed = require(mismatchedProcessReply.value("success", false),
                        "ConAPI treats the reported process name as display text, not identity") && passed;
                    auto duplicateIds = routingReport;
                    duplicateIds["sources"].push_back(duplicateIds["sources"][0]);
                    const auto duplicateReply = routingCommand({{"command", "client.routing.publish"}, {"payload", duplicateIds}});
                    passed = require(!duplicateReply.value("success", true) &&
                        duplicateReply.value("error", nlohmann::json{}).value("code", std::string{}) == "INVALID_CLIENT_ROUTING",
                        "ConAPI rejects duplicate node IDs") && passed;
                    const auto staleReply = routingCommand({{"command", "client.routing.publish"}, {"payload", routingReport}});
                    passed = require(!staleReply.value("success", true) &&
                        staleReply.value("error", nlohmann::json{}).value("code", std::string{}) == "STALE_CLIENT_ROUTING",
                        "ConAPI rejects a repeated revision on one publisher connection") && passed;

                    auto second = routingReport;
                    second["clientId"] = "second";
                    second["manageInputs"] = true;
                    second["processStart"] = metadata["processStart"];
                    second["sources"][0]["inputChannels"] = {1, 2};
                    const auto sharedReply = routingCommand({{"command", "client.routing.publish"}, {"payload", second}});
                    const auto sharedState = clientMetadata();
                    passed = require(sharedReply.value("success", false) &&
                        sharedState.at("announcedInputChannels") == 10 &&
                        sharedState.at("publishedInputs") == nlohmann::json::array({1, 2, 9, 10}) &&
                        sharedState.at("missingInputs") == nlohmann::json::array({1, 2}),
                        "state retains inputs requested by another publisher on the same instance") && passed;

                    // Plug-in attachment. The process chain is real: this test process is the host,
                    // a --plugin-child process is the plug-in process, and its own idle child is the
                    // relay, an attached Timox ASIO client.
                    SECURITY_ATTRIBUTES inheritable{sizeof(inheritable), nullptr, TRUE};
                    HANDLE pidRead = nullptr, pidWrite = nullptr;
                    const bool pipeCreated = CreatePipe(&pidRead, &pidWrite, &inheritable, 0) != FALSE &&
                        SetHandleInformation(pidRead, HANDLE_FLAG_INHERIT, 0) != FALSE;
                    std::wstring pluginCommand = L"\"" + selfFile + L"\" --plugin-child";
                    std::vector<wchar_t> pluginLine(pluginCommand.begin(), pluginCommand.end());
                    pluginLine.push_back(L'\0');
                    STARTUPINFOW pluginStartup{}; pluginStartup.cb = sizeof(pluginStartup);
                    pluginStartup.dwFlags = STARTF_USESTDHANDLES;
                    pluginStartup.hStdOutput = pidWrite;
                    PROCESS_INFORMATION pluginProcess{};
                    const BOOL pluginStarted = pipeCreated && CreateProcessW(nullptr, pluginLine.data(), nullptr, nullptr, TRUE,
                        CREATE_NO_WINDOW, nullptr, nullptr, &pluginStartup, &pluginProcess);
                    if (pidWrite) CloseHandle(pidWrite);
                    DWORD relayPid = 0, pidBytes = 0;
                    const bool relayStarted = pluginStarted &&
                        ReadFile(pidRead, &relayPid, sizeof(relayPid), &pidBytes, nullptr) && pidBytes == sizeof(relayPid) && relayPid;
                    if (pidRead) CloseHandle(pidRead);
                    passed = require(relayStarted, "attachment fixture starts a plug-in process and its relay child") && passed;
                    std::unique_ptr<AudioClientMapping> relayMapping;
                    if (relayStarted) {
                        relayMapping = AudioClientMapping::CreateClient(1, relayPid, 48000, 256);
                        AudioClientMapping::ChannelMask relayInputs{}, relayOutputs{};
                        relayInputs[0] = std::uint64_t{3} << 8;
                        relayOutputs[0] = std::uint64_t{15};
                        bool relayAttached = relayMapping && relayMapping->SetActiveChannels(relayInputs, relayOutputs);
                        // As the driver does in init(): publishing the state signals the engine.
                        if (relayAttached) relayMapping->PublishClientState(AudioClientMapping::ClientState::Initialized);
                        for (int attempt = 0; attempt < 60 && relayAttached; ++attempt) {
                            const auto attachedClients = clients.GetClientSnapshots();
                            if (std::any_of(attachedClients.begin(), attachedClients.end(), [&](const auto& item) {
                                    return item.info.processId == relayPid && item.mapping && item.mapping->EngineAttached();
                                })) break;
                            if (attempt == 59) relayAttached = false;
                            Sleep(50);
                        }
                        passed = require(relayAttached, "client manager attaches the relay process") && passed;
                        FILETIME created{}, exited{}, kernel{}, user{};
                        GetProcessTimes(pluginProcess.hProcess, &created, &exited, &kernel, &user);
                        const auto pluginStart = (static_cast<std::uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
                        auto relay = routingReport;
                        relay["clientId"] = "relay-1";
                        relay["processId"] = relayPid;
                        relay["revision"] = 1;
                        relay["displayName"] = "Track 2";
                        relay["routes"] = nlohmann::json::array();
                        relay["attachment"] = {{"kind", "pluginInsert"}, {"transport", "sharedMemory"}, {"label", "Track 2"}};
                        const auto rejected = [&](nlohmann::json payload, const char* code) {
                            const auto reply = routingCommand({{"command", "client.routing.publish"},
                                {"payload", std::move(payload)}});
                            return !reply.value("success", true) &&
                                reply.value("error", nlohmann::json{}).value("code", std::string{}) == code;
                        };
                        auto fiveFields = relay;
                        fiveFields["attachment"]["hostProcessId"] = 20044;
                        fiveFields["attachment"]["hostProcessName"] = "Host.exe";
                        passed = require(rejected(fiveFields, "INVALID_CLIENT_ROUTING"),
                            "the unverified host form (hostProcessId, hostProcessName) is refused") && passed;
                        auto declaredHost = relay;
                        declaredHost["attachment"]["hostApplication"] = {{"processId", GetCurrentProcessId()}, {"processStart", "1"}};
                        passed = require(rejected(declaredHost, "INVALID_CLIENT_ROUTING"),
                            "the host application is resolved by the engine, not declared") && passed;
                        auto badFormat = relay;
                        badFormat["attachment"]["pluginFormat"] = "dll";
                        passed = require(rejected(badFormat, "INVALID_CLIENT_ROUTING"),
                            "an unknown plug-in format is refused") && passed;
                        auto reused = relay;
                        reused["attachment"]["pluginProcess"] = {{"processId", pluginProcess.dwProcessId},
                            {"processStart", std::to_string(pluginStart + 1)}};
                        passed = require(rejected(reused, "ATTACHMENT_PROCESS_NOT_RUNNING"),
                            "a declared plug-in PID whose creation time differs is refused") && passed;
                        FILETIME siblingCreated{}, siblingExited{}, siblingKernel{}, siblingUser{};
                        GetProcessTimes(routingProcess.hProcess, &siblingCreated, &siblingExited, &siblingKernel, &siblingUser);
                        auto notAncestor = relay;
                        notAncestor["attachment"]["pluginProcess"] = {{"processId", routingProcess.dwProcessId},
                            {"processStart", std::to_string((static_cast<std::uint64_t>(siblingCreated.dwHighDateTime) << 32) |
                                siblingCreated.dwLowDateTime)}};
                        passed = require(rejected(notAncestor, "ATTACHMENT_PROCESS_NOT_RUNNING"),
                            "a declared plug-in process that is not an ancestor of the client is refused") && passed;
                        const auto findRelay = [&]() {
                            const auto state = client.Get("/api/v1/state");
                            if (!state || state->status != 200) return nlohmann::json{};
                            const auto body = nlohmann::json::parse(state->body);
                            for (const auto& report : body["clientRoutings"])
                                if (report.value("clientId", std::string{}) == "relay-1") return report;
                            return nlohmann::json{};
                        };
                        const auto acceptedMinimal = routingCommand({{"command", "client.routing.publish"}, {"payload", relay}});
                        passed = require(acceptedMinimal.value("success", false),
                            "the minimal attachment {kind, label, transport} is accepted") && passed;
                        const auto minimal = findRelay();
                        passed = require(!minimal.is_null() &&
                            minimal["attachment"]["pluginProcess"]["processId"] == pluginProcess.dwProcessId &&
                            minimal["attachment"]["pluginProcess"]["processStart"] == std::to_string(pluginStart) &&
                            minimal["attachment"]["pluginProcess"]["processName"] == selfName &&
                            minimal["attachment"]["hostApplication"]["processId"] == GetCurrentProcessId() &&
                            minimal["attachment"]["hostApplication"]["processName"] == selfName &&
                            minimal["attachment"]["verified"] == true,
                            "the engine resolves the plug-in process (parent) and host application (grandparent)") && passed;
                        auto explicitForm = relay;
                        explicitForm["revision"] = 2;
                        explicitForm["attachment"]["pluginFormat"] = "vst3";
                        explicitForm["attachment"]["pluginProcess"] = {{"processId", pluginProcess.dwProcessId},
                            {"processStart", std::to_string(pluginStart)}};
                        explicitForm["attachment"]["latency"] = {{"reportedToHostSamples", 512}, {"transportSamples", 256},
                            {"sampleRate", 48000}, {"hostBlockFrames", 256}};
                        const auto acceptedExplicit = routingCommand({{"command", "client.routing.publish"}, {"payload", explicitForm}});
                        const auto listed = findRelay();
                        passed = require(acceptedExplicit.value("success", false) && !listed.is_null() &&
                            listed["attachment"]["pluginProcess"]["processId"] == pluginProcess.dwProcessId &&
                            listed["attachment"]["hostApplication"]["processId"] == GetCurrentProcessId() &&
                            listed["attachment"]["latency"]["transportSamples"] == 256,
                            "an explicit pluginProcess that is an ancestor of the client is accepted") && passed;
                        // The exit reaches subscribers as a pushed event, without reading the state.
                        TerminateProcess(pluginProcess.hProcess, 0);
                        bool removedEvent = false, scmixerKept = false;
                        for (int message = 0; message < 60 && !removedEvent; ++message) {
                            if (routingWebSocket.read(websocketMessage) != httplib::ws::Text) continue;
                            const auto event = nlohmann::json::parse(websocketMessage);
                            if (event.value("event", std::string{}) != "client.routing.changed") continue;
                            bool relayListed = false;
                            scmixerKept = false;
                            for (const auto& report : event["payload"]["clientRoutings"]) {
                                relayListed = relayListed || report.value("clientId", std::string{}) == "relay-1";
                                scmixerKept = scmixerKept || report.value("clientId", std::string{}) == "scmixer";
                            }
                            removedEvent = !relayListed;
                        }
                        passed = require(removedEvent && scmixerKept && findRelay().is_null(),
                            "the plug-in process exit pushes client.routing.changed without the attachment; other reports remain") && passed;
                    }
                    if (relayStarted) {
                        relayMapping.reset();
                        if (const HANDLE relayHandle = OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, FALSE, relayPid)) {
                            TerminateProcess(relayHandle, 0);
                            WaitForSingleObject(relayHandle, 3000);
                            CloseHandle(relayHandle);
                        }
                    }
                    if (pluginStarted) {
                        TerminateProcess(pluginProcess.hProcess, 0);
                        CloseHandle(pluginProcess.hThread);
                        CloseHandle(pluginProcess.hProcess);
                    }
                    const auto beforeResponse = client.Get("/api/v1/state");
                    const auto before = nlohmann::json::parse(beforeResponse->body);
                    const auto dest = "virtual:TimoxVasio:" + std::to_string(routingProcess.dwProcessId) + "@" +
                        std::to_string(routingClientMapping->ProcessCreationTime()) + ":input:9";
                    const nlohmann::json cable{{"id", "insert-client-test"}, {"sourceEndpointId", "test-signal:source"},
                        {"destinationEndpointId", dest}, {"gainDb", 0.0}, {"mute", false}};
                    nlohmann::json config{{"physicalDriverId", nullptr}, {"sampleRate", 48000}, {"bufferFrames", 256},
                        {"clockSource", {{"kind", "software"}}}, {"routes", nlohmann::json::array({cable})},
                        {"expectedConfigurationRevision", before.at("configurationRevision")}};
                    const auto applied = routingCommand({{"id","client-apply"},{"command","configuration.apply"},{"payload",config}});
                    passed = require(applied.value("success", false), "vclient routing apply succeeds") && passed;
                    bool activeRoute = false;
                    for (int attempt=0; attempt<40 && !activeRoute; ++attempt) {
                        auto current = client.Get("/api/v1/state");
                        if (!current || current->status!=200) break;
                        auto snapshot=nlohmann::json::parse(current->body);
                        const auto liveDest = "virtual:TimoxVasio:" + std::to_string(routingProcess.dwProcessId) + ":input:9";
                        activeRoute = snapshot.at("configurationRevision") > before.at("configurationRevision") &&
                            snapshot.at("configuredRoutes") == config.at("routes") &&
                            std::any_of(snapshot.at("routes").begin(), snapshot.at("routes").end(), [&](const auto& route) {
                                return route.at("id") == "insert-client-test" && route.at("destinationEndpointId") == liveDest;
                            });
                        if (!activeRoute) Sleep(50);
                    }
                    if (!activeRoute) std::fprintf(stderr, "vclient apply reply: %s\n", applied.dump().c_str());
                    passed = require(activeRoute, "vclient cable is saved and active at the attached PID after apply") && passed;
                    if (activeRoute) std::puts("PASS: vclient configuration applied, saved and active.");
                    routingWebSocket.close();
                    bool cleared = false;
                    for (int attempt = 0; attempt < 40 && !cleared; ++attempt) {
                        const auto state = client.Get("/api/v1/state");
                        cleared = state && state->status == 200 &&
                            nlohmann::json::parse(state->body)["clientRoutings"].empty();
                        if (!cleared) Sleep(50);
                    }
                    passed = require(cleared, "publisher disconnect removes its internal topology") && passed;
                }
            }
        }
        // Keep the receiver open: the following recovery test removes hardware, not the ASIO client.
        const auto receiverPid = childStarted ? routingProcess.dwProcessId : 424242u;
        const auto receiverStart = routingClientMapping ? std::to_string(routingClientMapping->ProcessCreationTime()) : "1";
        const auto receiverPort = "virtual:TimoxVasio:" + std::to_string(receiverPid) + "@" + receiverStart + ":input:9";
        nlohmann::json softwarePayload{{"physicalDriverId", nullptr}, {"sampleRate", 48000},
            {"bufferFrames", 256}, {"routes", nlohmann::json::array()},
            {"clockSource", {{"kind", "software"}}}};
        const auto softwareReply = clockCommand({{"id", "software-on"},
            {"command", "configuration.apply"}, {"payload", softwarePayload}});
        passed = require(softwareReply.value("success", false), "API accepts software clock without hardware") && passed;
        const auto softwareState = client.Get("/api/v1/state");
        const auto clockState = nlohmann::json::parse(softwareState->body);
        passed = require(clockState["engine"].value("clockSource", nlohmann::json{}) ==
            nlohmann::json{{"kind", "software"}} && clockState["engine"]["state"] == "running" &&
            clockState["engine"]["physicalDriverId"].is_null(), "state identifies a running software clock") && passed;
        const auto testRoute = nlohmann::json{{"id", "test-source-route"},
            {"sourceEndpointId", "test-signal:source"},
            {"destinationEndpointId", "virtual:TimoxVasio:424242@1:input:1"},
            {"gainDb", -6.0}, {"mute", false}};
        auto testSignalPayload = softwarePayload;
        testSignalPayload["routes"] = nlohmann::json::array({testRoute});
        const auto unavailableTestRoute = clockCommand({{"id", "test-signal-route"}, {"command", "configuration.apply"},
            {"payload", testSignalPayload}});
        passed = require(!unavailableTestRoute.value("success", true) &&
            unavailableTestRoute.value("error", nlohmann::json{}).value("code", std::string{}) == "ENDPOINT_UNAVAILABLE",
            "API rejects a new test-source route to an unavailable process") && passed;
        const auto routedState = client.Get("/api/v1/state");
        if (routedState && routedState->status == 200)
            softwarePayload["expectedConfigurationRevision"] =
                nlohmann::json::parse(routedState->body)["configurationRevision"];
        passed = require(clockCommand({{"id", "test-signal-start"}, {"command", "audio.testSignal.start"}})
            .value("success", false), "test signal starts without SCMixer publication") && passed;
        const auto activeSignalState = client.Get("/api/v1/state");
        passed = require(activeSignalState && nlohmann::json::parse(activeSignalState->body).at("testSignal").at("active"),
            "state reports test signal active") && passed;
        passed = require(clockCommand({{"id", "test-signal-stop"}, {"command", "audio.testSignal.stop"}})
            .value("success", false), "test signal stops through the API") && passed;
        const auto stoppedSignalState = client.Get("/api/v1/state");
        passed = require(stoppedSignalState && !nlohmann::json::parse(stoppedSignalState->body).at("testSignal").at("active"),
            "state reports test signal stopped") && passed;
        softwarePayload.erase("clockSource");
        softwarePayload["expectedConfigurationRevision"] = routedState && routedState->status == 200
            ? nlohmann::json::parse(routedState->body)["configurationRevision"]
            : clockState["configurationRevision"];
        passed = require(clockCommand({{"id", "software-preserve"}, {"command", "configuration.apply"},
            {"payload", softwarePayload}}).value("success", false), "old client preserves selected clock") && passed;
        softwarePayload["expectedConfigurationRevision"] = clockState["configurationRevision"];
        passed = require(!clockCommand({{"id", "software-stale"}, {"command", "configuration.apply"},
            {"payload", softwarePayload}}).value("success", true), "stale clock configuration is rejected") && passed;
        softwarePayload.erase("expectedConfigurationRevision");
        softwarePayload["clockSource"] = {{"kind", "unknown"}};
        passed = require(!clockCommand({{"id", "bad-clock"}, {"command", "configuration.apply"},
            {"payload", softwarePayload}}).value("success", true), "unknown clock source is rejected") && passed;
        AudioControllerConfiguration dormant;
        dormant.clockSource = AudioClockSource::Software;
        dormant.sampleRate = 96000;
        dormant.bufferFrames = 128;
        dormant.routes.push_back({"saved-hardware", "physical:unplugged:input:2",
            receiverPort, 0.0, false});
        passed = require(controller.ApplyConfiguration(dormant).success, "fixture retains absent hardware route") && passed;
        softwarePayload["clockSource"] = {{"kind", "software"}};
        softwarePayload["sampleRate"] = 96000;
        softwarePayload["bufferFrames"] = 128;
        softwarePayload["routes"] = nlohmann::json::array({{{"id", "saved-hardware"},
            {"sourceEndpointId", "physical:unplugged:input:2"},
            {"destinationEndpointId", receiverPort},
            {"gainDb", 0.0}, {"mute", false}}});
        passed = require(clockCommand({{"id", "preserve-hardware"}, {"command", "configuration.apply"},
            {"payload", softwarePayload}}).value("success", false), "API preserves saved dormant hardware routes") && passed;
        passed = checkDormantMetadata(client, receiverPort, receiverPid, receiverStart) && passed;
        // Mirror Control's transfer preparation: retain A's dormant routes while
        // discovering B. B lacks channel 2, so recovery must restore software
        // through the API even though A is absent from the physical inventory.
        auto replacementPayload = softwarePayload;
        replacementPayload["clockSource"] = {{"kind", "asio"}};
        replacementPayload["physicalDriverId"] = "replacement";
        replacementPayload["sampleRate"] = 48000;
        replacementPayload["bufferFrames"] = 64;
        passed = require(clockCommand({{"id", "discover-replacement"}, {"command", "configuration.apply"},
            {"payload", replacementPayload}}).value("success", false),
            "API opens replacement while retaining absent original hardware routes") && passed;
        const auto replacementState = client.Get("/api/v1/state");
        passed = require(replacementState && replacementState->status == 200,
            "replacement state is available") && passed;
        if (replacementState && replacementState->status == 200) {
            const auto body = nlohmann::json::parse(replacementState->body);
            passed = require(body["engine"]["clockSource"] == nlohmann::json{{"kind", "asio"}} &&
                body["engine"]["physicalDriverId"] == "replacement" &&
                body["configuredRoutes"] == softwarePayload["routes"] && body["routes"].empty(),
                "ASIO preparation preserves original routes as dormant") && passed;
            passed = require(body["physicalDrivers"].size() == 1 &&
                body["physicalDrivers"][0]["id"] == "replacement" &&
                body["physicalDrivers"][0]["inputEndpoints"].size() == 1,
                "original card is absent and replacement cannot map its second channel") && passed;
        }
        passed = require(clockCommand({{"id", "restore-software"}, {"command", "configuration.apply"},
            {"payload", softwarePayload}}).value("success", false),
            "API restores software without UNKNOWN_ENDPOINT for the absent original card") && passed;
        const auto restoredSoftware = client.Get("/api/v1/state");
        passed = require(restoredSoftware && restoredSoftware->status == 200,
            "restored software state is available") && passed;
        if (restoredSoftware && restoredSoftware->status == 200) {
            const auto body = nlohmann::json::parse(restoredSoftware->body);
            passed = require(body["engine"]["clockSource"] == softwarePayload["clockSource"] &&
                body["engine"]["physicalDriverId"].is_null() && body["engine"]["state"] == "running" &&
                body["engine"]["sampleRate"] == 96000 && body["engine"]["bufferFrames"] == 128 &&
                body["configuredRoutes"] == softwarePayload["routes"] && body["routes"].empty(),
                "software recovery confirms the original source, format and every dormant route") && passed;
        }
        if (routingClientManagerStarted) clients.Stop();
        routingClientMapping.reset();
        if (childStarted) {
            TerminateProcess(routingProcess.hProcess, 0);
            WaitForSingleObject(routingProcess.hProcess, 3000);
            CloseHandle(routingProcess.hThread);
            CloseHandle(routingProcess.hProcess);
        }
        passed = require(clockCommand({{"id", "software-stop"}, {"command", "engine.stop"}}).value("success", false),
            "software engine stops through API") && passed;
        websocket.close();
    }

    api.Stop();
    controller.Stop();
    DeleteFileW(configPath.c_str());
    DeleteFileW(profilesPath.c_str());
    if (!passed) return 1;
    std::puts("PASS: application profile API is reachable over local HTTP.");
    return 0;
}
