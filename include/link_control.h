#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <string>

struct MidiLinkSession;
struct LinkPorts;
struct MixxxLinkPeer;

// Both the Link page and MIDI monitor expose the same peer observation.
struct MixxxPeerStatus {
    std::string port;
    int deck;
    bool transport, connected;
    struct Report { int target = 0, measured = 0, status = -1, phaseCode = -1; } report;

    template<class Json>
    friend void to_json(Json& out, const MixxxPeerStatus& peer) {
        out = {{"port", peer.port}, {"deck", peer.deck}, {"transport", peer.transport}, {"connected", peer.connected}};
        const auto& report = peer.report;
        if (report.status >= 0) {
            static constexpr const char* reasons[] = {"tracking", "noFrame", "paused", "scratch",
                "sync", "noGrid", "range", "rateRejected", "rangeRejected"};
            out["report"] = {{"target", report.target / 100.0},
                {"measured", report.measured / 100.0}, {"state", reasons[report.status]}};
            if (report.phaseCode >= 0 && report.target > 0)
                out["report"]["phaseErrorMs"] = (report.phaseCode - 8192) * 6000000.0 /
                    (16384.0 * report.target);
        }
    }
};

// A standalone claim keeps the same participant alive across route changes.
// Serialized by the owner's control lock, never called on the audio thread.
struct LinkControl {
    explicit LinkControl(std::shared_ptr<std::atomic<bool>> activity = {}) : activityChanged(activity) {}
    std::shared_ptr<std::atomic<bool>> activityChanged;
    std::shared_ptr<MidiLinkSession> standalone;
    static inline bool companionProcess=false;
    unsigned audioRevision=0;
    std::shared_ptr<LinkPorts> ports;
    int request(const std::string& body, std::string& response,
                std::shared_ptr<MidiLinkSession> routed = {}, bool sync = false,
                const std::string& publisher = {}, bool discover = true, const MixxxLinkPeer* peer = nullptr,
                std::int64_t queuedThroughUs = 0);
    void resume(double bpm, bool playing);
};
