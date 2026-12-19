#pragma once
#include <functional>

enum class MidiStage { Launch, Service, Session, Publish, Enumerate, Load, Apply, Ready,
    StopClock, StopOutputs, ClosePorts, StopWatcher, ReleaseDevices, CloseSession, ExitWorker, ReadState, Command };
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
    case MidiStage::StopClock: return "Stopping MIDI clock";
    case MidiStage::StopOutputs: return "Joining MIDI output threads";
    case MidiStage::ClosePorts: return "Disconnecting MIDI ports";
    case MidiStage::StopWatcher: return "Stopping MIDI device watcher";
    case MidiStage::ReleaseDevices: return "Releasing virtual MIDI devices";
    case MidiStage::CloseSession: return "Closing Windows MIDI session";
    case MidiStage::ExitWorker: return "Leaving MIDI worker and runtime";
    case MidiStage::ReadState: return "Preparing MIDI observations";
    case MidiStage::Command: return "Handling MIDI request";
    case MidiStage::Ready: return "MIDI module ready";
    }
    return "Unknown MIDI startup step";
}
