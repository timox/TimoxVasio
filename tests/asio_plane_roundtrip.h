#pragma once

#include "../src/spsc_audio_ring.h"
#include "native_audio_backend.h"
#include <algorithm>
#include <chrono>
#include <string>
#include "asio_sync_turn.h"

// Real engine graph, separate mapped views, synchronous synthetic host.
// Include a hardware-only reference route to distinguish block age from CPU time.
static bool planeRoundTrip(unsigned n, unsigned channels, bool direct, bool benchmark, bool measure=false, bool sync=false) {
    using Mapping = AudioClientMapping;
    const auto pid = GetCurrentProcessId();
    auto host = Mapping::CreateClient(1, pid, 48000, n);
    auto control = Mapping::OpenEngine(1, pid, 48000);
    if (!host || !control || !control->SetEngineAttached(true)) return false;
    Mapping::ChannelMask mask{};
    mask[0] = (1ULL << channels) - 1;
    if (!host->SetActiveChannels(mask, mask, direct ? n : 0)) return false;
    std::shared_ptr<Mapping> engine = Mapping::OpenEngine(1, pid, 48000);
    if (!engine || engine->PlaneFrames() != (direct ? n : 0)) return false;
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{loop}";
    layout.physicalAsioClock = measure;
    layout.sampleRate = 48000;
    layout.bufferFrames = n;
    layout.physicalInputChannels = channels;
    layout.physicalOutputChannels = channels + 1;
    layout.clients.push_back({{1, pid, L"loop.exe"}, engine});
    const auto endpoint = "virtual:TimoxVasio:" + std::to_string(pid);
    std::vector<std::vector<float>> in(channels, std::vector<float>(n));
    std::vector<std::vector<float>> out(channels + 1, std::vector<float>(n));
    std::vector<const float*> inputs;
    std::vector<float*> outputs;
    for (unsigned c = 0; c < channels; ++c) {
        const auto id = std::to_string(c + 1);
        layout.routes.push_back({"in" + id, "physical:{loop}:input:" + id, endpoint + ":input:" + id, 0., false});
        layout.routes.push_back({"out" + id, endpoint + ":output:" + id, "physical:{loop}:output:" + id, 0., false});
        inputs.push_back(in[c].data());
        outputs.push_back(out[c].data());
    }
    outputs.push_back(out.back().data());
    layout.routes.push_back({"reference", "physical:{loop}:input:1",
        "physical:{loop}:output:" + std::to_string(channels + 1), 0., false});
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime) {
        std::fprintf(stderr, "%s\n", error.c_str());
        return false;
    }

    host->PublishClientState(Mapping::ClientState::Running);
    if (measure) return measureTurns(*runtime, *host, *engine, in, inputs, outputs, n, sync);
    std::vector<float> scratch(channels * n), hostIn(channels * n), hostOut(channels * n);
    std::vector<double> timings;
    const unsigned count = benchmark ? 4096 : 16;
    timings.reserve(count);
    auto sample = [](unsigned block, unsigned c, unsigned frame) {
        return float(1 + (block % 64) * 8192 + c * 512 + frame) / 1048576.f;
    };
    for (unsigned k = 0; k < count + 32; ++k) {
        for (unsigned c = 0; c < channels; ++c)
            for (unsigned f = 0; f < n; ++f) in[c][f] = sample(k, c, f);
        const auto start = std::chrono::steady_clock::now();
        runtime->Process(inputs.data(), outputs.data(), n);
        if (host->ClientInputAvailable() != n) return false;
        if (direct) {
            const int index = host->ClientBufferIndex();
            if (index != int(k % 2)) return false;
            for (unsigned c = 0; c < channels; ++c)
                std::copy_n(host->Plane(true, index, c), n, host->Plane(false, index, c));
            host->CompleteClientTurn();
        } else {
            if (host->ReadClientInput(scratch.data(), n) != n) return false;
            if (channels == 2) {
                for (unsigned f = 0; f < n; ++f) {
                    hostIn[f] = scratch[2*f];
                    hostIn[n+f] = scratch[2*f+1];
                }
            } else {
                for (unsigned c = 0; c < channels; ++c)
                    for (unsigned f = 0; f < n; ++f) hostIn[c*n+f] = scratch[f*channels+c];
            }
            std::copy_n(hostIn.data(), n * channels, hostOut.data());
            if (channels == 2) {
                for (unsigned f = 0; f < n; ++f) {
                    scratch[2*f] = hostOut[f];
                    scratch[2*f+1] = hostOut[n+f];
                }
            } else {
                for (unsigned c = 0; c < channels; ++c)
                    for (unsigned f = 0; f < n; ++f) scratch[f*channels+c] = hostOut[c*n+f];
            }
            if (!host->WriteClientOutput(scratch.data(), n)) return false;
        }
        host->PublishClientExchange(n);
        const auto end = std::chrono::steady_clock::now();
        if (k >= 32) timings.push_back(std::chrono::duration<double, std::micro>(end - start).count());
        if (out.back() != in.front()) return false;
        for (unsigned c = 0; c < channels; ++c)
            for (unsigned f = 0; f < n; ++f)
                if (out[c][f] != (k ? sample(k - 1, c, f) : 0.f)) return false;
    }
    if (direct) {
        runtime->Process(inputs.data(), outputs.data(), n);
        const int index = host->ClientBufferIndex();
        if (index != 0) return false;
        const float held = host->Plane(true, index, 0)[0];
        SpscAudioRing recording(2, n);
        std::vector<float> recorded(2 * n);
        if (!runtime->SetRecordingEndpoints(endpoint + ":output:1", endpoint + ":input:1", &recording))
            return false;
        auto recordedSilenceAndInput = [&] {
            if (recording.Read(recorded.data(), n) != n) return false;
            for (unsigned f = 0; f < n; ++f)
                if (recorded[2*f] != 0 || recorded[2*f+1] != in[0][f]) return false;
            return true;
        };
        in[0][0] = .75f;
        for (int miss = 0; miss < 3; ++miss) {
            runtime->Process(inputs.data(), outputs.data(), n);
            if (!recordedSilenceAndInput() || out.back()[0] != .75f || out[0][0] != 0 || host->ClientInputAvailable() != n ||
                host->Plane(true, index, 0)[0] != held) return false;
        }
        host->Plane(false, index, 0)[0] = .875f;
        host->CompleteClientTurn();
        runtime->Process(inputs.data(), outputs.data(), n);
        if (out[0][0] != 0 || host->ClientBufferIndex() != 1 || engine->ClientOutputUnderruns() != 3)
            return false;
        if (!recordedSilenceAndInput()) return false;
        host->PublishClientState(Mapping::ClientState::Stopped);
        runtime->Process(inputs.data(), outputs.data(), n);
        if (!recordedSilenceAndInput()) return false;
        runtime->SetRecordingEndpoints({}, {}, nullptr);
        host->PublishClientState(Mapping::ClientState::Running);
        if (host->ClientBufferIndex() != -1) return false;
        host->CompleteClientTurn();
        runtime->Process(inputs.data(), outputs.data(), n);
        if (out[0][0] != 0 || host->ClientBufferIndex() != 0) return false;
        host->CompleteClientTurn();
        host->PublishClientState(Mapping::ClientState::Stopped);
        host->PublishClientState(Mapping::ClientState::Running);
        runtime->Process(inputs.data(), outputs.data(), n);
        if (out[0][0] != 0 || host->ClientBufferIndex() != 0) return false;
    }
    host->PublishClientState(Mapping::ClientState::Stopped);
    if (benchmark) {
        std::sort(timings.begin(), timings.end());
        std::printf("ROUNDTRIP %s frames=%u channels=%u p50=%.3f p95=%.3f p99=%.3f us age=1 reference=0\n",
            direct ? "planes" : "ring", n, channels, timings[count/2], timings[count*95/100], timings[count*99/100]);
    }
    return true;
}

// A missing client must not mute unrelated Windows routes or replay its last output.
static bool syncBridgeTimeout() {
    constexpr unsigned n = 256, channels = 1;
    constexpr bool direct = true, measure = true;
    using Mapping = AudioClientMapping;
    const auto pid = GetCurrentProcessId();
    auto host = Mapping::CreateClient(1, pid, 48000, n);
    auto control = Mapping::OpenEngine(1, pid, 48000);
    if (!host || !control || !control->SetEngineAttached(true)) return false;
    Mapping::ChannelMask mask{};
    mask[0] = (1ULL << channels) - 1;
    if (!host->SetActiveChannels(mask, mask, direct ? n : 0)) return false;
    std::shared_ptr<Mapping> engine = Mapping::OpenEngine(1, pid, 48000);
    if (!engine || engine->PlaneFrames() != (direct ? n : 0)) return false;
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{loop}";
    layout.physicalAsioClock = measure;
    layout.sampleRate = 48000;
    layout.bufferFrames = n;
    layout.physicalInputChannels = channels;
    layout.physicalOutputChannels = channels + 1;
    layout.clients.push_back({{1, pid, L"loop.exe"}, engine});
    const auto endpoint = "virtual:TimoxVasio:" + std::to_string(pid);

    const auto io = [](WasapiBridgeDirection direction) {
        return std::make_shared<WasapiBridgeIo>(WasapiBridgeFormat{direction, 2, 48000, 256, 1, 1024});
    };
    auto capture = io(WasapiBridgeDirection::Capture), render = io(WasapiBridgeDirection::Render);
    auto source = io(WasapiBridgeDirection::Capture), destination = io(WasapiBridgeDirection::Render);
    layout.wasapiBindings = {{"capture", capture, L"in", false}, {"render", render, L"out", false}};
    layout.nativeBindings = {{"windows", std::make_shared<NativeAudioGeneration>(
        NativeAudioGeneration{1, 1, source, destination})}};
    layout.routes = {
        {"source", "native:windows:input:1", "wasapi:render:output:2", 0., false},
        {"capture", "wasapi:capture:input:1", "native:windows:output:1", 0., false},
        {"clientIn", "wasapi:capture:input:2", endpoint + ":input:1", 0., false},
        {"clientOut", endpoint + ":output:1", "wasapi:render:output:1", 0., false}
    };
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime) return false;
    host->PublishClientState(Mapping::ClientState::Running);
    engine->SetAsioLatencies(100, 200);
    float data[2*n], out[2*n];
    for (float value : {0.25f, 0.f}) {
        std::fill_n(data, 2*n, value);
        if (capture->WriteCaptureInterleaved(data, n, 2*n) != n ||
            source->WriteCaptureInterleaved(data, n, 2*n) != n) return false;
        runtime->Process(nullptr, nullptr, n, true);
        if (host->AsioLatencies() != ((100ULL << 32) | 200)) return false;
        if (value) {
            if (host->ClientInputAvailable() != n || host->ClientBufferIndex() < 0 ||
                host->Plane(true, host->ClientBufferIndex(), 0)[0] != value) return false;
            std::fill_n(host->Plane(false, host->ClientBufferIndex(), 0), n, .9f);
        }
        if (render->ReadRenderInterleaved(out, n, 2*n) != n) return false;
        for (unsigned f = 0; f < n; ++f)
            if (out[2*f] != 0 || out[2*f+1] != value) return false;
        if (destination->ReadRenderInterleaved(out, n, 2*n) != n) return false;
        for (unsigned f = 0; f < n; ++f)
            if (out[2*f] != value || out[2*f+1] != 0) return false;
    }
    host->CompleteClientTurn();
    return true;
}
