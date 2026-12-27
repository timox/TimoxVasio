#pragma once

#include "midi_link_transport.h"

#include <ableton/LinkAudio.hpp>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <memory>
#include <string>

// The Link clock, independent of the generator (clockMutex_).
struct MidiLinkBridge {
    MidiLinkTransport transport;
    double bpm = 120.0;
    bool running = false;
    std::uint64_t ticks = 0;
    std::string lastTransport;
};

// One SDK participant. The engine clocks share one and a delegated deck owns another.
struct MidiLinkSession {
    MidiLinkSession(double bpm, bool discoverPeers, const std::shared_ptr<std::atomic<bool>>& activity,
                    const char* name = "TimoxVasio")
        : link(bpm, name) {
        if (activity) {
            // Link owns the callback thread. Only mark the existing MIDI stream
            // dirty here, leaving notification and sampling to ClockThread.
            const auto changed = [activity](auto) { activity->store(true, std::memory_order_relaxed); };
            link.setChannelsChangedCallback([activity] { activity->store(true, std::memory_order_relaxed); });
            link.setNumPeersCallback(changed);
            link.setTempoCallback(changed);
            link.setStartStopCallback(changed);
        }
        // Discover Link Audio announcements on this participant. No sources or sinks.
        link.enableLinkAudio(true);
        link.enable(discoverPeers);
    }
    // isPlaying() announces a future Start as soon as it is committed.
    static bool startPending(const ableton::LinkAudio::SessionState& state, std::chrono::microseconds now) {
        return state.isPlaying() && now < state.timeForIsPlaying();
    }

    ableton::LinkAudio link;
    std::atomic<long long> beatUs{-1};
    std::atomic<int> bpmMessage{0};

    void receiveMixxx(std::uint32_t word, std::int64_t eventNs) {
        if ((word >> 28) != 2 || ((word >> 20) & 15) != 9) return;
        const auto note = (word >> 8) & 127;
        const auto velocity = word & 127;
        if (note == 50 && velocity == 100) beatUs.store(eventNs / 1000);
        if (note == 52) bpmMessage.store(50 + velocity);
    }

    void publishBeat(std::int64_t beatNs, double bpm) {
        const auto when = std::chrono::microseconds(beatNs / 1000);
        auto state = link.captureAppSessionState();
        state.setTempo(bpm, when);
        state.forceBeatAtTime(std::round(state.beatAtTime(when, 1)), when, 1);
        link.commitAppSessionState(state);
    }

    void publishMixxx() {
        const auto beat = beatUs.exchange(-1);
        const auto bpm = bpmMessage.exchange(0);
        if (beat < 0 && !bpm) return;
        auto state = link.captureAppSessionState();
        const auto when = beat >= 0 ? std::chrono::microseconds(beat) : link.clock().micros();
        if (bpm) state.setTempo(bpm, when);
        if (beat >= 0) state.forceBeatAtTime(std::round(state.beatAtTime(when, 1)), when, 1);
        link.commitAppSessionState(state);
    }
};
