#pragma once
#include "midi_clock_follower.h"
#include <array>
#include <chrono>
#include <cmath>

// Input timestamps are monotonic host seconds, independent of the audio
// reference. Only the clock thread touches the Link session.
struct MidiLinkLead {
    MidiClockFollower input;
    std::uint64_t epoch = 0;
    std::int64_t published = -1;
    bool active = false;
    double bpm = 0;

    template<class Link>
    void stop(Link& link) {
        if (!active) return;
        active = false;
        auto state = link.captureAppSessionState();
        state.setIsPlaying(false, link.clock().micros());
        link.commitAppSessionState(state);
    }

    template<class Link>
    void pump(Link& link, bool playing, std::int64_t nowNs) {
        const auto tick = input.Current();
        if (!playing || tick.last < 0 || nowNs * 1e-9 - tick.origin > MidiClockFollower::kTimeoutSeconds) {
            stop(link);
            return;
        }
        if (!tick.predictive || tick.period <= 0) return;
        const double estimate = 2.5 / tick.period;
        if (!(estimate >= 19.95 && estimate <= 300.05)) return;
        const bool start = !active || tick.epoch != epoch;
        if (!start && tick.last - published < 12) return;
        epoch = tick.epoch;
        published = tick.last;
        // Transfer the fitted instant relative to now, even on platforms
        // where Link and the system monotonic clock have different epochs.
        const auto at = link.clock().micros() + std::chrono::microseconds(
            std::llround((tick.origin - nowNs * 1e-9) * 1e6));
        auto state = link.captureAppSessionState();
        const double measured = std::clamp(estimate, 20., 300.);
        bpm = start || tick.last < 48 || std::abs(measured - bpm) > 1.0 ? measured : bpm + .25 * (measured - bpm);
        const bool tempo = start || std::abs(state.tempo() - bpm) > .05;
        if (tempo) state.setTempo(bpm, at);
        // FA anchors the first F8. Subsequent corrections preserve the bar.
        const double beat = state.beatAtTime(at, 4.);
        const double error = std::remainder(tick.last / 24. - beat, 4.);
        const bool align = start || std::abs(error) > .005;
        if (align) state.forceBeatAtTime(beat + error, at, 4.);
        if (start) state.setIsPlaying(true, at);
        if (tempo || align) link.commitAppSessionState(state);
        active = true;
    }
};

// One dedicated output, never mixed into hardware F8 routes.
// Channel 16, CC 20..24, hundredths of BPM and 14-bit phase, MSB first.
inline std::array<std::uint32_t, 5> mixxxLinkFrame(double bpm, double phase) {
    const auto b = static_cast<unsigned>(std::lround(100 * bpm));
    const auto p = static_cast<unsigned>(std::lround(16384 * phase)) % 16384;
    return {0x20BF1400u | (b >> 14), 0x20BF1500u | ((b >> 7) & 127),
        0x20BF1600u | (b & 127), 0x20BF1700u | (p >> 7), 0x20BF1800u | (p & 127)};
}
