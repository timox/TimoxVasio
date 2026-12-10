// The driver announces the channel counts the engine writes into its mapping.
// Neither the executable name nor application-profiles.json has any say.
#include "vasio_com_driver.h"

#include <windows.h>

#include <atomic>
#include <cstdio>
#include <fstream>
#include <future>
#include <string>

namespace {
constexpr std::uint32_t kRate = 48000;
constexpr std::uint32_t kFrames = 256;
std::atomic<int> gResetRequests{0};

void onBufferSwitch(long, ASIOBool) {}
void onSampleRateChanged(ASIOSampleRate) {}
long onMessage(long selector, long value, void*, double*) {
    if (selector == kAsioSelectorSupported) return value == kAsioResetRequest ? 1 : 0;
    if (selector == kAsioResetRequest) { gResetRequests.fetch_add(1); return 1; }
    return 0;
}
ASIOTime* onBufferSwitchTimeInfo(ASIOTime* time, long, ASIOBool) { return time; }
ASIOCallbacks gCallbacks{onBufferSwitch, onSampleRateChanged, onMessage, onBufferSwitchTimeInfo};

bool fail(const char* message) {
    std::fprintf(stderr, "FAIL: %s\n", message);
    return false;
}

// A profile naming this very executable with other counts: it must be ignored.
bool writeMisleadingProfile() {
    wchar_t temp[MAX_PATH]{};
    wchar_t executable[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, temp) || !GetModuleFileNameW(nullptr, executable, MAX_PATH)) return false;
    const std::wstring root = std::wstring(temp) + L"DriverAnnouncedChannelsTests-" +
        std::to_wstring(GetCurrentProcessId());
    CreateDirectoryW(root.c_str(), nullptr);
    CreateDirectoryW((root + L"\\TimoxVasio").c_str(), nullptr);
    std::wstring wideName(executable);
    wideName = wideName.substr(wideName.find_last_of(L"\\/") + 1);
    std::string name;
    for (const wchar_t c : wideName) name.push_back(static_cast<char>(c));
    std::ofstream file(root + L"\\TimoxVasio\\application-profiles.json", std::ios::binary);
    file << "{\"version\": 1, \"profiles\": [{\"processName\": \""
         << name
         << "\", \"inputChannels\": 2, \"outputChannels\": 2}]}";
    file.close();
    return file.good() && SetEnvironmentVariableW(L"LOCALAPPDATA", root.c_str()) != FALSE;
}

// Plays the engine: attaches the client mapping as VasioClientManager::Scan does.
std::future<std::unique_ptr<AudioClientMapping>> attachEngine(std::uint32_t driverId,
    long inputs, long outputs) {
    return std::async(std::launch::async, [=]() {
        const ULONGLONG deadline = GetTickCount64() + 2000;
        while (GetTickCount64() < deadline) {
            auto engine = AudioClientMapping::OpenEngine(driverId, GetCurrentProcessId(), 0);
            if (engine) {
                engine->SetSampleRate(kRate);
                engine->SetBlockFrames(kFrames);
                engine->SetAnnouncedChannels(inputs, outputs);
                engine->SetEngineAttached(true);
                engine->SignalClient();
                return engine;
            }
            Sleep(2);
        }
        return std::unique_ptr<AudioClientMapping>{};
    });
}

VASIODriver* createDriver(std::uint32_t driverId) {
    HRESULT result = S_OK;
    auto* driver = new VASIODriver(nullptr, &result, static_cast<int>(driverId));
    driver->AddRef();
    return driver;
}

bool expectChannels(VASIODriver* driver, long inputs, long outputs) {
    long announcedInputs = 0, announcedOutputs = 0;
    if (driver->getChannels(&announcedInputs, &announcedOutputs) != ASE_OK ||
        announcedInputs != inputs || announcedOutputs != outputs) {
        std::fprintf(stderr, "expected %ld/%ld channels, got %ld/%ld\n",
            inputs, outputs, announcedInputs, announcedOutputs);
        return false;
    }
    ASIOChannelInfo info{};
    info.isInput = ASIOTrue;
    info.channel = inputs - 1;
    if (driver->getChannelInfo(&info) != ASE_OK) return fail("last input channel refused");
    info.channel = inputs;
    if (driver->getChannelInfo(&info) != ASE_InvalidParameter) return fail("input past the count accepted");
    info.isInput = ASIOFalse;
    info.channel = outputs - 1;
    if (driver->getChannelInfo(&info) != ASE_OK) return fail("last output channel refused");
    info.channel = outputs;
    if (driver->getChannelInfo(&info) != ASE_InvalidParameter) return fail("output past the count accepted");
    return true;
}

bool TestDriverAnnouncesEngineChannels() {
    constexpr std::uint32_t driverId = 0xFF41;
    auto* driver = createDriver(driverId);
    auto engineFuture = attachEngine(driverId, 6, 4);
    const bool initialized = driver->init(nullptr) == ASIOTrue;
    auto engine = engineFuture.get();
    bool passed = initialized && engine && engine->EngineAttached();
    if (!passed) fail("engine did not attach the driver");
    passed = passed && expectChannels(driver, 6, 4);
    driver->Release();
    return passed;
}

bool TestUnattachedDriverKeepsDefault() {
    constexpr std::uint32_t driverId = 0xFF42;
    auto* driver = createDriver(driverId);
    const bool passed = driver->init(nullptr) == ASIOTrue &&
        expectChannels(driver, static_cast<long>(AudioClientMapping::kChannelCount),
            static_cast<long>(AudioClientMapping::kChannelCount));
    driver->Release();
    return passed;
}

bool TestChannelChangeRequestsReset() {
    constexpr std::uint32_t driverId = 0xFF43;
    gResetRequests.store(0);
    auto* driver = createDriver(driverId);
    auto engineFuture = attachEngine(driverId, 6, 4);
    bool passed = driver->init(nullptr) == ASIOTrue;
    auto engine = engineFuture.get();
    passed = passed && engine && expectChannels(driver, 6, 4);
    ASIOBufferInfo infos[2]{};
    infos[0].isInput = ASIOTrue;
    infos[1].isInput = ASIOFalse;
    passed = passed && driver->createBuffers(infos, 2, kFrames, &gCallbacks) == ASE_OK;
    if (!passed) fail("buffers not created");
    std::unique_ptr<AudioClientMapping> audio;
    if (passed) {
        audio = AudioClientMapping::OpenEngine(driverId, GetCurrentProcessId(), 0);
        passed = audio && audio->AckAudioGeneration(kRate, kFrames);
        if (!passed) fail("audio generation not acknowledged");
    }
    passed = passed && driver->start() == ASE_OK;
    if (passed) {
        // Same counts again: no reset.
        engine->SetAnnouncedChannels(6, 4);
        engine->SignalClient();
        Sleep(400);
        if (gResetRequests.load() != 0) passed = fail("reset requested without a channel change");
    }
    if (passed) {
        engine->SetAnnouncedChannels(8, 4);
        engine->SignalClient();
        const ULONGLONG deadline = GetTickCount64() + 2000;
        while (gResetRequests.load() == 0 && GetTickCount64() < deadline) Sleep(5);
        Sleep(400);
        if (gResetRequests.load() != 1) {
            std::fprintf(stderr, "expected one reset request, got %d\n", gResetRequests.load());
            passed = false;
        }
    }
    // The host answers the reset: it releases the buffers and initializes again.
    passed = passed && driver->stop() == ASE_OK && driver->disposeBuffers() == ASE_OK &&
        driver->init(nullptr) == ASIOTrue && expectChannels(driver, 8, 4);
    driver->stop();
    driver->disposeBuffers();
    driver->Release();
    return passed;
}
}

int main() {
    if (!writeMisleadingProfile()) {
        std::fprintf(stderr, "could not prepare the misleading application profile\n");
        return 1;
    }
    bool passed = true;
    if (!TestDriverAnnouncesEngineChannels()) { passed = false; fail("TestDriverAnnouncesEngineChannels"); }
    if (!TestUnattachedDriverKeepsDefault()) { passed = false; fail("TestUnattachedDriverKeepsDefault"); }
    if (!TestChannelChangeRequestsReset()) { passed = false; fail("TestChannelChangeRequestsReset"); }
    if (passed) std::puts("PASS: the driver announces the engine's channel counts and resets on change.");
    return passed ? 0 : 1;
}
