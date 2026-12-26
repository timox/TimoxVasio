#pragma once

#include "midi_link_transport.h"

#include <ableton/Link.hpp>
#include <atomic>
#include <chrono>
#include <cmath>

// One session per selected clock source, retained when graph routes are edited.
struct MidiLinkSession {
    MidiLinkSession(double bpm, bool discoverPeers, bool followTransport) : link(bpm) {
        link.enableStartStopSync(followTransport);
        link.enable(discoverPeers);
    }
    ableton::Link link;
    std::atomic<long long> beatUs{-1};
    std::atomic<int> bpmMessage{0};
    MidiLinkTransport transport;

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
