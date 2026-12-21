#include "audio_routing_runtime.h"
#include "asio_deadline_test.h"

#include <windows.h>

#include <cmath>
#include <cstdio>
#include <memory>
#include <vector>

namespace {
bool closeTo(float left, float right) { return std::fabs(left - right) < 1.0e-5f; }

bool TestGroupedProcessLoopbackMix() {
    constexpr std::uint32_t frames = 48;
    auto first = std::make_shared<WasapiBridgeIo>(WasapiBridgeFormat{
        WasapiBridgeDirection::Capture, 2, 48000, frames, 1, 128});
    auto second = std::make_shared<WasapiBridgeIo>(WasapiBridgeFormat{
        WasapiBridgeDirection::Capture, 2, 48000, frames, 2, 128});
    std::vector<float> firstSamples(frames * 2);
    std::vector<float> secondSamples(frames * 2);
    for (std::uint32_t frame = 0; frame < frames; ++frame) {
        firstSamples[frame * 2] = 0.1f;
        firstSamples[frame * 2 + 1] = 0.2f;
        secondSamples[frame * 2] = 0.3f;
        secondSamples[frame * 2 + 1] = 0.4f;
    }
    if (first->WriteCaptureInterleaved(firstSamples.data(), frames, firstSamples.size()) != frames ||
        second->WriteCaptureInterleaved(secondSamples.data(), frames, secondSamples.size()) != frames)
        return false;

    AudioRoutingLayout layout;
    layout.physicalDriverId = "{test-driver}";
    layout.sampleRate = 48000;
    layout.bufferFrames = frames;
    layout.physicalOutputChannels = 2;
    layout.wasapiBindings = {
        {"same-name", first, L"process-name:audio.exe", false, true, 2},
        {"same-name", second, L"process-name:audio.exe", false, true, 2}};
    layout.routes = {
        {"left", "wasapi:same-name:input:1", "physical:{test-driver}:output:1", 0.0, false},
        {"right", "wasapi:same-name:input:2", "physical:{test-driver}:output:2", 0.0, false}};
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime) return false;
    float left[frames]{}, right[frames]{};
    float* outputs[]{left, right};
    runtime->Process(nullptr, outputs, frames);
    return closeTo(left[0], 0.4f) && closeTo(right[0], 0.6f);
}

bool TestSignalUsesConfiguredRoute() {
    constexpr std::uint32_t frames = 48;
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{test-driver}";
    layout.sampleRate = 48000;
    layout.bufferFrames = frames;
    layout.physicalOutputChannels = 1;
    const auto pid = GetCurrentProcessId();
    auto clientMapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!clientMapping || !clientMapping->SetEngineAttached(true)) return false;
    AudioClientMapping::ChannelMask activeInputs{};
    activeInputs[0] = 1;
    if (!clientMapping->SetActiveChannels(activeInputs, {})) return false;
    auto pinnedClient = std::shared_ptr<AudioClientMapping>(std::move(clientMapping));
    layout.clients.push_back({{1, pid, L"test-signal-client.exe"}, pinnedClient});
    layout.routes.push_back({"test-route", "test-signal:source", "physical:{test-driver}:output:1", 0.0, false});
    layout.routes.push_back({"test-input-route", "test-signal:source",
        "virtual:TimoxVasio:" + std::to_string(pid) + ":input:1", 0.0, false});
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime || !runtime->StartTestSignal()) return false;
    float output[frames]{};
    float* outputs[]{output};
    runtime->Process(nullptr, outputs, frames);
    if (!closeTo(output[12], 0.0316227766f)) return false;
    float clientInput[frames]{};
    if (pinnedClient->ReadClientInput(clientInput, frames) != frames ||
        !closeTo(clientInput[12], 0.0316227766f)) return false;
    runtime->StopTestSignal();
    runtime->Process(nullptr, outputs, frames);
    for (const auto sample : output) if (!closeTo(sample, 0.0f)) return false;

    AudioRoutingLayout muted;
    muted.physicalDriverId = "{test-driver}";
    muted.sampleRate = 48000;
    muted.bufferFrames = frames;
    muted.physicalOutputChannels = 1;
    muted.routes.push_back({"test-route-muted", "test-signal:source", "physical:{test-driver}:output:1", 0.0, true});
    runtime = AudioRoutingRuntime::Create(std::move(muted), error);
    if (!runtime || !runtime->StartTestSignal()) return false;
    runtime->Process(nullptr, outputs, frames);
    for (const auto sample : output) if (!closeTo(sample, 0.0f)) return false;
    return true;
}
}

// A client detached by another process must not block the runtime: physical routes keep working
// and the client simply exposes no endpoints until it is attached again.
bool TestDetachedClientDoesNotBlock() {
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{detached}";
    layout.sampleRate = 48000;
    layout.bufferFrames = 48;
    layout.physicalInputChannels = 1;
    layout.physicalOutputChannels = 1;
    const auto pid = GetCurrentProcessId();
    auto mapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!mapping || !mapping->SetEngineAttached(false)) return false;
    AudioClientMapping::ChannelMask inputs{}; inputs[0] = 1;
    if (!mapping->SetActiveChannels(inputs, {})) return false;
    layout.clients.push_back({{1, pid, L"detached.exe"}, std::shared_ptr<AudioClientMapping>(std::move(mapping))});
    layout.routes.push_back({"signal", "test-signal:source", "physical:{detached}:output:1", 0.0, false});
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!error.empty()) std::fprintf(stderr, "%s\n", error.c_str());
    return runtime && error.empty();
}

// One physical input and one physical output, as in the SSL 12 cable test.
// The client echoes each captured block immediately after the engine signals it.
// Check both shared-memory cursors through more than two full ring wraps.
static bool TestClientPipeline(std::uint32_t frames) {
    const auto pid = GetCurrentProcessId();
    auto client = AudioClientMapping::CreateClient(1, pid, 48000, frames);
    AudioClientMapping::ChannelMask mono{};
    mono[0] = 1;
    if (!client || !client->SetActiveChannels(mono, mono)) return false;
    auto engine = AudioClientMapping::OpenEngine(1, pid, 48000);
    if (!engine || !engine->SetEngineAttached(true)) return false;
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{ssl-test}";
    layout.sampleRate = 48000;
    layout.bufferFrames = frames;
    layout.physicalInputChannels = 2;
    layout.physicalOutputChannels = 3;
    layout.clients.push_back({{1, pid, L"probe.exe"}, std::shared_ptr<AudioClientMapping>(std::move(engine))});
    const auto port = "virtual:TimoxVasio:" + std::to_string(pid);
    layout.routes = {
        {"capture", "physical:{ssl-test}:input:2", port + ":input:1", 0.0, false},
        {"playback", port + ":output:1", "physical:{ssl-test}:output:3", 0.0, false}};
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime) return false;
    std::vector<float> input(frames), output(frames), captured(frames);
    const float* inputs[]{nullptr, input.data()};
    float* outputs[]{nullptr, nullptr, output.data()};
    const auto cycles = 2 * AudioClientMapping::kRingCapacityFrames / frames + 3;
    float previous = 0;
    for (std::uint32_t i = 0; i < cycles; ++i) {
        input[0] = (i + 1) / 1024.0f;
        runtime->Process(inputs, outputs, frames);
        if (!closeTo(output[0], previous) || client->ClientOutputAvailable() != 0 ||
            !client->WaitForClientSignal(0) || client->ClientInputAvailable() != frames ||
            client->ReadClientInput(captured.data(), frames) != frames ||
            captured != input || client->ClientInputAvailable() != 0) return false;
        // A missing response leaves silence on the next cycle, not a replay.
        if (i == 2) { previous = 0; continue; }
        if (!client->WriteClientOutput(captured.data(), frames) ||
            client->ClientOutputAvailable() != frames) return false;
        previous = input[0];
    }
    std::printf("PASS: %u frames, %u cycles, response at N+1, silence on missing output\n", frames, cycles);
    return true;
}

#include "asio_plane_roundtrip.h"
#include "soak_hosts.h"
#include "asio_playback_stop.h"

static bool TestSignalQuality() {
    AudioRoutingLayout layout;
    layout.physicalDriverId = "test";
    layout.sampleRate = 48000;
    layout.bufferFrames = 256;
    layout.physicalInputChannels = 1;
    layout.physicalOutputChannels = 2;
    const std::string source = "physical:test:input:1";
    const std::string target = "physical:test:output:1";
    layout.routes = {{"a", source, target, 0, false}, {"b", source, "physical:test:output:2", 0, false}};
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(layout, error);
    if (!runtime) return false;
    float input[256], a[256], b[256];
    std::fill_n(input, 256, .25f);
    const float* in[] = {input};
    float* out[] = {a, b};
    auto tick = [&] { runtime->Process(in, out, 256); };
    tick();
    if (a[0] != .25f || b[0] != .25f) return false;
    QualityRequest q{"start", "probe", source, target, "", true};
    runtime->Quality(q);
    tick();
    if (a[0] != 0 || b[0] != .25f) return false;
    q.action = "stop";
    runtime->Quality(q);
    tick();
    if (a[0] != .25f) return false;
    for (bool inject : {false, true}) {
        q.inject = inject;
        q.action = "start";
        runtime->Quality(q);
        for (int i = 0; i < 1875; ++i) {
            tick();
            if (b[0] != .25f || (!inject && a[0] != .25f)) return false;
        }
        tick(); // automatic restoration without a UI read
        if (a[0] != .25f) return false;
        q.action = "read";
        const auto data = runtime->Quality(q);
        if (!data) return false;
        auto report = data->Analyse();
        if (!report.issue.empty() || (inject && report.delayMs != 0.0)) return false;
    }
    return true;
}

int main(int argc, char** argv) {
    if (!TestSignalQuality()) return 80;
    const bool benchmark = argc == 2 && std::string(argv[1]) == "--planes";
    if (!SetEnvironmentVariableW(L"TIMOX_ASIO_PLANES", L"1")) return 31;
    if (argc==2 && std::string(argv[1])=="--multi") {
        if (!testAdaptiveDeadline()) return 44;
        SetEnvironmentVariableW(L"TIMOX_ASIO_PLANES", nullptr);
        AudioClientMapping::requestedMode.store(AudioClientMapping::Mode::Sync);
        for (unsigned n : {128u,256u}) for(unsigned c : {2u,3u,4u}) if(!soakHosts(n,c)) return 42;
        if (!soakHosts(256, 2, true)) return 43;
        if (!soakHosts(256, 2, false, true)) return 45;
        if (!playbackStopRegression()) return 46;
        return 0;
    }
    if (argc == 2 && std::string(argv[1]) == "--contention") {
        DWORD_PTR mask{}, system{};
        // Force competition for a single logical CPU only in this test process.
        if (!GetProcessAffinityMask(GetCurrentProcess(), &mask, &system) || !mask ||
            !SetProcessAffinityMask(GetCurrentProcess(), mask & (~mask + 1)) ||
            !SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST)) return 38;
        SetEnvironmentVariableW(L"TIMOX_TEST_SHARED_CPU", L"1");
        SetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", L"1");
        for (bool spin : {true, false}) {
            SetEnvironmentVariableW(L"TIMOX_ASIO_SPIN_ONLY", spin ? L"1" : nullptr);
            std::printf("Contention spin-only=%d\n", spin);
            if (!planeRoundTrip(256, 1, true, false, true, true)) return 39;
        }
        return 0;
    }
    if (argc == 2 && std::string(argv[1]) == "--sync") {
        SetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", L"1");
        if (!syncBridgeTimeout()) return 37;
        for (unsigned n : {128u, 256u, 512u})
            for (unsigned channels : {1u, 2u})
                for (bool sync : {false,true}) {
                    SetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", sync ? L"1" : nullptr);
                    if (!planeRoundTrip(n, channels, true, false, true, sync)) return 35;
                }
        return 0;
    }
    // A non-ASIO clock must retain its normal pipeline even with the opt-in.
    SetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", L"1");
    if (!planeRoundTrip(256, 2, true, false)) return 36;
    SetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", nullptr);
    for (unsigned pass = 0; pass < (benchmark ? 4u : 1u); ++pass)
        for (unsigned n : {128u, 256u, 512u})
            for (unsigned channels : {2u, 8u})
                for (bool direct : {bool(pass % 2), !bool(pass % 2)})
                    if (!planeRoundTrip(n, channels, direct, benchmark)) {
                        std::fprintf(stderr, "Round trip failed at %u frames, %u channels, planar=%d\n", n, channels, direct);
                        return 32;
                    }
    SetEnvironmentVariableW(L"TIMOX_ASIO_PLANES", nullptr);
    for (auto frames : {64u, 128u, 256u, 512u})
        if (!TestClientPipeline(frames)) return 33;
    if (!TestDetachedClientDoesNotBlock()) {
        std::fprintf(stderr, "A detached client blocked the routing runtime.\n");
        return 30;
    }
    if (!TestGroupedProcessLoopbackMix()) {
        std::fprintf(stderr, "Named process loopback members were not summed into one graph source.\n");
        return 29;
    }
    if (!TestSignalUsesConfiguredRoute()) {
        std::fprintf(stderr, "Test signal did not follow its configured gain/mute route.\n");
        return 20;
    }
    constexpr std::uint32_t frames = 2;
    const auto pid = GetCurrentProcessId();
    auto mapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!mapping) {
        std::fprintf(stderr, "Could not create test audio mapping.\n");
        return 1;
    }
    mapping->SetEngineAttached(true);
    AudioClientMapping::ChannelMask activeInputs{};
    AudioClientMapping::ChannelMask activeOutputs{};
    activeInputs[0] = (std::uint64_t{1} << 0) | (std::uint64_t{1} << 1);
    activeInputs[3] = std::uint64_t{1} << 63;
    activeOutputs[0] = std::uint64_t{3};
    activeOutputs[3] = std::uint64_t{1} << 63;
    if (!mapping->SetActiveChannels(activeInputs, activeOutputs)) return 6;
    auto pinned = std::shared_ptr<AudioClientMapping>(std::move(mapping));
    VasioClientSnapshot client{{1, pid, L"probe.exe"}, pinned};
    AudioRoutingLayout layout;
    layout.physicalDriverId = "{driver-1}";
    layout.sampleRate = 48000;
    layout.bufferFrames = frames;
    layout.physicalInputChannels = 10;
    layout.physicalOutputChannels = 10;
    layout.clients.push_back(client);
    layout.routes = {
        {"virtual-to-physical", "virtual:TimoxVasio:" + std::to_string(pid) + ":output:1",
            "physical:{driver-1}:output:1", 0.0, false},
        {"virtual-stereo-right", "virtual:TimoxVasio:" + std::to_string(pid) + ":output:2",
            "physical:{driver-1}:output:2", 0.0, false},
        {"physical-to-virtual", "physical:{driver-1}:input:1",
            "virtual:TimoxVasio:" + std::to_string(pid) + ":input:2", 0.0, false},
        {"virtual-loop", "virtual:TimoxVasio:" + std::to_string(pid) + ":output:1",
            "virtual:TimoxVasio:" + std::to_string(pid) + ":input:1", 0.0, false},
        {"high-output", "virtual:TimoxVasio:" + std::to_string(pid) + ":output:256",
            "physical:{driver-1}:output:1", 0.0, false},
        {"high-input", "physical:{driver-1}:input:1",
            "virtual:TimoxVasio:" + std::to_string(pid) + ":input:256", 0.0, false},
        {"physical-input-ten", "physical:{driver-1}:input:10",
            "virtual:TimoxVasio:" + std::to_string(pid) + ":input:2", 0.0, false},
        {"physical-output-ten", "virtual:TimoxVasio:" + std::to_string(pid) + ":output:1",
            "physical:{driver-1}:output:10", 0.0, false},
    };
    std::string error;
    auto runtime = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime) {
        std::fprintf(stderr, "Could not build test runtime: %s\n", error.c_str());
        return 2;
    }
    if (runtime->RoutedPhysicalInputChannels() != std::vector<std::uint32_t>{0, 9} ||
        runtime->RoutedPhysicalOutputChannels() != std::vector<std::uint32_t>{0, 1, 9}) {
        std::fprintf(stderr, "Physical buffers inputs:");
        for (const auto channel : runtime->RoutedPhysicalInputChannels()) std::fprintf(stderr, " %u", channel);
        std::fprintf(stderr, "; outputs:");
        for (const auto channel : runtime->RoutedPhysicalOutputChannels()) std::fprintf(stderr, " %u", channel);
        std::fprintf(stderr, "\n");
        return 7;
    }

    if (pinned->InputStride() != 3 || pinned->OutputStride() != 3 ||
        pinned->InputChannelAt(2) != 255 || pinned->OutputChannelAt(2) != 255) return 14;
    float clientOutput[frames * 3]{};
    clientOutput[0] = 0.25f; clientOutput[3] = -0.5f;
    clientOutput[1] = -0.5f; clientOutput[4] = 1.0f;
    clientOutput[2] = 0.375f; clientOutput[5] = -0.625f;
    if (!pinned->WriteClientOutput(clientOutput, frames)) return 3;
    const float physicalInputData[frames]{0.75f, 0.125f};
    const float physicalInputTenData[frames]{0.5f, -0.25f};
    const float* physicalInputs[10]{};
    physicalInputs[0] = physicalInputData;
    physicalInputs[9] = physicalInputTenData;
    float physicalOutputData[frames]{};
    float physicalOutputTenData[frames]{};
    float* physicalOutputs[10]{};
    physicalOutputs[0] = physicalOutputData;
    physicalOutputs[9] = physicalOutputTenData;
    runtime->Process(physicalInputs, physicalOutputs, frames);

    float clientInput[frames * 3]{};
    if (pinned->ReadClientInput(clientInput, frames) != frames) return 4;
    if (!closeTo(physicalOutputData[0], 0.625f) || !closeTo(physicalOutputData[1], -1.125f) ||
        !closeTo(clientInput[0], 0.25f) || !closeTo(clientInput[3], -0.5f) ||
        !closeTo(clientInput[1], 1.25f) || !closeTo(clientInput[4], -0.125f) ||
        !closeTo(physicalOutputTenData[0], 0.25f) || !closeTo(physicalOutputTenData[1], -0.5f) ||
        !closeTo(clientInput[2], 0.75f) || !closeTo(clientInput[5], 0.125f)) {
        std::fprintf(stderr, "Runtime sample mismatch: physical=%f,%f input0=%f,%f input1=%f,%f input255=%f,%f\n",
            physicalOutputData[0], physicalOutputData[1], clientInput[0], clientInput[3],
            clientInput[1], clientInput[4], clientInput[2], clientInput[5]);
        return 5;
    }

    const auto leftEndpoint = "virtual:TimoxVasio:" + std::to_string(pid) + ":output:1";
    const auto rightEndpoint = "virtual:TimoxVasio:" + std::to_string(pid) + ":output:2";
    if (!runtime->SetCorrelationPair(leftEndpoint, rightEndpoint)) return 8;
    for (std::uint32_t block = 0; block < 2400; ++block) {
        if (!pinned->WriteClientOutput(clientOutput, frames)) return 9;
        runtime->Process(physicalInputs, physicalOutputs, frames);
    }
    auto correlation = runtime->ReadCorrelation();
    if (!correlation.active || !correlation.hasSignal || !closeTo(correlation.correlation, -1.0f)) {
        std::fprintf(stderr, "Expected L/R anti-correlation -1, got active=%d signal=%d value=%f\n",
            correlation.active, correlation.hasSignal, correlation.correlation);
        return 10;
    }

    clientOutput[0] = clientOutput[3] = 0.0f;
    clientOutput[1] = clientOutput[4] = 0.0f;
    for (std::uint32_t block = 0; block < 2400; ++block) {
        if (!pinned->WriteClientOutput(clientOutput, frames)) return 11;
        runtime->Process(physicalInputs, physicalOutputs, frames);
    }
    correlation = runtime->ReadCorrelation();
    if (!correlation.active || correlation.hasSignal) {
        std::fprintf(stderr, "Expected explicit no-signal correlation state.\n");
        return 12;
    }
    runtime->StopCorrelation();
    if (runtime->ReadCorrelation().active) return 13;
    // A client without a route still advances on each physical clock cycle.
    // Its virtual inputs are silent and physical outputs stay silent.
    AudioRoutingLayout noRouteLayout;
    noRouteLayout.physicalDriverId = "{driver-1}";
    noRouteLayout.sampleRate = 48000;
    noRouteLayout.bufferFrames = frames;
    noRouteLayout.physicalInputChannels = 1;
    noRouteLayout.physicalOutputChannels = 1;
    noRouteLayout.clients.push_back(client);
    auto noRouteRuntime = AudioRoutingRuntime::Create(std::move(noRouteLayout), error);
    if (!noRouteRuntime || !noRouteRuntime->RoutedPhysicalInputChannels().empty() ||
        !noRouteRuntime->RoutedPhysicalOutputChannels().empty()) return 15;
    while (pinned->WaitForClientSignal(0)) {}
    float staleInput[frames * 3]{};
    while (pinned->ClientInputAvailable() >= frames)
        pinned->ReadClientInput(staleInput, frames);
    for (int cycle = 0; cycle < 2; ++cycle) {
        if (!pinned->WriteClientOutput(clientOutput, frames)) return 16;
        float output[frames]{1.0f, 1.0f};
        float* outputs[]{output};
        noRouteRuntime->Process(nullptr, outputs, frames);
        float input[frames * 3]{};
        if (!pinned->WaitForClientSignal(0) ||
            pinned->ClientOutputAvailable() != 0 ||
            pinned->ReadClientInput(input, frames) != frames ||
            !closeTo(output[0], 0.0f) || !closeTo(output[1], 0.0f)) return 17;
        for (float sample : input) if (!closeTo(sample, 0.0f)) {
            std::fprintf(stderr, "No-route input not silent: cycle=%d sample=%f\n", cycle, sample);
            return 18;
        }
    }
    auto stageCounters = noRouteRuntime->ConsumeStageCounters();
    if (stageCounters.clientRead.samples || stageCounters.routing.samples) return 19;
    for (int cycle = 0; cycle < 16; ++cycle)
        noRouteRuntime->Process(nullptr, nullptr, frames);
    stageCounters = noRouteRuntime->ConsumeStageCounters();
    if (stageCounters.clientRead.samples || stageCounters.routing.samples) return 20;
    noRouteRuntime->SetStageMeasurementsEnabled(true);
    for (int cycle = 0; cycle < 16; ++cycle)
        noRouteRuntime->Process(nullptr, nullptr, frames);
    stageCounters = noRouteRuntime->ConsumeStageCounters();
    if (stageCounters.clientRead.samples != 1 || stageCounters.routing.samples != 1) return 21;
    noRouteRuntime->SetStageMeasurementsEnabled(false);
    for (int cycle = 0; cycle < 16; ++cycle)
        noRouteRuntime->Process(nullptr, nullptr, frames);
    stageCounters = noRouteRuntime->ConsumeStageCounters();
    if (stageCounters.clientRead.samples || stageCounters.routing.samples) return 22;
    AudioRoutingLayout absentClientLayout;
    absentClientLayout.physicalDriverId = "{driver-1}";
    absentClientLayout.sampleRate = 48000;
    absentClientLayout.bufferFrames = frames;
    absentClientLayout.physicalInputChannels = 1;
    absentClientLayout.physicalOutputChannels = 1;
    auto absentClientRuntime = AudioRoutingRuntime::Create(std::move(absentClientLayout), error);
    if (!absentClientRuntime) return 23;
    absentClientRuntime->SetStageMeasurementsEnabled(true);
    for (int cycle = 0; cycle < 16; ++cycle)
        absentClientRuntime->Process(nullptr, nullptr, frames);
    stageCounters = absentClientRuntime->ConsumeStageCounters();
    if (stageCounters.clientRead.samples || stageCounters.routing.samples) return 24;
    auto engineMapping = AudioClientMapping::OpenEngine(1, pid, 48000);
    if (!engineMapping) return 25;
    auto enginePinned = std::shared_ptr<AudioClientMapping>(std::move(engineMapping));
    AudioRoutingLayout switchLayout;
    switchLayout.physicalDriverId = "{driver-1}";
    switchLayout.sampleRate = 48000;
    switchLayout.bufferFrames = frames;
    switchLayout.clients.push_back({{1, pid, L"probe.exe"}, enginePinned});
    auto switchRuntime = AudioRoutingRuntime::Create(std::move(switchLayout), error);
    if (!switchRuntime) return 26;
    switchRuntime->SetStageMeasurementsEnabled(true);
    if (!pinned->StageMeasurementsEnabled()) return 27;
    switchRuntime->SetStageMeasurementsEnabled(false);
    if (pinned->StageMeasurementsEnabled()) return 28;
    std::puts("PASS: physical/virtual routes transfer samples through the preallocated runtime.");
    return 0;
}
