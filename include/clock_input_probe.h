#pragma once
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>

// One ASIO producer. Readers only see timestamps, never audio. A reader must
// renew the lease every two seconds; no allocation or lock in the callback.
class ClockInputProbe {
public:
    void Renew(std::int64_t now) noexcept { until_.store(now + 2'000'000'000, std::memory_order_relaxed); }
    bool Active(std::int64_t now) const noexcept {
        const auto last = lastBuffer_.load(std::memory_order_relaxed);
        return last > 0 && last <= now && now - last < 500'000'000;
    }
    template<class Emit> void Read(std::int64_t now, Emit emit) const {
        for (const auto& cell : attacks_) {
            const auto time = cell.load(std::memory_order_relaxed);
            if (time > 0 && time <= now && now - time < 2'000'000'000) emit(time);
        }
    }

    void Process(const float* input, unsigned frames, double rate, std::int64_t callbackNs) noexcept {
        if (callbackNs >= until_.load(std::memory_order_relaxed) || !input || !(rate > 0)) return;
        // The block ending at this callback contains the preceding input frames.
        const auto last = lastBuffer_.exchange(callbackNs, std::memory_order_relaxed);
        if (!last || callbackNs - last > 500'000'000) { quiet_ = 0; armed_ = false; }
        const auto silence = static_cast<unsigned>(rate * .008);
        for (unsigned i = 0; i < frames; ++i) {
            const float level = std::abs(input[i]);
            if (level < .01f) {
                if (quiet_ < silence) ++quiet_;
                if (quiet_ >= silence) armed_ = true;
            } else {
                quiet_ = 0;
                if (armed_ && level >= .032f) {
                    armed_ = false;
                    const auto time = callbackNs - static_cast<std::int64_t>((frames - i) * 1e9 / rate);
                    if (time - lastAttack_ >= 40'000'000) {
                        attacks_[next_++ % attacks_.size()].store(time, std::memory_order_relaxed);
                        lastAttack_ = time;
                    }
                }
            }
        }
    }
private:
    std::atomic<std::int64_t> until_{0}, lastBuffer_{0};
    std::array<std::atomic<std::int64_t>, 64> attacks_{};
    std::int64_t lastAttack_ = 0;
    unsigned next_ = 0, quiet_ = 0;
    bool armed_ = false;
};
static_assert(std::atomic<std::int64_t>::is_always_lock_free);
