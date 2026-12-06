#pragma once

// Portable measurement core of vasio-bench. Nothing here depends on Windows or
// on the ASIO SDK, so the latency tracker and the statistics can be unit tested
// on any platform (tests/vasio_bench_stats_tests.cpp).

#include "cadence_stats.h"
#include "clock_regression.h"
#include "loopback_pattern.h"

#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <map>
#include <vector>

// Result of decoding one input block of the loopback pattern.
struct LoopbackBlockResult {
    bool latencyValid = false;
    std::int32_t latencyFrames = -1;
    std::uint32_t corrupted = 0;
    std::uint32_t missing = 0;
    std::uint32_t duplicated = 0;
    std::uint32_t preSync = 0;
};

// Tracks a self loopback: the same host writes a numbered sample stream to an
// output channel and reads it back from an input channel routed to it.
//
// The round-trip latency of a received sample is the number of frames the
// writer has produced since that sample was written: if the sample written at
// output frame f of this callback carries counter writeBase + f and input frame
// f decodes to counter c, then latency = writeBase + f - c. This is exact to
// the frame and independent of the driver's sample position.
class LoopbackLatencyTracker {
public:
    // Decodes `frames` received samples. `writeBase` is the counter of the first
    // sample this callback is about to write. Real-time safe: no allocation.
    LoopbackBlockResult process(const float* input, long frames,
        std::uint32_t writeBase) noexcept {
        LoopbackBlockResult result{};
        if (!input || frames <= 0) return result;
        for (long frame = 0; frame < frames; ++frame) {
            std::uint32_t counter = 0;
            if (!decodeLoopbackSample(input[frame], counter)) {
                if (synchronized_) {
                    ++result.corrupted;
                    expected_ = (expected_ + 1) & LoopbackPattern::kMask;
                } else {
                    ++result.preSync;
                }
                continue;
            }
            if (!result.latencyValid) {
                result.latencyValid = true;
                result.latencyFrames = static_cast<std::int32_t>(
                    (writeBase + static_cast<std::uint32_t>(frame) - counter) &
                    LoopbackPattern::kMask);
            }
            if (!synchronized_) {
                synchronized_ = true;
                expected_ = (counter + 1) & LoopbackPattern::kMask;
                continue;
            }
            if (counter == expected_) {
                expected_ = (expected_ + 1) & LoopbackPattern::kMask;
            } else if (counter == ((expected_ - 1) & LoopbackPattern::kMask)) {
                ++result.duplicated;
            } else {
                const auto forward = (counter - expected_) & LoopbackPattern::kMask;
                if (forward < (LoopbackPattern::kMask + 1) / 2) {
                    result.missing += forward;
                    expected_ = (counter + 1) & LoopbackPattern::kMask;
                } else {
                    ++result.corrupted;
                    expected_ = (expected_ + 1) & LoopbackPattern::kMask;
                }
            }
        }
        return result;
    }

    bool synchronized() const noexcept { return synchronized_; }

private:
    bool synchronized_ = false;
    std::uint32_t expected_ = 0;
};

// Writes `frames` pattern samples and returns the next counter.
inline std::uint32_t writeLoopbackBlock(float* output, long frames,
    std::uint32_t counter) noexcept {
    if (!output) return counter + static_cast<std::uint32_t>(frames > 0 ? frames : 0);
    for (long frame = 0; frame < frames; ++frame) output[frame] = loopbackSample(counter++);
    return counter;
}

// One audio callback as seen by the benchmark host.
struct BenchCallback {
    std::uint64_t entryQpc = 0;
    std::uint64_t exitQpc = 0;
    std::uint64_t samplePosition = 0;
    std::int32_t latencyFrames = -1;
    std::uint32_t corrupted = 0;
    std::uint32_t missing = 0;
    std::uint32_t duplicated = 0;
    bool positionValid = false;
};

struct Distribution {
    std::size_t count = 0;
    double min = 0;
    double mean = 0;
    double stddev = 0;
    double p50 = 0;
    double p95 = 0;
    double p99 = 0;
    double p999 = 0;
    double max = 0;
};

inline double percentileOfSorted(const std::vector<double>& sorted, double fraction) {
    if (sorted.empty()) return 0;
    const auto rank = static_cast<std::size_t>(std::ceil(fraction * static_cast<double>(sorted.size())));
    return sorted[(std::min)(sorted.size(), (std::max)(rank, std::size_t{1})) - 1];
}

inline Distribution summarizeDistribution(std::vector<double> values) {
    Distribution result{};
    result.count = values.size();
    if (values.empty()) return result;
    double sum = 0;
    for (const double value : values) sum += value;
    result.mean = sum / static_cast<double>(values.size());
    double squares = 0;
    for (const double value : values) squares += (value - result.mean) * (value - result.mean);
    result.stddev = values.size() > 1 ? std::sqrt(squares / static_cast<double>(values.size() - 1)) : 0;
    std::sort(values.begin(), values.end());
    result.min = values.front();
    result.max = values.back();
    result.p50 = percentileOfSorted(values, 0.50);
    result.p95 = percentileOfSorted(values, 0.95);
    result.p99 = percentileOfSorted(values, 0.99);
    result.p999 = percentileOfSorted(values, 0.999);
    return result;
}

struct BenchAnalysis {
    // Measurement window.
    std::size_t callbacks = 0;
    double durationSeconds = 0;
    double expectedPeriodMs = 0;
    double observedCallbackRateHz = 0;
    double expectedCallbackRateHz = 0;

    // Round-trip latency through the virtual route.
    bool latencyMeasured = false;
    std::size_t latencyBlocks = 0;
    Distribution latencyFrames{};
    std::uint64_t latencyChanges = 0;
    std::map<std::int32_t, std::uint64_t> latencyHistogram;

    // Signal integrity.
    std::uint64_t corruptedSamples = 0;
    std::uint64_t missingSamples = 0;
    std::uint64_t duplicatedSamples = 0;

    // Callback cadence.
    Distribution intervalMs{};
    Distribution jitterMs{};
    std::uint64_t lateCallbacks = 0;      // interval > 1.5 periods
    std::uint64_t stalledCallbacks = 0;   // interval > 2 periods (probable dropout)
    bool positionsAvailable = false;
    CadenceSummary cadence{};
    ClockRegression clock{};

    // Time spent inside the host callback (includes any synthetic load).
    Distribution callbackDurationUs{};
    double worstCallbackFractionOfPeriod = 0;
};

inline BenchAnalysis analyzeBench(const std::vector<BenchCallback>& records,
    double sampleRate, std::uint32_t bufferFrames, std::uint64_t qpcFrequency,
    double regressionBlockSeconds) {
    BenchAnalysis result{};
    result.callbacks = records.size();
    if (sampleRate <= 0 || bufferFrames == 0 || qpcFrequency == 0) return result;
    const double periodMs = static_cast<double>(bufferFrames) * 1000.0 / sampleRate;
    const double ticksToMs = 1000.0 / static_cast<double>(qpcFrequency);
    result.expectedPeriodMs = periodMs;
    result.expectedCallbackRateHz = sampleRate / static_cast<double>(bufferFrames);
    if (records.empty()) return result;

    if (records.back().entryQpc > records.front().entryQpc) {
        result.durationSeconds = static_cast<double>(records.back().entryQpc -
            records.front().entryQpc) / static_cast<double>(qpcFrequency);
        if (records.size() > 1)
            result.observedCallbackRateHz = static_cast<double>(records.size() - 1) /
                result.durationSeconds;
    }

    std::vector<double> latency, intervals, jitter, durations;
    latency.reserve(records.size());
    intervals.reserve(records.size());
    jitter.reserve(records.size());
    durations.reserve(records.size());
    bool allPositions = true;
    std::int32_t previousLatency = -1;
    for (std::size_t index = 0; index < records.size(); ++index) {
        const auto& record = records[index];
        result.corruptedSamples += record.corrupted;
        result.missingSamples += record.missing;
        result.duplicatedSamples += record.duplicated;
        allPositions = allPositions && record.positionValid;
        if (record.latencyFrames >= 0) {
            latency.push_back(static_cast<double>(record.latencyFrames));
            ++result.latencyHistogram[record.latencyFrames];
            if (previousLatency >= 0 && record.latencyFrames != previousLatency)
                ++result.latencyChanges;
            previousLatency = record.latencyFrames;
        }
        if (record.exitQpc >= record.entryQpc)
            durations.push_back(static_cast<double>(record.exitQpc - record.entryQpc) *
                ticksToMs * 1000.0);
        if (index > 0 && record.entryQpc > records[index - 1].entryQpc) {
            const double interval = static_cast<double>(record.entryQpc -
                records[index - 1].entryQpc) * ticksToMs;
            intervals.push_back(interval);
            jitter.push_back(std::abs(interval - periodMs));
            if (interval > 1.5 * periodMs) ++result.lateCallbacks;
            if (interval > 2.0 * periodMs) ++result.stalledCallbacks;
        }
    }
    result.latencyBlocks = latency.size();
    result.latencyMeasured = !latency.empty();
    result.latencyFrames = summarizeDistribution(std::move(latency));
    result.intervalMs = summarizeDistribution(std::move(intervals));
    result.jitterMs = summarizeDistribution(std::move(jitter));
    result.callbackDurationUs = summarizeDistribution(std::move(durations));
    result.worstCallbackFractionOfPeriod = result.callbackDurationUs.max / (periodMs * 1000.0);

    // Position-based checks need the driver's sample position on every block;
    // without it, the cadence summary still reports intervals and QPC timing.
    result.positionsAvailable = allPositions;
    std::vector<CadenceSample> samples;
    samples.reserve(records.size());
    for (std::size_t index = 0; index < records.size(); ++index)
        samples.push_back({records[index].entryQpc, allPositions ? records[index].samplePosition :
            static_cast<std::uint64_t>(index) * bufferFrames});
    result.cadence = summarizeCadence(samples, sampleRate, bufferFrames, qpcFrequency);
    if (allPositions)
        result.clock = estimateClockRegression(samples, sampleRate, bufferFrames,
            qpcFrequency, regressionBlockSeconds);
    return result;
}
