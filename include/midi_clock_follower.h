#pragma once

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <mutex>
#include <optional>

// Numbers the MIDI Clock ticks received since Start or Continue and fits their
// arrival times. The generator places its tick n on the source's tick n, so a
// tempo change or a lost tick cannot leave a lasting phase offset.
// Times are reference clock seconds. Receive() runs on the MIDI input thread,
// Current() on the clock thread.
class MidiClockFollower {
public:
    static constexpr std::size_t kHistory = 48;     // two beats
    static constexpr std::size_t kPredictAfter = 8; // before that, follow arrivals
    static constexpr double kTimeoutSeconds = 1.0;

    struct State {
        std::uint64_t epoch = 0;                    // changes when numbering restarts
        std::optional<std::uint64_t> generation;    // reference clock session of the times
        std::int64_t last = -1;                     // number of the latest source tick
        bool predictive = false;
        double period = 0;                          // 0 until two ticks arrived
        double origin = 0;                          // fitted time of tick `last`
        std::int64_t halfTimeFirst = 0;             // first tick to keep when sending one out of two
        double TimeOf(double tick) const noexcept {
            return origin + (tick - static_cast<double>(last)) * period;
        }
    };

    void Reset() noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        Restart();
        position_ = wait_ = 0;
        playing_ = false;
    }

    // Transport received from the source. The position only matters at half
    // tempo: the ticks kept must stay the even ones, counted from the song start.
    void Start() noexcept { Play(true); }
    void Continue() noexcept { Play(false); }
    void Stop() noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        if (playing_) position_ += state_.last + 1;
        playing_ = false;
        Restart();
    }
    // Song Position in units of six ticks. Half of an odd position is not a
    // whole unit: the receiver is sent the next one and waits for the source.
    void Locate(int units) noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        position_ = 0;
        wait_ = units % 2 ? 6 : 0;
    }

    void Receive(double time, std::optional<std::uint64_t> generation) noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        const double gap = count_ ? time - At(count_ - 1).time : 0;
        if (count_ && (generation != state_.generation || gap < 0 || gap > kTimeoutSeconds)) {
            position_ += state_.last + 1;
            Restart();
            state_.halfTimeFirst = position_ & 1;
        }
        state_.generation = generation;

        std::int64_t step = 1;
        if (state_.predictive || inferred_) {
            const double periods = gap / state_.period;
            if (inferred_ && periods >= 1.5) {
                // Two long intervals in a row: the tempo dropped, nothing was lost.
                state_.last -= inferred_;
                const auto newest = At(count_ - 1);
                count_ = 0;
                Append(newest.tick - inferred_, newest.time);
                inferred_ = 0;
            } else if (inferred_ && periods < 0.5) {
                step = 0;  // a tick counted as lost was only late
                --inferred_;
            } else {
                inferred_ = periods >= 1.5 ? std::llround(periods) - 1 : 0;
                step += inferred_;
            }
        }
        if (step == 0) return;

        if (state_.predictive) {
            // Three ticks in a row on the same side of the prediction: new tempo.
            const double error = time - state_.TimeOf(static_cast<double>(state_.last + step));
            const int side = std::fabs(error) <= state_.period / 4 ? 0 : error > 0 ? 1 : -1;
            deviations_ = side && side == side_ ? deviations_ + 1 : side ? 1 : 0;
            side_ = side;
        }
        state_.last += step;
        Append(state_.last, time);
        if (deviations_ >= 3) {
            count_ = 3;
            deviations_ = side_ = 0;
        }
        Fit();
    }

    State Current() const noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        return state_;
    }

private:
    void Play(bool fromStart) noexcept {
        std::lock_guard<std::mutex> lock(mutex_);
        if (fromStart) position_ = wait_ = 0;
        else if (playing_) position_ += state_.last + 1;
        playing_ = true;
        Restart();
        state_.halfTimeFirst = (position_ & 1) + wait_;
        wait_ = 0;
    }

    struct Point { std::int64_t tick; double time; };

    // Oldest retained point first.
    const Point& At(std::size_t index) const noexcept {
        return points_[(next_ + kHistory - count_ + index) % kHistory];
    }
    void Append(std::int64_t tick, double time) noexcept {
        points_[next_] = {tick, time};
        next_ = (next_ + 1) % kHistory;
        count_ = std::min(count_ + 1, kHistory);
    }
    void Restart() noexcept {
        const auto epoch = state_.epoch + 1;
        state_ = {};
        state_.epoch = epoch;
        count_ = next_ = 0;
        inferred_ = 0;
        deviations_ = side_ = 0;
    }
    void Fit() noexcept {
        const auto newest = At(count_ - 1);
        state_.origin = newest.time;
        state_.predictive = false;
        if (count_ < 2) return;
        const double n = static_cast<double>(count_);
        double mx = 0, my = 0;
        for (std::size_t i = 0; i < count_; ++i) {
            mx += static_cast<double>(At(i).tick - newest.tick) / n;
            my += (At(i).time - newest.time) / n;
        }
        double sxx = 0, sxy = 0;
        for (std::size_t i = 0; i < count_; ++i) {
            const double x = static_cast<double>(At(i).tick - newest.tick) - mx;
            sxx += x * x;
            sxy += x * (At(i).time - newest.time - my);
        }
        const double slope = sxy / sxx;
        if (!(slope > 0)) return;
        state_.period = slope;
        state_.origin = newest.time + my - slope * mx;
        state_.predictive = count_ >= kPredictAfter;
    }

    mutable std::mutex mutex_;
    State state_;
    std::array<Point, kHistory> points_{};
    std::size_t count_ = 0, next_ = 0;
    std::int64_t position_ = 0;  // ticks since the song start or the last Song Position
    std::int64_t wait_ = 0;
    bool playing_ = false;
    std::int64_t inferred_ = 0;  // ticks counted as lost at the latest long interval
    int deviations_ = 0, side_ = 0;
};
