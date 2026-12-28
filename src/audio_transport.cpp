#include "audio_transport.h"
#include "audio_transport_layout.h"
#include "audio_transport_names.h"
#include "driver_version.h"

#include <algorithm>
#include <cstring>
#include <limits>
#include <string>

namespace {
constexpr std::uint32_t kMagic = 0x56534154; // VSAT
constexpr std::uint32_t kVersion = 10;
constexpr std::uint32_t kStatusMagic = 0x54535356; // VSST
constexpr std::uint64_t kCapacity = AudioClientMapping::kRingCapacityFrames;

std::uint64_t processCreationTime(std::uint32_t pid) noexcept {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return 0;
    FILETIME created{}, exited{}, kernel{}, user{};
    const bool ok = GetProcessTimes(process, &created, &exited, &kernel, &user) != FALSE;
    CloseHandle(process);
    ULARGE_INTEGER value{};
    value.LowPart = created.dwLowDateTime;
    value.HighPart = created.dwHighDateTime;
    return ok ? value.QuadPart : 0;
}

// Auto-reset event a client sets when its ASIO state changes; the engine waits on it.
constexpr wchar_t kEngineChangeEvent[] = TIMOX_TRANSPORT_PREFIX L"EngineChange-v10";

std::wstring objectName(const wchar_t* kind, std::uint32_t pid, std::uint32_t driver,
    std::uint64_t creation) {
    return TIMOX_TRANSPORT_PREFIX + std::wstring(kind) + L"-v10-" + std::to_wstring(pid) + L"-" +
        std::to_wstring(driver) + L"-" + std::to_wstring(creation);
}

std::wstring audioName(std::uint32_t pid, std::uint32_t driver,
    std::uint64_t creation, std::uint64_t epoch) {
    return objectName(L"Audio", pid, driver, creation) + L"-" + std::to_wstring(epoch);
}

LONG64 stamp() noexcept {
    LARGE_INTEGER now{};
    QueryPerformanceCounter(&now);
    return now.QuadPart;
}

void moduleMarker() noexcept {}

void recordTicks(volatile LONG64* samples, volatile LONG64* sum,
    volatile LONG64* worst, std::uint64_t ticks) noexcept {
    InterlockedIncrement64(samples);
    InterlockedExchangeAdd64(sum, static_cast<LONG64>(ticks));
    auto previous = InterlockedCompareExchange64(worst, 0, 0);
    while (ticks > static_cast<std::uint64_t>(previous)) {
        const auto observed = InterlockedCompareExchange64(worst, static_cast<LONG64>(ticks), previous);
        if (observed == previous) break;
        previous = observed;
    }
}

StageCounterBank* enterStageBank(volatile LONG64* generation, StageCounterBank (&banks)[2]) noexcept {
    const auto observed = InterlockedCompareExchange64(generation, 0, 0);
    auto* bank = &banks[observed & 1];
    InterlockedIncrement(&bank->inFlight);
    if (InterlockedCompareExchange64(generation, 0, 0) == observed) return bank;
    InterlockedDecrement(&bank->inFlight);
    return nullptr;
}

void discardStageBlock(volatile LONG64* generation, StageCounterBank (&banks)[2]) noexcept {
    if (auto* bank = enterStageBank(generation, banks)) {
        InterlockedIncrement64(&bank->ringWaitDiscardedBlocks);
        InterlockedDecrement(&bank->inFlight);
    }
}

AudioClientMapping::StageDurationCounters takeTicks(volatile LONG64* samples,
    volatile LONG64* sum, volatile LONG64* worst) noexcept {
    return {static_cast<std::uint64_t>(InterlockedExchange64(samples, 0)),
        static_cast<std::uint64_t>(InterlockedExchange64(sum, 0)),
        static_cast<std::uint64_t>(InterlockedExchange64(worst, 0))};
}

std::wstring ownModulePath() {
    HMODULE module = nullptr;
    if (!GetModuleHandleExW(GET_MODULE_HANDLE_EX_FLAG_FROM_ADDRESS |
        GET_MODULE_HANDLE_EX_FLAG_UNCHANGED_REFCOUNT,
        reinterpret_cast<LPCWSTR>(&moduleMarker), &module)) return {};
    wchar_t path[1024]{};
    const DWORD length = GetModuleFileNameW(module, path, static_cast<DWORD>(std::size(path)));
    if (!length || length >= std::size(path)) return {};
    return std::wstring(path, length);
}
}

AudioClientMapping::AudioClientMapping(HANDLE mapping, HANDLE eventHandle, Shared* shared, bool engineOwner) noexcept
    : mapping_(mapping), event_(eventHandle), shared_(shared), engineOwner_(engineOwner) {
    wchar_t opt[2]{};
    cooperative_ = !(GetEnvironmentVariableW(L"TIMOX_ASIO_SPIN_ONLY", opt, 2) == 1 && opt[0] == L'1');
}

AudioClientMapping::~AudioClientMapping() {
    if (shared_) UnmapViewOfFile(shared_);
    if (audio_) UnmapViewOfFile(audio_);
    if (audioMapping_) CloseHandle(audioMapping_);
    if (event_) CloseHandle(event_);
    if (mapping_) CloseHandle(mapping_);
}

std::unique_ptr<AudioClientMapping> AudioClientMapping::CreateClient(std::uint32_t driver,
    std::uint32_t pid, std::uint32_t rate, std::uint32_t block) {
    return Open(true, driver, pid, rate, block);
}

std::unique_ptr<AudioClientMapping> AudioClientMapping::OpenEngine(std::uint32_t driver,
    std::uint32_t pid, std::uint32_t rate) {
    return Open(false, driver, pid, rate, 0);
}

std::unique_ptr<AudioClientMapping> AudioClientMapping::Open(bool create, std::uint32_t driver,
    std::uint32_t pid, std::uint32_t rate, std::uint32_t block) {
    if (!pid || (create && (!rate || !block || block > kRingCapacityFrames))) return {};
    const auto creation = processCreationTime(pid);
    if (!creation) return {};
    const auto mapName = objectName(L"Map", pid, driver, creation);
    const auto eventName = objectName(L"Event", pid, driver, creation);
    HANDLE map = create
        ? CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE, 0, sizeof(Shared), mapName.c_str())
        : OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, mapName.c_str());
    if (!map) return {};
    const DWORD mapError = GetLastError();
    const bool reusingClientMapping = create && mapError == ERROR_ALREADY_EXISTS;
    HANDLE eventHandle = create ? CreateEventW(nullptr, FALSE, FALSE, eventName.c_str())
                                : OpenEventW(EVENT_MODIFY_STATE | SYNCHRONIZE, FALSE, eventName.c_str());
    if (!eventHandle) { CloseHandle(map); return {}; }
    void* view = MapViewOfFile(map, FILE_MAP_ALL_ACCESS, 0, 0, 0);
    if (!view) { CloseHandle(eventHandle); CloseHandle(map); return {}; }
    auto* shared = static_cast<Shared*>(view);
    if (create && !reusingClientMapping) {
        std::memset(shared, 0, sizeof(Shared));
        shared->magic = kMagic;
        shared->version = kVersion;
        shared->size = sizeof(Shared);
        shared->driverId = driver;
        shared->processId = pid;
        shared->processCreationTime = creation;
        InterlockedExchange(&shared->sampleRate, static_cast<LONG>(rate));
        InterlockedExchange(&shared->blockFrames, static_cast<LONG>(block));
        InterlockedExchange(&shared->preferredBufferFrames, static_cast<LONG>(block));
        InterlockedExchange(&shared->announcedInputChannels, static_cast<LONG>(kChannelCount));
        InterlockedExchange(&shared->announcedOutputChannels, static_cast<LONG>(kChannelCount));
        InterlockedExchange64(&shared->generation, 1);
        auto& status = shared->status;
        status.magic = kStatusMagic;
        status.schemaVersion = 2;
        status.size = sizeof(ClientStatusV2);
        status.dllVersion[0] = TIMOX_VERSION_MAJOR;
        status.dllVersion[1] = TIMOX_VERSION_MINOR;
        status.dllVersion[2] = TIMOX_VERSION_PATCH;
        status.dllVersion[3] = TIMOX_VERSION_BUILD;
        const auto path = ownModulePath();
        const auto count = (std::min)(path.size(), std::size(status.dllPath) - 1);
        std::copy_n(path.data(), count, status.dllPath);
        LARGE_INTEGER frequency{};
        if (QueryPerformanceFrequency(&frequency))
            InterlockedExchange64(&status.qpcFrequency, frequency.QuadPart);
        InterlockedExchange(&status.state, static_cast<LONG>(ClientState::Initialized));
        InterlockedExchange(&status.requestedSampleRate, static_cast<LONG>(rate));
        InterlockedExchange(&status.requestedBufferFrames, static_cast<LONG>(block));
        InterlockedExchange(&status.ready, 1);
    } else if (shared->magic != kMagic || shared->version !=
        kVersion || shared->size != sizeof(Shared) ||
        shared->driverId != driver || shared->processId != pid ||
        shared->processCreationTime != creation ||
        (rate && !reusingClientMapping &&
            static_cast<std::uint32_t>(InterlockedCompareExchange(&shared->sampleRate, 0, 0)) != rate) ||
        shared->status.magic != kStatusMagic || shared->status.size != sizeof(ClientStatusV2)) {
        UnmapViewOfFile(view); CloseHandle(eventHandle); CloseHandle(map); return {};
    }
    auto result = std::unique_ptr<AudioClientMapping>(new AudioClientMapping(map, eventHandle, shared, !create));
    if (!create && result->PublishedAudioEpoch() && !result->RefreshAudioGeneration()) return {};
    return result;
}

bool AudioClientMapping::SetEngineAttached(bool attached) noexcept {
    ownsEngineAttachment_ = attached;
    if (engineOwner_) InterlockedExchange64(&shared_->synchronousEpoch, 0);
    wchar_t optIn[2]{};
    const auto mode = requestedMode.load();
    const bool planar = attached && engineOwner_ && (mode == Mode::Sync ||
        (mode == Mode::Startup && GetEnvironmentVariableW(L"TIMOX_ASIO_PLANES", optIn, 2) == 1 && optIn[0] == L'1'));
    InterlockedExchange(&shared_->planarOwnerPid, planar ? static_cast<LONG>(GetCurrentProcessId()) : 0);
    const LONG64 state = attached ? 1 : 0;
    InterlockedExchange(&shared_->engineProcessId, attached ? static_cast<LONG>(GetCurrentProcessId()) : 0);
    if (InterlockedExchange64(&shared_->engineAttached, state) != state)
        InterlockedIncrement64(&shared_->generation);
    return true;
}

bool AudioClientMapping::EngineAttached() const noexcept {
    return InterlockedCompareExchange64(const_cast<volatile LONG64*>(&shared_->engineAttached), 0, 0) != 0;
}

void AudioClientMapping::SetStageMeasurementsEnabled(bool enabled) noexcept {
    if (!shared_ || !engineOwner_) return;
    const LONG next = enabled ? 1 : 0;
    if (InterlockedExchange(&shared_->stageMeasurementsEnabled, next) == next) return;
    InterlockedIncrement64(&shared_->stageMeasurementGeneration);
    if (!enabled && audio_) {
        const auto tail = InterlockedCompareExchange64(&audio_->sampledWriteIndex, 0, 0);
        InterlockedExchange64(&audio_->sampledReadIndex, tail);
    }
    (void)ConsumeClientStageCounters();
}

bool AudioClientMapping::StageMeasurementsEnabled() const noexcept {
    return shared_ && InterlockedCompareExchange(
        const_cast<volatile LONG*>(&shared_->stageMeasurementsEnabled), 0, 0) != 0;
}

AudioClientMapping::ClientStageCounters AudioClientMapping::ConsumeClientStageCounters() noexcept {
    ClientStageCounters result{};
    if (!shared_) return result;
    while (InterlockedCompareExchange(&shared_->stageCounterConsumer, 1, 0) != 0) Sleep(0);
    const auto old = InterlockedIncrement64(&shared_->stageCounterGeneration) - 1;
    auto& bank = shared_->stageCounterBanks[old & 1];
    while (InterlockedCompareExchange(&bank.inFlight, 0, 0) != 0) Sleep(0);
    result.epoch = static_cast<std::uint64_t>(InterlockedCompareExchange64(
        &shared_->stageCounterEpoch, 0, 0));
    result.hostCallback = takeTicks(&bank.hostCallbackSamples,
        &bank.hostCallbackSumTicks, &bank.hostCallbackWorstTicks);
    result.ringWrite = takeTicks(&bank.ringWriteSamples,
        &bank.ringWriteSumTicks, &bank.ringWriteWorstTicks);
    result.ringWait = takeTicks(&bank.ringWaitSamples,
        &bank.ringWaitSumTicks, &bank.ringWaitWorstTicks);
    result.ringWaitDiscardedBlocks = static_cast<std::uint64_t>(
        InterlockedExchange64(&bank.ringWaitDiscardedBlocks, 0));
    InterlockedExchange(&shared_->stageCounterConsumer, 0);
    return result;
}

bool AudioClientMapping::EngineProcessAlive() const noexcept {
    if (!EngineAttached()) return false;
    const DWORD pid = static_cast<DWORD>(InterlockedCompareExchange(
        const_cast<volatile LONG*>(&shared_->engineProcessId), 0, 0));
    if (!pid) return false;
    HANDLE process = OpenProcess(SYNCHRONIZE, FALSE, pid);
    if (!process) return false;
    const bool alive = WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
    CloseHandle(process);
    return alive;
}

std::uint32_t AudioClientMapping::SampleRate() const noexcept {
    return static_cast<std::uint32_t>(InterlockedCompareExchange(
        const_cast<volatile LONG*>(&shared_->sampleRate), 0, 0));
}

void AudioClientMapping::SetAsioLatencies(long input, long output) noexcept {
    static_assert(offsetof(Shared, status) == 448, "Preserve v10 status offset");
    if (!engineOwner_) return;
    // One atomic pair. Add the asynchronous output cycle exactly once.
    const auto frames = BlockFrames();
    std::uint64_t pair = 0;
    if (input >= 0 && output >= 0 && frames && frames <= LONG_MAX - output)
        pair = (static_cast<std::uint64_t>(input) << 32) | (output + frames);
    InterlockedExchange64(&shared_->asioLatencies, static_cast<LONG64>(pair));
}

std::uint64_t AudioClientMapping::AsioLatencies() const noexcept {
    const auto pair = static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->asioLatencies, 0, 0));
    const auto epoch = static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->synchronousEpoch, 0, 0));
    if (pair && epoch && epoch == PublishedAudioEpoch()) {
        const auto frames = BlockFrames();
        if (static_cast<std::uint32_t>(pair) >= frames) return pair - frames;
    }
    return pair;
}

std::uint32_t AudioClientMapping::BlockFrames() const noexcept {
    return static_cast<std::uint32_t>(InterlockedCompareExchange(
        const_cast<volatile LONG*>(&shared_->blockFrames), 0, 0));
}

std::uint32_t AudioClientMapping::PreferredBufferFrames() const noexcept {
    return static_cast<std::uint32_t>(InterlockedCompareExchange(
        const_cast<volatile LONG*>(&shared_->preferredBufferFrames), 0, 0));
}

bool AudioClientMapping::SetSampleRate(std::uint32_t rate) noexcept {
    if (!engineOwner_ || !rate) return false;
    if (InterlockedExchange(&shared_->sampleRate, static_cast<LONG>(rate)) != static_cast<LONG>(rate))
        InterlockedIncrement64(&shared_->generation);
    return true;
}

bool AudioClientMapping::SetBlockFrames(std::uint32_t frames) noexcept {
    if (!engineOwner_ || !frames || frames > kRingCapacityFrames) return false;
    if (InterlockedExchange(&shared_->blockFrames, static_cast<LONG>(frames)) != static_cast<LONG>(frames))
        InterlockedIncrement64(&shared_->generation);
    return true;
}

bool AudioClientMapping::SetPreferredBufferFrames(std::uint32_t frames) noexcept {
    if (!engineOwner_ || frames < 64 || frames > 8192 || (frames & (frames - 1)) != 0)
        return false;
    if (InterlockedExchange(&shared_->preferredBufferFrames, static_cast<LONG>(frames)) != static_cast<LONG>(frames))
        InterlockedIncrement64(&shared_->generation);
    return true;
}

bool AudioClientMapping::SetAnnouncedChannels(long inputs, long outputs) noexcept {
    constexpr long limit = static_cast<long>(kChannelCount);
    if (!engineOwner_ || inputs < 1 || inputs > limit || outputs < 1 || outputs > limit) return false;
    const bool changed =
        (InterlockedExchange(&shared_->announcedInputChannels, inputs) != inputs) |
        (InterlockedExchange(&shared_->announcedOutputChannels, outputs) != outputs);
    if (changed) InterlockedIncrement64(&shared_->generation);
    return true;
}

std::pair<long, long> AudioClientMapping::AnnouncedChannels() const noexcept {
    return {InterlockedCompareExchange(const_cast<volatile LONG*>(&shared_->announcedInputChannels), 0, 0),
            InterlockedCompareExchange(const_cast<volatile LONG*>(&shared_->announcedOutputChannels), 0, 0)};
}

bool AudioClientMapping::SupportsPlanes() const noexcept {
    const auto pid = InterlockedCompareExchange(&shared_->planarOwnerPid, 0, 0);
    return pid && pid == InterlockedCompareExchange(&shared_->engineProcessId, 0, 0) && EngineAttached();
}

bool AudioClientMapping::SetActiveChannels(const ChannelMask& inputs, const ChannelMask& outputs,
                                           std::uint32_t planarFrames, bool timedInputs) noexcept {
    if (timedInputs && planarFrames) return false;
    static_assert(offsetof(Audio, clientToEngine) == 656512, "Preserve v10 ring offset");
    if (planarFrames && (planarFrames > kRingCapacityFrames / 2 || !SupportsPlanes())) return false;
    if (engineOwner_ || !shared_ ||
        InterlockedCompareExchange(&shared_->status.state, 0, 0) ==
            static_cast<LONG>(ClientState::Running)) return false;
    const auto epoch = static_cast<std::uint64_t>(InterlockedIncrement64(&shared_->nextAudioEpoch));
    const auto name = audioName(shared_->processId, shared_->driverId,
        shared_->processCreationTime, epoch) + (planarFrames ? L"-planes1" : L"");
    const DWORD bytes = timedInputs ? sizeof(TimedAudio) : sizeof(Audio);
    HANDLE map = CreateFileMappingW(INVALID_HANDLE_VALUE, nullptr, PAGE_READWRITE,
        0, bytes, name.c_str());
    if (!map) return false;
    if (GetLastError() == ERROR_ALREADY_EXISTS) { CloseHandle(map); return false; }
    auto* next = static_cast<Audio*>(MapViewOfFile(map, FILE_MAP_ALL_ACCESS, 0, 0, bytes)));
    if (!next) { CloseHandle(map); return false; }
    std::memset(next, 0, bytes);
    next->planarFrames = planeFrames_ = planarFrames;
    next->magic = kMagic;
    next->version = kVersion;
    next->size = bytes;
    next->driverId = shared_->driverId;
    next->processId = shared_->processId;
    next->processCreationTime = shared_->processCreationTime;
    next->epoch = epoch;
    next->capacityFrames = kRingCapacityFrames;
    for (std::uint32_t channel = 0; channel < kChannelCount; ++channel) {
        const auto bit = std::uint64_t{1} << (channel % 64);
        if (inputs[channel / 64] & bit) next->inputChannels[next->inputStride++] = static_cast<std::uint16_t>(channel);
        if (outputs[channel / 64] & bit) next->outputChannels[next->outputStride++] = static_cast<std::uint16_t>(channel);
    }
    InterlockedIncrement64(&shared_->activeChannelsGeneration);
    for (std::size_t word = 0; word < kChannelMaskWords; ++word) {
        InterlockedExchange64(&shared_->activeInputs[word], static_cast<LONG64>(inputs[word]));
        InterlockedExchange64(&shared_->activeOutputs[word], static_cast<LONG64>(outputs[word]));
    }
    InterlockedIncrement64(&shared_->activeChannelsGeneration);
    (void)ConsumeClientStageCounters();
    (void)ConsumeClientStageCounters();
    InterlockedExchange64(&shared_->stageCounterEpoch, static_cast<LONG64>(epoch));
    // Release publication: all immutable audio header, lists and zero indices precede this store.
    InterlockedExchange64(&shared_->publishedAudioEpoch, static_cast<LONG64>(epoch));
    if (audio_) UnmapViewOfFile(audio_);
    if (audioMapping_) CloseHandle(audioMapping_);
    audioMapping_ = map;
    audio_ = next;
    inputTimes_ = next->size == sizeof(TimedAudio) ? reinterpret_cast<TimedAudio*>(next)->inputs : nullptr;
    inputSlots_.fill(-1);
    outputSlots_.fill(-1);
    for (std::uint32_t i = 0; i < next->inputStride; ++i) inputSlots_[next->inputChannels[i]] = static_cast<std::int16_t>(i);
    for (std::uint32_t i = 0; i < next->outputStride; ++i) outputSlots_[next->outputChannels[i]] = static_cast<std::int16_t>(i);
    InterlockedIncrement64(&shared_->generation);
    return true;
}

bool AudioClientMapping::RetireAudioGeneration() noexcept {
    if (engineOwner_ || !shared_ ||
        InterlockedCompareExchange(&shared_->status.state, 0, 0) ==
            static_cast<LONG>(ClientState::Running)) return false;
    InterlockedIncrement64(&shared_->activeChannelsGeneration);
    for (std::size_t word = 0; word < kChannelMaskWords; ++word) {
        InterlockedExchange64(&shared_->activeInputs[word], 0);
        InterlockedExchange64(&shared_->activeOutputs[word], 0);
    }
    InterlockedIncrement64(&shared_->activeChannelsGeneration);
    // Existing views retain their mapping until their owners retire.
    InterlockedExchange64(&shared_->publishedAudioEpoch, 0);
    InterlockedExchange64(&shared_->acknowledgedAudioEpoch, 0);
    (void)ConsumeClientStageCounters();
    (void)ConsumeClientStageCounters();
    InterlockedExchange64(&shared_->stageCounterEpoch, 0);
    InterlockedIncrement64(&shared_->generation);
    return true;
}

std::uint64_t AudioClientMapping::PublishedAudioEpoch() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(
        const_cast<volatile LONG64*>(&shared_->publishedAudioEpoch), 0, 0));
}
std::uint64_t AudioClientMapping::AudioEpoch() const noexcept { return audio_ ? audio_->epoch : 0; }
std::uint64_t AudioClientMapping::ProcessCreationTime() const noexcept {
    return shared_ ? shared_->processCreationTime : 0;
}
bool AudioClientMapping::RefreshAudioGeneration() noexcept {
    const auto epoch = PublishedAudioEpoch();
    if (!epoch) return audio_ == nullptr;
    if (audio_) return audio_->epoch == epoch;
    if (!engineOwner_) return false;
    const auto name = audioName(shared_->processId, shared_->driverId,
        shared_->processCreationTime, epoch);
    HANDLE map = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, name.c_str());
    const bool planar = !map;
    if (planar) map = OpenFileMappingW(FILE_MAP_ALL_ACCESS, FALSE, (name + L"-planes1").c_str());
    if (!map) return false;
    auto* next = static_cast<Audio*>(MapViewOfFile(map, FILE_MAP_ALL_ACCESS, 0, 0, 0));
    if (!next) { CloseHandle(map); return false; }
    MEMORY_BASIC_INFORMATION region{};
    const bool sized = VirtualQuery(next, &region, sizeof(region)) && region.RegionSize >= sizeof(Audio)
        && (next->size == sizeof(Audio) || (!planar && next->size == sizeof(TimedAudio)
            && region.RegionSize >= sizeof(TimedAudio)));
    if (!sized) { UnmapViewOfFile(next); CloseHandle(map); return false; }
    const auto frames = planar ? next->planarFrames : 0u;
    bool valid = (!planar || (frames && frames <= kRingCapacityFrames / 2)) && next->magic == kMagic && next->version == kVersion &&
        next->driverId == shared_->driverId &&
        next->processId == shared_->processId &&
        next->processCreationTime == shared_->processCreationTime &&
        next->epoch == epoch && next->capacityFrames == kRingCapacityFrames &&
        next->inputStride <= kChannelCount && next->outputStride <= kChannelCount;
    for (std::uint32_t i = 0; valid && i < next->inputStride; ++i)
        valid = next->inputChannels[i] < kChannelCount &&
            (i == 0 || next->inputChannels[i - 1] < next->inputChannels[i]);
    for (std::uint32_t i = 0; valid && i < next->outputStride; ++i)
        valid = next->outputChannels[i] < kChannelCount &&
            (i == 0 || next->outputChannels[i - 1] < next->outputChannels[i]);
    if (!valid || PublishedAudioEpoch() != epoch) {
        UnmapViewOfFile(next); CloseHandle(map); return false;
    }
    audioMapping_ = map;
    audio_ = next;
    inputTimes_ = next->size == sizeof(TimedAudio) ? reinterpret_cast<TimedAudio*>(next)->inputs : nullptr;
    planeFrames_ = frames;
    inputSlots_.fill(-1);
    outputSlots_.fill(-1);
    for (std::uint32_t i = 0; i < next->inputStride; ++i) inputSlots_[next->inputChannels[i]] = static_cast<std::int16_t>(i);
    for (std::uint32_t i = 0; i < next->outputStride; ++i) outputSlots_[next->outputChannels[i]] = static_cast<std::int16_t>(i);
    return true;
}
bool AudioClientMapping::AckAudioGeneration(std::uint32_t expectedRate,
    std::uint32_t expectedFrames) noexcept {
    if (!engineOwner_ || !audio_ || PublishedAudioEpoch() != audio_->epoch ||
        !expectedRate || !expectedFrames || SampleRate() != expectedRate ||
        BlockFrames() != expectedFrames) return false;
    InterlockedExchange(&shared_->acknowledgedSampleRate, static_cast<LONG>(expectedRate));
    InterlockedExchange(&shared_->acknowledgedBlockFrames, static_cast<LONG>(expectedFrames));
    if (PublishedAudioEpoch() != audio_->epoch || SampleRate() != expectedRate ||
        BlockFrames() != expectedFrames) return false;
    InterlockedExchange64(&shared_->acknowledgedAudioEpoch, static_cast<LONG64>(audio_->epoch));
    SignalClient();   // wakes the driver's start(), which waits for this acknowledgement
    return true;
}
bool AudioClientMapping::AudioGenerationAcknowledged() const noexcept {
    return audio_ && PublishedAudioEpoch() == audio_->epoch &&
        static_cast<std::uint64_t>(InterlockedCompareExchange64(
            const_cast<volatile LONG64*>(&shared_->acknowledgedAudioEpoch), 0, 0)) == audio_->epoch &&
        InterlockedCompareExchange(const_cast<volatile LONG*>(&shared_->acknowledgedSampleRate), 0, 0) == static_cast<LONG>(SampleRate()) &&
        InterlockedCompareExchange(const_cast<volatile LONG*>(&shared_->acknowledgedBlockFrames), 0, 0) == static_cast<LONG>(BlockFrames());
}
std::uint32_t AudioClientMapping::InputStride() const noexcept { return audio_ ? audio_->inputStride : 0; }
std::uint32_t AudioClientMapping::OutputStride() const noexcept { return audio_ ? audio_->outputStride : 0; }
int AudioClientMapping::InputChannelAt(std::uint32_t slot) const noexcept { return audio_ && slot < audio_->inputStride ? audio_->inputChannels[slot] : -1; }
int AudioClientMapping::OutputChannelAt(std::uint32_t slot) const noexcept { return audio_ && slot < audio_->outputStride ? audio_->outputChannels[slot] : -1; }
int AudioClientMapping::InputSlot(std::uint32_t channel) const noexcept { return audio_ && channel < kChannelCount ? inputSlots_[channel] : -1; }
int AudioClientMapping::OutputSlot(std::uint32_t channel) const noexcept { return audio_ && channel < kChannelCount ? outputSlots_[channel] : -1; }

bool AudioClientMapping::GetActiveChannels(ChannelMask& inputs, ChannelMask& outputs) const noexcept {
    if (audio_) {
        inputs = {}; outputs = {};
        for (std::uint32_t i = 0; i < audio_->inputStride; ++i) {
            const auto channel = audio_->inputChannels[i];
            inputs[channel / 64] |= std::uint64_t{1} << (channel % 64);
        }
        for (std::uint32_t i = 0; i < audio_->outputStride; ++i) {
            const auto channel = audio_->outputChannels[i];
            outputs[channel / 64] |= std::uint64_t{1} << (channel % 64);
        }
        return true;
    }
    for (int attempt = 0; attempt < 16; ++attempt) {
        const auto before = InterlockedCompareExchange64(
            const_cast<volatile LONG64*>(&shared_->activeChannelsGeneration), 0, 0);
        if (before & 1) continue;
        ChannelMask inputSnapshot{};
        ChannelMask outputSnapshot{};
        for (std::size_t word = 0; word < kChannelMaskWords; ++word) {
            inputSnapshot[word] = static_cast<std::uint64_t>(InterlockedCompareExchange64(
                const_cast<volatile LONG64*>(&shared_->activeInputs[word]), 0, 0));
            outputSnapshot[word] = static_cast<std::uint64_t>(InterlockedCompareExchange64(
                const_cast<volatile LONG64*>(&shared_->activeOutputs[word]), 0, 0));
        }
        const auto after = InterlockedCompareExchange64(
            const_cast<volatile LONG64*>(&shared_->activeChannelsGeneration), 0, 0);
        if (before == after && !(after & 1)) {
            inputs = inputSnapshot;
            outputs = outputSnapshot;
            return true;
        }
    }
    return false;
}

bool AudioClientMapping::WaitForClientSignal(DWORD timeoutMs) noexcept {
    return WaitForSingleObject(event_, timeoutMs) == WAIT_OBJECT_0;
}

std::uint32_t AudioClientMapping::Available(volatile LONG64* write, volatile LONG64* read) const noexcept {
    const auto w = static_cast<std::uint64_t>(InterlockedCompareExchange64(write, 0, 0));
    const auto r = static_cast<std::uint64_t>(InterlockedCompareExchange64(read, 0, 0));
    return static_cast<std::uint32_t>(std::min<std::uint64_t>(w - r, kCapacity));
}

std::uint32_t AudioClientMapping::ClientOutputAvailable() const noexcept {
    if (planeFrames_) {
        const auto issued = InterlockedCompareExchange64(&audio_->engineWriteFrame, 0, 0);
        return issued && issued == InterlockedCompareExchange64(&audio_->clientWriteFrame, 0, 0)
            ? planeFrames_ : 0;
    }
    return audio_ ? Available(&audio_->clientWriteFrame, &audio_->engineReadFrame) : 0;
}
// SPSC rendezvous. Equal cursors transfer ownership to the engine.
// At most one outstanding callback, even when the host misses a deadline.
float* AudioClientMapping::Plane(bool input, unsigned index, unsigned slot) const noexcept {
    if (!planeFrames_ || index > 1 || slot >= kChannelCount) return nullptr;
    return (input ? audio_->engineToClient : audio_->clientToEngine) +
        (slot * 2 + index) * planeFrames_;
}

AudioClientMapping::PlaneTurn AudioClientMapping::BeginEngineTurn() noexcept {
    if (!planeFrames_ || PublishedClientState() != ClientState::Running) return {};
    const auto issued = InterlockedCompareExchange64(&audio_->engineWriteFrame, 0, 0);
    if (issued != InterlockedCompareExchange64(&audio_->clientWriteFrame, 0, 0)) {
        InterlockedExchange(&audio_->expired, 1);
        InterlockedIncrement64(&shared_->outputUnderruns);
        InterlockedIncrement64(&shared_->inputOverruns);
        return {};
    }
    if (timing_.cursor) CollectTiming(issued);
    const auto generation = InterlockedCompareExchange64(&audio_->runGeneration, 0, 0);
    const bool sameRun = issued &&
        generation == InterlockedCompareExchange64(&audio_->requestGeneration, 0, 0);
    // In a planar mapping engineReadFrame holds the last issued ASIO half.
    // Restart at A even if the previous run ended with an odd number of calls.
    const int last = static_cast<int>(InterlockedCompareExchange64(&audio_->engineReadFrame, 0, 0) & 1);
    const bool ready = sameRun && !InterlockedCompareExchange(&audio_->expired, 0, 0);
    return {sameRun ? (last ^ 1) : 0, ready ? last : -1, generation};
}

void AudioClientMapping::PublishInputs(PlaneTurn turn, LONG64 graphStart) noexcept {
    if (turn.input < 0 || !planeFrames_) return;
    InterlockedExchange(&audio_->expired, 0);
    InterlockedExchange64(&audio_->requestGeneration, turn.generation);
    InterlockedExchange64(&audio_->engineReadFrame, turn.input);
    const auto issue = graphStart ? stamp() : 0;
    const auto cursor = InterlockedExchangeAdd64(&audio_->engineWriteFrame, planeFrames_) + planeFrames_;
    SignalClient();
    if (graphStart) timing_ = {graphStart, issue, stamp(), 0, 0, cursor, 0};
}

void AudioClientMapping::AnnounceSynchronousTurn(bool enabled) noexcept {
    const auto epoch = enabled ? static_cast<LONG64>(AudioEpoch()) : 0;
    if (InterlockedCompareExchange64(&shared_->synchronousEpoch, 0, 0) != epoch)
        InterlockedExchange64(&shared_->synchronousEpoch, epoch);
}

// The interleaved ring's sampled blocks are unused in a planar generation.
// This field records successful API requests, not the instantaneous scheduler priority.
void AudioClientMapping::ReportWorkerPriority(bool critical, bool fallback) noexcept {
    if (planeFrames_)
        InterlockedExchange(&audio_->sampledOutput[0].frames, critical ? 1 : fallback ? 2 : 3);
}

const char* AudioClientMapping::WorkerPriority() const noexcept {
    if (!planeFrames_) return "unknown";
    switch (InterlockedCompareExchange(&audio_->sampledOutput[0].frames, 0, 0)) {
    case 1: return "mmcss-pro-audio-critical";
    case 2: return "thread-time-critical";
    case 3: return "priority-request-failed";
    default: return "unknown";
    }
}

// Only planar mappings leave sampledOutput unused. Slot 2 belongs to the
// worker until clientWriteFrame publishes completion. No layout or ABI change.
bool AudioClientMapping::SynchronousTurnActive() const noexcept {
    return planeFrames_ && audio_ && ReadAcquire64(&shared_->synchronousEpoch) == static_cast<LONG64>(audio_->epoch);
}

void AudioClientMapping::MarkWorkerObservation() noexcept {
    if (planeFrames_ && SynchronousTurnActive())
        InterlockedExchange64(&audio_->sampledOutput[2].firstFrame, stamp());
}

void AudioClientMapping::MarkCallbackExit() noexcept {
    if (planeFrames_ && SynchronousTurnActive())
        InterlockedExchange64(&audio_->sampledOutput[2].generation, stamp());
}

void AudioClientMapping::RecordPhase(Phase phase, LONG64 a, LONG64 b, LONG64 deadline) noexcept {
    if (!a || b < a) return;
    auto& p = phases_[static_cast<unsigned>(phase)];
    p.ticks.fetch_add(b-a, std::memory_order_relaxed);
    if (a < deadline && b >= deadline) p.crossed.fetch_add(1, std::memory_order_relaxed);
    p.samples.fetch_add(1, std::memory_order_relaxed);
}

void AudioClientMapping::CollectTiming(LONG64 issued) noexcept {
    const auto t = timing_;
    timing_ = {};
    if (issued != t.cursor || !t.deadline) return;
    RecordPhase(Phase::Prepare, t.start, t.issue, t.deadline);
    // SetEvent can return after the worker starts. Report it separately.
    RecordPhase(Phase::Signal, t.issue, t.signalled, 0);
    if (ReadAcquire64(&audio_->sampledOutput[0].firstFrame) != issued) return;
    auto& w = audio_->sampledOutput[2];
    const auto seen = ReadAcquire64(&w.firstFrame);
    const auto entry = ReadAcquire64(&w.epoch);
    const auto exit = ReadAcquire64(&w.generation);
    const auto publish = ReadAcquire64(&w.publishQpc);
    if (seen < t.issue || entry < seen || exit < entry || publish < exit) return;
    RecordPhase(Phase::Dispatch, t.issue, seen, t.deadline);
    RecordPhase(Phase::Driver, seen, entry, t.deadline);
    RecordPhase(Phase::Host, entry, exit, t.deadline);
    RecordPhase(Phase::Return, exit, publish, t.deadline);
    RecordPhase(Phase::Observe, publish, t.observed, t.deadline);
}

void AudioClientMapping::MarkRenderEnd() noexcept {
    if (timing_.observed) RecordPhase(Phase::Render, timing_.observed, stamp(), 0);
}

// Tag callback entry with the issued cursor. An older DLL leaves this zero.
void AudioClientMapping::MarkCallbackEntry() noexcept {
    if (planeFrames_ && SynchronousTurnActive()) {
        InterlockedExchange64(&audio_->sampledOutput[2].epoch, stamp());
        InterlockedExchange64(&audio_->sampledOutput[0].firstFrame, ReadAcquire64(&audio_->engineWriteFrame));
    }
}

// Only the engine calls this after PublishInputs. A late host keeps ownership
// until it completes. Never reissue its half or replay this turn on a graph swap.
bool AudioClientMapping::FinishSynchronousTurn(PlaneTurn turn, LONG64 deadline) noexcept {
    for (;;) {
        bool yield = false;
        const auto status = PollSynchronousTurn(turn, deadline, yield);
        if (status != Poll::Pending) return status == Poll::Ready;
        if (yield) SwitchToThread();
        else YieldProcessor();
    }
}

AudioClientMapping::Poll AudioClientMapping::PollSynchronousTurn(
    PlaneTurn turn, LONG64 deadline, bool& yield) noexcept {
    const auto issued = ReadAcquire64(&audio_->engineWriteFrame);
    const bool done = ReadAcquire64(&audio_->clientWriteFrame) == issued;
    LARGE_INTEGER now{};
    auto result = SyncResult::Invalidated;
    if (QueryPerformanceCounter(&now)) {
        if (now.QuadPart >= deadline) {
            result = done ? SyncResult::ObservedLate :
                ReadAcquire64(&audio_->sampledOutput[0].firstFrame) == issued ?
                    SyncResult::InCallback : SyncResult::BeforeCallback;
        } else if (!done) {
            if (cooperative_ && timing_.issue) {
                const auto interval = ReadAcquire64(&shared_->status.qpcFrequency) / 25000; // 40 us
                if (!timing_.handoff) timing_.handoff = timing_.issue + interval;
                if (now.QuadPart >= timing_.handoff &&
                    ReadAcquire64(&audio_->sampledOutput[0].firstFrame) != issued) {
                    yield = true;
                    timing_.handoff = now.QuadPart + interval;
                }
            }
            return Poll::Pending;
        } else if (EngineAttached() && AudioEpoch() == PublishedAudioEpoch() &&
                   PublishedClientState() == ClientState::Running &&
                   ReadAcquire64(&audio_->runGeneration) == turn.generation) {
            result = SyncResult::Ready;
        }
    }
    InterlockedExchange(&audio_->expired, 1);
    timing_.deadline = deadline;
    timing_.observed = now.QuadPart;
    syncCounts_[static_cast<unsigned>(result)].fetch_add(1, std::memory_order_relaxed);
    if (result == SyncResult::Ready) return Poll::Ready;
    InterlockedIncrement64(&shared_->outputUnderruns);
    return Poll::Missed;
}

int AudioClientMapping::ClientBufferIndex() const noexcept {
    if (!planeFrames_ || InterlockedCompareExchange64(&audio_->requestGeneration, 0, 0) !=
        InterlockedCompareExchange64(&audio_->runGeneration, 0, 0)) return -1;
    return static_cast<int>(InterlockedCompareExchange64(&audio_->engineReadFrame, 0, 0) & 1);
}

void AudioClientMapping::CompleteClientTurn(std::uint64_t callbackTicks) noexcept {
    if (!planeFrames_) return;
    const auto start = InterlockedExchangeAdd64(&audio_->clientReadFrame, planeFrames_);
    if (SynchronousTurnActive()) InterlockedExchange64(&audio_->sampledOutput[2].publishQpc, stamp());
    InterlockedExchange64(&audio_->clientWriteFrame, start + planeFrames_);
    if (callbackTicks && StageMeasurementsEnabled()) {
        if (auto* bank = enterStageBank(&shared_->stageCounterGeneration, shared_->stageCounterBanks)) {
            recordTicks(&bank->hostCallbackSamples, &bank->hostCallbackSumTicks,
                &bank->hostCallbackWorstTicks, callbackTicks);
            InterlockedDecrement(&bank->inFlight);
        }
    }
}

std::uint32_t AudioClientMapping::ClientInputAvailable() const noexcept {
    return audio_ ? Available(&audio_->engineWriteFrame, &audio_->clientReadFrame) : 0;
}

bool AudioClientMapping::Write(const float* src, std::uint32_t frames, volatile LONG64* write,
    volatile LONG64* read, float* ring, volatile LONG64* overruns, std::uint32_t stride, const AudioBlockTime* time) noexcept {
    if ((!src && stride) || frames > kCapacity) return false;
    const auto w = static_cast<std::uint64_t>(InterlockedCompareExchange64(write, 0, 0));
    const auto r = static_cast<std::uint64_t>(InterlockedCompareExchange64(read, 0, 0));
    if (w - r + frames > kCapacity) { InterlockedIncrement64(overruns); return false; }
    const auto firstFrames = (std::min)(static_cast<std::uint64_t>(frames),
        kCapacity - w % kCapacity);
    if (firstFrames && stride) {
        std::memcpy(ring + (w % kCapacity) * stride, src,
            static_cast<std::size_t>(firstFrames) * stride * sizeof(float));
    }
    if (firstFrames < frames && stride) {
        std::memcpy(ring, src + static_cast<std::size_t>(firstFrames) * stride,
            static_cast<std::size_t>(frames - firstFrames) * stride * sizeof(float));
    }
    // Timestamp and PCM share the same release cursor, including ring wrap.
    if (time) inputTimes_[w % kCapacity] = *time;
    InterlockedExchange64(write, static_cast<LONG64>(w + frames));
    return true;
}

std::uint32_t AudioClientMapping::Read(float* dst, std::uint32_t frames, volatile LONG64* read,
    volatile LONG64* write, const float* ring, volatile LONG64* underruns,
    std::uint32_t stride, AudioBlockTime* time) noexcept {
    if (!dst && stride) return 0;
    const auto r = static_cast<std::uint64_t>(InterlockedCompareExchange64(read, 0, 0));
    const auto w = static_cast<std::uint64_t>(InterlockedCompareExchange64(write, 0, 0));
    const auto count = static_cast<std::uint32_t>(std::min<std::uint64_t>(frames, w - r));
    const auto firstFrames = (std::min)(static_cast<std::uint64_t>(count),
        kCapacity - r % kCapacity);
    if (firstFrames && stride) {
        std::memcpy(dst, ring + (r % kCapacity) * stride,
            static_cast<std::size_t>(firstFrames) * stride * sizeof(float));
    }
    if (firstFrames < count && stride) {
        std::memcpy(dst + static_cast<std::size_t>(firstFrames) * stride, ring,
            static_cast<std::size_t>(count - firstFrames) * stride * sizeof(float));
    }
    if (count < frames) {
        if (stride) std::fill(dst + static_cast<std::size_t>(count) * stride,
                  dst + static_cast<std::size_t>(frames) * stride, 0.0f);
        if (underruns) InterlockedIncrement64(underruns);
    }
    if (time && count == frames) *time = inputTimes_[r % kCapacity];
    InterlockedExchange64(read, static_cast<LONG64>(r + count));
    return count;
}

bool AudioClientMapping::WriteClientOutput(const float* data, std::uint32_t frames) noexcept {
    return audio_ && !planeFrames_ && Write(data, frames, &audio_->clientWriteFrame, &audio_->engineReadFrame,
        audio_->clientToEngine, &shared_->outputOverruns, audio_->outputStride);
}
bool AudioClientMapping::WriteClientOutputMeasured(const float* data, std::uint32_t frames,
    std::uint64_t callbackTicks, std::uint64_t copyTicks, std::uint64_t publishQpc) noexcept {
    if (planeFrames_) return false;
    if (!audio_ || !StageMeasurementsEnabled()) return WriteClientOutput(data, frames);
    if ((!data && audio_->outputStride) || frames > kCapacity) return false;
    const auto w = static_cast<std::uint64_t>(InterlockedCompareExchange64(&audio_->clientWriteFrame, 0, 0));
    const auto r = static_cast<std::uint64_t>(InterlockedCompareExchange64(&audio_->engineReadFrame, 0, 0));
    if (w - r + frames > kCapacity) {
        InterlockedIncrement64(&shared_->outputOverruns);
        discardStageBlock(&shared_->stageCounterGeneration, shared_->stageCounterBanks);
        return false;
    }
    LARGE_INTEGER copyStart{}, published{};
    QueryPerformanceCounter(&copyStart);
    const auto first = (std::min)(static_cast<std::uint64_t>(frames), kCapacity - w % kCapacity);
    if (first && audio_->outputStride)
        std::memcpy(audio_->clientToEngine + (w % kCapacity) * audio_->outputStride, data,
            static_cast<std::size_t>(first) * audio_->outputStride * sizeof(float));
    if (first < frames && audio_->outputStride)
        std::memcpy(audio_->clientToEngine, data + static_cast<std::size_t>(first) * audio_->outputStride,
            static_cast<std::size_t>(frames - first) * audio_->outputStride * sizeof(float));
    QueryPerformanceCounter(&published);
    const auto generation = InterlockedCompareExchange64(&shared_->stageMeasurementGeneration, 0, 0);
    const auto sampleIndex = static_cast<std::uint64_t>(InterlockedCompareExchange64(
        &audio_->sampledWriteIndex, 0, 0));
    auto& sample = audio_->sampledOutput[sampleIndex % kCapacity];
    InterlockedExchange64(&sample.firstFrame, static_cast<LONG64>(w));
    InterlockedExchange64(&sample.epoch, static_cast<LONG64>(audio_->epoch));
    InterlockedExchange64(&sample.generation, generation);
    InterlockedExchange(&sample.frames, static_cast<LONG>(frames));
    InterlockedExchange64(&sample.publishQpc,
        static_cast<LONG64>(publishQpc ? publishQpc : published.QuadPart));
    InterlockedExchange64(&audio_->sampledWriteIndex, static_cast<LONG64>(sampleIndex + 1));
    InterlockedExchange64(&audio_->clientWriteFrame, static_cast<LONG64>(w + frames));
    if (StageMeasurementsEnabled() && generation ==
        InterlockedCompareExchange64(&shared_->stageMeasurementGeneration, 0, 0)) {
        if (auto* bank = enterStageBank(&shared_->stageCounterGeneration, shared_->stageCounterBanks)) {
            recordTicks(&bank->hostCallbackSamples, &bank->hostCallbackSumTicks,
                &bank->hostCallbackWorstTicks, callbackTicks);
            const auto ringTicks = copyTicks + static_cast<std::uint64_t>(published.QuadPart - copyStart.QuadPart);
            recordTicks(&bank->ringWriteSamples, &bank->ringWriteSumTicks,
                &bank->ringWriteWorstTicks, ringTicks);
            InterlockedDecrement(&bank->inFlight);
        }
    }
    return true;
}
std::uint32_t AudioClientMapping::ReadClientOutput(float* data, std::uint32_t frames) noexcept {
    if (!audio_ || planeFrames_) return 0;
    bool matched = false;
    std::uint64_t published = 0;
    std::uint64_t sampledGeneration = 0;
    if (StageMeasurementsEnabled() && (data || !audio_->outputStride)) {
        const auto r = static_cast<std::uint64_t>(InterlockedCompareExchange64(&audio_->engineReadFrame, 0, 0));
        const auto w = static_cast<std::uint64_t>(InterlockedCompareExchange64(&audio_->clientWriteFrame, 0, 0));
        const auto count = (std::min)(static_cast<std::uint64_t>(frames), w - r);
        const auto generation = InterlockedCompareExchange64(&shared_->stageMeasurementGeneration, 0, 0);
        sampledGeneration = static_cast<std::uint64_t>(generation);
        auto head = static_cast<std::uint64_t>(InterlockedCompareExchange64(
            &audio_->sampledReadIndex, 0, 0));
        const auto tail = static_cast<std::uint64_t>(InterlockedCompareExchange64(
            &audio_->sampledWriteIndex, 0, 0));
        while (count && head < tail) {
            auto& sample = audio_->sampledOutput[head % kCapacity];
            const auto firstFrame = static_cast<std::uint64_t>(
                InterlockedCompareExchange64(&sample.firstFrame, 0, 0));
            if (firstFrame >= r + count) break;
            const auto stamp = InterlockedExchange64(&sample.publishQpc, 0);
            const bool whole = firstFrame == r && count == frames &&
                InterlockedCompareExchange(&sample.frames, 0, 0) == static_cast<LONG>(frames) &&
                static_cast<std::uint64_t>(InterlockedCompareExchange64(&sample.epoch, 0, 0)) == audio_->epoch &&
                InterlockedCompareExchange64(&sample.generation, 0, 0) == generation &&
                PublishedAudioEpoch() == audio_->epoch && StageMeasurementsEnabled();
            if (stamp && whole) { matched = true; published = static_cast<std::uint64_t>(stamp); }
            else if (stamp && PublishedAudioEpoch() == audio_->epoch && StageMeasurementsEnabled() &&
                InterlockedCompareExchange64(&shared_->stageMeasurementGeneration, 0, 0) == generation)
                discardStageBlock(&shared_->stageCounterGeneration, shared_->stageCounterBanks);
            ++head;
        }
        auto observed = InterlockedCompareExchange64(&audio_->sampledReadIndex, 0, 0);
        while (head > static_cast<std::uint64_t>(observed)) {
            const auto prior = InterlockedCompareExchange64(&audio_->sampledReadIndex,
                static_cast<LONG64>(head), observed);
            if (prior == observed) break;
            observed = prior;
        }
    }
    LARGE_INTEGER readQpc{};
    if (matched) QueryPerformanceCounter(&readQpc);
    const auto count = Read(data, frames, &audio_->engineReadFrame, &audio_->clientWriteFrame,
        audio_->clientToEngine, &shared_->outputUnderruns, audio_->outputStride);
    if (matched) {
        if (count == frames && readQpc.QuadPart >= static_cast<LONG64>(published) &&
            StageMeasurementsEnabled() && PublishedAudioEpoch() == audio_->epoch &&
            static_cast<std::uint64_t>(InterlockedCompareExchange64(
                &shared_->stageMeasurementGeneration, 0, 0)) == sampledGeneration) {
            if (auto* bank = enterStageBank(&shared_->stageCounterGeneration, shared_->stageCounterBanks)) {
                recordTicks(&bank->ringWaitSamples, &bank->ringWaitSumTicks,
                    &bank->ringWaitWorstTicks, readQpc.QuadPart - published);
                InterlockedDecrement(&bank->inFlight);
            }
        } else if (PublishedAudioEpoch() == audio_->epoch && StageMeasurementsEnabled() &&
            static_cast<std::uint64_t>(InterlockedCompareExchange64(
                &shared_->stageMeasurementGeneration, 0, 0)) == sampledGeneration) {
            discardStageBlock(&shared_->stageCounterGeneration, shared_->stageCounterBanks);
        }
    }
    return count;
}
bool AudioClientMapping::WriteEngineInput(const float* data, std::uint32_t frames, const AudioBlockTime* time) noexcept {
    if (inputTimes_ && (!time || frames != BlockFrames())) return false;
    return audio_ && !planeFrames_ && Write(data, frames, &audio_->engineWriteFrame, &audio_->clientReadFrame,
        audio_->engineToClient, &shared_->inputOverruns, audio_->inputStride, inputTimes_ ? time : nullptr);
}
std::uint32_t AudioClientMapping::ReadClientInput(float* data, std::uint32_t frames, AudioBlockTime* time) noexcept {
    if ((time && !inputTimes_) || (inputTimes_ && frames != BlockFrames())) return 0;
    return audio_ && !planeFrames_ ? Read(data, frames, &audio_->clientReadFrame, &audio_->engineWriteFrame,
        audio_->engineToClient, &shared_->inputUnderruns, audio_->inputStride, time) : 0;
}
bool AudioClientMapping::SignalClient() noexcept { return SetEvent(event_) != FALSE; }
std::uint64_t AudioClientMapping::ClientOutputOverruns() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->outputOverruns, 0, 0));
}
std::uint64_t AudioClientMapping::ClientInputUnderruns() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->inputUnderruns, 0, 0));
}
std::uint64_t AudioClientMapping::ClientInputOverruns() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->inputOverruns, 0, 0));
}
std::uint64_t AudioClientMapping::ClientOutputUnderruns() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->outputUnderruns, 0, 0));
}

void AudioClientMapping::PublishClientState(ClientState state) noexcept {
    if (!shared_ || engineOwner_ || shared_->version != kVersion) return;
    if (state == ClientState::Running) {
        if (planeFrames_) InterlockedIncrement64(&audio_->runGeneration);
        InterlockedIncrement64(&shared_->status.exchangeGeneration);
        InterlockedExchange64(&shared_->status.firstCallbackQpc, 0);
        InterlockedExchange64(&shared_->status.lastCallbackQpc, 0);
        InterlockedExchange64(&shared_->status.lastSuccessfulExchangeQpc, 0);
        InterlockedExchange64(&shared_->status.lastIntervalQpc, 0);
        InterlockedExchange64(&shared_->status.callbackCount, 0);
        InterlockedExchange64(&shared_->status.successfulExchangeCount, 0);
        InterlockedExchange64(&shared_->status.exchangedFrames, 0);
        InterlockedIncrement64(&shared_->status.exchangeGeneration);
    }
    InterlockedExchange(&shared_->status.state, static_cast<LONG>(state));
    // ASIO init, createBuffers, start, stop and release: tell the engine once, it reads the state then.
    if (HANDLE changed = CreateEventW(nullptr, FALSE, FALSE, kEngineChangeEvent)) {
        SetEvent(changed);
        CloseHandle(changed);
    }
}

AudioClientMapping::ClientState AudioClientMapping::PublishedClientState() const noexcept {
    return static_cast<ClientState>(InterlockedCompareExchange(&shared_->status.state, 0, 0));
}

HANDLE AudioClientMapping::CreateEngineChangeEvent() noexcept {
    return CreateEventW(nullptr, FALSE, FALSE, kEngineChangeEvent);
}

void AudioClientMapping::PublishClientRequestedFormat(std::uint32_t sampleRate,
    std::uint32_t bufferFrames) noexcept {
    if (!shared_ || engineOwner_ || shared_->version != kVersion) return;
    if (sampleRate)
        InterlockedExchange(&shared_->status.requestedSampleRate, static_cast<LONG>(sampleRate));
    if (bufferFrames)
        InterlockedExchange(&shared_->status.requestedBufferFrames, static_cast<LONG>(bufferFrames));
}

void AudioClientMapping::PublishResetRequest() noexcept {
    if (!shared_ || engineOwner_ || shared_->version != kVersion) return;
    InterlockedIncrement64(&shared_->status.resetRequests);
    // Called by the reset worker, outside the audio callback.
    if (HANDLE changed = CreateEngineChangeEvent()) {
        SetEvent(changed);
        CloseHandle(changed);
    }
}

std::uint64_t AudioClientMapping::ResetRequestCount() const noexcept {
    return static_cast<std::uint64_t>(InterlockedCompareExchange64(&shared_->status.resetRequests, 0, 0));
}

void AudioClientMapping::PublishClientExchange(std::uint32_t frames) noexcept {
    if (!shared_ || engineOwner_ || shared_->version != kVersion) return;
    LARGE_INTEGER now{};
    if (!QueryPerformanceCounter(&now)) return;
    auto& status = shared_->status;
    InterlockedIncrement64(&status.exchangeGeneration);
    InterlockedCompareExchange64(&status.firstCallbackQpc, now.QuadPart, 0);
    const auto previous = InterlockedExchange64(&status.lastCallbackQpc, now.QuadPart);
    if (previous > 0 && now.QuadPart >= previous)
        InterlockedExchange64(&status.lastIntervalQpc, now.QuadPart - previous);
    InterlockedIncrement64(&status.callbackCount);
    if (frames) {
        InterlockedExchange64(&status.lastSuccessfulExchangeQpc, now.QuadPart);
        InterlockedIncrement64(&status.successfulExchangeCount);
    }
    InterlockedExchangeAdd64(&status.exchangedFrames, static_cast<LONG64>(frames));
    InterlockedIncrement64(&status.exchangeGeneration);
}
