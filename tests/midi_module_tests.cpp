#include "midi_module.h"
#include <cstdio>
#include <string_view>

int main(int argc, char** argv) {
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
    }
    return original == &AudioTimebase::Shared() ? 0 : 7;
}
