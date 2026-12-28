#pragma once

#include "audio_block_time.h"
#include <windows.h>
#include <array>
#include <atomic>
#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <utility>

// Private data plane shared by a VASIO client and its routing engine.
class AudioClientMapping final {
public:
    // Engine process only. Does not change the DLL or shared memory ABI.
    enum class Mode { Startup, Async, Sync };
    inline static std::atomic<Mode> requestedMode{Mode::Startup};
    static bool SyncRequested(Mode mode) noexcept {
        if (mode != Mode::Startup) return mode == Mode::Sync;
        wchar_t value[2]{};
        return GetEnvironmentVariableW(L"TIMOX_ASIO_PLANES", value, 2) == 1 && value[0] == L'1' &&
               GetEnvironmentVariableW(L"TIMOX_ASIO_SYNC", value, 2) == 1 && value[0] == L'1';
    }
    static constexpr std::uint32_t kChannelCount = 256;
    static constexpr std::uint32_t kRingCapacityFrames = 16384;
    static constexpr std::size_t kChannelMaskWords = kChannelCount / 64;
    using ChannelMask = std::array<std::uint64_t, kChannelMaskWords>;
    struct StageDurationCounters {
        std::uint64_t samples = 0, sumTicks = 0, worstTicks = 0;
    };
    struct ClientStageCounters {
        std::uint64_t epoch = 0;
        StageDurationCounters hostCallback, ringWrite, ringWait;
        std::uint64_t ringWaitDiscardedBlocks = 0;
    };

    enum class ClientState : std::uint32_t {
        Initialized = 1, BuffersReady = 2, Running = 3,
        Stopped = 4, Detached = 5
    };
    struct StatusSnapshot {
        bool available = false;
        std::uint32_t layoutVersion = 0;
        std::uint32_t processId = 0;
        std::uint32_t driverId = 0;
        std::array<std::uint32_t, 4> dllVersion{};
        std::wstring dllPath;
        ClientState state = ClientState::Detached;
        std::uint32_t requestedSampleRate = 0;
        std::uint32_t requestedBufferFrames = 0;
        std::uint32_t confirmedSampleRate = 0;
        std::uint32_t confirmedBufferFrames = 0;
        std::uint64_t qpcFrequency = 0;
        std::uint64_t firstCallbackQpc = 0;
        std::uint64_t lastCallbackQpc = 0;
        std::uint64_t lastSuccessfulExchangeQpc = 0;
        std::uint64_t lastIntervalQpc = 0;
        std::uint64_t callbackCount = 0;
        std::uint64_t successfulExchangeCount = 0;
        std::uint64_t exchangedFrames = 0;
        std::uint64_t resetRequests = 0;
        bool stableExchange = true;
        bool stableChannels = true;
        std::uint64_t inputUnderruns = 0;
        std::uint64_t outputOverruns = 0;
        std::uint64_t inputOverruns = 0;
        std::uint64_t outputUnderruns = 0;
        ChannelMask activeInputs{};
        ChannelMask activeOutputs{};
    };

    static bool ReadStatusReadOnly(std::uint32_t driverId, std::uint32_t processId,
        StatusSnapshot& snapshot);

    static std::unique_ptr<AudioClientMapping> CreateClient(std::uint32_t driverId,
        std::uint32_t processId, std::uint32_t sampleRate, std::uint32_t blockFrames);
    static std::unique_ptr<AudioClientMapping> OpenEngine(std::uint32_t driverId,
        std::uint32_t processId, std::uint32_t sampleRate);
    ~AudioClientMapping();

    AudioClientMapping(const AudioClientMapping&) = delete;
    AudioClientMapping& operator=(const AudioClientMapping&) = delete;

    bool SetEngineAttached(bool attached) noexcept;
    bool EngineAttached() const noexcept;
    void SetStageMeasurementsEnabled(bool enabled) noexcept;
    bool StageMeasurementsEnabled() const noexcept;
    ClientStageCounters ConsumeClientStageCounters() noexcept;
    bool EngineProcessAlive() const noexcept;
    std::uint32_t SampleRate() const noexcept;
    void SetAsioLatencies(long input, long output) noexcept;
    std::uint64_t AsioLatencies() const noexcept;
    std::uint32_t BlockFrames() const noexcept;
    std::uint32_t PreferredBufferFrames() const noexcept;
    bool SetSampleRate(std::uint32_t sampleRate) noexcept;
    bool SetBlockFrames(std::uint32_t blockFrames) noexcept;
    bool SetPreferredBufferFrames(std::uint32_t frames) noexcept;
    // Channel counts the driver announces to its host (1..kChannelCount each). Engine only.
    bool SetAnnouncedChannels(long inputs, long outputs) noexcept;
    std::pair<long, long> AnnouncedChannels() const noexcept;
    bool SetActiveChannels(const ChannelMask& inputs, const ChannelMask& outputs,
                           std::uint32_t planarFrames = 0, bool timedInputs = false) noexcept;
    bool SupportsPlanes() const noexcept;
    std::uint32_t PlaneFrames() const noexcept { return planeFrames_; }
    float* Plane(bool input, unsigned index, unsigned slot) const noexcept;
    struct PlaneTurn {
        int input = -1, output = -1;
        LONG64 generation = 0;
    };
    void AnnounceSynchronousTurn(bool enabled) noexcept;
    enum class Poll { Pending, Ready, Missed };
    Poll PollSynchronousTurn(PlaneTurn turn, LONG64 deadline, bool& yield) noexcept;
    bool FinishSynchronousTurn(PlaneTurn turn, LONG64 deadline) noexcept;
    // Engine-local counters only. No changes to the mapped driver layout.
    struct DeadlineStats {
        std::atomic<std::uint64_t> turns{0}, ticks{0}, shortened{0}, readyAfterReference{0};
    };
    const DeadlineStats& DeadlineMeasurements() const noexcept { return deadlines_; }
    void RecordSyncDeadline(LONG64 start, LONG64 end, LONG64 reference, Poll result) noexcept {
        deadlines_.ticks.fetch_add(end > start ? end - start : 0, std::memory_order_relaxed);
        if (end < reference) deadlines_.shortened.fetch_add(1, std::memory_order_relaxed);
        if (result == Poll::Ready && timing_.observed >= reference)
            deadlines_.readyAfterReference.fetch_add(1, std::memory_order_relaxed);
        deadlines_.turns.fetch_add(1, std::memory_order_relaxed);
    }
    void ReportWorkerPriority(bool critical, bool fallback) noexcept;
    const char* WorkerPriority() const noexcept;
    bool SynchronousTurnActive() const noexcept;
    void MarkWorkerObservation() noexcept;
    void MarkCallbackExit() noexcept;
    // QPC intervals are accumulated by the engine on the following turn,
    // including the eventual completion of an expired callback.
    enum class Phase : unsigned { Prepare, Dispatch, Driver, Host, Return, Observe, Signal, Render, Count };
    struct PhaseCounters {
        std::atomic<std::uint64_t> samples{0}, ticks{0}, crossed{0};
    };
    static constexpr const char* phaseNames[] = {
        "prepare", "dispatch", "driver", "host", "return", "observe", "signal", "render"
    };
    const PhaseCounters& Timing(Phase phase) const noexcept {
        return phases_[static_cast<unsigned>(phase)];
    }
    void MarkRenderEnd() noexcept;
    void MarkCallbackEntry() noexcept;
    enum class SyncResult : unsigned { Ready, BeforeCallback, InCallback, ObservedLate, Invalidated, Count };
    std::uint64_t SyncCount(SyncResult result) const noexcept {
        return syncCounts_[static_cast<unsigned>(result)].load(std::memory_order_relaxed);
    }
    PlaneTurn BeginEngineTurn() noexcept;
    void PublishInputs(PlaneTurn turn, LONG64 graphStart = 0) noexcept;
    int ClientBufferIndex() const noexcept;
    void CompleteClientTurn(std::uint64_t callbackTicks = 0) noexcept;
    bool RetireAudioGeneration() noexcept;
    bool GetActiveChannels(ChannelMask& inputs, ChannelMask& outputs) const noexcept;
    bool RefreshAudioGeneration() noexcept;
    std::uint64_t PublishedAudioEpoch() const noexcept;
    std::uint64_t AudioEpoch() const noexcept;
    std::uint64_t ProcessCreationTime() const noexcept;
    bool AckAudioGeneration(std::uint32_t expectedRate, std::uint32_t expectedFrames) noexcept;
    bool AudioGenerationAcknowledged() const noexcept;
    std::uint32_t InputStride() const noexcept;
    std::uint32_t OutputStride() const noexcept;
    int InputChannelAt(std::uint32_t slot) const noexcept;
    int OutputChannelAt(std::uint32_t slot) const noexcept;
    int InputSlot(std::uint32_t channel) const noexcept;
    int OutputSlot(std::uint32_t channel) const noexcept;
    bool WaitForClientSignal(DWORD timeoutMs) noexcept;
    std::uint32_t ClientOutputAvailable() const noexcept;
    std::uint32_t ClientInputAvailable() const noexcept;
    bool WriteClientOutput(const float* interleaved, std::uint32_t frames) noexcept;
    bool WriteClientOutputMeasured(const float* interleaved, std::uint32_t frames,
        std::uint64_t callbackTicks, std::uint64_t copyTicks, std::uint64_t publishQpc) noexcept;
    std::uint32_t ReadClientOutput(float* interleaved, std::uint32_t frames) noexcept;
    bool WriteEngineInput(const float* interleaved, std::uint32_t frames, const AudioBlockTime* time = nullptr) noexcept;
    std::uint32_t ReadClientInput(float* interleaved, std::uint32_t frames, AudioBlockTime* time = nullptr) noexcept;
    bool SignalClient() noexcept;
    std::uint64_t ClientOutputOverruns() const noexcept;
    std::uint64_t ClientInputUnderruns() const noexcept;
    std::uint64_t ClientInputOverruns() const noexcept;
    std::uint64_t ClientOutputUnderruns() const noexcept;
    void PublishClientState(ClientState state) noexcept;
    ClientState PublishedClientState() const noexcept;
    void PublishClientRequestedFormat(std::uint32_t sampleRate,
        std::uint32_t bufferFrames) noexcept;
    void PublishClientExchange(std::uint32_t frames) noexcept;
    void PublishResetRequest() noexcept;
    std::uint64_t ResetRequestCount() const noexcept;
    // The event clients set on every ASIO state change (PublishClientState); the engine waits on it.
    static HANDLE CreateEngineChangeEvent() noexcept;

private:
    struct Shared;
    struct Audio;
    struct TimedAudio;
    AudioClientMapping(HANDLE mapping, HANDLE eventHandle, Shared* shared, bool engineOwner) noexcept;
    static std::unique_ptr<AudioClientMapping> Open(bool create, std::uint32_t driverId,
        std::uint32_t processId, std::uint32_t sampleRate, std::uint32_t blockFrames);
    std::uint32_t Available(volatile LONG64* write, volatile LONG64* read) const noexcept;
    bool Write(const float* src, std::uint32_t frames, volatile LONG64* write,
        volatile LONG64* read, float* ring, volatile LONG64* overruns, std::uint32_t stride, const AudioBlockTime* time = nullptr) noexcept;
    std::uint32_t Read(float* dst, std::uint32_t frames, volatile LONG64* read,
        volatile LONG64* write, const float* ring, volatile LONG64* underruns,
        std::uint32_t stride, AudioBlockTime* time = nullptr) noexcept;

    // Engine-local, reset with the mapping. Never change the shared v10 layout.
    std::array<std::atomic<std::uint64_t>, static_cast<unsigned>(SyncResult::Count)> syncCounts_{};
    void CollectTiming(LONG64 issued) noexcept;
    void RecordPhase(Phase phase, LONG64 a, LONG64 b, LONG64 deadline) noexcept;
    std::array<PhaseCounters, static_cast<unsigned>(Phase::Count)> phases_{};
    struct TurnTiming {
        LONG64 start, issue, signalled, observed, deadline, cursor, handoff;
    } timing_{};
    DeadlineStats deadlines_;
    bool cooperative_ = true;
    HANDLE mapping_ = nullptr;
    HANDLE event_ = nullptr;
    Shared* shared_ = nullptr;
    HANDLE audioMapping_ = nullptr;
    std::uint32_t planeFrames_ = 0;
    Audio* audio_ = nullptr;
    AudioBlockTime* inputTimes_ = nullptr;
    std::array<std::int16_t, kChannelCount> inputSlots_{};
    std::array<std::int16_t, kChannelCount> outputSlots_{};
    bool engineOwner_ = false;
    bool ownsEngineAttachment_ = false;
};
