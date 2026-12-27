#include "midi_module.h"
#include "midi_service.h"
#include <cstdio>
#include <string_view>

// Launch the actual pinned child suspended so it cannot acknowledge shutdown.
// Exercise the same recovery even on CI machines without MidiSrv.
struct MidiModuleHostTest {
    static bool engineExitDuringStartup() {
        MidiModuleHost host;
        host.launch(CREATE_SUSPENDED);
        if (!host.process_ || !host.childJob_) return false;
        // Simulate loss of the engine handle with no shutdown request.
        CloseHandle(host.childJob_);
        host.childJob_ = nullptr;
        return WaitForSingleObject(host.process_, 3000) == WAIT_OBJECT_0;
    }
    static bool blockedRestart() {
        MidiModuleHost host;
        host.initial_ = "unavailable";
        if (host.HasLiveChild() || std::string_view(host.State()) != "unavailable") return false;
        host.launch(CREATE_SUSPENDED);
        if (!host.process_) return false;
        auto* audio = &AudioTimebase::Shared();
        const auto oldPid = GetProcessId(host.process_);
        const auto step = [&](MidiStage stage, const char* expected) {
            host.channel_->stage.store(stage);
            host.channel_->NotifyProgress(host.Updates());
            unsigned version = 0;
            bool progress = false;
            std::string data;
            return WaitForSingleObject(host.Updates(), 500) == WAIT_OBJECT_0 &&
                !host.TakeUpdate(version, data, progress) && progress &&
                std::string_view(host.State()) == "starting" && host.Detail() == expected;
        };
        bool tracked = step(MidiStage::CreateDevice, "MidiVirtualDeviceManager::CreateVirtualDevice") &&
            step(MidiStage::OpenEndpoint, "MidiEndpointConnection::Open") && host.StartupWaitMs() != INFINITE;
        host.launchTick_ -= 90001;
        tracked = tracked && host.HasLiveChild() && host.StartupWaitMs() == INFINITE &&
            std::string_view(host.State()) == "unavailable" &&
            host.Detail().find("MidiEndpointConnection::Open") != std::string::npos;
        host.channel_->stage.store(MidiStage::CloseSession);
        std::string error, recovery;
        bool launched;
        {
            std::unique_lock lock(host.lifecycle_);
            launched = host.restartChild(error, recovery);
        }
        std::printf("Blocked MIDI restart: %s %s\n", recovery.c_str(), error.c_str());
        if (!launched || recovery.find("Closing Windows MIDI session") == std::string::npos ||
            GetProcessId(host.process_) == oldPid || audio != &AudioTimebase::Shared()) return false;
        for (int i = 0; i < 400 && std::string_view(host.State()) == "starting"; ++i) Sleep(50);
        std::string response;
        return tracked && host.Request(R"({"path":"/api/v1/midi","body":"","params":[]})", response) == 200;
    }
};

int main(int argc, char** argv) {
    using namespace midi_service;
    if (Status{SERVICE_STOP_PENDING}.canConnect() || Status{SERVICE_START_PENDING}.canConnect() ||
        Status{SERVICE_PAUSED}.canConnect() || Status{}.canConnect() ||
        !Status{SERVICE_STOPPED}.canConnect() || !Status{SERVICE_RUNNING, 42}.sameSession(42) ||
        Status{SERVICE_RUNNING, 43}.sameSession(42) || Status{SERVICE_STOP_PENDING, 42}.sameSession(42)) return 9;
    if (argc != 2) return 1;
    auto* original = &AudioTimebase::Shared();
    {
        MidiModuleHost host;
        host.Start();
        for (int i = 0; i < 400 && std::string_view(host.State()) == "starting"; ++i) Sleep(50);
        std::printf("MIDI module: %s\n", host.State());
        if (std::string_view(host.State()) != argv[1]) return 2;
        const bool running = std::string_view(argv[1]) == "running";
        if ((original != &AudioTimebase::Shared()) != running) return 3;
        std::string response;
        auto code = host.Request(R"({"path":"/api/v1/midi","body":"","params":[["observe","1"]]})", response);
        if (!host.StartedAt()) return 8;
        if (!running) return code == 503 && !host.Detail().empty() ? 0 : 4;
        if (code != 200 || response.find("\"available\"") == std::string::npos) return 5;
        code = host.Request(R"({"path":"/api/v1/midi/clock","body":"{}","params":[]})", response);
        if (code != 400) return 6;
        ResetEvent(host.Updates());
        host.Subscribe(17); // epoch 1, map only
        if (WaitForSingleObject(host.Updates(), 5000) != WAIT_OBJECT_0) return 12;
        unsigned version = 0;
        bool progress = false;
        if (!host.TakeUpdate(version, response, progress) || !progress || version != 17 ||
            response.find("\"ports\"") == std::string::npos ||
            response.find("\"clockTrace\"") != std::string::npos) return 13;
        host.Subscribe(32);
        if (query().canConnect()) {
            auto* audio = &AudioTimebase::Shared();
            std::string error, recovery;
            if (!host.Restart(error, recovery, false) || std::string_view(host.State()) != "stopped" ||
                &AudioTimebase::Shared() != audio || host.Request("{}", response) != 503) return 15;
            if (!host.Restart(error, recovery, true, {125, true}) || !recovery.empty() || &AudioTimebase::Shared() != audio) return 10;
            for (int i = 0; i < 400 && std::string_view(host.State()) == "starting"; ++i) Sleep(50);
            if (host.Request(R"({"path":"/api/v1/midi","body":"","params":[]})", response) != 200) return 11;
            if (host.Request(R"({"path":"/api/v1/link","body":"","params":[]})", response) != 200 ||
                response.find(R"("standalone":true)") == std::string::npos) return 17;
        }
    }
    if (!MidiModuleHostTest::engineExitDuringStartup()) return 16;
    if (!MidiModuleHostTest::blockedRestart()) return 14;
    return original == &AudioTimebase::Shared() ? 0 : 7;
}
