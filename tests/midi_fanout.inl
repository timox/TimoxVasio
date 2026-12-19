// Test backend only. Exercise the real MidiPatchbay receive and route paths.
// All waits are on the simulated devices or in the test harness.
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <timeapi.h>
#pragma comment(lib, "winmm.lib")
#endif
namespace {
using namespace std::chrono;
std::int64_t benchNow() {
    return duration_cast<nanoseconds>(steady_clock::now().time_since_epoch()).count();
}

thread_local bool outputThread = false;
std::int64_t deadlineClock() { return outputThread ? 1'002'000'000 : 1'000'000'000; }
struct DeadlineBackend final : FakeBackend {
    using FakeBackend::FakeBackend;
    bool IsolateOutputs() const noexcept override { return true; }
    bool BeginOutputThread() noexcept override { outputThread = true; return true; }
};

bool testOutputDeadlines() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<DeadlineBackend>(state), tempStore("expiry.json"));
    bay.SetTimeSourcesForTesting(deadlineClock, fakeUnixMs);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"A", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys");
    const std::uint32_t due[] = {0x20903c64, 0x20B04000, 0x10F80000};
    const std::uint32_t live[] = {0x10FA0000, 0x10F80000, 0x10FC0000, 0x20903c00};
    state.handler(source, due, 3, 1'001'000'000);
    state.handler(source, due, 3, 1'006'000'000);
    state.handler(source, live, 4, 999'000'000);
    const auto limit = steady_clock::now() + seconds(1);
    while (steady_clock::now() < limit && bay.Snapshot().routes.front().forwarded < 7)
        std::this_thread::yield();
    const auto snapshot = bay.Snapshot();
    bay.Stop();
    CHECK(findPort(snapshot, "midi:port:1:usb-synth")->refused == 3);
    CHECK(state.sent.size() == 7);
    for (unsigned i = 0; i < 7; ++i) {
        CHECK(state.sentAt[i] == (i < 3 ? 1'006'000'000 : 0));
        CHECK(state.sent[i].second.front() == (i < 3 ? due[i] : live[i-3]));
    }
    return true;
}

struct HeldBackend final : FakeBackend {
    using FakeBackend::FakeBackend;
    std::binary_semaphore entered{0}, resume{0};
    std::uint64_t idA = 0, idB = 0;
    std::vector<unsigned> a, b;
    bool IsolateOutputs() const noexcept override { return true; }
    bool Send(std::uint64_t cookie, const std::uint32_t* words, std::size_t n) noexcept override {
        if (n != 1 || (cookie != idA && cookie != idB)) return false;
        const unsigned value = words[0] & 127;
        if (cookie == idA && value == 1) {
            entered.release();
            resume.try_acquire_for(seconds(5));
            return false;
        }
        (cookie == idA ? a : b).push_back(value);
        return true;
    }
};

bool testHeldEndpoint(unsigned last) {
    FakeBackend::State state;
    state.endpoints = endpoints();
    auto backend = std::make_unique<HeldBackend>(state);
    auto& io = *backend;
    MidiPatchbay bay(std::move(backend), tempStore("held-output.json"));
    bay.SetTimeSourcesForTesting(benchNow, fakeUnixMs);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"A", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    config.routes.push_back({"B", "midi:port:1:usb-keys", "midi:port:1:usb-multi"});
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys");
    io.idA = cookieOf(state, "usb-synth");
    io.idB = cookieOf(state, "usb-multi");
    const auto send = [&](unsigned value) {
        const std::uint32_t word = 0x20B01300u | value;
        state.handler(source, &word, 1, 0);
    };
    const auto waitFor = [&](unsigned route, unsigned count) {
        const auto limit = steady_clock::now() + seconds(1);
        do {
            if (bay.Snapshot().routes[route].forwarded == count) return true;
            std::this_thread::yield();
        } while (steady_clock::now() < limit);
        return false;
    };
    send(0);
    CHECK(waitFor(0, 1) && waitFor(1, 1));
    send(1);
    CHECK(io.entered.try_acquire_for(seconds(1)));
    CHECK(waitFor(1, 2));
    for (unsigned i = 2; i < last; ++i) {
        send(i);
        CHECK(waitFor(1, i + 1));
    }
    CHECK(bay.Snapshot().routes[0].forwarded == 1);
    io.resume.release();
    const auto limit = steady_clock::now() + seconds(1);
    bool resumed = false;
    while (!resumed && steady_clock::now() < limit)
        for (const auto& port : bay.Snapshot().ports)
            if (port.id == "midi:port:1:usb-synth" && port.refused == last - 1) resumed = true;
    CHECK(resumed);
    send(last);
    CHECK(waitFor(0, 2) && waitFor(1, last + 1));
    bay.Stop();
    CHECK(io.a == std::vector<unsigned>({0, last}));
    CHECK(io.b.size() == last + 1);
    for (unsigned i = 0; i <= last; ++i) CHECK(io.b[i] == i);
    std::printf("A: 0 %u; B: 0 through %u; %u refusals on A, no replay\n", last, last, last - 1);
    return true;
}


// Timestamps identify individual sends without reading the producer's state.
// Each endpoint has a single writer. Read vectors only after Stop joins them.
struct FanoutBackend final : FakeBackend {
    using FakeBackend::FakeBackend;
    bool isolated = false;
    int delayMs = 0;
    std::uint64_t idA = 0, idB = 0;
    std::vector<std::int64_t> a, b;
    bool IsolateOutputs() const noexcept override { return isolated; }
    bool SendAt(std::uint64_t cookie, const std::uint32_t* words, std::size_t n, std::int64_t at) noexcept override {
        if ((cookie != idA && cookie != idB) || n != 1 || words[0] != 0x10F80000u) return false;
        (cookie == idA ? a : b).push_back(benchNow() - (at - 20'000'000));
        if (cookie == idA && delayMs) std::this_thread::sleep_for(milliseconds(delayMs));
        return true;
    }
};

bool measureFanout(bool isolated, bool slowFirst, int delay, int spacingUs, unsigned count) {
    FakeBackend::State state;
    state.endpoints = endpoints();
    auto backend = std::make_unique<FanoutBackend>(state);
    auto& io = *backend;
    io.isolated = isolated;
    MidiPatchbay bay(std::move(backend), tempStore("fanout.json"));
    bay.SetTimeSourcesForTesting(benchNow, fakeUnixMs);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"A", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    config.routes.push_back({"B", "midi:port:1:usb-keys", "midi:port:1:usb-multi"});
    if (!slowFirst) std::swap(config.routes[0], config.routes[1]);
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys");
    io.idA = cookieOf(state, "usb-synth");
    io.idB = cookieOf(state, "usb-multi");
    CHECK(source && io.idA && io.idB && io.idA != io.idB);
    io.delayMs = delay;
    io.a.reserve(count);
    io.b.reserve(count);
    std::vector<std::int64_t> elapsed;
    std::int64_t first = 0, start = 0;
    elapsed.reserve(count);
    const std::uint32_t tick = 0x10F80000u;
    for (unsigned i = 0; i < count; ++i) {
        // Minimum interval between calls, never compensate for a late callback.
        if (spacingUs && i) std::this_thread::sleep_until(steady_clock::time_point(
            duration_cast<steady_clock::duration>(nanoseconds(start) + microseconds(spacingUs))));
        start = benchNow();
        if (!i) first = start;
        state.handler(source, &tick, 1, start + 20'000'000);
        elapsed.push_back(benchNow() - start);
    }
    const auto limit = steady_clock::now() + seconds(3);
    unsigned complete = 0;
    while (steady_clock::now() < limit) {
        complete = 0;
        for (const auto& port : bay.Snapshot().ports)
            if (port.id == "midi:port:1:usb-synth" || port.id == "midi:port:1:usb-multi")
                complete += port.sent + port.refused;
        if (complete >= count * 2) break;
        std::this_thread::yield();
    }
    CHECK(complete == count * 2);
    const auto snapshot = bay.Snapshot();
    bay.Stop();
    CHECK(snapshot.routes[slowFirst ? 0 : 1].forwarded == io.a.size());
    CHECK(snapshot.routes[slowFirst ? 1 : 0].forwarded == io.b.size());
    auto& b = io.b;
    CHECK(!b.empty());
    std::sort(b.begin(), b.end());
    std::sort(elapsed.begin(), elapsed.end());
    std::printf("%s %s A_ms=%d gap_us=%d actual_us=%.2f n=%u lost_A=%zu lost_B=%zu B_us median=%.3f p99=%.3f max=%.3f callback_us median=%.3f p99=%.3f\n",
        isolated ? "isolated" : "serial", slowFirst ? "A,B" : "B,A", delay, spacingUs, (start-first)/1000./(count-1), count,
        count - io.a.size(), count - b.size(), b[(b.size()-1)/2]/1000., b[(b.size()*99-1)/100]/1000.,
        b.back()/1000., elapsed[(count-1)/2]/1000., elapsed[(count*99-1)/100]/1000.);
    return true;
}

bool fanoutExperiment() {
#ifdef _WIN32
    // Bench only. Default Windows sleeps can round 1 ms to a full timer tick.
    struct TimerResolution {
        bool enabled = timeBeginPeriod(1) == TIMERR_NOERROR;
        ~TimerResolution() { if (enabled) timeEndPeriod(1); }
    } timer;
#endif

    for (bool isolated : {false, true}) {
        CHECK(measureFanout(isolated, true, 0, 0, 10000));
        CHECK(measureFanout(isolated, true, 0, 1000, 500));
        CHECK(measureFanout(isolated, true, 10, 1000, 100));
        CHECK(measureFanout(isolated, false, 10, 1000, 100));
        CHECK(measureFanout(isolated, true, 10, 20833, 100));
    }
    return true;
}
}
