#pragma once
#include <algorithm>
#include <cstdint>

// Reference for the alpha.6 comparison and fallback without a device clock.
inline std::int64_t asioSyncBudget(std::int64_t frequency, unsigned frames, unsigned rate) noexcept {
    return (std::min)(frequency / 400, frequency * frames / (std::int64_t{2} * rate));
}

// Physical callback clock, in QPC ticks. The callback slot may replace its
// graph between blocks, so the reserve belongs to the device session.
struct AsioDeadlineHistory {
    using Tick = std::int64_t;
    Tick tailPeak = 0;
    void observe(Tick elapsed, Tick period) noexcept {
        if (period <= 0 || elapsed < 0) return;
        // A stall cannot suppress all subsequent blocks. Attack immediately,
        // then decay the peak by about 1/128 per completed block.
        const Tick decay = (tailPeak + 127) / 128;
        tailPeak = (std::max)(tailPeak - decay, (std::min)(elapsed, period * 3 / 4));
    }
    Tick allowance(Tick period, Tick frequency, Tick late) const noexcept {
        if (period <= 0 || frequency <= 0) return 0;
        const Tick reserve = (std::max)(period - period * 3 / 4, tailPeak + period / 8);
        // Inter-arrival jitter is not a hardware deadline. A batched driver
        // can alternate short/long intervals at a perfectly steady sample rate.
        // Debit jitter only from the extension over the old graph budget.
        // Actual time spent and the measured render reserve still take priority.
        const Tick available = (std::min)(period - reserve, frequency / 250);
        const Tick baseline = (std::min)(period / 2, frequency / 400);
        const Tick extra = (std::max)(Tick{0}, available - baseline);
        return available - (std::clamp)(late, Tick{0}, extra);
    }
};

// Scope follows the synchronous call through RealtimeCallbackSlot without
// changing the shared ASIO ABI or looking up device state on the audio thread.
struct AsioCallbackWindow {
    using Tick = AsioDeadlineHistory::Tick;
    static inline thread_local AsioCallbackWindow* current = nullptr;
    AsioCallbackWindow* const outer;
    const Tick start, previous, period, frequency;
    AsioDeadlineHistory& history;
    Tick decided = 0, mixed = 0, limit = 0;

    AsioCallbackWindow(Tick now, Tick prev, Tick length, Tick hz, AsioDeadlineHistory& h) noexcept
        : outer(current), start(now), previous(prev), period(length), frequency(hz), history(h) {
        current = this;
    }
    AsioCallbackWindow(const AsioCallbackWindow&) = delete;
    ~AsioCallbackWindow() { current = outer; }
    Tick deadline(Tick fallback) const noexcept {
        if (start <= 0 || period <= 0 || frequency <= 0) return fallback;
        const Tick late = previous > 0 && start >= previous ? start - previous - period : 0;
        return start + history.allowance(period, frequency, late);
    }
    void finish(Tick end) noexcept {
        if (decided >= start && decided > 0 && end >= decided) history.observe(end - decided, period);
    }
};
