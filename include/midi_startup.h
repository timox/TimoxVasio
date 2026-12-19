#pragma once
#include <functional>

enum class MidiStage { Launch, Service, Session, Publish, Enumerate, Load, Apply, Ready,
    StopClock, StopOutputs, ClosePorts, StopWatcher, ReleaseDevices, CloseSession, ExitWorker, ReadState, Command,
    Transport, Description, Groups, Config, Blocks, CreateDevice,
    DeviceId, Settings, Connect, Plugin, OpenEndpoint, ConnectionId,
    DisconnectEndpoint, Published, Watch, CreateWatcher, WatchAdded, WatchRemoved,
    WatchUpdated, StartWatcher, PrepareRoutes, RemovePlugin, RemovePluginFailed, DisconnectError, ReleaseSession };
using MidiProgress = std::function<void(MidiStage)>;

inline const char* midiStageLabel(MidiStage stage) {
    switch (stage) {
    case MidiStage::Launch: return "Launching TimoxMidiModule.exe";
    case MidiStage::Service: return "Connecting to Windows MIDI Services";
    case MidiStage::Session: return "Creating the Windows MIDI session";
    case MidiStage::Publish: return "Publishing the TimoxVasio MIDI device";
    case MidiStage::Transport: return "MidiVirtualDeviceManager::IsTransportAvailable";
    case MidiStage::Description: return "Preparing MidiDeclaredEndpointInfo";
    case MidiStage::Groups: return "Reading midi-groups.json";
    case MidiStage::Config: return "MidiVirtualDeviceCreationConfig";
    case MidiStage::Blocks: return "Preparing MIDI function blocks";
    case MidiStage::CreateDevice: return "MidiVirtualDeviceManager::CreateVirtualDevice";
    case MidiStage::DeviceId: return "MidiVirtualDevice::DeviceEndpointDeviceId";
    case MidiStage::Settings: return "MidiEndpointConnectionSettings";
    case MidiStage::Connect: return "MidiSession::CreateEndpointConnection";
    case MidiStage::Plugin: return "MidiEndpointConnection::AddMessageProcessingPlugin";
    case MidiStage::OpenEndpoint: return "MidiEndpointConnection::Open";
    case MidiStage::ConnectionId: return "MidiEndpointConnection::ConnectionId";
    case MidiStage::DisconnectEndpoint: return "MidiSession::DisconnectEndpointConnection";
    case MidiStage::Published: return "Virtual MIDI device opened";
    case MidiStage::Watch: return "Scheduling MIDI device watcher";
    case MidiStage::CreateWatcher: return "MidiEndpointDeviceWatcher::Create";
    case MidiStage::WatchAdded: return "MidiEndpointDeviceWatcher::Added";
    case MidiStage::WatchRemoved: return "MidiEndpointDeviceWatcher::Removed";
    case MidiStage::WatchUpdated: return "MidiEndpointDeviceWatcher::Updated";
    case MidiStage::StartWatcher: return "MidiEndpointDeviceWatcher::Start";
    case MidiStage::PrepareRoutes: return "Preparing MIDI routing";
    case MidiStage::Enumerate: return "Listing MIDI devices";
    case MidiStage::Load: return "Reading midi-patchbay.json";
    case MidiStage::Apply: return "Restoring MIDI routes";
    case MidiStage::StopClock: return "Stopping MIDI clock";
    case MidiStage::StopOutputs: return "Joining MIDI output threads";
    case MidiStage::ClosePorts: return "Disconnecting MIDI ports";
    case MidiStage::StopWatcher: return "Stopping MIDI device watcher";
    case MidiStage::RemovePlugin: return "MidiEndpointConnection::RemoveMessageProcessingPlugin";
    case MidiStage::RemovePluginFailed: return "Could not detach the virtual MIDI plugin";
    case MidiStage::DisconnectError: return "Could not disconnect the virtual MIDI endpoint";
    case MidiStage::ReleaseSession: return "Releasing the Windows MIDI session";
    case MidiStage::ReleaseDevices: return "Releasing virtual MIDI devices";
    case MidiStage::CloseSession: return "Closing Windows MIDI session";
    case MidiStage::ExitWorker: return "Leaving MIDI worker and runtime";
    case MidiStage::ReadState: return "Preparing MIDI observations";
    case MidiStage::Command: return "Handling MIDI request";
    case MidiStage::Ready: return "MIDI module ready";
    }
    return "Unknown MIDI startup step";
}
