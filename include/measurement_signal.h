#pragma once

#include <atomic>
#include <windows.h>

// Tells the reader that the audio callback produced new measurements. There is no timer on the
// reader's side: without audio, or without a subscriber, nothing wakes up.
struct MeasurementSignal {
    enum Kind : unsigned { Levels = 1, Correlation = 2 };
    std::atomic<unsigned> wanted{0};
    std::atomic<unsigned> ready{0};
    const HANDLE event = CreateEventW(nullptr, FALSE, FALSE, nullptr);

    MeasurementSignal() = default;
    MeasurementSignal(const MeasurementSignal&) = delete;
    MeasurementSignal& operator=(const MeasurementSignal&) = delete;
    ~MeasurementSignal() { if (event) CloseHandle(event); }

    // Audio thread.
    void Raise(unsigned kinds) noexcept {
        kinds &= wanted.load(std::memory_order_relaxed);
        if (!kinds) return;
        ready.fetch_or(kinds, std::memory_order_release);
        SetEvent(event);
    }
    unsigned Take() noexcept { return ready.exchange(0, std::memory_order_acquire); }
};
