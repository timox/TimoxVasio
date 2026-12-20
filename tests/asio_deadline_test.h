#pragma once
#include "asio_sync_budget.h"

// Deterministic QPC clock at 48 MHz: 1,000 ticks per frame at 48 kHz.
inline bool testAdaptiveDeadline() {
    constexpr long long hz = 48000000, p = 256000, start = 1000000;
    AsioDeadlineHistory history;
    if (history.allowance(p, hz, 0) != 192000 ||
        history.allowance(p / 2, hz, 0) != 96000 ||
        history.allowance(2*p, hz, 0) != 192000 ||
        history.allowance(p, hz, 48000) != 144000 ||
        history.allowance(p, hz, p) != 120000) return false;
    {
        AsioCallbackWindow w(start, start - p - 48000, p, hz, history);
        if (w.deadline(0) != start + 144000) return false;
        w.decided = start + 90000;
        w.finish(w.decided + 96000);
        if (history.allowance(p, hz, 0) != 128000) return false;
        AsioCallbackWindow fallback(0, 0, 0, hz, history);
        if (fallback.deadline(42) != 42) return false;
    }
    if (AsioCallbackWindow::current) return false;
    // Alternating 2.333/8.333 ms gaps, with no long-term drift. A 1.9 ms
    // response must fit both windows and a 3 ms one only the extended half.
    AsioDeadlineHistory jitter;
    auto previous = start;
    for (int i = 0; i < 256; ++i) {
        const auto now = previous + p + (i % 2 ? 144000 : -144000);
        AsioCallbackWindow w(now, previous, p, hz, jitter);
        const auto limit = w.deadline(0) - now;
        if (limit <= 91200 || (limit > 144000) != (i % 2 == 0)) return false;
        w.decided = now + 91200;
        w.finish(w.decided + 1000);
        previous = now;
    }
    history.observe(p*4,p);
    if (history.allowance(p,hz,0) != p/8) return false;
    for (int i=0;i<512;++i) history.observe(1000,p);
    return history.allowance(p,hz,0) == 192000;
}
