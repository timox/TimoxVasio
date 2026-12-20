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
        history.allowance(p, hz, p) != 0) return false;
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
    history.observe(p*4,p);
    if (history.allowance(p,hz,0) != p/8) return false;
    for (int i=0;i<512;++i) history.observe(1000,p);
    return history.allowance(p,hz,0) == 192000;
}
