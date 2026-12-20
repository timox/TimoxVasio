#pragma once
#include <algorithm>
#include <cstdint>

// Absolute deadline from graph entry, never a new timeout after waking the DLL.
// Keep at least two thirds of the period for output processing and the host.
inline std::int64_t asioSyncBudget(std::int64_t frequency, unsigned frames, unsigned rate) noexcept {
    return (std::min)(frequency * 3 / 2000, frequency * frames / (3LL * rate));
}
