#pragma once

#include "audio_meter.h"

#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <unordered_map>
#include <utility>
#include <vector>

// Carries the routed blocks out of the audio callback. The callback only copies samples;
// MeterAnalyzer computes the levels on the thread that publishes them.
// One producer (the callback) and one consumer. A late consumer loses blocks, never audio.
class MeterTap final {
public:
    struct Port {
        std::string endpointId;
        std::function<void(AudioMeterSnapshot&)> readCounters; // Transport counters; may be empty.
    };

    // Allocates and touches the whole ring (one second of audio): never on the audio thread.
    MeterTap(std::vector<Port> ports, std::uint32_t sampleRate, std::uint32_t frames)
        : ports_(std::move(ports)), sampleRate_(sampleRate), frames_(frames),
          blocks_((std::max)(2u, sampleRate / (std::max)(1u, frames) + 1)),
          samples_(blocks_ * ports_.size() * frames_, 0.0f), present_(blocks_ * ports_.size(), 0) {}
    MeterTap(const MeterTap&) = delete;
    MeterTap& operator=(const MeterTap&) = delete;

    // Audio thread. samples(port) returns the port's block, or null when it carries none.
    template<class Samples>
    void Write(Samples&& samples) noexcept {
        const auto write = write_.load(std::memory_order_relaxed);
        if (write - read_.load(std::memory_order_acquire) == blocks_) {
            lostBlocks_.store(true, std::memory_order_release);
            return;
        }
        const auto block = static_cast<std::size_t>(write % blocks_) * ports_.size();
        for (std::size_t port = 0; port < ports_.size(); ++port) {
            const float* source = samples(port);
            present_[block + port] = source != nullptr;
            if (source) std::copy_n(source, frames_, samples_.data() + (block + port) * frames_);
        }
        write_.store(write + 1, std::memory_order_release);
    }

    // Reader thread. consume(port, samples or null, frames) for each port of each waiting block.
    template<class Consume>
    void Drain(Consume&& consume) {
        const auto write = write_.load(std::memory_order_acquire);
        for (auto read = read_.load(std::memory_order_relaxed); read != write; ++read) {
            const auto block = static_cast<std::size_t>(read % blocks_) * ports_.size();
            for (std::size_t port = 0; port < ports_.size(); ++port)
                consume(port, present_[block + port] ? samples_.data() + (block + port) * frames_ : nullptr, frames_);
            read_.store(read + 1, std::memory_order_release);
        }
    }

    // Reader thread, after Drain: true once when blocks were lost behind the drained ones.
    bool TakeLoss() noexcept { return lostBlocks_.exchange(false, std::memory_order_acq_rel); }

    const std::vector<Port>& Ports() const noexcept { return ports_; }
    std::uint32_t SampleRate() const noexcept { return sampleRate_; }
    std::uint64_t Capacity() const noexcept { return blocks_; }

private:
    static_assert(std::atomic<std::uint64_t>::is_always_lock_free, "The meter ring requires lock-free cursors");
    const std::vector<Port> ports_;
    const std::uint32_t sampleRate_;
    const std::uint32_t frames_;
    const std::uint64_t blocks_;
    std::vector<float> samples_;            // block, then port, then frame
    std::vector<unsigned char> present_;    // block, then port
    alignas(64) std::atomic<std::uint64_t> write_{0};
    alignas(64) std::atomic<std::uint64_t> read_{0};
    std::atomic<bool> lostBlocks_{false};
};

// Peak of the latest block and BS.1770 short-term loudness (3 s). Its state follows the endpoint,
// not the graph: a routing change does not restart the 3-second window. Never on the audio thread.
class MeterAnalyzer final {
public:
    // Taps in order of publication: the last one belongs to the running graph.
    std::vector<AudioMeterSnapshot> Read(const std::vector<std::shared_ptr<MeterTap>>& taps) {
        std::vector<AudioMeterSnapshot> result;
        if (taps.empty()) { Reset(); return result; }
        for (const auto& tap : taps) {
            if (tap->SampleRate() != sampleRate_) {
                Reset();
                sampleRate_ = tap->SampleRate();
                shelf_ = MakeHighShelf(sampleRate_);
                highPass_ = MakeHighPass(sampleRate_);
                bucketFrames_ = (std::max)(1u, sampleRate_ / 10u);
            }
            std::vector<State*> states;
            for (const auto& port : tap->Ports()) states.push_back(&states_[port.endpointId]);
            tap->Drain([&](std::size_t port, const float* samples, std::uint32_t frames) {
                if (samples) Process(*states[port], samples, frames);
                else *states[port] = {};
            });
            // A window with a hole is not three seconds of audio: measure again, keep the last peak.
            if (tap->TakeLoss())
                for (auto* state : states) { const float peak = state->peak; *state = {}; state->peak = peak; }
            // A port missing from this graph starts again if a later one brings it back.
            std::unordered_map<std::string, State> kept;
            for (const auto& port : tap->Ports()) kept[port.endpointId] = states_[port.endpointId];
            states_ = std::move(kept);
        }
        for (const auto& port : taps.back()->Ports()) {
            const auto& state = states_[port.endpointId];
            AudioMeterSnapshot meter;
            meter.endpointId = port.endpointId;
            meter.peakLinear = state.peak;
            meter.shortTermLufs = state.lufs;
            meter.shortTermLufsReady = state.ready;
            if (port.readCounters) port.readCounters(meter);
            result.push_back(std::move(meter));
        }
        return result;
    }
    void Reset() { states_.clear(); sampleRate_ = 0; }

private:
    struct State {
        double shelfZ1 = 0.0, shelfZ2 = 0.0;
        double highPassZ1 = 0.0, highPassZ2 = 0.0;
        double bucketEnergy = 0.0;
        std::array<double, 30> energyBuckets{};
        std::uint32_t bucketSamples = 0;
        std::uint32_t bucketCount = 0;
        std::uint32_t bucketWriteIndex = 0;
        float peak = 0.0f;
        float lufs = -120.0f;
        bool ready = false;
    };

    static double Biquad(double input, const std::array<double, 5>& coefficients, double& z1, double& z2) noexcept {
        const double output = coefficients[0] * input + z1;
        z1 = coefficients[1] * input - coefficients[3] * output + z2;
        z2 = coefficients[2] * input - coefficients[4] * output;
        return output;
    }
    void Process(State& state, const float* samples, std::uint32_t frames) noexcept {
        float peak = 0.0f;
        for (std::uint32_t frame = 0; frame < frames; ++frame) {
            const double sample = std::isfinite(samples[frame]) ? samples[frame] : 0.0;
            peak = (std::max)(peak, static_cast<float>(std::abs(sample)));
            const double weighted = Biquad(Biquad(sample, shelf_, state.shelfZ1, state.shelfZ2),
                highPass_, state.highPassZ1, state.highPassZ2);
            state.bucketEnergy += weighted * weighted;
            if (++state.bucketSamples >= bucketFrames_) CloseBucket(state);
        }
        constexpr double denormalFloor = 1.0e-30;
        for (double* z : {&state.shelfZ1, &state.shelfZ2, &state.highPassZ1, &state.highPassZ2})
            if (std::abs(*z) < denormalFloor) *z = 0.0;
        state.peak = (std::min)(peak, 1.0f);
    }
    static void CloseBucket(State& state) noexcept {
        const auto size = static_cast<std::uint32_t>(state.energyBuckets.size());
        state.energyBuckets[state.bucketWriteIndex] = state.bucketEnergy / state.bucketSamples;
        state.bucketWriteIndex = (state.bucketWriteIndex + 1) % size;
        state.bucketCount = (std::min)(state.bucketCount + 1, size);
        state.bucketEnergy = 0.0;
        state.bucketSamples = 0;
        if (state.bucketCount != size) return;
        double energy = 0.0;
        for (const double bucket : state.energyBuckets) energy += bucket;
        energy /= size;
        state.lufs = energy > 0.0 ? (std::max)(-120.0f, static_cast<float>(-0.691 + 10.0 * std::log10(energy))) : -120.0f;
        state.ready = true;
    }
    static std::array<double, 5> MakeHighShelf(double sampleRate) {
        constexpr double pi = 3.14159265358979323846;
        constexpr double frequency = 1681.974450955533;
        constexpr double gainDb = 3.999843853973347;
        constexpr double q = 0.7071752369554196;
        const double a = std::pow(10.0, gainDb / 40.0);
        const double w = 2.0 * pi * frequency / sampleRate;
        const double cosine = std::cos(w);
        const double alpha = std::sin(w) / (2.0 * q);
        const double sqrtA = std::sqrt(a);
        const double a0 = (a + 1.0) - (a - 1.0) * cosine + 2.0 * sqrtA * alpha;
        return {{
            a * ((a + 1.0) + (a - 1.0) * cosine + 2.0 * sqrtA * alpha) / a0,
            -2.0 * a * ((a - 1.0) + (a + 1.0) * cosine) / a0,
            a * ((a + 1.0) + (a - 1.0) * cosine - 2.0 * sqrtA * alpha) / a0,
            2.0 * ((a - 1.0) - (a + 1.0) * cosine) / a0,
            ((a + 1.0) - (a - 1.0) * cosine - 2.0 * sqrtA * alpha) / a0
        }};
    }
    static std::array<double, 5> MakeHighPass(double sampleRate) {
        constexpr double pi = 3.14159265358979323846;
        constexpr double frequency = 38.13547087602444;
        constexpr double q = 0.5003270373238773;
        const double w = 2.0 * pi * frequency / sampleRate;
        const double cosine = std::cos(w);
        const double alpha = std::sin(w) / (2.0 * q);
        const double a0 = 1.0 + alpha;
        return {{
            ((1.0 + cosine) * 0.5) / a0,
            (-(1.0 + cosine)) / a0,
            ((1.0 + cosine) * 0.5) / a0,
            (-2.0 * cosine) / a0,
            (1.0 - alpha) / a0
        }};
    }

    std::unordered_map<std::string, State> states_;
    std::uint32_t sampleRate_ = 0;
    std::uint32_t bucketFrames_ = 1;
    std::array<double, 5> shelf_{};
    std::array<double, 5> highPass_{};
};
