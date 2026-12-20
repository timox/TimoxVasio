#pragma once
#include <algorithm>
#include <vector>
#include <atomic>
#include <cstdint>

// Durations in ns. Only the controller performs aggregation and conversion.
struct AsioTailStats {
    std::uint64_t samples = 0, dropped = 0;
    std::uint64_t meanMix = 0, worstMix = 0, meanOutput = 0, worstOutput = 0;
    std::uint64_t meanTail = 0, worstTail = 0;
    std::int64_t minSlack = 0;
};

// One physical callback writer, one controller reader. A full ring discards
// measurements only. No audio data or synchronization of audio travels here.
class AsioTailMeter {
    using Tick = std::int64_t;
    struct Sample { Tick mix, output, tail, slack; };
    unsigned capacity = 0;
    std::vector<Sample> slots;
    alignas(64) std::atomic<unsigned> head{0}, dropped{0};
    alignas(64) std::atomic<unsigned> read{0};
    static_assert(std::atomic<unsigned>::is_always_lock_free);
public:
    // Called with playback stopped. Allow eight seconds for a five-second window.
    // Bound the allocation even for malformed device reports.
    void prepare(double rate, unsigned frames) {
        capacity = 1024;
        while (capacity < 524288 && frames && capacity * double(frames) < 8 * rate)
            capacity *= 2;
        slots.resize(capacity);
        head.store(0, std::memory_order_relaxed);
        read.store(0, std::memory_order_relaxed);
        dropped.store(0, std::memory_order_relaxed);
    }
    void record(Tick start, Tick period, Tick deadline, Tick decision,
                Tick mixed, Tick outputStart, Tick end) noexcept {
        if (!decision) return; // asynchronous
        const auto i = head.load(std::memory_order_relaxed);
        if (i - read.load(std::memory_order_acquire) >= capacity ||
            period <= 0 || deadline < start || decision < start || mixed < decision ||
            outputStart < mixed || end < outputStart) {
            dropped.fetch_add(1, std::memory_order_relaxed);
            return;
        }
        // Model a full wait even when clients finished early. Retain any actual overshoot.
        slots[i & (capacity - 1)] = {mixed - decision, end - outputStart, end - decision,
            period - ((std::max)(deadline, decision) - start) - (end - decision)};
        head.store(i + 1, std::memory_order_release);
    }
    AsioTailStats consume(std::uint64_t hz) noexcept {
        AsioTailStats s;
        auto i = read.load(std::memory_order_relaxed);
        const auto stop = head.load(std::memory_order_acquire);
        s.dropped = dropped.exchange(0, std::memory_order_relaxed);
        if (!hz) {
            s.dropped += stop - i;
            read.store(stop, std::memory_order_release);
            return s;
        }
        auto ns = [hz](Tick t) { return static_cast<Tick>(t * 1.0e9L / hz); };
        for (; i != stop; ++i) {
            const auto& v = slots[i & (capacity - 1)];
            const auto mix = static_cast<std::uint64_t>(ns(v.mix));
            const auto output = static_cast<std::uint64_t>(ns(v.output));
            const auto tail = static_cast<std::uint64_t>(ns(v.tail));
            s.meanMix += mix;
            s.meanOutput += output;
            s.meanTail += tail;
            s.worstMix = (std::max)(s.worstMix, mix);
            s.worstOutput = (std::max)(s.worstOutput, output);
            s.worstTail = (std::max)(s.worstTail, tail);
            if (!s.samples || ns(v.slack) < s.minSlack) s.minSlack = ns(v.slack);
            ++s.samples;
        }
        read.store(stop, std::memory_order_release);
        if (s.samples) {
            s.meanMix /= s.samples;
            s.meanOutput /= s.samples;
            s.meanTail /= s.samples;
        }
        return s;
    }
};
