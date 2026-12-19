#include "midi_module.h"
#include "midi_service.h"
#include <cstdio>
#include <string_view>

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
        host.Subscribe(17); // epoch 1, map only
        if (WaitForSingleObject(host.Updates(), 5000) != WAIT_OBJECT_0) return 12;
        unsigned version = 0;
        if (!host.TakeUpdate(version, response) || version != 17 ||
            response.find("\"ports\"") == std::string::npos ||
            response.find("\"clockTrace\"") != std::string::npos) return 13;
        host.Subscribe(32);
        if (query().canConnect()) {
            auto* audio = &AudioTimebase::Shared();
            std::string error;
            if (!host.Restart(error) || &AudioTimebase::Shared() != audio) return 10;
            for (int i = 0; i < 400 && std::string_view(host.State()) == "starting"; ++i) Sleep(50);
            if (host.Request(R"({"path":"/api/v1/midi","body":"","params":[]})", response) != 200) return 11;
        }
    }
    return original == &AudioTimebase::Shared() ? 0 : 7;
}
