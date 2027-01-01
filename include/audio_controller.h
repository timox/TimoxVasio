#pragma once

#include "audio_meter.h"
#include "meter_tap.h"
#include "measurement_signal.h"
#include "asio_buffer_health.h"
#include "audio_configuration_store.h"
#include "connection_churn.h"
#include "audio_clock_host.h"
#include "physical_asio_host.h"
#include "realtime_callback_slot.h"
#include "routing_graph.h"
#include "signal_quality.h"
#include "wasapi_bridge_configuration.h"
#include "wasapi_bridge_manager.h"
#include "native_audio_configuration.h"
#include "native_audio_manager.h"
#include "profile_graph.h"

#include <windows.h>

#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <deque>
#include <future>
#include <functional>
#include <memory>
#include <mutex>
#include <optional>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

class AudioRoutingRuntime;
class VasioClientManager;
class AudioFileRecording;
struct VasioClientSnapshot;
struct ClientIdentity;

enum class AudioClockSource { Asio, Software, WasapiShared, WasapiExclusive };

inline bool IsWasapiMaster(AudioClockSource source) noexcept {
    return source == AudioClockSource::WasapiShared || source == AudioClockSource::WasapiExclusive;
}
inline const char* AudioClockName(AudioClockSource source) noexcept {
    switch (source) {
    case AudioClockSource::Asio: return "asio";
    case AudioClockSource::Software: return "software";
    case AudioClockSource::WasapiShared: return "wasapiShared";
    case AudioClockSource::WasapiExclusive: return "wasapiExclusive";
    default: return "";
    }
}
inline bool ParseClockSource(const std::string& kind, AudioClockSource& result) {
    for (auto source : {AudioClockSource::Asio, AudioClockSource::Software,
                        AudioClockSource::WasapiShared, AudioClockSource::WasapiExclusive}) {
        if (kind == AudioClockName(source)) { result = source; return true; }
    }
    return false;
}

// Channel count announced to every ASIO client that has no override of its own.
struct DefaultClientChannels {
    static constexpr std::uint32_t kMinimum = 1, kMaximum = 256;
    std::uint32_t inputs = 8;
    std::uint32_t outputs = 8;
    static bool Valid(std::uint32_t count) { return count >= kMinimum && count <= kMaximum; }
};

struct AudioControllerConfiguration {
    AudioClockSource clockSource = AudioClockSource::Asio;
    std::optional<std::string> physicalDriverId;
    std::optional<std::uint32_t> sampleRate;
    std::optional<std::uint32_t> bufferFrames;
    std::vector<AudioRoute> routes;
    std::vector<WasapiBridgeConfiguration> wasapiBridges;
    NativeAudioConfiguration nativeAudio;
    DefaultClientChannels defaultClientChannels;
};

struct AudioControllerResult {
    bool success = false;
    std::string error;
    bool conflict = false;
};

struct AudioRecordingStatus { bool active = false; std::uint64_t overrunCount = 0; };

struct AudioControllerSnapshot {
    AudioClockSource clockSource = AudioClockSource::Asio;
    AudioClockCapabilities clockCapabilities;
    std::uint64_t revision = 0;
    std::uint64_t configurationRevision = 0;
    // idle: nothing to run yet (starts on demand); stopped: only after StopAudio (engine.stop).
    std::string state = "idle";
    std::optional<std::string> physicalDriverId;
    std::optional<std::uint32_t> sampleRate;
    std::optional<std::uint32_t> bufferFrames;
    std::string lastError;
    std::vector<AudioRoute> routes;
    std::vector<AudioRoute> configuredRoutes;
    std::vector<WasapiBridgeConfiguration> configuredWasapiBridges;
    NativeAudioConfiguration configuredNativeAudio;
    DefaultClientChannels configuredDefaultClientChannels;
    NativeAudioManagerSnapshot nativeAudio;
    std::vector<WasapiBridgeSnapshot> wasapiBridges;
    std::vector<WasapiDeviceInfo> wasapiDevices;
    std::string wasapiInventoryError;
    std::vector<WasapiProcessInfo> wasapiProcesses;
    std::string wasapiProcessInventoryError;
    PhysicalAsioCapabilities physicalCapabilities;
    // Accepted profile applications waiting for their clients to reopen with the imposed channels.
    std::vector<PendingProfileApplication> pendingProfileApplications;
};

struct ProfileApplyRequest {
    std::string profileId;
    std::vector<ProfileBinding> bindings;
    std::optional<std::uint64_t> expectedConfigurationRevision;
    std::optional<std::string> acceptProposalId;
    ConnectionChurn::Origin origin;
    bool rememberChannels = false;
};

struct ProfileApplyResult {
    enum class Code { Applied, WaitingForClientReset, NotFound, Conflict, Mismatch, ProcessMismatch,
        AdaptationRequired, ProposalStale, Failed };
    Code code = Code::Failed;
    std::string error;
    std::vector<ProfileNodeMismatch> mismatches;
    std::vector<ProfileNodeAdaptation> adaptations; // every bound asio-client node: process and imposed ports
    std::string proposalId;
    std::size_t connections = 0;
};

// The server's endpoint check of one planned connection (the shared configuration.apply check).
// virtualEndsAssumedOpen: the bound clients will open their virtual ends after their reset.
using ProfileRouteCheck = std::function<std::optional<std::string>(const AudioRoute&,
    const std::vector<VasioClientSnapshot>&, bool virtualEndsAssumedOpen)>;

struct ProfileCatalogResult {
    bool success = false;
    std::string error;
    std::vector<ProfileGraph> profiles;
};

struct ProfileDeleteResult {
    bool success = false;
    bool found = false;
    std::string error;
};

struct AudioBufferHealthSnapshot {
    bool available = false;
    AsioBufferWindow window{};
    AsioBufferAssessment assessment{};
    std::int64_t windowEndMs = 0;
    AsioTailStats syncTail{};
};

struct PerformanceDuration {
    std::uint64_t samples = 0;
    std::uint64_t meanNs = 0;
    std::uint64_t worstNs = 0;
};

struct PerformanceClientWindow {
    std::uint32_t processId = 0;
    std::string driverId;
    std::optional<PerformanceDuration> hostCallback;
    std::optional<PerformanceDuration> ringWrite;
    std::optional<PerformanceDuration> ringWait;
    std::uint64_t ringWaitDiscardedBlocks = 0;
};

struct PerformancePhysicalWindow {
    std::optional<PerformanceDuration> clientRead;
    std::optional<PerformanceDuration> routing;
    std::optional<PerformanceDuration> outputCopy;
};

struct PerformanceMeasurementsWindow {
    std::uint32_t durationMs = 5000;
    std::vector<PerformanceClientWindow> clients;
    PerformancePhysicalWindow physical;
};

struct PerformanceMeasurementsSnapshot {
    bool enabled = false;
    std::optional<PerformanceMeasurementsWindow> window;
};

class AudioController final {
public:
    // Constructed and destroyed on the controller worker, including after restart.
    using ClockHostFactory = std::function<std::unique_ptr<AudioClockHost>()>;
    explicit AudioController(VasioClientManager& clients,
        std::wstring configurationPath = AudioConfigurationStore::DefaultPath(),
        std::wstring profileGraphsPath = ProfileGraphStore::DefaultPath(),
        ClockHostFactory clockHostFactory = {},
        WasapiBridge::BackendFactory wasapiBackendFactory = {},
        WasapiBridgeManager::EndpointResolver wasapiEndpointResolver = {},
        NativeAudioManager::TransportFactory nativeTransportFactory = {});
    ~AudioController();
    AudioController(const AudioController&) = delete;
    AudioController& operator=(const AudioController&) = delete;

    bool Start();
    void Stop() noexcept;
    std::vector<PhysicalAsioDriverInfo> EnumeratePhysicalDrivers();
    std::vector<WasapiDeviceInfo> EnumerateWasapiDevices();
    AudioControllerSnapshot EnumerateWasapiProcesses(bool discoverGroups);
    // Legacy callers cannot implicitly clear native desire. A caller that owns
    // that field must explicitly pass preserveNativeAudio=false to replace it.
    AudioControllerResult ApplyConfiguration(const AudioControllerConfiguration& configuration,
        std::optional<std::uint64_t> expectedConfigurationRevision = std::nullopt,
        bool preserveClockSource = false, bool preserveWasapiBridges = false,
        bool preserveNativeAudio = true, bool preserveDefaultClientChannels = true,
        const ConnectionChurn::Origin& origin = {});
    // Turns the native Windows node of the graph on or off, keeping the rest of the saved configuration.
    AudioControllerResult SetNativeAudioEnabled(bool enabled, const ConnectionChurn::Origin& origin = {});
    // Appends the connections absent from the saved configuration (compared canonically) in one new
    // revision; none absent, no revision. The caller has validated their ends.
    AudioControllerResult AddConnections(const std::vector<AudioRoute>& routes,
        const ConnectionChurn::Origin& origin = {});
    // Connections created and destroyed again and again by several origins (reported, never blocked).
    std::vector<ConnectionChurn::Contested> ContestedConnections() const;
    // Each start and end of a dispute, numbered from 1; ContestedSequence is the latest number.
    struct ContestedEvent { std::uint64_t sequence = 0; bool started = true; ConnectionChurn::Contested contested; };
    std::vector<ContestedEvent> ContestedSince(std::uint64_t sequence) const;
    std::uint64_t ContestedSequence() const;
    // The instant the next dispute ends if nothing else happens (none while no pair is contested).
    std::optional<ConnectionChurn::Clock::time_point> NextContestedEnd() const;
    // Numbers and logs the disputes that have ended by now. Any thread.
    void ExpireContested();
    AudioControllerResult StartAudio();
    // Reset: closes and unloads the physical driver, rereads the installed drivers, then reopens
    // the saved configuration once; a refusal is returned immediately.
    AudioControllerResult ResetAudio();
    // Diagnosis of an ASIO driver (the configured one when driverId is empty); see DiagnoseAsioDriver.
    std::vector<AsioDriverDiagnosticStep> DiagnoseDriver(const std::string& driverId);
    AudioControllerResult StopAudio();
    AudioControllerResult StartCorrelation(const std::string& leftEndpointId,
                                           const std::string& rightEndpointId);
    void StopCorrelation();
    AudioControllerResult StartRecording(const std::string& leftEndpointId,
        const std::string& rightEndpointId, const std::string& filePath);
    AudioControllerResult StopRecording();
    AudioRecordingStatus ReadRecordingStatus();
    std::shared_ptr<const SignalQuality> Quality(const QualityRequest& request);
    AudioControllerResult StartTestSignal();
    AudioControllerResult StopTestSignal();
    AudioCorrelationSnapshot ReadCorrelation();
    // Profile graphs: catalogue saved and loaded by hand (any thread; file access serialized).
    ProfileCatalogResult ListProfiles(const std::string& query);
    AudioControllerResult PutProfile(const ProfileGraph& profile);
    ProfileDeleteResult DeleteProfile(const std::string& id);
    // Applies a profile with the user's explicit bindings only (see ProfileGraphs::Plan). Nothing is
    // changed unless the result is Applied or WaitingForClientReset.
    ProfileApplyResult ApplyProfile(const ProfileApplyRequest& request, const ProfileRouteCheck& check);
    AudioControllerSnapshot Snapshot() const;
    std::vector<AudioControllerSnapshot> EventsSince(std::uint64_t revision) const;
    // Raised by the audio callback when new measurements can be read.
    MeasurementSignal& Measurements() noexcept { return measurementSignal_; }
    // Copies the routed blocks out of the callback while enabled. Returns at once.
    void SetMetersEnabled(bool enabled);
    // Computes the levels on the calling thread; never waits for the controller worker.
    std::vector<AudioMeterSnapshot> ReadMeters();
    // Closes the buffer-health and performance windows that are due, at read time.
    // Returns at once with the previous values when the worker is busy (e.g. in a driver call).
    void RefreshMeasurementWindows();
    AudioBufferHealthSnapshot ReadBufferHealth() const;
    AudioControllerResult SetPerformanceMeasurementsEnabled(bool enabled);
    PerformanceMeasurementsSnapshot ReadPerformanceMeasurements() const;
    // Called after every published state change (on the controller worker; must only
    // enqueue). May be set or cleared at any time.
    void SetStatusListener(std::function<void()> listener) {
        std::lock_guard<std::mutex> lock(statusListenerMutex_);
        statusListener_ = std::move(listener);
    }
    // Installed ASIO drivers, read at start and each time Windows reports a change of
    // HKLM\SOFTWARE\ASIO (driver installed or removed).
    std::vector<PhysicalAsioDriverInfo> PhysicalDrivers() const;
    // Same path as a Windows device notification (tests use it to simulate one).
    void NotifyDevicesChanged() noexcept { if (deviceWake_) SetEvent(deviceWake_); }
    // Receives one line per trigger, state change and error. Set it before Start().
    void SetEventSink(std::function<void(bool error, const std::string&)> sink) { log_ = std::move(sink); }
    // A driver call exceeded the limit and has not returned yet (ASIO calls cannot be interrupted).
    bool DriverNotResponding() const noexcept { return driverNotResponding_.load(); }

private:
    static constexpr auto kDriverCallLimit = std::chrono::seconds(5);
    static constexpr const char* kDriverNotResponding =
        "The ASIO driver has not replied within 5 s. The request is still pending and takes effect if the driver "
        "replies; Restart engine cancels it.";
    // One call to a driver. finished is guarded by driverCallMutex_: the caller gives up or the
    // worker finishes first, never both.
    struct DriverCall { bool finished = false; };
    void FinishDriverCall(DriverCall& call);        // Controller worker.
    bool DriverCallTimedOut(DriverCall& call);      // Caller; false when the worker finished meanwhile.
    template<class Function>
    auto RunDriverCall(DriverCall& call, Function& function) -> decltype(function()) {
        struct Finish {
            AudioController& controller; DriverCall& call;
            ~Finish() { controller.FinishDriverCall(call); }
        } finish{*this, call};
        return function();
    }
    // Runs on the worker like Invoke; the caller stops waiting after kDriverCallLimit.
    template<class Function>
    AudioControllerResult InvokeDriver(Function&& function) {
        auto call = std::make_shared<DriverCall>();
        auto task = std::make_shared<std::packaged_task<AudioControllerResult()>>(
            [this, call, function = std::forward<Function>(function)]() mutable { return RunDriverCall(*call, function); });
        auto future = task->get_future();
        {
            std::lock_guard<std::mutex> lock(queueMutex_);
            if (!accepting_) throw std::runtime_error("Audio controller is not running");
            queue_.emplace_back([task] { (*task)(); });
        }
        SetEvent(queueEvent_);
        if (future.wait_for(kDriverCallLimit) == std::future_status::ready) return future.get();
        if (!DriverCallTimedOut(*call)) return future.get();
        return {false, kDriverNotResponding};
    }
    // InvokeDriver for any result; timedOut is returned when the driver does not answer.
    template<class Result, class Function>
    Result InvokeDriverFor(Function&& function, Result timedOut) {
        auto call = std::make_shared<DriverCall>();
        auto task = std::make_shared<std::packaged_task<Result()>>(
            [this, call, function = std::forward<Function>(function)]() mutable { return RunDriverCall(*call, function); });
        auto future = task->get_future();
        {
            std::lock_guard<std::mutex> lock(queueMutex_);
            if (!accepting_) throw std::runtime_error("Audio controller is not running");
            queue_.emplace_back([task] { (*task)(); });
        }
        SetEvent(queueEvent_);
        if (future.wait_for(kDriverCallLimit) == std::future_status::ready) return future.get();
        if (!DriverCallTimedOut(*call)) return future.get();
        return timedOut;
    }
    template<class Function>
    auto Invoke(Function&& function) -> decltype(function()) {
        using Result = decltype(function());
        auto task = std::make_shared<std::packaged_task<Result()>>(std::forward<Function>(function));
        auto future = task->get_future();
        {
            std::lock_guard<std::mutex> lock(queueMutex_);
            if (!accepting_) throw std::runtime_error("Audio controller is not running");
            queue_.emplace_back([task] { (*task)(); });
        }
        SetEvent(queueEvent_);
        return future.get();
    }

    void Run() noexcept;
    AudioControllerResult ApplyOnWorker(const AudioControllerConfiguration& configuration,
                                        bool persist = true, const ConnectionChurn::Origin& origin = {});
    // Records the creations and destructions from `before` to the saved routes; logs and numbers the
    // pairs that became contested. Call before SetStatus so the status listener sees them.
    void RecordChurnOnWorker(const std::vector<AudioRoute>& before, const ConnectionChurn::Origin& origin);
    void RestoreConfigurationOnWorker();
    // Removes every connection with an end on a process that endedName names (it returns the
    // process's display name), in one new saved revision, one log line per connection.
    void DestroyConnectionsOnWorker(
        const std::function<std::optional<std::string>(const ClientIdentity&)>& endedName);
    void PushDefaultClientChannels(const DefaultClientChannels& channels);
    // Appends the absent connections (DeclaredCables::NewRoutes) in one revision; none absent, none.
    AudioControllerResult AddConnectionsOnWorker(const std::vector<AudioRoute>& routes,
        const ConnectionChurn::Origin& origin, bool generateIds = false);
    // Drops pending profile applications of ended processes or a changed configuration; completes
    // those whose clients have opened the imposed channels. Logs each.
    void ProgressPendingProfilesOnWorker(const std::vector<EndedVasioClient>& ended = {});
    // Called where configurationRevision_ changes, before the status is published: the waits of
    // another revision leave the state at once (logged). Not while a profile creates its own connections.
    void DropStalePendingProfilesOnWorker();
    bool profileOwnRevision_ = false;               // Controller worker only.
    void SetStatus(const AudioControllerSnapshot& snapshot);

    VasioClientManager& clients_;
    AudioConfigurationStore configurationStore_;
    ProfileGraphStore profileGraphs_;
    ProfileGraphStore channelDefaults_;
    bool LoadChannelDefaults(const ProfileNode* update, std::string& error);
    std::mutex profileGraphsMutex_;
    struct PendingProfile { PendingProfileApplication application; ConnectionChurn::Origin origin; };
    std::vector<PendingProfile> pendingProfiles_;   // Controller worker only.
    std::deque<std::string> profileProposals_;      // Controller worker only: the last issued, bounded.
    AudioControllerConfiguration desiredConfiguration_;
    std::uint64_t configurationRevision_ = 0; // Controller worker only.
    mutable std::mutex churnMutex_;
    ConnectionChurn::Tracker churn_;
    std::deque<ContestedEvent> contestedEvents_; // the last 64
    // Under churnMutex_: numbers the starts and ends; returns the journal lines to write.
    std::vector<std::string> PublishContestedLocked(const std::vector<ConnectionChurn::Contested>& ended,
        const std::vector<ConnectionChurn::Contested>& started);
    std::uint64_t contestedSequence_ = 0;
    bool audioStoppedByCommand_ = false;
    std::atomic<bool> started_{false};
    std::thread worker_;
    mutable std::mutex queueMutex_;
    std::deque<std::function<void()>> queue_;
    bool accepting_ = false;
    std::mutex driverCallMutex_;
    std::atomic<bool> driverNotResponding_{false};
    std::string blockingError_;   // set once at start, e.g. TimoxVasio driver not installed
    bool stopping_ = false;
    HANDLE queueEvent_ = nullptr;
    HANDLE startupEvent_ = nullptr;
    HWND hostWindow_ = nullptr;
    ClockHostFactory clockHostFactory_;
    std::unique_ptr<AudioClockHost> physicalHost_;
    AudioClockSource hostClockSource_ = AudioClockSource::Asio;
    MeasurementSignal measurementSignal_; // Outlives runtime_.
    std::unique_ptr<AudioRoutingRuntime> runtime_;
    std::atomic<bool> metersEnabled_{false};
    std::mutex meterTapsMutex_;
    std::vector<std::shared_ptr<MeterTap>> meterTaps_; // Oldest first; the last belongs to runtime_.
    std::mutex meterAnalyzerMutex_;                    // Never taken by the worker.
    MeterAnalyzer meterAnalyzer_;
    bool metersCleared_ = false;                       // Guarded by meterTapsMutex_.
    // Before publication, then after the previous runtime is quiescent. Metering never fails audio.
    void AttachMeasurementsOnWorker(AudioRoutingRuntime& runtime) noexcept;
    void PublishMetersOnWorker() noexcept;
    void ClearMeters() noexcept;
    std::unique_ptr<AudioFileRecording> recording_;
    std::unique_ptr<AudioFileRecording> retiredRecording_;
    std::atomic<std::uint64_t> lastRecordingDroppedBlocks_{0};
    mutable std::mutex stateMutex_;
    AudioControllerSnapshot state_;
    std::deque<AudioControllerSnapshot> events_;
    mutable std::mutex bufferHealthMutex_;
    AudioBufferHealthSnapshot bufferHealth_;
    AsioBufferHealthPolicy bufferHealthPolicy_;
    std::uint64_t bufferHealthGeneration_ = 0; // Controller worker only.
    mutable std::mutex performanceMeasurementsMutex_;
    PerformanceMeasurementsSnapshot performanceMeasurements_;
    std::uint64_t performanceMeasurementsGeneration_ = 0; // Controller worker only.
    void ResetPerformanceMeasurementsWindow() noexcept;
    void RefreshMeasurementWindowsOnWorker();
    // Worker only: measurement windows, closed on read.
    std::chrono::steady_clock::time_point bufferWindowStart_{};
    std::chrono::steady_clock::time_point performanceWindowStart_{};
    std::uint64_t observedBufferHealthGeneration_ = 0;
    std::uint64_t observedPerformanceGeneration_ = 0;
    // Worker only: {client revision, configuration revision} at which route reconciliation
    // failed. Not attempted again until one of them changes (no timed retry).
    std::optional<std::pair<std::uint64_t, std::uint64_t>> reconcileFailedAt_;
    AudioControllerResult ApplyConfigurationCore(const AudioControllerConfiguration& configuration,
        bool allowUnavailable = false,const std::shared_ptr<NativeAudioManager>& retainedNative = {},
        const std::vector<std::string>& unavailableBridgeIds = {});
    // Closes the device and publishes the saved configuration with the error. The refused one is
    // never published as if it were saved.
    AudioControllerResult RefuseConfigurationOnWorker(const AudioControllerConfiguration& refused, std::string error);
    std::optional<AudioControllerResult> ApplyPreparedLive(const AudioControllerConfiguration& configuration,
        const AudioControllerConfiguration* durable);
    // triggered/devicesChanged: woken by a Windows device change, an audio session
    // creation, a captured process exit or a bridge failure.
    void ReconcileWasapiOnWorker(bool triggered = false);
    void ReconcileNativeOnWorker(bool devicesChanged = false) noexcept;
    // Signalled by WASAPI bridges and the native backend on failure, by captured
    // process exits and by audio session creation. Lives as long as the controller.
    HANDLE wasapiWake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    HANDLE deviceWake_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    std::function<void(bool error, const std::string&)> log_;
    std::mutex statusListenerMutex_;
    std::function<void()> statusListener_;
    mutable std::mutex physicalDriversMutex_;
    std::vector<PhysicalAsioDriverInfo> physicalDrivers_;
    std::vector<PhysicalAsioDriverInfo> windowsOutputs_;
    void RefreshPhysicalDriversOnWorker();
    void ObserveBridgesLocked();
    void Log(bool error, const std::string& line) const { if (log_) log_(error, line); }
    std::vector<NativeRoutingBinding> NativeBindings() const;
    bool TryHotSwapRoutes(const std::vector<AudioRoute>& routes,
        const std::vector<VasioClientSnapshot>& clients,
        const std::shared_ptr<WasapiBridgeManager>& manager = {}, std::string* rejection = nullptr);
    void StopPhysicalRuntime() noexcept;
    RealtimeCallbackSlot callbackSlot_;
    std::vector<std::uint32_t> hostPhysicalInputs_;
    std::vector<std::uint32_t> hostPhysicalOutputs_;
    WasapiBridge::BackendFactory wasapiBackendFactory_;
    WasapiBridgeManager::EndpointResolver wasapiEndpointResolver_;
    std::shared_ptr<WasapiBridgeManager> wasapiManager_;
    NativeAudioManager::TransportFactory nativeTransportFactory_;
    std::shared_ptr<NativeAudioManager> nativeManager_;
    // Actual slot publication, independent of fallible snapshot/acknowledgement.
    std::uint64_t nativePublishedEpoch_=0;
    std::vector<WasapiDeviceInfo> wasapiDevices_;
    std::string wasapiInventoryError_;
    std::vector<WasapiProcessInfo> wasapiProcesses_;
    std::string wasapiProcessInventoryError_;
    std::string deviceNotificationsError_; // Worker only; shown with the WASAPI inventory.
    void RefreshWasapiInventoryOnWorker();
};
