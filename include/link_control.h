#pragma once

#include <atomic>
#include <memory>
#include <string>

struct MidiLinkSession;
struct MixxxLinkPeer;

// A standalone claim keeps the same participant alive across route changes.
// Serialized by the owner's control lock, never called on the audio thread.
struct LinkControl {
    explicit LinkControl(std::shared_ptr<std::atomic<bool>> activity = {}) : activityChanged(activity) {}
    std::shared_ptr<std::atomic<bool>> activityChanged;
    std::shared_ptr<MidiLinkSession> standalone;
    int request(const std::string& body, std::string& response,
                std::shared_ptr<MidiLinkSession> routed = {}, bool sync = false,
                const std::string& publisher = {}, bool discover = true, const MixxxLinkPeer* peer = nullptr);
    void resume(double bpm, bool playing);
};
