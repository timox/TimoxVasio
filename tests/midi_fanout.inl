// Test backend only. Exercise the real MidiPatchbay receive and route paths.
// All waits are on the simulated devices or in the test harness.
namespace {
using namespace std::chrono;
std::int64_t benchNow() {
    return duration_cast<nanoseconds>(steady_clock::now().time_since_epoch()).count();
}

struct TestPacket {
    std::array<std::uint32_t, 4> words{};
    std::size_t count;
    std::int64_t start, deadline;
    unsigned sequence;
};

struct TestDestination {
    int delayMs = 0;
    std::binary_semaphore* entered = nullptr;
    std::binary_semaphore* resume = nullptr;
    std::vector<TestPacket> received;
    std::vector<std::int64_t> latency;
    std::binary_semaphore wake{0};
    std::atomic<bool> busy{false}, stopping{false};
    TestPacket slot{};
    std::thread worker;

    void deliver(const TestPacket& packet) {
        latency.push_back(benchNow() - packet.start);
        received.push_back(packet);
        if (entered) entered->release();
        if (resume) resume->try_acquire_for(seconds(5));
        if (delayMs) std::this_thread::sleep_for(milliseconds(delayMs));
    }
    void launch() {
        std::binary_semaphore ready{0};
        worker = std::thread([this, &ready] {
            ready.release();
            for (;;) {
                wake.acquire();
                if (stopping.load()) return;
                deliver(slot);
                busy.store(false);
                busy.notify_one();
            }
        });
        ready.acquire();
    }
    bool submit(const TestPacket& packet) {
        if (!worker.joinable()) { deliver(packet); return true; }
        // Exactly one in flight. No waiting list, retry or catch-up.
        if (busy.exchange(true)) return false;
        slot = packet;
        wake.release();
        return true;
    }
    void finish() {
        if (!worker.joinable()) return;
        busy.wait(true);
        stopping.store(true);
        wake.release();
        worker.join();
    }
    ~TestDestination() { finish(); }
};

struct FanoutBackend final : FakeBackend {
    using FakeBackend::FakeBackend;
    TestDestination a, b;
    std::uint64_t idA = 0, idB = 0;
    std::int64_t start = 0;
    unsigned sequence = 0;
    bool Send(std::uint64_t cookie, const std::uint32_t* words, std::size_t n) noexcept override {
        return SendAt(cookie, words, n, 0);
    }
    bool SendAt(std::uint64_t cookie, const std::uint32_t* words, std::size_t n, std::int64_t at) noexcept override {
        if ((cookie != idA && cookie != idB) || !n || n > 4) return false;
        TestPacket packet{{}, n, start, at, sequence};
        std::copy_n(words, n, packet.words.begin());
        return (cookie == idA ? a : b).submit(packet);
    }
};

bool measureFanout(bool isolated, bool slowFirst, int delay, int spacingUs, unsigned count) {
    FakeBackend::State state;
    state.endpoints = endpoints();
    auto backend = std::make_unique<FanoutBackend>(state);
    auto& io = *backend;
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
    io.a.delayMs = delay;
    for (auto dest : {&io.a, &io.b}) {
        dest->received.reserve(count);
        dest->latency.reserve(count);
        if (isolated) dest->launch();
    }
    std::vector<std::int64_t> elapsed;
    std::int64_t first = 0;
    elapsed.reserve(count);
    const std::uint32_t tick = 0x10F80000u;
    for (unsigned i = 0; i < count; ++i) {
        // Minimum interval between calls, never compensate for a late callback.
        if (spacingUs && i) std::this_thread::sleep_until(steady_clock::time_point(
            duration_cast<steady_clock::duration>(nanoseconds(io.start) + microseconds(spacingUs))));
        io.sequence = i;
        io.start = benchNow();
        if (!i) first = io.start;
        state.handler(source, &tick, 1, io.start + 20'000'000);
        elapsed.push_back(benchNow() - io.start);
    }
    io.a.finish();
    io.b.finish();
    for (auto dest : {&io.a, &io.b}) {
        unsigned next = 0;
        for (const auto& packet : dest->received) {
            CHECK(packet.sequence >= next && packet.sequence < count);
            CHECK(packet.count == 1 && packet.words[0] == tick && packet.deadline == packet.start + 20'000'000);
            next = packet.sequence + 1;
        }
    }
    const auto snapshot = bay.Snapshot();
    CHECK(snapshot.routes[slowFirst ? 0 : 1].forwarded == io.a.received.size());
    CHECK(snapshot.routes[slowFirst ? 1 : 0].forwarded == io.b.received.size());
    auto& b = io.b.latency;
    CHECK(!b.empty());
    std::sort(b.begin(), b.end());
    std::sort(elapsed.begin(), elapsed.end());
    std::printf("%s %s A_ms=%d gap_us=%d actual_us=%.2f n=%u lost_A=%zu lost_B=%zu B_us median=%.3f p99=%.3f max=%.3f callback_us median=%.3f p99=%.3f\n",
        isolated ? "isolated" : "serial", slowFirst ? "A,B" : "B,A", delay, spacingUs, (io.start-first)/1000./(count-1), count,
        count - io.a.received.size(), count - b.size(), b[(b.size()-1)/2]/1000., b[(b.size()*99-1)/100]/1000.,
        b.back()/1000., elapsed[(count-1)/2]/1000., elapsed[(count*99-1)/100]/1000.);
    return true;
}

// Keep A in its send call until B has run. The timeout bounds a broken test.
bool testBusyDestination() {
    std::binary_semaphore started{0}, resume{0}, reachedB{0};
    TestDestination a, b;
    a.entered = &started;
    a.resume = &resume;
    b.entered = &reachedB;
    a.launch();
    b.launch();
    TestPacket tick{{0x10F80000u}, 1, benchNow(), 0, 0};
    CHECK(a.submit(tick));
    CHECK(started.try_acquire_for(seconds(2)));
    tick.sequence = 1;
    CHECK(!a.submit(tick));
    CHECK(b.submit(tick));
    CHECK(reachedB.try_acquire_for(seconds(2)));
    CHECK(a.busy.load());
    resume.release();
    a.finish();
    b.finish();
    CHECK(a.received.size() == 1 && a.received.front().sequence == 0);
    CHECK(b.received.size() == 1 && b.received.front().sequence == 1);
    return true;
}

bool fanoutExperiment() {
    CHECK(testBusyDestination());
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
