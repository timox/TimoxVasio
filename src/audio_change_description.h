#pragma once
// Describes, for the diagnostics log, what a Windows device or audio event actually changed:
// devices, bridges, audio processes and native audio, by comparing two controller snapshots.
#include "audio_controller.h"
#include <windows.h>
#include <mmdeviceapi.h>
#include <string>
#include <vector>

namespace audio_change_detail {
inline std::string Narrow(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    std::string result(size > 0 ? size : 0, '\0');
    if (size > 0) WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
    return result;
}
inline std::string DeviceState(std::uint32_t state) {
    switch (state) {
    case DEVICE_STATE_ACTIVE: return "active";
    case DEVICE_STATE_DISABLED: return "disabled";
    case DEVICE_STATE_NOTPRESENT: return "not present";
    case DEVICE_STATE_UNPLUGGED: return "unplugged";
    default: return "state " + std::to_string(state);
    }
}
inline std::string Device(const WasapiDeviceInfo& device) {
    return Narrow(device.name) + (device.flow == WasapiDataFlow::Capture ? " (input)" : " (output)");
}
inline std::string Format(const std::optional<WasapiMixFormat>& format) {
    return format ? std::to_string(format->sampleRate) + " Hz " + std::to_string(format->channels) + " ch" : "no format";
}
inline std::string Native(NativeAudioManagerState state) {
    switch (state) {
    case NativeAudioManagerState::Disabled: return "disabled";
    case NativeAudioManagerState::WaitingForMaster: return "waiting for master";
    case NativeAudioManagerState::Prepared: return "prepared";
    case NativeAudioManagerState::Attached: return "attached";
    case NativeAudioManagerState::Detaching: return "detaching";
    case NativeAudioManagerState::AwaitingEvent: return "awaiting event";
    case NativeAudioManagerState::Failed: return "failed";
    }
    return "unknown";
}
inline std::string Pids(const std::vector<std::uint32_t>& pids) {
    if (pids.empty()) return "none";
    std::string text;
    for (const auto pid : pids) text += (text.empty() ? "" : ",") + std::to_string(pid);
    return text;
}
template <class T, class Key> const T* Find(const std::vector<T>& items, const Key& key, Key T::*member) {
    for (const auto& item : items) if (item.*member == key) return &item;
    return nullptr;
}
inline const WasapiProcessInfo* FindProcess(const std::vector<WasapiProcessInfo>& items, const WasapiProcessInfo& process) {
    for (const auto& item : items)
        if (item.processId == process.processId && item.creationTime == process.creationTime) return &item;
    return nullptr;
}
}

inline std::vector<std::string> DescribeAudioChanges(const AudioControllerSnapshot& before, const AudioControllerSnapshot& after) {
    using namespace audio_change_detail;
    std::vector<std::string> lines;
    for (const auto& device : after.wasapiDevices) {
        const auto* old = Find(before.wasapiDevices, device.id, &WasapiDeviceInfo::id);
        if (!old) { lines.push_back("Device added: " + Narrow(device.name) + (device.flow == WasapiDataFlow::Capture ? " (input, " : " (output, ") + DeviceState(device.state) + ")"); continue; }
        if (old->state != device.state)
            lines.push_back("Device " + Device(device) + ": " + DeviceState(old->state) + " -> " + DeviceState(device.state));
        if (Format(old->mixFormat) != Format(device.mixFormat))
            lines.push_back("Device " + Device(device) + " format: " + Format(old->mixFormat) + " -> " + Format(device.mixFormat));
    }
    for (const auto& device : before.wasapiDevices)
        if (!Find(after.wasapiDevices, device.id, &WasapiDeviceInfo::id)) lines.push_back("Device removed: " + Device(device));
    for (const auto& bridge : after.wasapiBridges) {
        const auto* old = Find(before.wasapiBridges, bridge.id, &WasapiBridgeSnapshot::id);
        const std::string oldState = old ? old->state : "absent";
        if (oldState != bridge.state) lines.push_back("Bridge " + bridge.id + ": " + oldState + " -> " + bridge.state);
        const auto oldPids = old ? old->matchedProcessIds : std::vector<std::uint32_t>{};
        if (oldPids != bridge.matchedProcessIds)
            lines.push_back("Bridge " + bridge.id + " processes: " + Pids(oldPids) + " -> " + Pids(bridge.matchedProcessIds));
    }
    for (const auto& bridge : before.wasapiBridges)
        if (!Find(after.wasapiBridges, bridge.id, &WasapiBridgeSnapshot::id)) lines.push_back("Bridge " + bridge.id + " removed");
    for (const auto& process : after.wasapiProcesses)
        if (!FindProcess(before.wasapiProcesses, process))
            lines.push_back("Audio process started: " + Narrow(process.displayName) + " pid " + std::to_string(process.processId));
    for (const auto& process : before.wasapiProcesses)
        if (!FindProcess(after.wasapiProcesses, process))
            lines.push_back("Audio process ended: " + Narrow(process.displayName) + " pid " + std::to_string(process.processId));
    if (before.nativeAudio.state != after.nativeAudio.state)
        lines.push_back("Native audio: " + Native(before.nativeAudio.state) + " -> " + Native(after.nativeAudio.state));
    return lines;
}
