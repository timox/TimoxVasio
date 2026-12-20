#pragma once
#include <thread>

// One worker, two mapped views, real engine graph and auto-reset event.
// The worker echoes every channel. Frame tags distinguish lost and stale audio.
static bool measureTurns(AudioRoutingRuntime& runtime, AudioClientMapping& host,
        AudioClientMapping& engine, std::vector<std::vector<float>>& in, const std::vector<const float*>& inputs,
        std::vector<float*>& outputs, unsigned n, bool sync) {
    using Clock = std::chrono::steady_clock;
    const auto channels = inputs.size();
    auto echo = [&] {
        host.MarkWorkerObservation();
        const int half = host.ClientBufferIndex();
        if (half < 0) return false;
        host.MarkCallbackEntry();
        for (unsigned c = 0; c < channels; ++c)
            std::copy_n(host.Plane(true, half, c), n, host.Plane(false, half, c));
        host.MarkCallbackExit();
        host.CompleteClientTurn();
        return true;
    };
    engine.SetAsioLatencies(100, 200);
    if (sync) {
        // Withhold completion across a deadline and another callback.
        runtime.Process(inputs.data(), outputs.data(), n);
        if (host.ClientInputAvailable() != n || host.AsioLatencies() != ((100ULL << 32) | 200)) return false;
        std::fill_n(host.Plane(false, host.ClientBufferIndex(), 0), n, .9f);
        runtime.Process(inputs.data(), outputs.data(), n);
        if (outputs[0][0] != 0 || !engine.ClientOutputUnderruns()) return false;
        host.CompleteClientTurn();
        runtime.Process(inputs.data(), outputs.data(), n);
        if (outputs[0][0] != 0 || host.ClientInputAvailable() != n || !echo()) return false;
    }
    // Exclude the deliberately withheld warmup callback from phase means.
    using Phase = AudioClientMapping::Phase;
    constexpr unsigned phaseCount = static_cast<unsigned>(Phase::Count);
    std::uint64_t prior[phaseCount]{}, ticks[phaseCount]{}, late[phaseCount]{};
    if (sync) {
        engine.BeginEngineTurn();
        for (unsigned i = 0; i < phaseCount; ++i) {
            const auto& p = engine.Timing(static_cast<Phase>(i));
            prior[i] = p.samples.load();
            ticks[i] = p.ticks.load();
            late[i] = p.crossed.load();
        }
    }
    const bool contention = GetEnvironmentVariableW(L"TIMOX_TEST_SHARED_CPU", nullptr, 0) != 0;
    std::atomic<bool> stop{false}, failed{false};
    std::thread worker([&]{
        if (contention && !SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL))
            failed = true;
        while (!stop.load()) {
            if (host.WaitForClientSignal(25) && host.ClientInputAvailable() == n && !echo()) {
                failed = true;
                return;
            }
        }
    });
    constexpr unsigned count = 256;
    std::vector<double> us;
    us.reserve(count);
    unsigned misses = 0, hits = 0;
    for (unsigned k = 1; k <= count; ++k) {
        for (unsigned c = 0; c < channels; ++c)
            std::fill_n(in[c].data(), n, float(k + c*512) / 8192.f);
        for (auto* out : outputs) std::fill_n(out, n, 0.f);
        auto start = Clock::now();
        runtime.Process(inputs.data(), outputs.data(), n, true);
        us.push_back(std::chrono::duration<double, std::micro>(Clock::now()-start).count());
        if (!std::equal(outputs.back(), outputs.back()+n, inputs[0])) failed = true;
        if (sync || k > 1) {
            const bool silence = outputs[0][0] == 0;
            if (silence) ++misses; else ++hits;
            for (unsigned c = 0; c < channels; ++c) {
                const float expected = silence ? 0.f : float(k + c*512 - (sync ? 0 : 1)) / 8192.f;
                for (unsigned i = 0; i < n; ++i)
                    if (outputs[c][i] != expected) failed = true;
            }
        }
        std::this_thread::sleep_until(start + std::chrono::microseconds(n * 1000000LL / 48000));
    }
    stop = true;
    worker.join();
    std::sort(us.begin(), us.end());
    std::printf("turn,%s,%u,%zu,%u,%u,%u,%.2f,%.2f,%.2f\n", sync?"sync":"async", n,
        channels, sync?0:n, hits, misses, us[count/2], us[253], us.back());
    if (sync && n == 256 && channels == 1) {
        LARGE_INTEGER hz{};
        QueryPerformanceFrequency(&hz);
        if (engine.ClientOutputAvailable()) engine.BeginEngineTurn();
        for (unsigned i = 0; i < phaseCount; ++i) {
            const auto& p = engine.Timing(static_cast<Phase>(i));
            const auto samples = p.samples.load() - prior[i];
            if (samples)
                std::printf("graph %s n=%llu avg=%.2fus crossed=%llu\n", AudioClientMapping::phaseNames[i],
                    samples, 1.e6*(p.ticks.load()-ticks[i])/hz.QuadPart/samples, p.crossed.load()-late[i]);
        }
        if (!engine.Timing(Phase::Prepare).samples.load() || !engine.Timing(Phase::Render).samples.load())
            return false;
    }
    const bool baseline = contention && GetEnvironmentVariableW(L"TIMOX_ASIO_SPIN_ONLY", nullptr, 0);
    return (hits || baseline) && !failed.load();
}
