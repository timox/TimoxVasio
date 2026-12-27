#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <optional>

// Turns a shared musical position (Ableton Link) into MIDI Clock and transport.
// Times are microseconds on the caller's clock. A tick number is absolute in
// the shared bar, so tick % kTicksPerBar == 0 always means "first beat".
// Not thread safe: the patchbay calls it under its clock mutex.
class MidiLinkTransport {
public:
    static constexpr double kQuantum = 4.0;  // Link's usual 4/4 launch bar
    static constexpr long long kTicksPerBar = 96;
    static constexpr long long kCatchUpTicks = 6;
    // Ticks already queued by a 20 ms look-ahead at Link's maximum of 999 BPM.
    static constexpr long long kQueuedTicks = 8;

    bool started() const noexcept { return started_; }
    bool pending() const noexcept { return pending_; }
    std::int64_t queuedThroughUs() const noexcept { return lastAt_; }
    static bool reachesLaunch(std::int64_t at, std::int64_t launch) noexcept {
        return at >= launch - kClockErrorUs;
    }

    // A local command for the MIDI devices. The other participants keep playing.
    void Request(bool start) noexcept {
        wanted_ = pending_ = start;
        followLaunch_ = false;
        stopRequested_ = !start;
    }

    // Audio-synchronized outputs accept nothing without a reference clock. When
    // it starts or restarts under a running transport, they rejoin on a bar.
    void SetReference(std::optional<std::uint64_t> generation) noexcept {
        if (generation && generation != reference_ && started_) rejoin_ = true;
        reference_ = generation;
    }

    // Without participants the ticks end, so the devices stop too. They start
    // again on a bar if the session comes back while still wanted.
    template <class Emit> void Suspend(std::int64_t now, Emit&& emit) {
        lastTick_.reset();
        if (started_) sendStop(now, emit);
        pending_ = wanted_;
    }

    // beatAt/timeAt convert between time and beats for kQuantum. boundary()
    // tells whether a route must decide something on the next tick, which then
    // may not be scheduled ahead. emit(status, at, rejoin) receives 0 for "now";
    // rejoin restricts the message to audio-synchronized outputs.
    template <class BeatAt, class TimeAt, class Boundary, class Emit>
    std::uint64_t Pump(std::int64_t now, std::int64_t horizon, bool playing, std::int64_t playingSince,
                       BeatAt&& beatAt, TimeAt&& timeAt, Boundary&& boundary, Emit&& emit) {
        if (playing != playing_ && (playing || playingSince <= now)) {
            playing_ = playing;
            Request(playing);
            followLaunch_ = playing;
        }
        if (stopRequested_) {
            stopRequested_ = false;
            if (started_) sendStop(now, emit);
        }
        // Link remaps the session launch beat when tempo changes during count-in.
        // A local Request has no remote deadline.
        const auto notBefore = followLaunch_ ? playingSince : 0;
        const auto current = static_cast<long long>(std::floor(beatAt(now) * kTicksPerBar / kQuantum));
        if (lastTick_) {
            // Joining a session may renumber whole bars without moving the phase.
            const auto bars = std::llround(static_cast<double>(current - *lastTick_) / kTicksPerBar);
            *lastTick_ += bars * kTicksPerBar;
            // A short stall is caught up and a short step back is waited for:
            // devices count ticks. Beyond that only a new Start restores the bar.
            if (current - *lastTick_ > kCatchUpTicks || *lastTick_ - current > kCatchUpTicks + kQueuedTicks) {
                lastTick_.reset();
                if (started_) pending_ = true;
            }
        }
        if (!lastTick_) lastTick_ = current;
        std::uint64_t sent = 0;
        for (auto tick = *lastTick_ + 1; ; ++tick) {
            const std::int64_t at = timeAt(static_cast<double>(tick) * kQuantum / kTicksPerBar);
            if (at > horizon || (at > now && boundary())) break;
            if (pending_ && tick % kTicksPerBar == 0 && reachesLaunch(at, notBefore)) {
                if (started_) send(0xFC, at - 2 * kSeparationUs, now, emit);
                send(0xFA, at - kSeparationUs, now, emit);
                lastStart_ = at - kSeparationUs;
                started_ = true;
                pending_ = rejoin_ = false;
            } else if (rejoin_ && tick % kTicksPerBar == 0) {
                send(0xFC, at - 2 * kSeparationUs, now, emit, true);
                send(0xFA, at - kSeparationUs, now, emit, true);
                lastStart_ = at - kSeparationUs;
                rejoin_ = false;
            }
            send(0xF8, at, now, emit);
            lastTick_ = tick;
            ++sent;
        }
        return sent;
    }

    // Time for a closing Stop: after a Start that is already queued, else now.
    std::int64_t FinalStopTime(std::int64_t now) const noexcept {
        return lastStart_ > now ? lastStart_ + kSeparationUs : 0;
    }

private:
    static constexpr std::int64_t kSeparationUs = 1000;
    static constexpr std::int64_t kClockErrorUs = 1000;  // Link's clock alignment between computers

    template <class Emit> void send(std::uint8_t status, std::int64_t at, std::int64_t now, Emit&& emit, bool rejoin = false) {
        emit(status, at > now ? at : std::int64_t{0}, rejoin);
        lastAt_ = std::max(at, now);
    }
    // Queued messages cannot be withdrawn: the Stop goes after them.
    template <class Emit> void sendStop(std::int64_t now, Emit&& emit) {
        send(0xFC, lastAt_ > now ? lastAt_ + kSeparationUs : 0, now, emit);
        started_ = rejoin_ = false;
    }

    std::optional<long long> lastTick_;
    std::optional<std::uint64_t> reference_;
    std::int64_t lastAt_ = 0, lastStart_ = 0;
    bool followLaunch_ = false;
    bool playing_ = false, wanted_ = false, pending_ = false, started_ = false, stopRequested_ = false, rejoin_ = false;
};
