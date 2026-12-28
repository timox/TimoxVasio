// SPDX-License-Identifier: GPL-3.0
#pragma once
#include <pipewire/pipewire.h>
#include <cmath>
#include <optional>

namespace timox_link {
// PipeWire stream.h: graph delay uses graph ticks, buffered/queued use
// stream frames. Capture buffers already carry their own queue cycle time.
inline std::optional<int64_t> firstSampleNs(const pw_time& t, const pw_buffer& b,
                                           unsigned sampleRate, bool capture, bool pts) {
    if (pts) {
        const auto* header = static_cast<const spa_meta_header*>(
            spa_buffer_find_meta_data(b.buffer, SPA_META_Header, sizeof(spa_meta_header)));
        if (!header || header->pts <= 0 || (header->flags & SPA_META_HEADER_FLAG_CORRUPTED))
            return {};
        return header->pts;
    }
    if (!t.rate.denom || !t.rate.num || t.now <= 0 || (capture && !b.time)) return {};
    const double graph = double(t.delay) * t.rate.num / t.rate.denom;
    const double buffered = (double(t.buffered) + (capture ? 0. : double(t.queued))) / sampleRate;
    const int64_t delay = std::llround((graph + buffered) * 1e9);
    return capture ? int64_t(b.time) - delay : t.now + delay;
}
}
