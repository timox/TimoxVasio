#include "physical_asio_host.h"
#include "asio_sync_budget.h"
#include "asio_error.h"
#include "asio_sample_conversion.h"
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
#include "audio_timebase.h"
#endif

#include <windows.h>
#include <tlhelp32.h>
#include <cwctype>
#include <string>
#include "asiolist.h"
#include "iasiodrv.h"

#include <array>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <limits>
#include <vector>

namespace {
using BufferDispatch = void (*)(void*, long, const ASIOTime*) noexcept;
std::atomic<void*> gActiveSession{nullptr};
BufferDispatch gBufferDispatch = nullptr;
std::atomic<bool>* gRateChanged = nullptr;
std::atomic<bool>* gResetRequested = nullptr;
std::atomic<bool> gLatencyChanged{false};
HWND gHostWindow = nullptr;   // the controller's window, given to the driver's init()

// The driver may call back from any thread: post once to wake the controller.
void wakeHost() noexcept { if (gHostWindow) PostMessageW(gHostWindow, WM_APP, 0, 0); }

void clearSessionSignals() noexcept {
    gRateChanged = nullptr;
    gResetRequested = nullptr;
    gLatencyChanged.store(false, std::memory_order_relaxed);
    gHostWindow = nullptr;
}

void dispatchBuffer(long index, const ASIOTime* timeInfo) noexcept {
    if (void* session = gActiveSession.load(std::memory_order_acquire))
        if (gBufferDispatch) gBufferDispatch(session, index, timeInfo);
}

void asioBufferSwitch(long index, ASIOBool) { dispatchBuffer(index, nullptr); }

ASIOTime* asioBufferSwitchTimeInfo(ASIOTime* timeInfo, long index, ASIOBool) {
    dispatchBuffer(index, timeInfo);
    return timeInfo;
}

void asioSampleRateChanged(ASIOSampleRate) {
    if (gRateChanged) gRateChanged->store(true, std::memory_order_release);
    wakeHost();
}

long asioMessage(long selector, long value, void*, double*) {
    if (selector == kAsioSelectorSupported)
        return value == kAsioSupportsTimeInfo || value == kAsioEngineVersion ||
            value == kAsioLatenciesChanged || value == kAsioResetRequest || value == kAsioBufferSizeChange ? 1 : 0;
    if (selector == kAsioLatenciesChanged) {
        gLatencyChanged.store(true, std::memory_order_release);
        wakeHost();
        return 1;
    }
    if (selector == kAsioSupportsTimeInfo) return 1;
    if (selector == kAsioEngineVersion) return 2;
    // The driver asks the host to stop, dispose and reopen (ASIO SDK): the controller reapplies.
    if (selector == kAsioResetRequest || selector == kAsioBufferSizeChange) {
        if (gResetRequested) gResetRequested->store(true, std::memory_order_release);
        wakeHost();
        return 1;
    }
    return 0;
}

}

namespace {
bool isOwnVasioDriver(const char* name) {
    if (!name) return false;
    return _stricmp(name, "TimoxVasio") == 0;
}

std::wstring wideAsioName(const char (&name)[32]) {
    const auto end = std::find(std::begin(name), std::end(name), '\0');
    const auto length = static_cast<int>(end - std::begin(name));
    if (length <= 0) return {};
    const int wideLength = MultiByteToWideChar(CP_ACP, 0, name, length, nullptr, 0);
    if (wideLength <= 0) return {};
    std::wstring result(static_cast<std::size_t>(wideLength), L'\0');
    if (MultiByteToWideChar(CP_ACP, 0, name, length, result.data(), wideLength) != wideLength)
        return {};
    return result;
}

void readChannelNames(IASIO& driver, long inputCount, long outputCount,
                      std::vector<std::wstring>& inputNames,
                      std::vector<std::wstring>& outputNames) {
    const auto readDirection = [&driver](long count, ASIOBool isInput,
                                         std::vector<std::wstring>& names) {
        names.clear();
        names.reserve(static_cast<std::size_t>(count));
        for (long channel = 0; channel < count; ++channel) {
            ASIOChannelInfo info{};
            info.channel = channel;
            info.isInput = isInput;
            names.push_back(driver.getChannelInfo(&info) == ASE_OK ? wideAsioName(info.name) : L"");
        }
    };
    readDirection(inputCount, ASIOTrue, inputNames);
    readDirection(outputCount, ASIOFalse, outputNames);
}

void resolveKnownPhysicalChannelNames(const std::string& driverName,
                                      long inputCount, long outputCount,
                                      std::vector<std::wstring>& outputNames) {
    // SSL's Windows ASIO driver returns "Out 3" through "Out 8" for the
    // SSL 12, even though those endpoints have fixed hardware roles. Keep
    // names supplied by the driver, and resolve only its generic labels.
    if (_stricmp(driverName.c_str(), "SSL ASIO Driver 1") != 0 ||
        inputCount != 16 || outputCount != 8 || outputNames.size() != 8 ||
        outputNames[0] != L"Mon L" || outputNames[1] != L"Mon R") return;

    constexpr std::array<const wchar_t*, 6> ssl12Names{
        L"Line 3", L"Line 4", L"Headphone A L", L"Headphone A R",
        L"Headphone B L", L"Headphone B R"
    };
    for (std::size_t index = 2; index < outputNames.size(); ++index) {
        const auto genericName = std::wstring(L"Out ") + std::to_wstring(index + 1);
        if (outputNames[index] == genericName)
            outputNames[index] = ssl12Names[index - 2];
    }
}
}

struct PhysicalAsioHost::Session {
    AsioDriverList drivers;
    int driverIndex = -1;
    std::wstring driverId;
    std::string physicalDriverName;
    IASIO* driver = nullptr;
    bool initialized = false;
    bool postOutput = false; // Queried before buffers; immutable while callbacks run.
    bool buffersCreated = false;
    bool started = false;
    std::uint32_t bufferFrames = 0;
    PhysicalAsioProcessCallback process = nullptr;
    void* processContext = nullptr;
    std::vector<ASIOBufferInfo> buffers;
    ASIOCallbacks callbacks{};
    bool hasClockOnlyBuffer = false;
    bool clockOnlyBufferIsOutput = false;
    std::size_t clockOnlyBufferIndex = 0;
    std::uint32_t clockOnlyBytesPerSample = 0;
    std::vector<ASIOChannelInfo> inputChannels;
    std::vector<ASIOChannelInfo> outputChannels;
    std::vector<AsioSampleConversion::DecodeBlockFn> inputDecoders;
    std::vector<AsioSampleConversion::EncodeBlockFn> outputEncoders;
    std::vector<float> inputSamples;
    std::vector<float> outputSamples;
    std::vector<const float*> inputPointers;
    std::vector<float*> outputPointers;
    std::atomic<bool> sampleRateChanged{false};
    std::atomic<bool> resetRequested{false};
    HWND hostWindow = nullptr;
    std::uint64_t timingFrequency = 0;
    std::uint64_t timingPeriodTicks = 0;
    AsioDeadlineHistory syncHistory;
    AsioTailMeter tailMeter;
    std::uint64_t previousCallbackStart = 0; // Physical callback thread only.
    std::atomic<std::uint64_t> timingCallbacks{0};
    std::atomic<std::uint64_t> timingDelayedStarts{0};
    std::atomic<std::uint64_t> timingOverruns{0};
    std::atomic<std::uint64_t> timingWorstTicks{0};
    std::atomic<bool> stageMeasurementsEnabled{false};
    std::uint32_t stageSampleIndex = 0; // Physical callback thread only.
    StageTimingAccumulator outputCopyTiming;
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
    double inputRate = 0;
    std::uint64_t framesPlayed = 0;
#endif

    void Process(long bufferIndex, [[maybe_unused]] const ASIOTime* timeInfo) noexcept {
        if (bufferIndex < 0 || bufferIndex > 1 || !process) return;
        LARGE_INTEGER callbackStart{};
        QueryPerformanceCounter(&callbackStart);
        const auto startTick = static_cast<std::uint64_t>(callbackStart.QuadPart);
        if (previousCallbackStart && startTick >= previousCallbackStart && timingPeriodTicks &&
            startTick - previousCallbackStart > timingPeriodTicks + timingPeriodTicks / 2)
            timingDelayedStarts.fetch_add(1, std::memory_order_relaxed);
        AsioCallbackWindow window(callbackStart.QuadPart, previousCallbackStart,
                                  timingPeriodTicks, timingFrequency, syncHistory);
        previousCallbackStart = startTick;
        const auto index = static_cast<std::size_t>(bufferIndex);
        const auto frames = bufferFrames;
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        auto position = framesPlayed;
        ASIOSamples driverPosition{};
        ASIOTimeStamp driverTime{};
        if (timeInfo && (timeInfo->timeInfo.flags & kSamplePositionValid)) {
            driverPosition = timeInfo->timeInfo.samplePosition;
            position = (static_cast<std::uint64_t>(driverPosition.hi) << 32) | driverPosition.lo;
        } else if (driver->getSamplePosition(&driverPosition, &driverTime) == ASE_OK) {
            position = (static_cast<std::uint64_t>(driverPosition.hi) << 32) | driverPosition.lo;
        }
        framesPlayed = position + frames;
        const auto callbackNs = static_cast<std::int64_t>(
            (startTick / timingFrequency) * 1'000'000'000ull +
            (startTick % timingFrequency) * 1'000'000'000ull / timingFrequency);
        AudioTimebase::Shared().Publish(position, callbackNs);
#endif
        const auto inputCount = inputChannels.size();
        const auto outputCount = outputChannels.size();
        std::fill(inputPointers.begin(), inputPointers.end(), nullptr);
        std::fill(outputPointers.begin(), outputPointers.end(), nullptr);
        for (std::size_t channel = 0; channel < inputCount; ++channel) {
            const auto& info = inputChannels[channel];
            auto* destination = inputSamples.data() + channel * frames;
            const auto* source = static_cast<const std::uint8_t*>(buffers[channel].buffers[index]);
            inputDecoders[channel](destination, source, frames);
            inputPointers[static_cast<std::size_t>(info.channel)] = destination;
        }
        for (std::size_t channel = 0; channel < outputCount; ++channel) {
            auto* destination = outputSamples.data() + channel * frames;
            std::fill_n(destination, frames, 0.0f);
            outputPointers[static_cast<std::size_t>(outputChannels[channel].channel)] = destination;
        }
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        if (!inputPointers.empty())
            AudioTimebase::Shared().input1.Process(inputPointers.front(), frames, inputRate, callbackNs);
#endif
        process(inputPointers.data(), outputPointers.data(), frames, processContext);
        const bool sampleOutputCopy = stageMeasurementsEnabled.load(std::memory_order_relaxed) &&
            (++stageSampleIndex % 16u == 0);
        LARGE_INTEGER outputCopyStart{};
        if (sampleOutputCopy || window.decided) QueryPerformanceCounter(&outputCopyStart);
        const auto outputBase = inputCount;
        for (std::size_t channel = 0; channel < outputCount; ++channel) {
            const auto& info = outputChannels[channel];
            auto* destination = static_cast<std::uint8_t*>(buffers[outputBase + channel].buffers[index]);
            const auto* source = outputPointers[static_cast<std::size_t>(info.channel)];
            if (source) outputEncoders[channel](destination, source, frames);
            else std::memset(destination, 0, static_cast<std::size_t>(frames) *
                AsioSampleConversion::BytesPerSample(info.type));
        }
        if (hasClockOnlyBuffer && clockOnlyBufferIsOutput) {
            auto* destination = static_cast<std::uint8_t*>(buffers[clockOnlyBufferIndex].buffers[index]);
            std::memset(destination, 0, static_cast<std::size_t>(frames) * clockOnlyBytesPerSample);
        }
        if (postOutput) driver->outputReady();
        if (sampleOutputCopy && outputCount > 0) {
            LARGE_INTEGER outputCopyEnd{};
            QueryPerformanceCounter(&outputCopyEnd);
            if (outputCopyEnd.QuadPart >= outputCopyStart.QuadPart)
                outputCopyTiming.Add(static_cast<std::uint64_t>(outputCopyEnd.QuadPart - outputCopyStart.QuadPart));
        }
        LARGE_INTEGER callbackEnd{};
        QueryPerformanceCounter(&callbackEnd);
        window.finish(callbackEnd.QuadPart);
        tailMeter.record(window.start, window.period, window.limit, window.decided,
                         window.mixed, outputCopyStart.QuadPart, callbackEnd.QuadPart);
        const auto endTick = static_cast<std::uint64_t>(callbackEnd.QuadPart);
        if (endTick >= startTick) {
            const auto elapsed = endTick - startTick;
            if (timingPeriodTicks && elapsed > timingPeriodTicks)
                timingOverruns.fetch_add(1, std::memory_order_relaxed);
            auto worst = timingWorstTicks.load(std::memory_order_relaxed);
            if (elapsed > worst) timingWorstTicks.compare_exchange_strong(worst, elapsed,
                std::memory_order_relaxed, std::memory_order_relaxed);
        }
        timingCallbacks.fetch_add(1, std::memory_order_relaxed);
    }

    ~Session() {
        if (!driver) return;
        if (started) {
            driver->stop();
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
            AudioTimebase::Shared().End();
#endif
        }
        if (buffersCreated) driver->disposeBuffers();
        if (gActiveSession.load(std::memory_order_acquire) == this) {
            gActiveSession.store(nullptr, std::memory_order_release);
            clearSessionSignals();
        }
        drivers.asioCloseDriver(driverIndex);
    }
};

namespace {
std::string narrow(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    std::string result(static_cast<std::size_t>((std::max)(size, 0)), '\0');
    if (size > 0) WideCharToMultiByte(CP_UTF8, 0, text.c_str(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
    return result;
}

std::wstring lower(std::wstring text) {
    std::transform(text.begin(), text.end(), text.begin(), [](wchar_t c) { return static_cast<wchar_t>(towlower(c)); });
    return text;
}

std::wstring inprocServerPath(const std::wstring& clsid) {
    const std::wstring key = L"CLSID\\" + clsid + L"\\InprocServer32";
    wchar_t value[MAX_PATH * 2]{};
    DWORD bytes = sizeof(value);
    if (RegGetValueW(HKEY_CLASSES_ROOT, key.c_str(), nullptr, RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ, nullptr, value, &bytes) != ERROR_SUCCESS)
        return {};
    wchar_t expanded[MAX_PATH * 2]{};
    return ExpandEnvironmentStringsW(value, expanded, static_cast<DWORD>(std::size(expanded))) ? expanded : value;
}

// Processes that have this DLL loaded. Protected processes are counted, not listed.
std::string processesHolding(const std::wstring& dllPath, int& inaccessible) {
    inaccessible = 0;
    std::string list;
    const HANDLE processes = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (processes == INVALID_HANDLE_VALUE) return "process list unavailable";
    const auto wanted = lower(dllPath);
    PROCESSENTRY32W process{sizeof(process)};
    for (BOOL more = Process32FirstW(processes, &process); more; more = Process32NextW(processes, &process)) {
        const HANDLE modules = CreateToolhelp32Snapshot(TH32CS_SNAPMODULE | TH32CS_SNAPMODULE32, process.th32ProcessID);
        if (modules == INVALID_HANDLE_VALUE) { ++inaccessible; continue; }
        MODULEENTRY32W module{sizeof(module)};
        for (BOOL next = Module32FirstW(modules, &module); next; next = Module32NextW(modules, &module)) {
            if (lower(module.szExePath) != wanted) continue;
            if (!list.empty()) list += ", ";
            list += narrow(process.szExeFile) + " (PID " + std::to_string(process.th32ProcessID) + ")";
            break;
        }
        CloseHandle(modules);
    }
    CloseHandle(processes);
    return list;
}

// init() on a freshly activated instance, then release and unload: leaves no driver state behind.
AsioDriverDiagnosticStep tryInit(AsioDriverList& drivers, int index, HWND window, const std::string& step) {
    AsioDriverDiagnosticStep result{step, false, {}};
    LPVOID instance = nullptr;
    const LONG opened = drivers.asioOpenDriver(index, &instance);
    if (opened != 0 || !instance) {
        result.detail = "activation failed (code " + std::to_string(opened) + ")";
        return result;
    }
    auto* driver = static_cast<IASIO*>(instance);
    if (driver->init(window) == ASIOTrue) {
        long inputs = 0, outputs = 0;
        ASIOSampleRate rate = 0;
        driver->getChannels(&inputs, &outputs);
        driver->getSampleRate(&rate);
        result.ok = true;
        result.detail = "accepted: " + std::to_string(inputs) + " inputs, " + std::to_string(outputs) + " outputs, " +
            std::to_string(static_cast<long>(rate)) + " Hz";
    } else {
        char message[128]{};
        driver->getErrorMessage(message);
        result.detail = std::string("refused - ") + (message[0] ? message : "no message from the driver");
    }
    drivers.asioCloseDriver(index);
    CoFreeUnusedLibrariesEx(0, 0);
    return result;
}
}

std::vector<AsioDriverDiagnosticStep> DiagnoseAsioDriver(const std::wstring& driverId, void* messageWindow,
                                                         bool inUseByEngine) {
    std::vector<AsioDriverDiagnosticStep> steps;
    CLSID requested{};
    if (driverId.empty() || FAILED(CLSIDFromString(driverId.c_str(), &requested))) {
        steps.push_back({"Driver identifier", false, "not a CLSID: " + narrow(driverId)});
        return steps;
    }
    AsioDriverList drivers;
    int index = -1;
    std::string name;
    for (int i = 0; i < static_cast<int>(drivers.asioGetNumDev()); ++i) {
        CLSID candidate{};
        char driverName[128]{};
        if (drivers.asioGetDriverCLSID(i, &candidate) != 0 || drivers.asioGetDriverName(i, driverName, sizeof(driverName)) != 0) continue;
        if (IsEqualCLSID(candidate, requested)) { index = i; name = driverName; break; }
    }
    steps.push_back({"Registered ASIO driver", index >= 0,
        index >= 0 ? name + " " + narrow(driverId) : narrow(driverId) + " is not listed under HKLM\\SOFTWARE\\ASIO"});
    if (index < 0) return steps;

    const auto dll = inprocServerPath(driverId);
    const bool present = !dll.empty() && GetFileAttributesW(dll.c_str()) != INVALID_FILE_ATTRIBUTES;
    steps.push_back({"Driver DLL", present, dll.empty() ? "no InprocServer32 entry" : narrow(dll) + (present ? "" : " (file missing)")});

    if (!dll.empty()) {
        int inaccessible = 0;
        const auto holders = processesHolding(dll, inaccessible);
        steps.push_back({"Processes using the driver", true,
            (holders.empty() ? std::string("none") : holders) +
            (inaccessible ? " (" + std::to_string(inaccessible) + " protected processes not inspected)" : std::string())});
    }
    if (inUseByEngine) {
        steps.push_back({"Open and init()", true, "skipped: the engine is running on this driver"});
        return steps;
    }
    const auto withEngineWindow = tryInit(drivers, index, static_cast<HWND>(messageWindow), "init() with the engine window");
    steps.push_back(withEngineWindow);
    if (!withEngineWindow.ok) {
        // Other ASIO hosts pass a top-level window; a message-only window receives no broadcasts.
        const HWND topLevel = CreateWindowExW(0, L"STATIC", L"TimoxVasio driver diagnosis", WS_OVERLAPPED, 0, 0, 0, 0,
            nullptr, nullptr, GetModuleHandleW(nullptr), nullptr);
        steps.push_back(tryInit(drivers, index, topLevel, "init() with a top-level window"));
        if (topLevel) DestroyWindow(topLevel);
    }
    return steps;
}

PhysicalAsioHost::PhysicalAsioHost() = default;
PhysicalAsioHost::~PhysicalAsioHost() { close(); }

std::vector<PhysicalAsioDriverInfo> PhysicalAsioHost::enumerate() const {
    AsioDriverList list;
    std::vector<PhysicalAsioDriverInfo> result;
    const int count = static_cast<int>(list.asioGetNumDev());
    result.reserve(static_cast<size_t>(count));
    for (int index = 0; index < count; ++index) {
        char name[128]{};
        CLSID clsid{};
        if (list.asioGetDriverName(index, name, sizeof(name)) != 0 ||
            list.asioGetDriverCLSID(index, &clsid) != 0 || isOwnVasioDriver(name)) continue;

        wchar_t guid[40]{};
        if (!StringFromGUID2(clsid, guid, static_cast<int>(std::size(guid)))) continue;
        result.push_back({guid, name});
    }
    return result;
}

bool PhysicalAsioHost::open(const std::wstring& id, void* systemHandle,
                            PhysicalAsioCapabilities& capabilities, std::string& error) {
    close();
    error.clear();
    capabilities = {};

    CLSID requested{};
    if (id.empty() || FAILED(CLSIDFromString(id.c_str(), &requested))) {
        error = "Invalid ASIO driver CLSID";
        return false;
    }

    auto pending = std::make_unique<Session>();
    const int count = static_cast<int>(pending->drivers.asioGetNumDev());
    for (int index = 0; index < count; ++index) {
        CLSID candidate{};
        char name[128]{};
        if (pending->drivers.asioGetDriverCLSID(index, &candidate) != 0 ||
            pending->drivers.asioGetDriverName(index, name, sizeof(name)) != 0 ||
            isOwnVasioDriver(name)) continue;
        if (IsEqualCLSID(candidate, requested)) {
            pending->driverIndex = index;
            pending->physicalDriverName = name;
            break;
        }
    }
    if (pending->driverIndex < 0) {
        error = "ASIO driver CLSID is not present in the external inventory";
        return false;
    }

    // Errors name the driver and the failing call: « No device » alone does not say who answered.
    const std::string label = "ASIO driver \"" + pending->physicalDriverName + "\" " + narrow(id);
    LPVOID instance = nullptr;
    const LONG opened = pending->drivers.asioOpenDriver(pending->driverIndex, &instance);
    if (opened != 0 || !instance) {
        error = label + ": activation failed (code " + std::to_string(opened) + ")";
        return false;
    }
    pending->driver = static_cast<IASIO*>(instance);
    pending->hostWindow = static_cast<HWND>(systemHandle);
    if (pending->driver->init(systemHandle) != ASIOTrue) {
        char message[128]{};
        pending->driver->getErrorMessage(message);
        error = label + ": init() refused - " + (message[0] ? std::string(message) : std::string("no message from the driver")) +
            " Check the device connection, select another driver or use Software clock for application routing.";
        return false;
    }
    pending->initialized = true;
    // ASIOOutputReady contract permits querying before buffers exist.
    // PortAudio's LoadAsioDriver uses the same capability handshake.
    pending->postOutput = pending->driver->outputReady() == ASE_OK;

    ASIOError result = pending->driver->getChannels(&capabilities.inputChannels,
                                                     &capabilities.outputChannels);
    if (result != ASE_OK) {
        error = "ASIO getChannels failed (code " + std::to_string(result) + ")";
        return false;
    }
    readChannelNames(*pending->driver, capabilities.inputChannels, capabilities.outputChannels,
                     capabilities.inputChannelNames, capabilities.outputChannelNames);
    resolveKnownPhysicalChannelNames(pending->physicalDriverName, capabilities.inputChannels,
                                     capabilities.outputChannels, capabilities.outputChannelNames);
    result = pending->driver->getBufferSize(&capabilities.minBufferFrames,
        &capabilities.maxBufferFrames, &capabilities.preferredBufferFrames,
        &capabilities.bufferGranularity);
    if (result != ASE_OK) {
        error = "ASIO getBufferSize failed (code " + std::to_string(result) + ")";
        return false;
    }
    ASIOSampleRate currentRate = 0.0;
    result = pending->driver->getSampleRate(&currentRate);
    if (result != ASE_OK) {
        error = "ASIO getSampleRate failed (code " + std::to_string(result) + ")";
        return false;
    }
    capabilities.currentSampleRate = currentRate;

    constexpr std::array<double, 15> candidates{
        8000.0, 11025.0, 16000.0, 22050.0, 24000.0, 32000.0, 44100.0, 48000.0,
        88200.0, 96000.0, 176400.0, 192000.0, 352800.0, 384000.0, 768000.0
    };
    for (const auto rate : candidates)
        if (pending->driver->canSampleRate(rate) == ASE_OK) capabilities.supportedSampleRates.push_back(rate);

    pending->driverId = id;
    session_ = std::move(pending);
    return true;
}

bool PhysicalAsioHost::setSampleRate(double sampleRate, std::string& error) {
    error.clear();
    if (!session_ || !session_->driver || !session_->initialized) {
        error = "No initialized ASIO driver session";
        return false;
    }
    if (!std::isfinite(sampleRate) || sampleRate <= 0.0 ||
        session_->driver->canSampleRate(sampleRate) != ASE_OK) {
        error = "Selected ASIO driver does not support the requested sample rate";
        return false;
    }
    ASIOSampleRate current = 0.0;
    if (session_->driver->getSampleRate(&current) != ASE_OK) {
        error = "ASIO getSampleRate failed before setting the engine clock";
        return false;
    }
    if (current != sampleRate && session_->driver->setSampleRate(sampleRate) != ASE_OK) {
        error = "ASIO driver rejected the requested sample rate";
        return false;
    }
    return true;
}

bool PhysicalAsioHost::refreshCapabilities(PhysicalAsioCapabilities& capabilities, std::string& error) {
    error.clear();
    if (!session_ || !session_->driver || !session_->initialized) {
        error = "No initialized ASIO driver session";
        return false;
    }
    auto& driver = *session_->driver;
    PhysicalAsioCapabilities refreshed;
    if (driver.getChannels(&refreshed.inputChannels, &refreshed.outputChannels) != ASE_OK ||
        refreshed.inputChannels < 0 || refreshed.outputChannels < 0) {
        error = "ASIO getChannels failed after applying the sample rate";
        return false;
    }
    readChannelNames(driver, refreshed.inputChannels, refreshed.outputChannels,
                     refreshed.inputChannelNames, refreshed.outputChannelNames);
    resolveKnownPhysicalChannelNames(session_->physicalDriverName, refreshed.inputChannels,
                                     refreshed.outputChannels, refreshed.outputChannelNames);
    if (driver.getBufferSize(&refreshed.minBufferFrames, &refreshed.maxBufferFrames,
            &refreshed.preferredBufferFrames, &refreshed.bufferGranularity) != ASE_OK) {
        error = "ASIO getBufferSize failed after applying the sample rate";
        return false;
    }
    ASIOSampleRate currentRate = 0.0;
    if (driver.getSampleRate(&currentRate) != ASE_OK || !std::isfinite(currentRate) || currentRate <= 0.0) {
        error = "ASIO getSampleRate failed after applying the sample rate";
        return false;
    }
    refreshed.currentSampleRate = currentRate;
    constexpr std::array<double, 15> candidates{
        8000.0, 11025.0, 16000.0, 22050.0, 24000.0, 32000.0, 44100.0, 48000.0,
        88200.0, 96000.0, 176400.0, 192000.0, 352800.0, 384000.0, 768000.0
    };
    for (const auto rate : candidates)
        if (driver.canSampleRate(rate) == ASE_OK) refreshed.supportedSampleRates.push_back(rate);
    capabilities = std::move(refreshed);
    return true;
}

bool PhysicalAsioHost::readAsioLatencies(long& input, long& output) noexcept {
    return session_ && session_->started &&
        session_->driver->getLatencies(&input, &output) == ASE_OK && input >= 0 && output >= 0;
}

bool PhysicalAsioHost::consumeLatencyChange() noexcept {
    return gLatencyChanged.exchange(false, std::memory_order_acq_rel);
}

bool PhysicalAsioHost::consumeResetRequest() noexcept {
    return session_ && session_->resetRequested.exchange(false, std::memory_order_acq_rel);
}

bool PhysicalAsioHost::consumeSampleRateChange() noexcept {
    return session_ && session_->sampleRateChanged.exchange(false, std::memory_order_acq_rel);
}

PhysicalAsioTimingCounters PhysicalAsioHost::consumeTimingCounters() noexcept {
    if (!session_ || !session_->started) return {};
    auto& session = *session_;
    PhysicalAsioTimingCounters counters;
    counters.syncTail = session.tailMeter.consume(session.timingFrequency);
    counters.callbacks = session.timingCallbacks.exchange(0, std::memory_order_relaxed);
    counters.delayedStarts = session.timingDelayedStarts.exchange(0, std::memory_order_relaxed);
    counters.processingOverruns = session.timingOverruns.exchange(0, std::memory_order_relaxed);
    const auto worstTicks = session.timingWorstTicks.exchange(0, std::memory_order_relaxed);
    if (session.timingFrequency)
        counters.worstProcessingNs = static_cast<std::uint64_t>(
            static_cast<long double>(worstTicks) * 1000000000.0L / session.timingFrequency);
    return counters;
}

void PhysicalAsioHost::setStageMeasurementsEnabled(bool enabled) noexcept {
    if (!session_) return;
    session_->stageMeasurementsEnabled.store(enabled, std::memory_order_release);
    if (!enabled) session_->outputCopyTiming.Consume();
}

StageTimingCounters PhysicalAsioHost::consumeOutputCopyStageCounters() noexcept {
    return session_ && session_->started ? session_->outputCopyTiming.Consume() : StageTimingCounters{};
}

bool PhysicalAsioHost::start(std::uint32_t bufferFrames,
                             const std::vector<std::uint32_t>& routedInputChannels,
                             const std::vector<std::uint32_t>& routedOutputChannels,
                             PhysicalAsioProcessCallback callback, void* context, std::string& error) {
    error.clear();
    if (!session_ || !session_->driver || !session_->initialized) {
        error = "No initialized ASIO driver session";
        return false;
    }
    auto& session = *session_;
    if (session.started) {
        error = "ASIO driver is already started";
        return false;
    }
    if (!callback) {
        error = "ASIO audio callback is required";
        return false;
    }
    long minFrames = 0, maxFrames = 0, preferredFrames = 0, granularity = 0;
    if (session.driver->getBufferSize(&minFrames, &maxFrames, &preferredFrames, &granularity) != ASE_OK ||
        bufferFrames < static_cast<std::uint32_t>(minFrames) ||
        bufferFrames > static_cast<std::uint32_t>(maxFrames) ||
        (granularity > 0 && (bufferFrames - static_cast<std::uint32_t>(minFrames)) % static_cast<std::uint32_t>(granularity) != 0) ||
        (granularity == -1 && (bufferFrames & (bufferFrames - 1)) != 0)) {
        error = "Requested ASIO buffer size is outside the driver's supported range";
        return false;
    }

    long inputCount = 0, outputCount = 0;
    if (session.driver->getChannels(&inputCount, &outputCount) != ASE_OK || inputCount < 0 || outputCount < 0) {
        error = "ASIO getChannels failed while preparing buffers";
        return false;
    }
    auto validateSelection = [&](const std::vector<std::uint32_t>& selected, long available,
                                 const char* direction) {
        std::vector<bool> seen(static_cast<std::size_t>(available), false);
        for (const auto channel : selected) {
            if (channel >= static_cast<std::uint32_t>(available) || seen[channel]) {
                error = std::string("Invalid or duplicate routed physical ") + direction + " channel";
                return false;
            }
            seen[channel] = true;
        }
        return true;
    };
    if (!validateSelection(routedInputChannels, inputCount, "input") ||
        !validateSelection(routedOutputChannels, outputCount, "output")) return false;

    // ASIO hosts commonly reject createBuffers with zero channel descriptors.
    // Keep the selected physical driver as the master clock even before the
    // first route exists, without exposing or routing this private clock buffer.
    const bool needsClockOnlyBuffer = routedInputChannels.empty() && routedOutputChannels.empty();
    bool clockOnlyIsOutput = false;
    std::uint32_t clockOnlyBytesPerSample = 0;
    long clockOnlyChannel = 0;
    if (needsClockOnlyBuffer) {
        if (inputCount > 0) {
            clockOnlyIsOutput = false;
        } else if (outputCount > 0) {
            clockOnlyIsOutput = true;
            ASIOChannelInfo info{};
            info.channel = 0;
            info.isInput = ASIOFalse;
            if (session.driver->getChannelInfo(&info) != ASE_OK ||
                !AsioSampleConversion::IsSupported(info.type) ||
                !(clockOnlyBytesPerSample = AsioSampleConversion::BytesPerSample(info.type))) {
                error = "Physical ASIO driver has no usable channel for its master clock";
                return false;
            }
        } else {
            error = "Physical ASIO driver exposes no channel for its master clock";
            return false;
        }
    }

    session.inputChannels.resize(routedInputChannels.size());
    session.outputChannels.resize(routedOutputChannels.size());
    session.inputDecoders.resize(routedInputChannels.size());
    session.outputEncoders.resize(routedOutputChannels.size());
    for (std::size_t slot = 0; slot < routedInputChannels.size() + routedOutputChannels.size(); ++slot) {
        const bool isInput = slot < routedInputChannels.size();
        const auto channel = isInput ? routedInputChannels[slot] :
            routedOutputChannels[slot - routedInputChannels.size()];
        ASIOChannelInfo info{};
        info.channel = static_cast<long>(channel);
        info.isInput = isInput ? ASIOTrue : ASIOFalse;
        const ASIOError result = session.driver->getChannelInfo(&info);
        if (result != ASE_OK || !AsioSampleConversion::IsSupported(info.type)) {
            error = "ASIO channel has an unsupported sample format (channel " + std::to_string(info.channel) + ")";
            return false;
        }
        if (isInput) {
            session.inputChannels[slot] = info;
            session.inputDecoders[slot] = AsioSampleConversion::SelectDecoder(info.type);
        } else {
            const auto outputSlot = slot - routedInputChannels.size();
            session.outputChannels[outputSlot] = info;
            session.outputEncoders[outputSlot] = AsioSampleConversion::SelectEncoder(info.type);
        }
    }

    session.bufferFrames = bufferFrames;
    LARGE_INTEGER frequency{};
    ASIOSampleRate currentRate = 0.0;
    if (!QueryPerformanceFrequency(&frequency) || frequency.QuadPart <= 0 ||
        session.driver->getSampleRate(&currentRate) != ASE_OK || !std::isfinite(currentRate) ||
        currentRate <= 0.0) {
        error = "Unable to initialize physical ASIO callback timing";
        return false;
    }
    session.timingFrequency = static_cast<std::uint64_t>(frequency.QuadPart);
    session.timingPeriodTicks = static_cast<std::uint64_t>(
        static_cast<long double>(session.timingFrequency) * bufferFrames / currentRate);
    session.previousCallbackStart = 0;
    session.syncHistory = {};
    session.tailMeter.prepare(currentRate, bufferFrames);
    session.process = callback;
    session.processContext = context;
    session.inputSamples.assign(routedInputChannels.size() * bufferFrames, 0.0f);
    session.outputSamples.assign(routedOutputChannels.size() * bufferFrames, 0.0f);
    session.inputPointers.resize(static_cast<std::size_t>(inputCount), nullptr);
    session.outputPointers.resize(static_cast<std::size_t>(outputCount), nullptr);
    session.hasClockOnlyBuffer = needsClockOnlyBuffer;
    session.clockOnlyBufferIsOutput = clockOnlyIsOutput;
    session.clockOnlyBufferIndex = routedInputChannels.size() + routedOutputChannels.size();
    session.clockOnlyBytesPerSample = clockOnlyBytesPerSample;
    session.buffers.resize(routedInputChannels.size() + routedOutputChannels.size() +
        (needsClockOnlyBuffer ? 1u : 0u));
    for (std::size_t slot = 0; slot < routedInputChannels.size() + routedOutputChannels.size(); ++slot) {
        auto& buffer = session.buffers[slot];
        const bool isInput = slot < routedInputChannels.size();
        buffer.isInput = isInput ? ASIOTrue : ASIOFalse;
        buffer.channelNum = isInput ? static_cast<long>(routedInputChannels[slot]) :
            static_cast<long>(routedOutputChannels[slot - routedInputChannels.size()]);
        buffer.buffers[0] = buffer.buffers[1] = nullptr;
    }
    if (needsClockOnlyBuffer) {
        auto& buffer = session.buffers[session.clockOnlyBufferIndex];
        buffer.isInput = clockOnlyIsOutput ? ASIOFalse : ASIOTrue;
        buffer.channelNum = clockOnlyChannel;
        buffer.buffers[0] = buffer.buffers[1] = nullptr;
    }

    session.callbacks.bufferSwitch = asioBufferSwitch;
    session.callbacks.sampleRateDidChange = asioSampleRateChanged;
    session.callbacks.asioMessage = asioMessage;
    session.callbacks.bufferSwitchTimeInfo = asioBufferSwitchTimeInfo;
    void* noActiveSession = nullptr;
    if (!gActiveSession.compare_exchange_strong(noActiveSession, &session,
            std::memory_order_acq_rel, std::memory_order_acquire)) {
        error = "Another physical ASIO callback session is already active";
        return false;
    }
    gBufferDispatch = [](void* state, long index, const ASIOTime* timeInfo) noexcept {
        static_cast<Session*>(state)->Process(index, timeInfo);
    };
    gRateChanged = &session.sampleRateChanged;
    gResetRequested = &session.resetRequested;
    gHostWindow = session.hostWindow;
    const ASIOError createResult = session.driver->createBuffers(session.buffers.data(),
        static_cast<long>(session.buffers.size()), static_cast<long>(bufferFrames), &session.callbacks);
    if (createResult != ASE_OK) {
        error = DescribeAsioFailure(*session.driver, "createBuffers", createResult);
        gActiveSession.store(nullptr, std::memory_order_release);
        clearSessionSignals();
        return false;
    }
    session.buffersCreated = true;
    for (const auto& buffer : session.buffers) {
        if (!buffer.buffers[0] || !buffer.buffers[1]) {
            error = "ASIO createBuffers returned a null audio buffer";
            session.driver->disposeBuffers();
            session.buffersCreated = false;
            gActiveSession.store(nullptr, std::memory_order_release);
            clearSessionSignals();
            return false;
        }
    }
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
    session.framesPlayed = 0;
    session.inputRate = currentRate;
    AudioTimebase::Shared().Begin(currentRate, AudioTimebaseSource::Asio);
#endif
    const ASIOError startResult = session.driver->start();
    if (startResult != ASE_OK) {
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        AudioTimebase::Shared().End();
#endif
        error = DescribeAsioFailure(*session.driver, "start", startResult);
        session.driver->disposeBuffers();
        session.buffersCreated = false;
        gActiveSession.store(nullptr, std::memory_order_release);
        clearSessionSignals();
        return false;
    }
    session.started = true;
    return true;
}

void PhysicalAsioHost::stop() noexcept {
    if (!session_ || !session_->driver) return;
    auto& session = *session_;
    if (session.started) {
        session.driver->stop();
#ifdef TIMOX_ENGINE_AUDIO_CLOCK
        AudioTimebase::Shared().End();
#endif
        session.started = false;
    }
    if (session.buffersCreated) {
        session.driver->disposeBuffers();
        session.buffersCreated = false;
    }
    if (gActiveSession.load(std::memory_order_acquire) == &session)
        gActiveSession.store(nullptr, std::memory_order_release);
    clearSessionSignals();
}

// Closing also unloads driver DLLs that no longer have objects: the next open() loads a fresh copy,
// as a newly started process would, instead of reusing the state of a driver that failed.
std::wstring PhysicalAsioHost::openDriverId() const { return session_ ? session_->driverId : std::wstring(); }

void PhysicalAsioHost::close() noexcept {
    session_.reset();
    CoFreeUnusedLibrariesEx(0, 0);
}
