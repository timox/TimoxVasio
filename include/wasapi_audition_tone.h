#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

// Two 300 ms notes, 100 ms apart. Fade each edge over 20 ms.
// Use front L/R (or mono) only. Leave surround and LFE channels silent.
namespace WasapiAudition {
inline std::uint32_t Frames(std::uint32_t rate) { return rate * 7 / 10; }

inline void Fill(float* samples, std::uint32_t first, std::uint32_t frames,
                 std::uint32_t rate, std::uint16_t channels) {
    constexpr double tau = 6.283185307179586;
    constexpr double peak = 0.0316227766; // -30 dBFS
    const auto duration = rate * 3 / 10;
    const auto second = rate * 4 / 10;
    for (std::uint32_t i = 0; i < frames; ++i, samples += channels) {
        const auto frame = first + i;
        const auto local = frame < second ? frame : frame - second;
        float value = 0;
        if (local < duration) {
            const auto edge = (std::min)(local, duration - 1 - local);
            const auto gain = (std::min)(1.0, edge * 50.0 / rate);
            const double frequency = frame < second ? 440.0 : 660.0;
            value = static_cast<float>(peak * gain * std::sin(tau * frequency * local / rate));
        }
        samples[0] = value;
        if (channels > 1) samples[1] = value;
        if (channels > 2) std::fill(samples + 2, samples + channels, 0.0f);
    }
}
}
