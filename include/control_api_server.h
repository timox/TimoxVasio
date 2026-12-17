#pragma once

#include <cstdint>
#include <memory>
#include <functional>
#include <string>

class AudioController;
class VasioClientManager;
class EngineDiagnostics;
class MidiPatchbay;
class MidiModuleHost;

class ControlApiServer final {
public:
    ControlApiServer(VasioClientManager& clients, AudioController& controller, EngineDiagnostics& diagnostics,
        std::function<void()> stopRequest);
    ~ControlApiServer();
#if defined(TIMOX_MIDI_COMPANION)
    void AttachMidiModule(MidiModuleHost* module) noexcept;
#elif defined(TIMOX_ENGINE_MIDI)
    void AttachMidiPatchbay(MidiPatchbay* patchbay) noexcept;
#endif
    ControlApiServer(const ControlApiServer&) = delete;
    ControlApiServer& operator=(const ControlApiServer&) = delete;

    bool Start(std::uint16_t requestedPort, std::uint16_t& boundPort, std::string& error);
    void Stop() noexcept;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
