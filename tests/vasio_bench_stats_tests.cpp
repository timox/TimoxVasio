// Portable tests of the vasio-bench measurement core and route planning.
#include "bench_stats.h"
#include "engine_plan.h"
#include "bench_summary.h"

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
      "virtualDrivers": [{"id": "TimoxVasio", "clients": [{"pid": 7, "processName": "Reaper.exe",
        "inputChannels": [1, 2], "outputChannels": [1, 2]}]}],
      "configuredRoutes": [{"id": "r1", "sourceEndpointId": "virtual:TimoxVasio:7@1000:output:1",
        "destinationEndpointId": "asio:Focusrite:output:1", "gainDb": 0, "mute": false}]
    })");
}

// The state once the bench (pid 9) has opened ASIO with channel 3 in both directions.
nlohmann::json openedState() {
    auto state = sampleState();
    state["virtualDrivers"][0]["clients"].push_back({{"pid", 9}, {"processName", "vasio-bench.exe"},
        {"inputChannels", nlohmann::json::array({3})}, {"outputChannels", nlohmann::json::array({3})}});
    return state;
}

void testPlan() {
    // Before ASIO is opened: only the configuration to restore; no route, no profile.
    auto plan = planLoopbackConfiguration(sampleState());
    expect(plan.ok, "configuration plan succeeds");
    expect(plan.originalConfiguration["routes"].size() == 1, "original routes preserved");
    expect(plan.temporaryConfiguration == plan.originalConfiguration, "no route before ASIO is open");
    expect(!plan.temporaryConfiguration.contains("clockSource"), "clock source omitted to preserve it");

    // After ASIO is opened: the route uses the pid the engine reports for this process.
    expect(addLoopbackRoute(plan, openedState(), 9, 3, "bench-1"), "route planned once ASIO is open");
    expect(plan.temporaryConfiguration["routes"].size() == 2, "temporary route appended");
    expect(plan.originalConfiguration["routes"].size() == 1, "original routes still preserved");
    expect(plan.route["sourceEndpointId"] == "virtual:TimoxVasio:9:output:3", "source endpoint by pid");
    expect(plan.route["destinationEndpointId"] == "virtual:TimoxVasio:9:input:3", "destination endpoint by pid");
    expect(plan.route.dump().find("app:") == std::string::npos, "never an executable-name endpoint");

    auto notOpen = planLoopbackConfiguration(sampleState());
    expect(!addLoopbackRoute(notOpen, sampleState(), 9, 3, "b"), "refuses before the process is attached");
    auto otherChannel = planLoopbackConfiguration(sampleState());
    expect(!addLoopbackRoute(otherChannel, openedState(), 9, 4, "b"), "refuses a channel the process has not opened");
    auto sameId = planLoopbackConfiguration(sampleState());
    expect(!addLoopbackRoute(sameId, openedState(), 9, 3, "r1"), "refuses an existing route id");

    auto stopped = sampleState();
    stopped["engine"]["sampleRate"] = nullptr;
    expect(!planLoopbackConfiguration(stopped).ok, "refuses without a format");

    auto software = sampleState();
    software["engine"]["physicalDriverId"] = nullptr;
    plan = planLoopbackConfiguration(software);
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

void testFormats() {
    auto state = nlohmann::json::parse(R"({"engine": {"sampleRate": 48000, "bufferFrames": 128,
      "clockCapabilities": {"sampleRates": [44100, 48000, 96000, 192000],
        "bufferSizes": {"minimumFrames": 32, "maximumFrames": 1024, "preferredFrames": 128, "granularity": -1}}}})");
    auto plan = planFormats(state, "", "");
    expect(plan.ok && plan.formats.size() == 1 && plan.formats[0].bufferFrames == 128, "current format by default");
    plan = planFormats(state, "auto", "auto");
    expect(plan.ok && plan.formats.size() == 3 * 6, "auto sweep: 3 rates x 6 power-of-two buffers");
    expect(plan.formats.front().sampleRate == 44100 && plan.formats.front().bufferFrames == 32, "sweep order");
    plan = planFormats(state, "48000", "64,128,64");
    expect(plan.ok && plan.formats.size() == 2, "explicit list without duplicates");
    expect(!planFormats(state, "48k", "").ok, "invalid rate list rejected");
    expect(!planFormats(state, "", "0").ok, "zero buffer rejected");
    expect(!planFormats(state, "", "64,").ok, "trailing comma rejected");
    expect(automaticBufferSizes(nlohmann::json::parse(R"({"minimumFrames": 48, "maximumFrames": 480,
        "preferredFrames": 96, "granularity": 48})")) == std::vector<std::uint32_t>{96},
        "no power of two fits the granularity: preferred size");
    expect(automaticBufferSizes(nlohmann::json::parse(R"({"minimumFrames": 256, "maximumFrames": 256,
        "preferredFrames": 256, "granularity": 0})")) == std::vector<std::uint32_t>{256}, "fixed buffer");
    expect(automaticBufferSizes(nlohmann::json::parse(R"({"minimumFrames": 16, "maximumFrames": 4096,
        "preferredFrames": 256, "granularity": -1, "suggestedFrames": [64, 256]})")) ==
        std::vector<std::uint32_t>({64, 256}), "suggested sizes win");
    const auto configuration = configurationWithFormat(nlohmann::json{{"routes", nlohmann::json::array()},
        {"sampleRate", 48000}, {"bufferFrames", 128}}, {96000, 64});
    expect(configuration["sampleRate"] == 96000 && configuration["bufferFrames"] == 64, "format applied to configuration");
    state["engine"]["clockCapabilities"] = nullptr;
    expect(!planFormats(state, "", "auto").ok, "auto needs declared capabilities");
}

void testAudioSetup() {
    auto state = sampleState();
    state["engine"]["version"] = "1.3.2";
    state["engine"]["clockSource"] = {{"kind", "asio"}};
    state["physicalDrivers"] = nlohmann::json::parse(R"([{"id": "asio:Focusrite", "name": "Focusrite USB ASIO",
      "inputEndpoints": [{}, {}], "outputEndpoints": [{}, {}, {}, {}], "sampleRates": [48000],
      "bufferSizes": null, "capabilitiesKnown": true}])");
    const auto setup = describeAudioSetup(state, 99);
    expect(setup["physicalInterface"]["name"] == "Focusrite USB ASIO", "interface name recorded");
    expect(setup["physicalInterface"]["outputChannels"] == 4, "interface channels recorded");
    expect(setup["clockSource"] == "asio" && setup["engineVersion"] == "1.3.2", "clock and engine recorded");
    expect(setup["otherAsioClients"] == 1, "other clients counted");
}

void testSummary() {
    const auto report = nlohmann::json::parse(R"({"tool": "vasio-bench", "label": "PC A, Focusrite",
      "startedAt": "2026-12-05T10:00:00+0100",
      "system": {"manufacturer": "LENOVO", "model": "T14", "cpu": "AMD Ryzen 7", "logicalProcessors": 16,
        "os": {"productName": "Windows 11 Pro", "displayVersion": "24H2", "build": 26100},
        "power": {"plan": "Performances élevées", "onBattery": false}},
      "audioSetup": {"engineVersion": "1.3.2", "clockSource": "asio", "physicalInterface": {"name": "Focusrite"}},
      "runs": [
        {"format": {"sampleRate": 48000, "bufferFrames": 128, "bufferMs": 2.6667}, "driver": {"version": 127},
         "latency": {"reported": {"roundTripFrames": 256}, "roundTripFrames": {"p50": 128, "min": 128, "max": 128},
           "roundTripMs": {"p50": 2.6667}, "compensationErrorFrames": -128, "changes": 0},
         "cadence": {"durationSeconds": 20.0, "jitterMs": {"p99": 0.05, "max": 0.2}, "lateCallbacks": 0,
           "stalledCallbacks": 0, "missingCallbacks": 0, "clock": {"driftPpm": 3.2}},
         "integrity": {"missingSamples": 0, "duplicatedSamples": 1, "corruptedSamples": 0},
         "hostCallback": {"loadPercent": 0, "worstFractionOfPeriod": 0.02},
         "engine": {"performancePhysical": {"routing": {"worstNs": 12000}}, "bufferHealth": {"state": "healthy"}},
         "verdict": "fail"},
        {"requestedFormat": {"sampleRate": 96000, "bufferFrames": 32}, "verdict": "skipped", "error": "x"}]})");
    const auto table = bench_summary::rows(report, "a.json");
    expect(table.size() == 2, "one row per run");
    const auto column = [&](std::size_t row, const char* name) { return table[row][bench_summary::columnIndex(name)]; };
    expect(table[0].size() == bench_summary::columns().size(), "row width matches header");
    expect(column(0, "machine") == "LENOVO T14", "machine column");
    expect(column(0, "os") == "Windows 11 Pro 24H2 (build 26100)", "os column");
    expect(column(0, "interface") == "Focusrite", "interface column");
    expect(column(0, "rtl_frames") == "128" && column(0, "compensation_error_frames") == "-128", "latency columns");
    expect(column(0, "compensation_error_ms") == "-2.667", "compensation error in ms");
    expect(column(0, "sample_errors") == "1", "integrity sum");
    expect(column(0, "callback_max_pct") == "2.0", "callback percentage");
    expect(column(0, "engine_routing_worst_us") == "12.0", "engine routing in us");
    expect(column(1, "sample_rate") == "96000" && column(1, "verdict") == "skipped", "skipped run keeps requested format");
    const auto csv = bench_summary::toCsv(table, ',');
    expect(csv.rfind("file,label,", 0) == 0, "csv header");
    expect(csv.find("\"PC A, Focusrite\"") != std::string::npos, "csv quotes separators");
    expect(bench_summary::toCsv(table, ';').find("PC A, Focusrite;") != std::string::npos, "semicolon csv");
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
    testFormats();
    testAudioSetup();
    testSummary();
    if (failures) {
        std::fprintf(stderr, "%d failure(s)\n", failures);
        return EXIT_FAILURE;
    }
    std::puts("vasio-bench stats tests passed");
    return EXIT_SUCCESS;
}
