// Portable tests of the vasio-bench measurement core and route planning.
#include "bench_stats.h"
#include "engine_plan.h"

#include <cstdio>
#include <cstdlib>
#include <deque>
#include <string>
#include <vector>

namespace {
int failures = 0;

void expect(bool condition, const char* message) {
    if (!condition) {
        std::fprintf(stderr, "FAIL: %s\n", message);
        ++failures;
    }
}

// Simulates a host whose output reaches its input `delay` frames later, with
// optional sample drops or repeats inserted in the transport.
struct LoopSimulation {
    long frames;
    std::deque<float> line;
    std::uint32_t writeCounter = 0;
    LoopbackLatencyTracker tracker;

    LoopSimulation(long blockFrames, std::size_t delay) : frames(blockFrames), line(delay, 0.0f) {}

    LoopbackBlockResult step(int dropAt = -1, int repeatAt = -1) {
        std::vector<float> input(static_cast<std::size_t>(frames));
        for (long frame = 0; frame < frames; ++frame) {
            input[static_cast<std::size_t>(frame)] = line.front();
            line.pop_front();
        }
        const auto result = tracker.process(input.data(), frames, writeCounter);
        std::vector<float> output(static_cast<std::size_t>(frames));
        writeCounter = writeLoopbackBlock(output.data(), frames, writeCounter);
        for (long frame = 0; frame < frames; ++frame) {
            if (frame == dropAt) continue;
            line.push_back(output[static_cast<std::size_t>(frame)]);
            if (frame == repeatAt) line.push_back(output[static_cast<std::size_t>(frame)]);
        }
        while (line.size() < static_cast<std::size_t>(frames)) line.push_back(0.0f);
        return result;
    }
};

void testExactLatency() {
    for (const std::size_t delay : {64u, 100u, 128u, 1000u}) {
        LoopSimulation loop(64, delay);
        std::int32_t last = -1;
        std::uint32_t errors = 0;
        for (int block = 0; block < 100; ++block) {
            const auto result = loop.step();
            errors += result.corrupted + result.missing + result.duplicated;
            if (result.latencyValid) last = result.latencyFrames;
        }
        expect(loop.tracker.synchronized(), "loop synchronizes");
        expect(errors == 0, "clean loop has no integrity error");
        expect(last == static_cast<std::int32_t>(delay), "latency equals the simulated delay");
    }
}

void testDropAndRepeat() {
    LoopSimulation loop(32, 64);
    for (int block = 0; block < 10; ++block) loop.step();
    loop.step(5, -1);
    std::uint32_t missing = 0, duplicated = 0;
    std::int32_t latencyAfterDrop = -1;
    for (int block = 0; block < 10; ++block) {
        const auto result = loop.step();
        missing += result.missing;
        if (result.latencyValid) latencyAfterDrop = result.latencyFrames;
    }
    expect(missing == 1, "one dropped sample is reported missing");
    expect(latencyAfterDrop == 63, "a dropped sample shortens latency by one frame");
    loop.step(-1, 7);
    std::int32_t latencyAfterRepeat = -1;
    for (int block = 0; block < 10; ++block) {
        const auto result = loop.step();
        duplicated += result.duplicated;
        if (result.latencyValid) latencyAfterRepeat = result.latencyFrames;
    }
    expect(duplicated == 1, "one repeated sample is reported duplicated");
    expect(latencyAfterRepeat == 64, "a repeated sample restores latency");
}

void testSilenceBeforeSync() {
    LoopbackLatencyTracker tracker;
    std::vector<float> silence(128, 0.0f);
    const auto result = tracker.process(silence.data(), 128, 0);
    expect(!result.latencyValid && result.preSync == 128 && result.corrupted == 0,
        "silence before synchronization is not an error");
}

void testDistribution() {
    const auto summary = summarizeDistribution({5, 1, 3, 2, 4});
    expect(summary.count == 5 && summary.min == 1 && summary.max == 5, "distribution bounds");
    expect(summary.mean == 3 && summary.p50 == 3, "distribution centre");
    expect(summarizeDistribution({}).count == 0, "empty distribution");
}

void testAnalysis() {
    constexpr std::uint64_t frequency = 10000000;
    constexpr double rate = 48000;
    constexpr std::uint32_t frames = 480;  // exactly 10 ms
    std::vector<BenchCallback> records;
    for (int index = 0; index < 1000; ++index) {
        BenchCallback record{};
        record.entryQpc = 1000 + static_cast<std::uint64_t>(index) * 100000;
        if (index == 500) record.entryQpc += 150000;  // one 25 ms gap, then shifted
        if (index > 500) record.entryQpc += 150000;
        record.exitQpc = record.entryQpc + 500;          // 50 us
        record.samplePosition = static_cast<std::uint64_t>(index) * frames;
        record.positionValid = true;
        record.latencyFrames = index < 900 ? 480 : 481;
        records.push_back(record);
    }
    const auto analysis = analyzeBench(records, rate, frames, frequency, 2.0);
    expect(analysis.latencyMeasured && analysis.latencyChanges == 1, "one latency change");
    expect(analysis.latencyHistogram.size() == 2, "two latency values");
    expect(analysis.latencyFrames.p50 == 480, "median latency");
    expect(analysis.stalledCallbacks == 1 && analysis.lateCallbacks == 1, "one stalled callback");
    expect(analysis.positionsAvailable && analysis.cadence.missingCallbacks == 0, "positions are continuous");
    expect(std::abs(analysis.expectedPeriodMs - 10.0) < 1e-9, "expected period");
    expect(std::abs(analysis.callbackDurationUs.max - 50.0) < 1e-6, "callback duration");
    expect(std::abs(analysis.worstCallbackFractionOfPeriod - 0.005) < 1e-9, "callback fraction");
}

nlohmann::json sampleState() {
    return nlohmann::json::parse(R"({
      "engine": {"physicalDriverId": "asio:Focusrite", "sampleRate": 48000, "bufferFrames": 128},
      "virtualDrivers": [{"id": "TimoxVasio", "clients": [{"pid": 7, "processName": "Reaper.exe"}]}],
      "configuredRoutes": [{"id": "r1", "sourceEndpointId": "virtual:TimoxVasio:app:Reaper.exe:output:1",
        "destinationEndpointId": "asio:Focusrite:output:1", "gainDb": 0, "mute": false}]
    })");
}

void testPlan() {
    const auto profiles = nlohmann::json::parse(R"({"profiles": [
        {"processName": "Reaper.exe", "inputChannels": 2, "outputChannels": 2}]})");
    auto plan = planLoopbackRoute(sampleState(), profiles, "vasio-bench.exe", 3, "bench-1");
    expect(plan.ok, "plan succeeds");
    expect(plan.temporaryConfiguration["routes"].size() == 2, "temporary route appended");
    expect(plan.originalConfiguration["routes"].size() == 1, "original routes preserved");
    expect(plan.route["sourceEndpointId"] == "virtual:TimoxVasio:app:vasio-bench.exe:output:3", "source endpoint");
    expect(plan.route["destinationEndpointId"] == "virtual:TimoxVasio:app:vasio-bench.exe:input:3", "destination endpoint");
    expect(!plan.temporaryConfiguration.contains("clockSource"), "clock source omitted to preserve it");
    expect(plan.profilesChanged && plan.temporaryProfiles.size() == 2, "profile added");
    expect(plan.originalProfiles.size() == 1, "original profiles preserved");

    const auto existing = nlohmann::json::parse(R"({"profiles": [
        {"processName": "VASIO-BENCH.EXE", "inputChannels": 8, "outputChannels": 8}]})");
    plan = planLoopbackRoute(sampleState(), existing, "vasio-bench.exe", 3, "bench-1");
    expect(plan.ok && !plan.profilesChanged, "sufficient profile left unchanged");

    auto busy = sampleState();
    busy["virtualDrivers"][0]["clients"].push_back({{"pid", 9}, {"processName", "vasio-bench.exe"}});
    expect(!planLoopbackRoute(busy, existing, "vasio-bench.exe", 1, "b").ok, "refuses when already attached");

    auto routed = sampleState();
    routed["configuredRoutes"].push_back({{"id", "x"},
        {"sourceEndpointId", "virtual:TimoxVasio:app:vasio-bench.exe:output:1"},
        {"destinationEndpointId", "asio:Focusrite:output:2"}, {"gainDb", 0}, {"mute", false}});
    expect(!planLoopbackRoute(routed, existing, "vasio-bench.exe", 1, "b").ok, "refuses a routed channel");

    auto stopped = sampleState();
    stopped["engine"]["sampleRate"] = nullptr;
    expect(!planLoopbackRoute(stopped, existing, "vasio-bench.exe", 1, "b").ok, "refuses without a format");

    auto software = sampleState();
    software["engine"]["physicalDriverId"] = nullptr;
    plan = planLoopbackRoute(software, existing, "vasio-bench.exe", 1, "b");
    expect(plan.ok && plan.temporaryConfiguration["physicalDriverId"].is_null(), "software clock preserved");
}

void testPerformanceLookup() {
    const auto state = nlohmann::json::parse(R"({
      "performanceMeasurements": {"enabled": true, "sampleEveryCallbacks": 16, "window": {
        "durationMs": 5000, "physical": {}, "clients": [
          {"processId": 4, "driverId": "TimoxVasio", "hostCallback": null, "ringWrite": null,
           "ringWait": null, "ringWaitDiscardedBlocks": 2}]}},
      "virtualDrivers": [{"clients": [{"pid": 4, "processName": "vasio-bench.exe"}]}]
    })");
    expect(findPerformanceClient(state, 4).value("ringWaitDiscardedBlocks", 0) == 2, "performance client found");
    expect(findPerformanceClient(state, 5).is_null(), "unknown performance client is null");
    expect(findVirtualClient(state, 4).value("processName", std::string()) == "vasio-bench.exe", "virtual client found");
}
} // namespace

int main() {
    testExactLatency();
    testDropAndRepeat();
    testSilenceBeforeSync();
    testDistribution();
    testAnalysis();
    testPlan();
    testPerformanceLookup();
    if (failures) {
        std::fprintf(stderr, "%d failure(s)\n", failures);
        return EXIT_FAILURE;
    }
    std::puts("vasio-bench stats tests passed");
    return EXIT_SUCCESS;
}
