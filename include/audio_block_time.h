#pragma once
#include <cstdint>

enum class AudioTimebaseSource : std::uint8_t { None = 0, Asio = 1, Software = 2, Wasapi = 3 };

// One reference clock observation and the distance from that observation to
// the first graph sample. hostNs is Windows QPC expressed in nanoseconds.
struct AudioBlockTime {
    std::uint64_t position;
    std::int64_t hostNs;
    std::uint64_t generation;
    std::uint32_t offsetFrames;
    AudioTimebaseSource source;
};
