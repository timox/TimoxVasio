// SPDX-License-Identifier: GPL-3.0
#pragma once
#include "audio_timebase.h"
#include <chrono>

namespace timox_link {
// The SDK client has its own consumer of the engine's per-block anchors.
// Never drain the engine's analysis queue or use the worker wake-up time.
struct BlockClock {
    using Time = std::chrono::microseconds;
    AudioTimebase reference;
    AudioBlockTime previous{};
    Time capture{}, playback{};

    const char* advance(const AudioBlockTime& block, unsigned rate, unsigned ahead) noexcept {
        if (!block.generation || block.hostNs <= 0 || block.source == AudioTimebaseSource::None)
            return "missing engine clock anchor";
        if (!previous.generation) reference.Begin(rate, block.source);
        else if (block.generation != previous.generation || block.source != previous.source)
            return "engine reference clock changed";
        else if (block.position + block.offsetFrames <= previous.position + previous.offsetFrames ||
                 block.position < previous.position || block.hostNs < previous.hostNs)
            return "non-increasing engine sample position or host time";

        // Several complete WASAPI quanta can share one position observation.
        if (block.hostNs != previous.hostNs) reference.Publish(block.position, block.hostNs);
        const auto mapping = reference.Update();
        if (!mapping.referenceRunning) return "engine clock unavailable";
        // MSVC steady_clock and Ableton's Windows clock both use QPC.
        const auto timeAt = [&](double position) {
            return std::chrono::round<Time>(std::chrono::nanoseconds(mapping.HostNs(position / rate)));
        };
        const double first = double(block.position) + block.offsetFrames;
        capture = timeAt(first);
        playback = timeAt(first + ahead);
        previous = block;
        return nullptr;
    }
};
}
