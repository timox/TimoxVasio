#include "meter_tap.h"

#include <cstdio>
#include <cstdlib>
#include <new>
#include <thread>

namespace {
thread_local bool trackAllocations = false;
thread_local std::size_t allocations = 0;
int failures = 0;
constexpr std::uint32_t kRate = 48000, kFrames = 256;
constexpr double kPi = 3.14159265358979323846;

void Check(bool condition, const char* description) {
    if (!condition) { std::fprintf(stderr, "FAIL: %s\n", description); ++failures; }
}
bool Near(double left, double right, double tolerance) { return std::abs(left - right) <= tolerance; }

std::shared_ptr<MeterTap> Tap(std::vector<std::string> ids, std::uint32_t rate = kRate) {
    std::vector<MeterTap::Port> ports;
    for (auto& id : ids) ports.push_back({std::move(id), {}});
    return std::make_shared<MeterTap>(std::move(ports), rate, kFrames);
}
// A continuous 1 kHz sine with a peak of 0.1 (-20 dBFS), on every port.
struct Sine {
    std::uint64_t frame = 0;
    std::vector<float> block = std::vector<float>(kFrames);
    void Write(MeterTap& tap) {
        for (auto& sample : block)
            sample = static_cast<float>(0.1 * std::sin(2.0 * kPi * 1000.0 * static_cast<double>(frame++) / kRate));
        tap.Write([&](std::size_t) { return block.data(); });
    }
};
const AudioMeterSnapshot& Find(const std::vector<AudioMeterSnapshot>& meters, const std::string& id) {
    for (const auto& meter : meters) if (meter.endpointId == id) return meter;
    std::fprintf(stderr, "FAIL: no meter for %s\n", id.c_str());
    std::exit(1);
}
}

void* operator new(std::size_t size) {
    if (trackAllocations) ++allocations;
    if (void* memory = std::malloc(size ? size : 1)) return memory;
    throw std::bad_alloc();
}
void operator delete(void* memory) noexcept { std::free(memory); }
void operator delete(void* memory, std::size_t) noexcept { std::free(memory); }

static void LoudnessAndRoutingChange() {
    MeterAnalyzer analyzer;
    Sine sine;
    auto first = Tap({"a", "b"});
    const auto blocks = [](double seconds) { return static_cast<int>(seconds * kRate / kFrames); };
    for (int half = 0; half < 5; ++half) {
        for (int block = 0; block < blocks(0.5); ++block) sine.Write(*first);
        const auto meters = analyzer.Read({first});
        Check(meters.size() == 2 && !Find(meters, "a").shortTermLufsReady, "loudness published before 3 s");
        Check(Near(Find(meters, "a").peakLinear, 0.1, 0.0005), "peak of the latest block");
    }
    // The graph changes after 2.5 s: "a" stays, "b" leaves, "c" arrives.
    for (int block = 0; block < blocks(0.25); ++block) sine.Write(*first);
    auto second = Tap({"c", "a"});
    for (int block = 0; block < blocks(0.4); ++block) sine.Write(*second);
    const auto meters = analyzer.Read({first, second});
    Check(meters.size() == 2 && meters[0].endpointId == "c" && meters[1].endpointId == "a", "meters of the running graph only");
    Check(Find(meters, "a").shortTermLufsReady && !Find(meters, "c").shortTermLufsReady,
        "a routing change restarted the loudness window of a kept endpoint");
    // BS.1770 expects -23.01 LUFS. The K filter inherited from the callback reads -23.26 at 1 kHz:
    // this test locks the value published so far.
    Check(Near(Find(meters, "a").shortTermLufs, -23.26, 0.02), "loudness differs from the value the callback computed");
}

static void AbsentPortAndCounters() {
    MeterAnalyzer analyzer;
    std::vector<MeterTap::Port> ports{{"client", [](AudioMeterSnapshot& meter) { meter.underruns = 3; meter.overruns = 4; }}};
    auto tap = std::make_shared<MeterTap>(std::move(ports), kRate, kFrames);
    Sine sine;
    for (int block = 0; block < 100; ++block) sine.Write(*tap);
    auto meter = analyzer.Read({tap}).front();
    Check(meter.peakLinear > 0 && meter.underruns == 3 && meter.overruns == 4, "transport counters");
    tap->Write([](std::size_t) -> const float* { return nullptr; });
    Check(analyzer.Read({tap}).front().peakLinear == 0, "a port without samples keeps its last level");
    Check(analyzer.Read({}).empty(), "meters without a graph");
}

static void SubscriberReturns() {
    MeterAnalyzer analyzer;
    Sine sine;
    auto before = Tap({"a"});
    for (std::uint32_t block = 0; block < 4 * kRate / kFrames; ++block) {
        sine.Write(*before);
        analyzer.Read({before});
    }
    Check(analyzer.Read({before}).front().shortTermLufsReady, "three seconds of audio give a loudness");
    analyzer.Reset(); // What the controller does once the last subscriber has left.
    auto after = Tap({"a"});
    sine.Write(*after);
    Check(!analyzer.Read({after}).front().shortTermLufsReady, "a returning subscriber sees the loudness of old audio");
}

static void LostBlocksRestartTheWindow() {
    MeterAnalyzer analyzer;
    Sine sine;
    auto tap = Tap({"a"});
    for (std::uint32_t block = 0; block < 4 * kRate / kFrames; ++block) {
        sine.Write(*tap);
        analyzer.Read({tap});
    }
    Check(analyzer.Read({tap}).front().shortTermLufsReady, "a steady tone has a loudness");
    for (std::uint64_t block = 0; block <= tap->Capacity(); ++block) sine.Write(*tap);
    const auto late = analyzer.Read({tap}).front();
    Check(!late.shortTermLufsReady && late.peakLinear > 0, "a window with lost blocks is still published");
    for (std::uint32_t block = 0; block < 4 * kRate / kFrames; ++block) {
        sine.Write(*tap);
        analyzer.Read({tap});
    }
    Check(analyzer.Read({tap}).front().shortTermLufsReady, "the loudness comes back after three seconds");
}

static void ReconnectedPortStartsAgain() {
    MeterAnalyzer analyzer;
    Sine sine;
    auto connected = Tap({"a", "b"});
    for (std::uint32_t block = 0; block < 4 * kRate / kFrames; ++block) {
        sine.Write(*connected);
        analyzer.Read({connected});
    }
    auto without = Tap({"b"}), again = Tap({"a", "b"});
    sine.Write(*without);
    sine.Write(*again);
    const auto meters = analyzer.Read({connected, without, again});
    Check(!meters[0].shortTermLufsReady, "a reconnected port keeps the loudness of its previous connection");
    Check(meters[1].shortTermLufsReady, "a port that stayed connected lost its window");
}

static void LateReader() {
    auto tap = Tap({"a"});
    Sine sine;
    allocations = 0;
    trackAllocations = true;
    for (std::uint64_t block = 0; block < tap->Capacity() * 2; ++block) sine.Write(*tap);
    trackAllocations = false;
    Check(allocations == 0, "the audio thread allocates");
    std::uint64_t kept = 0;
    tap->Drain([&](std::size_t, const float*, std::uint32_t) { ++kept; });
    Check(kept == tap->Capacity(), "a late reader must lose the newest blocks only");
    sine.Write(*tap);
    tap->Drain([&](std::size_t, const float*, std::uint32_t) { ++kept; });
    Check(kept == tap->Capacity() + 1, "copies resume after the reader catches up");
}

static void Concurrent() {
    auto tap = Tap({"a", "b"});
    std::atomic<bool> done{false};
    std::thread audio([&] {
        std::vector<float> block(kFrames);
        for (int value = 1; value <= 20000; ++value) {
            std::fill(block.begin(), block.end(), static_cast<float>(value));
            tap->Write([&](std::size_t) { return block.data(); });
        }
        done.store(true);
    });
    bool intact = true;
    float last = 0;
    for (bool finished = false; !finished;) {
        finished = done.load();
        tap->Drain([&](std::size_t port, const float* samples, std::uint32_t frames) {
            intact = intact && samples && samples[0] == samples[frames - 1] && (port ? samples[0] == last : samples[0] > last);
            last = samples[0];
        });
    }
    audio.join();
    Check(intact && last > 0, "blocks torn or out of order between threads");
}

int main() {
    LoudnessAndRoutingChange();
    AbsentPortAndCounters();
    SubscriberReturns();
    LostBlocksRestartTheWindow();
    ReconnectedPortStartsAgain();
    LateReader();
    Concurrent();
    if (!failures) std::puts("MeterTapTests passed");
    return failures != 0;
}
