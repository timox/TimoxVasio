// Virtual-time WASAPI capture bench. No device, threads, sleeps or system clock.
#include "drift_resampler.h"
#include "wasapi_bridge_io.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <iostream>
#include <stdexcept>
#include <vector>

namespace {
constexpr unsigned rate = 48000, quantum = 512, packet = 480;
constexpr unsigned ticksPerSecond = rate / packet;
constexpr unsigned warmup = 10 * ticksPerSecond;
constexpr unsigned observation = 240 * ticksPerSecond;
constexpr int tolerance = rate / 1000; // 1 ms relative to an uninterrupted path

void Check(bool ok, const char* message) {
    if (!ok) throw std::runtime_error(message);
}

struct Capture {
    const std::size_t capacity = WasapiBridgeCapacityFrames(rate, quantum, rate, packet);
    WasapiBridgeIo io{{WasapiBridgeDirection::Capture, 1, rate, quantum, 1, capacity}};
    DriftResampler src{1, 1.0};
    FillLevelController controller = FillLevelController::ForPacketCadence(
        FillLevelController::Direction::Capture, capacity / 2.0, 3e-6, 1e-6, rate, quantum);
    std::uint64_t produced = 0, consumed = 0;
    unsigned shortBlocks = 0;

    Capture() {
        // Start with a prefilled queue. Startup is outside the measurement.
        std::vector<float> seed(capacity / 2, 0.25f);
        Check(io.WriteCaptureInterleaved(seed.data(), seed.size(), seed.size()) == seed.size(), "prefill");
        produced = seed.size();
    }

    void Read() {
        std::array<float, quantum> data;
        data.fill(-1.0f);
        float* plane = data.data();
        const auto n = io.ReadCaptureBlock(&plane, quantum, 1);
        consumed += n;
        if (n != quantum) ++shortBlocks;
        Check(std::all_of(data.begin() + n, data.end(), [](float v) { return v == 0; }),
              "missing capture frames were not silenced");
    }

    // One worker wake may drain several packets. Observe the midpoint once per
    // drain as in WasapiBridge::RunChecked. No retry of rejected capture frames.
    void Deliver(unsigned packets, unsigned elapsedTicks) {
        const auto before = io.BufferedFrames();
        std::array<float, packet> input;
        input.fill(0.25f);
        std::array<float, packet + 4> output;
        for (unsigned i = 0; i < packets; ++i) {
            const auto p = src.Process(input.data(), packet, output.data(), output.size());
            Check(p.consumed == packet && p.produced < output.size(), "incomplete SRC packet");
            io.WriteCaptureInterleaved(output.data(), p.produced, output.size());
            produced += p.produced;
        }
        const auto fill = io.BufferedFrames();
        Check(produced == consumed + io.RejectedFrames() + fill, "capture accounting mismatch");
        const double ratio = controller.Update((before + fill) * 0.5, double(elapsedTicks) / ticksPerSecond);
        Check(std::isfinite(ratio) && std::abs(ratio - 1) <= 0.002001, "invalid correction");
        src.SetRatio(ratio);
    }
};

enum class Incident { Normal, Short, Burst, Lost };
struct Result {
    std::vector<int> depth;
    std::uint64_t silence = 0, rejected = 0;
    unsigned shortBlocks = 0;
    std::uint64_t silenceAtResume = 0;
};

Result Run(Incident incident) {
    Capture path;
    Result result;
    // Integer time in graph frames. A packet wins ties with a callback.
    unsigned nextRead = packet / 2;
    constexpr unsigned resume = warmup + 8;
    const unsigned gap = incident == Incident::Normal ? 1 : incident == Incident::Short ? 2 : 8;
    for (unsigned tick = 1; tick <= resume + observation; ++tick) {
        while (nextRead < tick * packet) {
            path.Read();
            nextRead += quantum;
        }
        if (tick > resume - gap && tick < resume) continue;
        const unsigned elapsed = tick == resume ? gap : 1;
        path.Deliver(incident == Incident::Lost ? 1 : elapsed, elapsed);
        if (tick == resume - gap)
            Check(!path.io.SilencedFrames() && !path.io.RejectedFrames(), "unstable warmup");
        if (tick == resume) result.silenceAtResume = path.io.SilencedFrames();
        if (tick >= resume) result.depth.push_back(static_cast<int>(path.io.BufferedFrames()));
    }
    result.silence = path.io.SilencedFrames();
    result.rejected = path.io.RejectedFrames();
    result.shortBlocks = path.shortBlocks;
    Check(path.consumed + result.silence == (nextRead - packet / 2), "graph accounting mismatch");
    return result;
}

void Compare(const Result& reference, Incident incident, const char* name) {
    const auto run = Run(incident);
    auto delta = [&](unsigned tick) { return run.depth[tick] - reference.depth[tick]; };
    unsigned settled = 0;
    for (unsigned tick = 0; tick <= observation; ++tick)
        if (std::abs(delta(tick)) > tolerance) settled = tick + 1;
    std::cout << name << ',' << run.shortBlocks << ',' << run.silenceAtResume << ','
              << (run.silence - run.silenceAtResume) << ',' << run.rejected;
    for (unsigned seconds : {0u, 1u, 5u, 10u, 20u, 60u, 120u, 240u})
        std::cout << ',' << delta(seconds * ticksPerSecond);
    std::cout << ',' << (settled > observation ? -1 : int(settled * 10)) << '\n';
    // Regression budgets for this fixture only, not device latency targets.
    Check(settled <= 150 * ticksPerSecond, "no stable return by 150 s");
    Check(!run.rejected, "capture overflow");
    if (incident != Incident::Lost)
        Check(run.silence == run.silenceAtResume, "secondary starvation after burst");
    if (incident == Incident::Short)
        Check(!run.silence, "20 ms gap exceeded the reserve");
    else
        Check(run.silenceAtResume && run.silence <= 4 * quantum, "unexpected silence for 80 ms gap");
}
} // namespace

int main() try {
    const auto reference = Run(Incident::Normal);
    Check(!reference.silence && !reference.rejected, "uninterrupted reference failed");
    std::cout << "case,short_blocks,silent_before_frames,silent_after_frames,rejected_frames,delta_0s,delta_1s,delta_5s,"
                 "delta_10s,delta_20s,delta_60s,delta_120s,delta_240s,settled_ms\n";
    Compare(reference, Incident::Short, "burst_20ms");
    Compare(reference, Incident::Burst, "burst_80ms");
    Compare(reference, Incident::Lost, "lost_80ms");
    return 0;
} catch (const std::exception& e) {
    std::cerr << "WasapiDropoutTests: " << e.what() << '\n';
    return 1;
}
