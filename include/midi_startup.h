#pragma once
#include <functional>

enum class MidiStage { Launch, Service, Session, Publish, Enumerate, Load, Apply, Ready };
using MidiProgress = std::function<void(MidiStage)>;

inline const char* midiStageLabel(MidiStage stage) {
    switch (stage) {
    case MidiStage::Launch: return "Launching TimoxMidiModule.exe";
    case MidiStage::Service: return "Connecting to Windows MIDI Services";
    case MidiStage::Session: return "Creating the Windows MIDI session";
    case MidiStage::Publish: return "Publishing the TimoxVasio MIDI device";
    case MidiStage::Enumerate: return "Listing MIDI devices";
    case MidiStage::Load: return "Reading midi-patchbay.json";
    case MidiStage::Apply: return "Restoring MIDI routes";
    case MidiStage::Ready: return "MIDI module ready";
    }
    return "Unknown MIDI startup step";
}
