#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

// The driver's ASIOTimeStamp systemTime, in nanoseconds, in the order the host
// read it. A host may convert it to its own clock by remembering the first value
// and adding later differences; a value smaller than the previous one then
// reads as a wrap of the system timer and throws every later timestamp far into
// the future. cpal 0.18.2 did exactly that with Focusrite USB ASIO, whose
// systemTime steps back several times a second (RustAudio/cpal#1396).
// TimoxVasio derives systemTime from QueryPerformanceCounter and must never
// step back; a physical driver that does is worth knowing about.
struct SystemTimeSummary {
    std::size_t samples = 0;
    // Value smaller than the previous one.
    std::uint64_t backwardSteps = 0;
    std::uint64_t maxBackwardNs = 0;
    // Value equal to the previous one: a coarse clock (timeGetTime has a
    // millisecond resolution) at a short buffer. Reported, not a fault.
    std::uint64_t repeatedSteps = 0;
};

inline SystemTimeSummary summarizeSystemTime(const std::vector<std::uint64_t>& nanoseconds) {
    SystemTimeSummary result{};
    result.samples = nanoseconds.size();
    for (std::size_t index = 1; index < nanoseconds.size(); ++index) {
        const auto previous = nanoseconds[index - 1];
        const auto current = nanoseconds[index];
        if (current < previous) {
            ++result.backwardSteps;
            if (previous - current > result.maxBackwardNs) result.maxBackwardNs = previous - current;
        } else if (current == previous) {
            ++result.repeatedSteps;
        }
    }
    return result;
}
