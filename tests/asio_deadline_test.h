#pragma once
#include "asio_sync_budget.h"
#include "asio_tail.h"

// Deterministic QPC clock at 48 MHz: 1,000 ticks per frame at 48 kHz.
inline bool testAdaptiveDeadline() {
    constexpr long long hz = 48000000, p = 256000, start = 1000000;
    AsioTailMeter meter;
    meter.prepare(48000, 256);
    meter.record(1000, 500, 1400, 1200, 1210, 1220, 1250);
    meter.record(2000, 500, 2400, 2450, 2470, 2480, 2520);
    const auto stats = meter.consume(1000000000);
    if (stats.samples != 2 || stats.meanMix != 15 || stats.worstMix != 20 ||
        stats.meanOutput != 35 || stats.worstOutput != 40 || stats.meanTail != 60 ||
        stats.worstTail != 70 || stats.minSlack != -20 || stats.dropped) return false;
    meter.record(1000, 500, 1400, 1200, 1210, 1220, 1250);
    if (meter.consume(10000000).minSlack != 5000 || meter.consume(hz).samples) return false;
    meter.prepare(96000, 32);
    for (int i=0; i<15000; ++i) meter.record(1000, 500, 1400, 1200, 1210, 1220, 1250);
    const auto fast = meter.consume(hz);
    if (fast.samples != 15000 || fast.dropped) return false;
    meter.prepare(48000, 64);
    for (int i=0; i<8200; ++i) meter.record(1000, 500, 1400, 1200, 1210, 1220, 1250);
    const auto full = meter.consume(hz);
    if (full.samples != 8192 || full.dropped != 8) return false;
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
