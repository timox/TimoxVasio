#include "audio_transport.h"
#include "asio_sync_budget.h"

#include <windows.h>
#include <objbase.h>
#include <iasiodrv.h>

#include <array>
#include <algorithm>
#include <cstdio>
#include <future>
#include <string>
#include <vector>


namespace {
constexpr long kFrames = 256;
long channelsPerDirection = 3;
volatile LONG gFrames = kFrames;
std::array<long, 3> gSelectedChannels{};
std::vector<ASIOBufferInfo> gBuffers;
HANDLE gCallbackEvent = nullptr;
HANDLE gResetEvent = nullptr;
volatile LONG gCallbackErrors = 0;
volatile LONG gLatencyChanges = 0;
volatile LONG gResetRequests = 0;
IASIO* gDriver = nullptr;
bool gSelfStop = false;
bool gSelfStopReleases = false;
volatile LONG gSelfStopResult = 0;
bool gResetStops = false;
volatile LONG gResetStopResult = 0;

bool profileTurns = false;
volatile LONG64 callbackStart = 0, callbackEnd = 0, injectedTicks = 0;
LONG64 timestamp() {
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    return now.QuadPart;
}

void bufferSwitch(long index, ASIOBool) {
    if (profileTurns) {
        const auto start = timestamp();
        InterlockedExchange64(&callbackStart, start);
        const auto delay = InterlockedCompareExchange64(&injectedTicks, 0, 0);
        while (timestamp() - start < delay) YieldProcessor();
    }
    const auto frames = InterlockedCompareExchange(&gFrames, 0, 0);
    for (const auto& info : gBuffers) {
        auto* samples = static_cast<float*>(info.buffers[index]);
        if (!samples) { InterlockedIncrement(&gCallbackErrors); continue; }
        const float value = static_cast<float>(info.channelNum + 1) * 0.01f;
        if (info.isInput) {
            for (long frame = 0; frame < frames; ++frame)
                if (samples[frame] != value) InterlockedIncrement(&gCallbackErrors);
        } else {
            const float output = static_cast<float>(info.channelNum + 1) * 0.1f;
            for (long frame = 0; frame < frames; ++frame) samples[frame] = output;
        }
    }
    if (gSelfStop && InterlockedCompareExchange(&gSelfStopResult, 1, 0) == 0) {
        const auto stopped = gDriver->stop();
        const auto disposed = gDriver->disposeBuffers();
        InterlockedExchange(&gSelfStopResult,
            stopped == ASE_InvalidMode && disposed == ASE_InvalidMode ? 2 : -1);
        if (gSelfStopReleases) {
            gDriver->Release();
            gDriver = nullptr;
        }
    }
    if (profileTurns) {
        InterlockedExchange64(&callbackEnd, timestamp());
        return;
    }
    SetEvent(gCallbackEvent);
}

void sampleRateChanged(ASIOSampleRate) {}
long asioMessages(long selector, long value, void*, double*) {
    if (selector == kAsioSelectorSupported)
        return value == kAsioResetRequest || value == kAsioLatenciesChanged ? 1 : 0;
    if (selector == kAsioLatenciesChanged) {
        InterlockedIncrement(&gLatencyChanges);
        return 1;
    }
    if (selector == kAsioResetRequest) {
        InterlockedIncrement(&gResetRequests);
        if (gResetStops) {
            const auto stopped = gDriver->stop();
            const auto disposed = gDriver->disposeBuffers();
            InterlockedExchange(&gResetStopResult,
                stopped == ASE_OK && disposed == ASE_OK ? 1 : -1);
        }
        if (gResetEvent) SetEvent(gResetEvent);
        return 1;
    }
    return 0;
}
ASIOTime* bufferSwitchTimeInfo(ASIOTime*, long index, ASIOBool direct) {
    bufferSwitch(index, direct);
    return nullptr;
}

bool measureResponse(AudioClientMapping& engine, const std::vector<float>& input) {
    LARGE_INTEGER hz{};
    if (!QueryPerformanceFrequency(&hz)) return false;
    const auto period = hz.QuadPart * kFrames / 48000;
    const auto budget = asioSyncBudget(hz.QuadPart, kFrames, 48000);
    if (budget != hz.QuadPart / 400 || budget > period / 2 ||
        asioSyncBudget(hz.QuadPart, 128, 48000) != hz.QuadPart * 128 / 96000) return false;
    engine.AnnounceSynchronousTurn(true);
    using Phase = AudioClientMapping::Phase;
    constexpr unsigned phaseCount = static_cast<unsigned>(Phase::Count);
    std::uint64_t totals[phaseCount]{}, samples[phaseCount]{}, crossings[phaseCount]{};
    using Sync = AudioClientMapping::SyncResult;
    for (int delay : {0, 400, 2000, 3500}) {
        for (auto limit : {hz.QuadPart / 4000, budget}) {
            InterlockedExchange64(&injectedTicks, hz.QuadPart * delay / 1000000);
            std::vector<double> wake, host, total;
            const int count = delay >= 2000 ? 8 : 256;
            const auto misses = engine.ClientOutputUnderruns();
            const auto before = engine.SyncCount(Sync::BeforeCallback);
            const auto during = engine.SyncCount(Sync::InCallback);
            const auto observedLate = engine.SyncCount(Sync::ObservedLate);
            const auto successes = engine.SyncCount(Sync::Ready);
            int late = 0;
            for (int i = 0; i < count; ++i) {
                auto turn = engine.BeginEngineTurn();
                if (turn.input < 0 || turn.output >= 0) return false;
                std::copy_n(input.data(), kFrames, engine.Plane(true, turn.input, 0));
                const auto t = timestamp();
                engine.PublishInputs(turn, t);
                const bool ready = engine.FinishSynchronousTurn(turn, t + limit);
                const auto observed = timestamp();
                if (!ready) {
                    ++late;
                    // Test only. Let the worker finish before sampling the failed turn.
                    while (!engine.ClientOutputAvailable()) {
                        if (timestamp() - t > hz.QuadPart) return false;
                        YieldProcessor();
                    }
                }
                const auto start = InterlockedCompareExchange64(&callbackStart, 0, 0);
                const auto end = InterlockedCompareExchange64(&callbackEnd, 0, 0);
                if (start < t || end < start || (ready && observed < end)) return false;
                wake.push_back((start-t)*1.e6/hz.QuadPart);
                host.push_back((end-start)*1.e6/hz.QuadPart);
                total.push_back(((ready ? observed : timestamp())-t)*1.e6/hz.QuadPart);
                while (timestamp() - t < period) {
                    if (timestamp() - t < period / 2) Sleep(1);
                    else YieldProcessor();
                }
            }
            engine.BeginEngineTurn(); // collect the last completed turn without publishing a request
            std::uint64_t attributed = 0;
            for (unsigned j = 0; j < phaseCount; ++j) {
                const auto& p = engine.Timing(static_cast<Phase>(j));
                const auto n = p.samples.load() - samples[j];
                const auto ticks = p.ticks.load() - totals[j];
                const auto crossed = p.crossed.load() - crossings[j];
                if (n) std::printf("phase %s n=%llu avg=%.2fus crossed=%llu\n",
                    AudioClientMapping::phaseNames[j], n, ticks * 1.e6 / hz.QuadPart / n, crossed);
                if (j <= static_cast<unsigned>(Phase::Return) && n != static_cast<unsigned>(count)) return false;
                attributed += crossed;
                samples[j] += n; totals[j] += ticks; crossings[j] += crossed;
            }
            if (attributed != static_cast<unsigned>(late)) return false;
            const auto noEntry = engine.SyncCount(Sync::BeforeCallback)-before;
            const auto noReturn = engine.SyncCount(Sync::InCallback)-during;
            const auto finished = engine.SyncCount(Sync::ObservedLate)-observedLate;
            std::printf("worker=%s noEntry=%llu noReturn=%llu observedLate=%llu\n",
                engine.WorkerPriority(), noEntry, noReturn, finished);
            if (noEntry + noReturn + finished != static_cast<unsigned>(late) ||
                engine.SyncCount(Sync::Ready) - successes != static_cast<unsigned>(count-late) ||
                engine.ClientOutputUnderruns() - misses != static_cast<unsigned>(late) ||
                (hz.QuadPart * delay / 1000000 > limit && late != count)) return false;
            for (auto* values : {&wake, &host, &total}) std::sort(values->begin(), values->end());
            std::printf("response limit=%.1fus injected=%d misses=%d/%d wake_p50/p99=%.1f/%.1f host=%.1f/%.1f total=%.1f/%.1f max=%.1f us\n",
                limit*1.e6/hz.QuadPart, delay, late, count, wake[count/2], wake[count*99/100],
                host[count/2], host[count*99/100], total[count/2], total[count*99/100], total.back());
        }
    }
    return !gCallbackErrors;
}

bool sendInput(AudioClientMapping& mapping, const std::vector<float>& input, unsigned frames) {
    if (!mapping.PlaneFrames()) return mapping.WriteEngineInput(input.data(), frames) && mapping.SignalClient();
    const auto turn = mapping.BeginEngineTurn();
    if (mapping.PlaneFrames() != frames || turn.input != 0 || turn.output != -1) return false;
    for (unsigned slot = 0; slot < mapping.InputStride(); ++slot)
        for (unsigned frame = 0; frame < frames; ++frame)
            mapping.Plane(true, 0, slot)[frame] = input[frame * mapping.InputStride() + slot];
    mapping.PublishInputs(turn);
    std::printf("Testing mapped ASIO planes.\n");
    return true;
}

bool waitOutput(AudioClientMapping& mapping) {
    const ULONGLONG deadline = GetTickCount64() + 3000;
    while (GetTickCount64() < deadline) {
        if (mapping.ClientOutputAvailable() >= kFrames) return true;
        Sleep(1);
    }
    return false;
}

// Simulate the engine publishing a runtime for the new generation before acking it.
std::future<std::unique_ptr<AudioClientMapping>> acknowledgeNextGeneration(
    std::uint64_t previousEpoch, int driverId) {
    return std::async(std::launch::async, [previousEpoch, driverId]() {
        const ULONGLONG deadline = GetTickCount64() + 3000;
        while (GetTickCount64() < deadline) {
            auto next = AudioClientMapping::OpenEngine(
                static_cast<std::uint32_t>(driverId), GetCurrentProcessId(), 0);
            if (next && next->AudioEpoch() > previousEpoch &&
                next->AckAudioGeneration(next->SampleRate(), next->BlockFrames()))
                return next;
            Sleep(2);
        }
        return std::unique_ptr<AudioClientMapping>{};
    });
}

bool verifyBufferLimits(IASIO* driver, ASIOCallbacks* callbacks) {
    // This probe's engine never changes the counts: the driver keeps kChannelCount.
    struct { long inputs, outputs; } const announcedChannels{
        static_cast<long>(AudioClientMapping::kChannelCount),
        static_cast<long>(AudioClientMapping::kChannelCount)};
    std::array<ASIOBufferInfo, 513> requests{};
    for (long channel = 0; channel < announcedChannels.inputs; ++channel) {
        requests[channel].isInput = ASIOTrue;
        requests[channel].channelNum = channel;
    }
    for (long channel = 0; channel < announcedChannels.outputs; ++channel) {
        const auto index = announcedChannels.inputs + channel;
        requests[index].isInput = ASIOFalse;
        requests[index].channelNum = channel;
    }
    const long totalChannels = announcedChannels.inputs + announcedChannels.outputs;
    if (driver->createBuffers(requests.data(), totalChannels, kFrames, callbacks) != ASE_OK) return false;
    if (driver->disposeBuffers() != ASE_OK) return false;
    if (driver->createBuffers(requests.data(), 513, kFrames, callbacks) != ASE_InvalidParameter) return false;

    for (const auto direction : {ASIOTrue, ASIOFalse}) {
        ASIOBufferInfo invalid{};
        invalid.isInput = direction;
        invalid.channelNum = direction == ASIOTrue
            ? announcedChannels.inputs : announcedChannels.outputs;
        if (driver->createBuffers(&invalid, 1, kFrames, callbacks) != ASE_InvalidParameter) return false;
    }

    std::array<ASIOBufferInfo, 2> duplicate{};
    duplicate[0].isInput = duplicate[1].isInput = ASIOTrue;
    duplicate[0].channelNum = duplicate[1].channelNum = 0;
    return driver->createBuffers(duplicate.data(), 2, kFrames, callbacks) == ASE_InvalidParameter;
}
}

int wmain(int argc, wchar_t** argv) {
    profileTurns = argc == 6 && std::wstring(argv[5]) == L"--response";
    if (profileTurns && GetEnvironmentVariableW(L"TIMOX_TEST_SHARED_CPU", nullptr, 0)) {
        DWORD_PTR mask{}, system{};
        if (!GetProcessAffinityMask(GetCurrentProcess(), &mask, &system) || !mask ||
            !SetProcessAffinityMask(GetCurrentProcess(), mask & (~mask + 1))) return 21;
        std::puts("Test only: one logical processor");
    }
    const bool mono = profileTurns || (argc == 6 && std::wstring(argv[5]) == L"--mono");
    const bool stereo = argc == 6 && std::wstring(argv[5]) == L"--stereo";
    channelsPerDirection = mono ? 1 : stereo ? 2 : 3;
    gBuffers.resize(2 * channelsPerDirection);
    const bool expectUnavailable = argc == 6 && std::wstring(argv[5]) == L"--expect-unavailable";
    const bool expectReset = argc == 6 && std::wstring(argv[5]) == L"--expect-reset";
    const bool selfStop = argc == 6 && std::wstring(argv[5]) == L"--self-stop";
    const bool selfStopReleases = argc == 6 && std::wstring(argv[5]) == L"--self-stop-release";
    const bool releaseBeforeReset = argc == 6 && std::wstring(argv[5]) == L"--release-before-reset";
    const bool resetStops = argc == 6 && std::wstring(argv[5]) == L"--reset-stops";
    const bool reinitAfterDetach = argc == 6 && std::wstring(argv[5]) == L"--reinit-after-detach";
    if ((argc != 5 && !mono && !stereo && !expectUnavailable && !expectReset && !selfStop && !selfStopReleases &&
         !releaseBeforeReset && !resetStops && !reinitAfterDetach) ||
        std::wstring(argv[1]) != L"--dll" || std::wstring(argv[3]) != L"--id") {
        std::fwprintf(stderr, L"Usage: DriverAudioProbe --dll <path> --id 1 [--expect-unavailable|--expect-reset]\n");
        return 2;
    }
    const int driverId = _wtoi(argv[4]);
    if (driverId != 1) return 2;
    constexpr wchar_t clsidText[] = L"{A4D39126-78CB-4D89-9E0A-54494D4F5856}";
    CLSID clsid{};
    if (FAILED(CLSIDFromString(clsidText, &clsid))) return 3;

    HMODULE module = LoadLibraryW(argv[2]);
    if (!module) { std::fwprintf(stderr, L"LoadLibraryW failed: %lu\n", GetLastError()); return 4; }
    using GetClassObject = HRESULT (WINAPI*)(REFCLSID, REFIID, void**);
    auto getClassObject = reinterpret_cast<GetClassObject>(GetProcAddress(module, "DllGetClassObject"));
    if (!getClassObject) { FreeLibrary(module); return 5; }
    IClassFactory* factory = nullptr;
    if (FAILED(getClassObject(clsid, IID_IClassFactory, reinterpret_cast<void**>(&factory)))) {
        FreeLibrary(module); return 6;
    }
    IASIO* driver = nullptr;
    const HRESULT created = factory->CreateInstance(nullptr, clsid, reinterpret_cast<void**>(&driver));
    factory->Release();
    if (FAILED(created) || !driver) { FreeLibrary(module); return 7; }
    gDriver = driver;
    gSelfStop = selfStop || selfStopReleases;
    gSelfStopReleases = selfStopReleases;
    gResetStops = resetStops;

    long inputChannels = 0;
    long outputChannels = 0;
    // This probe's engine never changes the counts: the driver keeps kChannelCount.
    struct { long inputs, outputs; } const announcedChannels{
        static_cast<long>(AudioClientMapping::kChannelCount),
        static_cast<long>(AudioClientMapping::kChannelCount)};
    if (driver->getChannels(&inputChannels, &outputChannels) != ASE_OK ||
        inputChannels != announcedChannels.inputs || outputChannels != announcedChannels.outputs) {
        std::fprintf(stderr, "expected %ld/%ld ASIO channels, got %ld/%ld\n",
                     announcedChannels.inputs, announcedChannels.outputs,
                     inputChannels, outputChannels);
        driver->Release();
        FreeLibrary(module);
        return 9;
    }
    ASIOChannelInfo highChannel{};
    highChannel.isInput = ASIOTrue;
    highChannel.channel = announcedChannels.inputs - 1;
    if (driver->getChannelInfo(&highChannel) != ASE_OK) {
        driver->Release();
        FreeLibrary(module);
        return 10;
    }
    highChannel.isInput = ASIOFalse;
    highChannel.channel = announcedChannels.outputs - 1;
    if (driver->getChannelInfo(&highChannel) != ASE_OK) {
        driver->Release();
        FreeLibrary(module);
        return 10;
    }

    if (expectUnavailable) {
        const bool refused = driver->init(GetConsoleWindow()) == ASIOFalse;
        char error[128]{};
        driver->getErrorMessage(error);
        const bool passed = refused && std::string(error).find("not connected") != std::string::npos;
        driver->Release();
        FreeLibrary(module);
        if (!passed) {
            std::fprintf(stderr, "driver did not report a missing engine connection\n");
            return 8;
        }
        std::printf("PASS: TimoxVasio refuses initialization when the engine is absent.\n");
        return 0;
    }

    auto engineFuture = std::async(std::launch::async, [driverId]() {
        const auto pid = GetCurrentProcessId();
        const ULONGLONG deadline = GetTickCount64() + 2000;
        while (GetTickCount64() < deadline) {
            auto engine = AudioClientMapping::OpenEngine(static_cast<std::uint32_t>(driverId), pid, 0);
            if (engine) {
                engine->SetEngineAttached(true);
                return engine;
            }
            Sleep(2);
        }
        return std::unique_ptr<AudioClientMapping>{};
    });

    bool passed = driver->init(GetConsoleWindow()) == ASIOTrue;
    auto engine = engineFuture.get();
    passed = passed && engine != nullptr;
    if (passed) passed = engine->SetSampleRate(48000);
    if (passed) passed = driver->setSampleRate(48000.0) == ASE_OK;

    if (passed) {
        long in = 0, out = 0;
        auto reports = [&](long expectedIn, long expectedOut) {
            return driver->getLatencies(&in, &out) == ASE_OK && in == expectedIn && out == expectedOut;
        };
        const auto block = static_cast<long>(engine->BlockFrames());
        passed = reports(block, block);
        engine->SetAsioLatencies(728, 984);
        passed = passed && reports(728, 984 + block);
        engine->SetAsioLatencies(728, 408);
        passed = passed && reports(728, 408 + block);
        engine->SetAsioLatencies(123, LONG_MAX);
        passed = passed && reports(block, block);
        engine->SetAsioLatencies(-1, -1);
        passed = passed && reports(block, block);
        if (!passed) std::fprintf(stderr, "ASIO latency propagation failed: %ld/%ld\n", in, out);
    }

    const long commonChannels = (std::min)(announcedChannels.inputs, announcedChannels.outputs);
    gSelectedChannels = {{0, (std::min)(127L, commonChannels - 2), commonChannels - 1}};
    if (mono || stereo) gSelectedChannels = {{commonChannels - 1, 0, 1}};
    for (long index = 0; index < channelsPerDirection; ++index) {
        const long channel = gSelectedChannels[index];
        gBuffers[index] = {};
        gBuffers[index].isInput = ASIOTrue;
        gBuffers[index].channelNum = channel;
        gBuffers[channelsPerDirection + index] = {};
        gBuffers[channelsPerDirection + index].isInput = ASIOFalse;
        gBuffers[channelsPerDirection + index].channelNum = channel;
    }
    ASIOCallbacks callbacks{};
    callbacks.bufferSwitch = bufferSwitch;
    callbacks.sampleRateDidChange = sampleRateChanged;
    callbacks.asioMessage = asioMessages;
    callbacks.bufferSwitchTimeInfo = bufferSwitchTimeInfo;
    if (passed) passed = verifyBufferLimits(driver, &callbacks);
    if (passed) passed = driver->createBuffers(gBuffers.data(), static_cast<long>(gBuffers.size()), kFrames, &callbacks) == ASE_OK;
    gCallbackEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (expectReset || resetStops) gResetEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!gCallbackEvent) passed = false;
    if ((expectReset || resetStops) && !gResetEvent) passed = false;
    auto acknowledged = acknowledgeNextGeneration(engine ? engine->AudioEpoch() : 0, driverId);
    if (passed) passed = driver->start() == ASE_OK;
    auto activeEngine = acknowledged.get();
    passed = passed && activeEngine != nullptr;
    if (activeEngine) engine = std::move(activeEngine);

    if (passed && (mono || stereo)) {
        engine->SetAsioLatencies(728, 408);
        engine->SignalClient();
        const auto until = GetTickCount64() + 2000;
        while (!InterlockedCompareExchange(&gLatencyChanges, 0, 0) && GetTickCount64() < until)
            Sleep(1);
        long in = 0, out = 0;
        passed = gLatencyChanges == 1 && driver->getLatencies(&in, &out) == ASE_OK &&
            in == 728 && out == 408 + kFrames;
        if (passed && engine->PlaneFrames()) {
            engine->AnnounceSynchronousTurn(true);
            passed = driver->getLatencies(&in, &out) == ASE_OK && in == 728 && out == 408;
            engine->AnnounceSynchronousTurn(false);
            passed = passed && driver->getLatencies(&in, &out) == ASE_OK && in == 728 && out == 408 + kFrames;
        }
    }

    if (passed && reinitAfterDetach) {
        passed = engine->SetEngineAttached(false) &&
            driver->init(GetConsoleWindow()) == ASIOTrue &&
            driver->stop() == ASE_OK && driver->disposeBuffers() == ASE_OK;
        if (gCallbackEvent) CloseHandle(gCallbackEvent);
        driver->Release();
        engine.reset();
        FreeLibrary(module);
        if (!passed) {
            std::fprintf(stderr, "init replaced transport before the old worker joined.\n");
            return 8;
        }
        std::printf("PASS: init joined the old worker before replacing its transport.\n");
        return 0;
    }

    if (passed && releaseBeforeReset) {
        using CanUnload = HRESULT (WINAPI*)();
        const auto canUnload = reinterpret_cast<CanUnload>(GetProcAddress(module, "DllCanUnloadNow"));
        driver->Release();
        driver = nullptr;
        gDriver = nullptr;
        passed = canUnload && engine->SetSampleRate(44100) && engine->SignalClient();
        const ULONGLONG deadline = GetTickCount64() + 3000;
        while (passed && canUnload() != S_OK && GetTickCount64() < deadline) Sleep(2);
        passed = passed && canUnload() == S_OK;
        if (gCallbackEvent) CloseHandle(gCallbackEvent);
        engine.reset();
        FreeLibrary(module);
        if (!passed) {
            std::fprintf(stderr, "callback worker retained the COM object after its spontaneous stop.\n");
            return 8;
        }
        std::printf("PASS: callback worker joined after the host released its last reference.\n");
        return 0;
    }

    if (passed) {
        std::vector<float> input(kFrames * engine->InputStride());
        for (long frame = 0; frame < kFrames; ++frame)
            for (long channelIndex = 0; channelIndex < channelsPerDirection; ++channelIndex) {
                const auto channel = gSelectedChannels[channelIndex];
                input[frame * engine->InputStride() + engine->InputSlot(channel)] =
                    static_cast<float>(channel + 1) * 0.01f;
            }
        const bool direct = engine->PlaneFrames() == kFrames;
        if (profileTurns) passed = direct && measureResponse(*engine, input);
        else {
            passed = direct == engine->SupportsPlanes() && sendInput(*engine, input, kFrames);
            passed = passed && WaitForSingleObject(gCallbackEvent, 3000) == WAIT_OBJECT_0;
            passed = passed && waitOutput(*engine);
            std::vector<float> output(kFrames * engine->OutputStride());
            if (direct) {
                passed = passed && engine->BeginEngineTurn().output == 0;
                for (unsigned slot = 0; passed && slot < engine->OutputStride(); ++slot)
                    for (unsigned frame = 0; frame < kFrames; ++frame)
                        output[frame * engine->OutputStride() + slot] = engine->Plane(false, 0, slot)[frame];
            } else passed = passed && engine->ReadClientOutput(output.data(), kFrames) == kFrames;
            for (long frame = 0; frame < kFrames && passed; ++frame)
                for (long channelIndex = 0; channelIndex < channelsPerDirection; ++channelIndex) {
                    const auto channel = gSelectedChannels[channelIndex];
                    if (output[frame * engine->OutputStride() + engine->OutputSlot(channel)] !=
                        static_cast<float>(channel + 1) * 0.1f)
                        passed = false;
                }
            passed = passed && InterlockedCompareExchange(&gCallbackErrors, 0, 0) == 0;
            if (direct && passed && stereo && !gSelfStop) {
                // Complete the engine publication after stop, then consume its wakeup.
                // No signal is left for the restarted worker to discard the stale turn.
                const auto old = engine->BeginEngineTurn();
                passed = old.input == 1 && driver->stop() == ASE_OK;
                engine->PublishInputs(old);
                passed = passed && engine->WaitForClientSignal(0) && !engine->WaitForClientSignal(0);
                passed = passed && driver->start() == ASE_OK && waitOutput(*engine);
                passed = passed && WaitForSingleObject(gCallbackEvent, 0) == WAIT_TIMEOUT;
                passed = passed && sendInput(*engine, input, kFrames) &&
                    WaitForSingleObject(gCallbackEvent, 3000) == WAIT_OBJECT_0 && waitOutput(*engine) &&
                    InterlockedCompareExchange(&gCallbackErrors, 0, 0) == 0;
                if (passed) std::printf("PASS: planar restart without a pending wakeup.\n");
            }
        }
        if (gSelfStop) passed = passed && InterlockedCompareExchange(&gSelfStopResult, 0, 0) == 2;
    }

    if (selfStopReleases) {
        using CanUnload = HRESULT (WINAPI*)();
        const auto canUnload = reinterpret_cast<CanUnload>(GetProcAddress(module, "DllCanUnloadNow"));
        passed = passed && canUnload;
        const ULONGLONG deadline = GetTickCount64() + 3000;
        while (passed && canUnload() != S_OK && GetTickCount64() < deadline) Sleep(2);
        passed = passed && canUnload() == S_OK;
        if (gCallbackEvent) CloseHandle(gCallbackEvent);
        engine.reset();
        if (!passed) {
            std::fprintf(stderr, "callback self-stop retained the COM object.\n");
            return 8;
        }
        FreeLibrary(module);
        std::printf("PASS: host callback stopped and released its driver; worker was joined.\n");
        return 0;
    }

    if (passed && (expectReset || resetStops)) {
        passed = engine->SetSampleRate(44100) && engine->SetBlockFrames(512) &&
            engine->SignalClient();
        passed = passed && WaitForSingleObject(gResetEvent, 3000) == WAIT_OBJECT_0;
        if (resetStops) passed = passed && InterlockedCompareExchange(&gResetStopResult, 0, 0) == 1;
        AudioClientMapping::StatusSnapshot status{};
        passed = passed && AudioClientMapping::ReadStatusReadOnly(1, GetCurrentProcessId(), status) &&
            status.resetRequests == 1 && InterlockedCompareExchange(&gResetRequests, 0, 0) == 1;
        passed = passed && driver->stop() == ASE_OK && driver->disposeBuffers() == ASE_OK;
        passed = passed && driver->setSampleRate(44100.0) == ASE_OK;
        InterlockedExchange(&gFrames, 512);
        passed = passed && driver->createBuffers(gBuffers.data(), static_cast<long>(gBuffers.size()),
            512, &callbacks) == ASE_OK;
        auto nextAcknowledged = acknowledgeNextGeneration(engine->AudioEpoch(), driverId);
        if (passed) passed = driver->start() == ASE_OK;
        auto nextEngine = nextAcknowledged.get();
        passed = passed && nextEngine != nullptr;
        if (nextEngine) engine = std::move(nextEngine);
        if (passed) {
            std::vector<float> input(512 * engine->InputStride());
            for (long frame = 0; frame < 512; ++frame)
                for (long channelIndex = 0; channelIndex < channelsPerDirection; ++channelIndex) {
                    const auto channel = gSelectedChannels[channelIndex];
                    input[frame * engine->InputStride() + engine->InputSlot(channel)] =
                        static_cast<float>(channel + 1) * 0.01f;
                }
            passed = sendInput(*engine, input, 512) &&
                WaitForSingleObject(gCallbackEvent, 3000) == WAIT_OBJECT_0;
            passed = passed && InterlockedCompareExchange(&gCallbackErrors, 0, 0) == 0;
        }
    }

    if (driver->stop() != ASE_OK) passed = false;
    if (driver->disposeBuffers() != ASE_OK) passed = false;
    if (gCallbackEvent) CloseHandle(gCallbackEvent);
    if (gResetEvent) CloseHandle(gResetEvent);
    driver->Release();
    FreeLibrary(module);
    if (!passed) {
        std::fprintf(stderr, "TimoxVasio callback transport probe failed.\n");
        return 8;
    }
    std::printf((expectReset || resetStops)
        ? "PASS: TimoxVasio requested reset and reopened buffers at 44.1 kHz / 512 frames.\n"
        : "PASS: TimoxVasio ASIO callbacks exchange sparse channels through shared memory.\n");
    return 0;
}
