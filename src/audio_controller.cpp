#include "audio_controller.h"
#include "audio_change_description.h"
#include "audio_session_notifications.h"
#include "software_clock_limits.h"

#include "audio_routing_runtime.h"
#include "physical_asio_host.h"
#include "software_clock_host.h"
#include "wasapi_clock_host.h"
#include "wasapi_master.h"
#include "wasapi_device_notifications.h"
#include "persistent_routes.h"
#include "declared_cables.h"
#include "vasio_client_manager.h"
#include "spsc_audio_ring.h"

#include <windows.h>

#include <cmath>
#include <algorithm>
#include <chrono>
#include <numeric>
#include <cstring>
#include <filesystem>
#include <stdexcept>
#include <utility>
#include <vector>

class AudioFileRecording final {
public:
    AudioFileRecording(const std::string& leftId, const std::string& rightId,
        const std::string& filePath, std::uint32_t sampleRate)
        : leftId_(leftId), rightId_(rightId), ring_(2, static_cast<std::size_t>(sampleRate) * 5), sampleRate_(sampleRate) {
        if (leftId_.empty() || rightId_.empty() || leftId_ == rightId_ || !sampleRate_)
            throw std::invalid_argument("Invalid stereo recording endpoints or sample rate");
        const auto path = std::filesystem::u8path(filePath);
        if (!path.is_absolute() || path.extension() != L".wav" || !std::filesystem::exists(path.parent_path()))
            throw std::invalid_argument("Recording path must be an absolute .wav path in an existing directory");
        file_ = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr);
        if (file_ == INVALID_HANDLE_VALUE) throw std::runtime_error("Unable to create recording file without overwriting an existing file");
        WriteHeader();
        if (!failed_.load(std::memory_order_acquire)) filled_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        if (!filled_) { CloseHandle(file_); file_ = INVALID_HANDLE_VALUE; throw std::runtime_error("Unable to initialize WAV recording file"); }
        try { worker_ = std::thread([this] { WriteLoop(); }); }
        catch (...) { CloseHandle(filled_); CloseHandle(file_); file_ = INVALID_HANDLE_VALUE; throw; }
    }
    ~AudioFileRecording() { Stop(); CloseHandle(filled_); }
    AudioFileRecording(const AudioFileRecording&) = delete;
    AudioFileRecording& operator=(const AudioFileRecording&) = delete;
    SpscAudioRing* Ring() noexcept { return &ring_; }
    HANDLE Filled() const noexcept { return filled_; } // Set by the audio callback, see SetRecordingEndpoints.
    const std::string& LeftId() const noexcept { return leftId_; }
    const std::string& RightId() const noexcept { return rightId_; }
    void Stop() noexcept {
        running_.store(false, std::memory_order_release);
        SetEvent(filled_);
        if (worker_.joinable()) worker_.join();
        if (file_ != INVALID_HANDLE_VALUE) {
            if (!CloseHandle(file_)) failed_.store(true, std::memory_order_release);
            file_ = INVALID_HANDLE_VALUE;
        }
    }
    bool Failed() const noexcept { return failed_.load(std::memory_order_acquire); }
    std::uint64_t DroppedBlocks() const noexcept { return ring_.Overruns(); }
private:
    static constexpr std::uint32_t kBytesPerFrame = 2 * sizeof(float);
    static constexpr std::uint32_t kHeaderBytes = 58;
    static constexpr std::uint32_t kRiffOverhead = kHeaderBytes - 8;
    static void put16(unsigned char* out, std::uint16_t value) noexcept { out[0] = static_cast<unsigned char>(value); out[1] = static_cast<unsigned char>(value >> 8); }
    static void put32(unsigned char* out, std::uint32_t value) noexcept { for (unsigned i = 0; i < 4; ++i) out[i] = static_cast<unsigned char>(value >> (i * 8)); }
    void WriteHeader() {
        unsigned char header[kHeaderBytes]{};
        std::memcpy(header, "RIFF", 4);
        put32(header + 4, static_cast<std::uint32_t>(dataBytes_ + kRiffOverhead));
        std::memcpy(header + 8, "WAVEfmt ", 8);
        put32(header + 16, 18);
        put16(header + 20, 3); // WAVE_FORMAT_IEEE_FLOAT
        put16(header + 22, 2);
        put32(header + 24, sampleRate_);
        put32(header + 28, sampleRate_ * kBytesPerFrame);
        put16(header + 32, kBytesPerFrame);
        put16(header + 34, 32);
        put16(header + 36, 0); // WAVEFORMATEX::cbSize
        std::memcpy(header + 38, "fact", 4);
        put32(header + 42, 4);
        put32(header + 46, static_cast<std::uint32_t>(dataBytes_ / kBytesPerFrame));
        std::memcpy(header + 50, "data", 4);
        put32(header + 54, static_cast<std::uint32_t>(dataBytes_));
        LARGE_INTEGER position{};
        DWORD written = 0;
        if (!SetFilePointerEx(file_, position, nullptr, FILE_BEGIN) ||
            !WriteFile(file_, header, sizeof(header), &written, nullptr) || written != sizeof(header))
            failed_.store(true, std::memory_order_release);
    }
    void WriteLoop() noexcept {
        std::vector<float> buffer(8192);
        for (;;) {
            // Read before the ring: once stopped, nothing is written any more and the rest is drained.
            const bool running = running_.load(std::memory_order_acquire);
            const auto frames = ring_.Available() ? ring_.Read(buffer.data(), buffer.size() / 2) : 0;
            if (!frames) {
                if (!running) break;
                WaitForSingleObject(filled_, INFINITE);
                continue;
            }
            const auto bytes = frames * kBytesPerFrame;
            if (dataBytes_ > UINT32_MAX - kRiffOverhead - bytes) { failed_.store(true, std::memory_order_release); break; }
            DWORD written = 0; if (!WriteFile(file_, buffer.data(), static_cast<DWORD>(bytes), &written, nullptr) || written != bytes) { failed_.store(true, std::memory_order_release); break; }
            dataBytes_ += bytes;
        }
        WriteHeader();
        if (!FlushFileBuffers(file_)) failed_.store(true, std::memory_order_release);
    }
    std::string leftId_, rightId_;
    SpscAudioRing ring_;
    std::uint32_t sampleRate_;
    HANDLE file_ = INVALID_HANDLE_VALUE;
    HANDLE filled_ = nullptr;
    std::thread worker_;
    std::atomic<bool> running_{true}, failed_{false};
    std::uint64_t dataBytes_ = 0;
};

namespace {
std::string utf8(const std::wstring& text) {
    std::string result;
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (size > 1) {
        result.resize(static_cast<size_t>(size - 1));
        WideCharToMultiByte(CP_UTF8, 0, text.c_str(), -1, result.data(), size, nullptr, nullptr);
    }
    return result.empty() ? std::string("?") : result;
}
}

namespace {
constexpr wchar_t kHostWindowClass[] = L"VirtualASIO.AudioController.MessageWindow";

template<class Counters>
std::optional<PerformanceDuration> durationFromTicks(const Counters& value,
    std::uint64_t frequency) noexcept {
    if (!value.samples || !frequency) return std::nullopt;
    const auto nanos = [frequency](std::uint64_t ticks) {
        return static_cast<std::uint64_t>(
            static_cast<long double>(ticks) * 1000000000.0L / frequency);
    };
    return PerformanceDuration{value.samples, static_cast<std::uint64_t>(
        static_cast<long double>(value.sumTicks) * 1000000000.0L /
        frequency / value.samples),
        nanos(value.worstTicks)};
}

bool supportedBufferFrames(const PhysicalAsioCapabilities& capabilities, std::uint32_t frames) {
    if (!frames || capabilities.minBufferFrames < 0 || capabilities.maxBufferFrames < 0 ||
        frames < static_cast<std::uint32_t>(capabilities.minBufferFrames) ||
        frames > static_cast<std::uint32_t>(capabilities.maxBufferFrames)) return false;
    if (capabilities.bufferGranularity > 0)
        return (frames - static_cast<std::uint32_t>(capabilities.minBufferFrames)) %
            static_cast<std::uint32_t>(capabilities.bufferGranularity) == 0;
    if (capabilities.bufferGranularity == -1) return (frames & (frames - 1)) == 0;
    return capabilities.bufferGranularity == 0;
}

// Controller thread only, after the physical driver has negotiated outputReady
// and created its actual buffers. No device queries in the callback.
void publishAsioLatencies(AudioClockHost& host, VasioClientManager& clients) {
    long input = -1, output = -1;
    if (host.readAsioLatencies(input, output)) clients.SetAsioLatencies(input, output);
    else clients.SetAsioLatencies(-1, -1);
}

void configureVasioClients(VasioClientManager& clients, std::uint32_t bufferFrames,
                           std::uint32_t sampleRate) {
    clients.SetDriverConfiguration(bufferFrames, sampleRate);
}

// The TimoxVasio driver's COM registration, as written by Setup.
bool timoxVasioDriverRegistered() {
    wchar_t path[MAX_PATH]{};
    DWORD size = sizeof(path);
    return RegGetValueW(HKEY_CLASSES_ROOT,
            L"CLSID\\{A4D39126-78CB-4D89-9E0A-54494D4F5856}\\InprocServer32", nullptr,
            RRF_RT_REG_SZ, nullptr, path, &size) == ERROR_SUCCESS &&
        GetFileAttributesW(path) != INVALID_FILE_ATTRIBUTES;
}

LRESULT CALLBACK hostWindowProc(HWND window, UINT message, WPARAM wParam, LPARAM lParam) {
    return DefWindowProcW(window, message, wParam, lParam);
}

HWND createHostWindow() {
    const auto instance = GetModuleHandleW(nullptr);
    WNDCLASSEXW windowClass{};
    windowClass.cbSize = sizeof(windowClass);
    windowClass.lpfnWndProc = hostWindowProc;
    windowClass.hInstance = instance;
    windowClass.lpszClassName = kHostWindowClass;
    if (!RegisterClassExW(&windowClass) && GetLastError() != ERROR_CLASS_ALREADY_EXISTS) return nullptr;
    return CreateWindowExW(0, kHostWindowClass, L"", 0, 0, 0, 0, 0,
        HWND_MESSAGE, nullptr, instance, nullptr);
}

bool sameRoutes(const std::vector<AudioRoute>& left, const std::vector<AudioRoute>& right) {
    if (left.size() != right.size()) return false;
    for (std::size_t index = 0; index < left.size(); ++index) {
        if (left[index].id != right[index].id ||
            left[index].sourceEndpointId != right[index].sourceEndpointId ||
            left[index].destinationEndpointId != right[index].destinationEndpointId ||
            left[index].gainDb != right[index].gainDb || left[index].mute != right[index].mute)
            return false;
    }
    return true;
}

bool hasAttachedClient(const std::vector<VasioClientSnapshot>& clients) noexcept {
    return std::any_of(clients.begin(), clients.end(), [](const VasioClientSnapshot& client) {
        return client.info.driverId == 1 && client.mapping && client.mapping->EngineAttached();
    });
}

void acknowledgePublishedGenerations(const std::vector<VasioClientSnapshot>& clients,
    std::uint32_t sampleRate, std::uint32_t bufferFrames) noexcept {
    for (const auto& client : clients) {
        if (client.mapping && client.mapping->AudioEpoch())
            client.mapping->AckAudioGeneration(sampleRate, bufferFrames);
    }
}
}

AudioController::AudioController(VasioClientManager& clients, std::wstring configurationPath,
                                 std::wstring profileGraphsPath,
                                 ClockHostFactory clockHostFactory,
                                 WasapiBridge::BackendFactory wasapiBackendFactory,
                                 WasapiBridgeManager::EndpointResolver wasapiEndpointResolver, NativeAudioManager::TransportFactory nativeTransportFactory)
    : clients_(clients), configurationStore_(std::move(configurationPath)),
      profileGraphs_(profileGraphsPath),
      channelDefaults_(profileGraphsPath.empty() ? std::wstring{} : profileGraphsPath + L".channels.json"),
      clockHostFactory_(std::move(clockHostFactory)),
      callbackSlot_(&AudioRoutingRuntime::PhysicalCallback),
      wasapiBackendFactory_(std::move(wasapiBackendFactory)),
      wasapiEndpointResolver_(std::move(wasapiEndpointResolver)), nativeTransportFactory_(std::move(nativeTransportFactory)) {
    std::string error;
    if (!profileGraphsPath.empty() && !LoadChannelDefaults(nullptr, error))
        std::fprintf(stderr, "ASIO channel defaults: %s\n", error.c_str());
}

// Reuse the validated, atomic profile store separately from manually applied routing graphs.
// Disk access happens at construction and on the control worker, never during client attachment.
bool AudioController::LoadChannelDefaults(const ProfileNode* update, std::string& error) {
    std::vector<ProfileGraph> saved;
    if (!channelDefaults_.Load(saved, error)) return false;
    VasioClientManager::ApplicationChannels channels;
    const auto insert = [&](const ProfileNode& node, bool replace) {
        const auto name = ProfileGraphs::Basename(node.targetApplication);
        std::wstring wide(name.size(), L'\0');
        const int length = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, name.data(),
            static_cast<int>(name.size()), wide.data(), static_cast<int>(wide.size()));
        if (length <= 0 || name.find('\0') != std::string::npos) return false;
        wide.resize(length);
        const VasioClientManager::Counts counts{node.inputChannels, node.outputChannels};
        if (!replace) return channels.emplace(wide, counts).second;
        channels[wide] = counts;
        return true;
    };
    for (const auto& graph : saved) {
        if (graph.nodes.size() != 1 || graph.nodes.front().type != "asio-client" ||
            !graph.connections.empty() || !insert(graph.nodes.front(), false)) {
            error = "Invalid application channel defaults";
            return false;
        }
    }
    if (update) {
        if (!insert(*update, true)) { error = "Invalid application name"; return false; }
        saved.clear();
        for (const auto& [name, counts] : channels) {
            std::string exe(name.size() * 4, '\0');
            const int size = WideCharToMultiByte(CP_UTF8, 0, name.data(), static_cast<int>(name.size()),
                exe.data(), static_cast<int>(exe.size()), nullptr, nullptr);
            exe.resize(size);
            saved.push_back({"app-" + std::to_string(saved.size()), "ASIO channels",
                {{"client", "asio-client", exe, counts.first, counts.second}}, {}});
        }
        if (!channelDefaults_.Save(saved, error)) return false;
    }
    clients_.SetApplicationChannels(std::move(channels));
    return true;
}

AudioController::~AudioController() {
    Stop();
    wasapiManager_.reset();
    nativeManager_.reset();
    if (wasapiWake_) CloseHandle(wasapiWake_);
    if (deviceWake_) CloseHandle(deviceWake_);
}

void AudioController::StopPhysicalRuntime() noexcept {
    callbackSlot_.Publish(nullptr);
    if (recording_) {
        if (runtime_) runtime_->SetRecordingEndpoints({}, {}, nullptr);
        callbackSlot_.WaitForQuiescence();
        recording_->Stop();
        lastRecordingDroppedBlocks_.store(recording_->DroppedBlocks(), std::memory_order_relaxed);
        recording_.reset();
    }
    ResetPerformanceMeasurementsWindow();
    nativePublishedEpoch_=0;
    clients_.SetAsioLatencies(-1, -1);
    if (physicalHost_) physicalHost_->stop();
    callbackSlot_.WaitForQuiescence();
    retiredRecording_.reset();
    ClearMeters();
    runtime_.reset();
    if(nativeManager_)nativeManager_->StopAfterQuiescence(NativeAudioManager::Clock::now());
    nativeManager_.reset();
    wasapiManager_.reset(); // Graph retired first; session destruction joins workers off RT.
    hostPhysicalInputs_.clear();
    hostPhysicalOutputs_.clear();
    if (physicalHost_) physicalHost_->close();
}

bool AudioController::TryHotSwapRoutes(const std::vector<AudioRoute>& routes,
    const std::vector<VasioClientSnapshot>& clients,
    const std::shared_ptr<WasapiBridgeManager>& requestedManager, std::string* rejection) {
    const auto reject = [rejection](const std::string& reason) {
        if (rejection) *rejection = reason;
        return false;
    };
    const auto current = Snapshot();
    const auto manager=requestedManager?requestedManager:wasapiManager_;
    const auto bindings=manager?manager->Bindings():std::vector<WasapiRoutingBinding>{};
    const auto nativeBindings=NativeBindings();
    const auto nativeEpoch=nativeBindings.empty()?0:nativeBindings.front().generation->epoch;
    const auto activeRoutes = PersistentRoutes::ResolveForClock(routes, clients, current.physicalDriverId,bindings,nativeBindings);
    if (current.state != "running" || !runtime_ || !physicalHost_ ||
        !current.sampleRate || !current.bufferFrames ||
        current.clockSource != desiredConfiguration_.clockSource ||
        current.physicalDriverId != desiredConfiguration_.physicalDriverId ||
        (desiredConfiguration_.sampleRate && current.sampleRate != desiredConfiguration_.sampleRate) ||
        (desiredConfiguration_.bufferFrames && current.bufferFrames != desiredConfiguration_.bufferFrames))
        return reject("Running clock or runtime does not match the requested configuration");

    AudioRoutingLayout layout;
    layout.physicalAsioClock = current.clockSource == AudioClockSource::Asio;
    layout.physicalDriverId = current.physicalDriverId.value_or("");
    layout.sampleRate = *current.sampleRate;
    layout.bufferFrames = *current.bufferFrames;
    layout.physicalInputChannels = current.physicalCapabilities.inputChannels;
    layout.physicalOutputChannels = current.physicalCapabilities.outputChannels;
    layout.clients = clients;
    layout.routes = activeRoutes;
    layout.wasapiBindings=bindings;layout.nativeBindings=nativeBindings;
    std::string error;
    auto replacement = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!replacement) return reject("Audio routing graph creation failed: " + error);
    if (!std::includes(hostPhysicalInputs_.begin(), hostPhysicalInputs_.end(),
            replacement->RoutedPhysicalInputChannels().begin(),
            replacement->RoutedPhysicalInputChannels().end()) ||
        !std::includes(hostPhysicalOutputs_.begin(), hostPhysicalOutputs_.end(),
            replacement->RoutedPhysicalOutputChannels().begin(),
            replacement->RoutedPhysicalOutputChannels().end()))
        return reject("Routing requires physical channels that are not open");
    if (recording_ && !replacement->SetRecordingEndpoints(recording_->LeftId(), recording_->RightId(), recording_->Ring(), recording_->Filled()))
        return reject("Routing would invalidate the active recording");

    ResetPerformanceMeasurementsWindow();
    const bool measurementsEnabled = ReadPerformanceMeasurements().enabled;
    replacement->SetStageMeasurementsEnabled(measurementsEnabled);
    for (const auto& client : clients)
        if (client.mapping) client.mapping->SetStageMeasurementsEnabled(measurementsEnabled);

    AttachMeasurementsOnWorker(*replacement);
    auto retired = std::move(runtime_);
    runtime_ = std::move(replacement);
    callbackSlot_.Publish(runtime_.get());
    nativePublishedEpoch_=nativeEpoch;
    callbackSlot_.WaitForQuiescence();
    PublishMetersOnWorker();
    retired.reset();
    wasapiManager_=manager;
    acknowledgePublishedGenerations(clients, *current.sampleRate, *current.bufferFrames);
    auto updated = current;
    updated.routes = activeRoutes;
    updated.configuredRoutes = desiredConfiguration_.routes;
    if(updated.lastError.find("WASAPI reconnection rejected")==0)updated.lastError.clear();
    SetStatus(updated);
    return true;
}

bool AudioController::Start() {
    bool expected = false;
    if (!started_.compare_exchange_strong(expected, true)) return true;
    {
        std::lock_guard<std::mutex> lock(queueMutex_);
        accepting_ = true;
        stopping_ = false;
    }
    queueEvent_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    startupEvent_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    if (!queueEvent_ || !startupEvent_) {
        started_.store(false);
        std::lock_guard<std::mutex> lock(queueMutex_);
        accepting_ = false;
        if (queueEvent_) CloseHandle(queueEvent_);
        if (startupEvent_) CloseHandle(startupEvent_);
        queueEvent_ = nullptr;
        startupEvent_ = nullptr;
        return false;
    }
    try {
        worker_ = std::thread(&AudioController::Run, this);
    } catch (...) {
        started_.store(false);
        std::lock_guard<std::mutex> lock(queueMutex_);
        accepting_ = false;
        CloseHandle(queueEvent_);
        CloseHandle(startupEvent_);
        queueEvent_ = nullptr;
        startupEvent_ = nullptr;
        return false;
    }
    const DWORD startupResult = WaitForSingleObject(startupEvent_, INFINITE);
    return startupResult == WAIT_OBJECT_0 && started_.load();
}

void AudioController::Stop() noexcept {
    {
        std::lock_guard<std::mutex> lock(queueMutex_);
        if (!worker_.joinable()) return;
        accepting_ = false;
        stopping_ = true;
    }
    if (queueEvent_) SetEvent(queueEvent_);
    if (worker_.get_id() != std::this_thread::get_id()) worker_.join();
    if (queueEvent_) {
        CloseHandle(queueEvent_);
        queueEvent_ = nullptr;
    }
    if (startupEvent_) {
        CloseHandle(startupEvent_);
        startupEvent_ = nullptr;
    }
}

std::vector<PhysicalAsioDriverInfo> AudioController::EnumeratePhysicalDrivers() {
    return Invoke([this] {
        if (hostClockSource_ == AudioClockSource::Asio) return physicalHost_->enumerate();
        auto catalog = clockHostFactory_ ? clockHostFactory_() : std::make_unique<PhysicalAsioHost>();
        return catalog ? catalog->enumerate() : std::vector<PhysicalAsioDriverInfo>{};
    });
}

std::vector<WasapiDeviceInfo> AudioController::EnumerateWasapiDevices() {
    return Invoke([this] {
        RefreshWasapiInventoryOnWorker();
        return wasapiDevices_;
    });
}

AudioControllerSnapshot AudioController::EnumerateWasapiProcesses(bool discoverGroups) {
    // The HTTP request thread can enter the MTA required by session notifications.
    // The controller thread is permanently STA for the ASIO host.
    std::vector<WasapiProcessInfo> processes;
    std::string error;
    const auto apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (SUCCEEDED(apartment)) {
        struct Apartment { ~Apartment() { CoUninitialize(); } } release;
        try {
            if (!WasapiDeviceEnumerator{}.enumerateActiveRenderProcesses(processes, error, discoverGroups))
                processes.clear();
        } catch (...) { processes.clear(); error = "Cannot refresh Windows audio application inventory"; }
    } else error = "Cannot initialize MTA for Windows audio application inventory (HRESULT " +
        std::to_string(static_cast<long>(apartment)) + ")";
    return Invoke([this, processes=std::move(processes), error=std::move(error)]() mutable {
        wasapiProcesses_ = std::move(processes);
        wasapiProcessInventoryError_ = std::move(error);
        SetStatus(Snapshot());
        return Snapshot();
    });
}

void AudioController::RefreshWasapiInventoryOnWorker() {
    const auto apartment=CoInitializeEx(nullptr,COINIT_MULTITHREADED);
    struct Apartment {HRESULT result;~Apartment(){if(SUCCEEDED(result))CoUninitialize();}} release{apartment};
    wasapiDevices_.clear();wasapiInventoryError_.clear();
    if(SUCCEEDED(apartment) || apartment==RPC_E_CHANGED_MODE) {
        try { WasapiDeviceEnumerator{}.enumerate(wasapiDevices_,wasapiInventoryError_); }
        catch(...) {wasapiDevices_.clear();wasapiInventoryError_="Cannot refresh WASAPI inventory";}
    } else wasapiInventoryError_="Cannot initialize COM for WASAPI inventory";
    // A Windows default is a hint only. The saved ID always names a fixed endpoint.
    std::wstring multimedia;
    std::string resolutionError;
    if (!wasapiDevices_.empty())
        WasapiDeviceEnumerator{}.resolve(WasapiDataFlow::Render, L"", WasapiDefaultRole::Multimedia,
            multimedia, resolutionError);
    std::vector<PhysicalAsioDriverInfo> outputs;
    for (const auto& device : wasapiDevices_) {
        if (!IsUsableWasapiOutput(device)) continue;
        const auto id = WasapiMasterId(device.id);
        auto label = "WASAPI - " + utf8(device.name) + " / " + std::to_string(device.mixFormat->channels)
            + " ch / " + std::to_string(device.mixFormat->sampleRate) + " Hz";
        // Identical USB interfaces can publish the same name and format.
        if (std::any_of(wasapiDevices_.begin(), wasapiDevices_.end(), [&](const auto& other) {
                return other.id != device.id && other.name == device.name && IsUsableWasapiOutput(other);
            })) label += " / " + utf8(device.id);
        if (device.id == multimedia) label += " (Windows multimedia default)";
        outputs.push_back({std::wstring(id.begin(), id.end()), label});
    }
    {
        std::lock_guard<std::mutex> lock(physicalDriversMutex_);
        windowsOutputs_ = std::move(outputs);
    }
    // Without device notifications this inventory is not kept up to date: say so.
    if(wasapiInventoryError_.empty())wasapiInventoryError_=deviceNotificationsError_;
    SetStatus(Snapshot());
}

void AudioController::ReconcileWasapiOnWorker(bool triggered) {
    {std::lock_guard<std::mutex> lock(queueMutex_);if(stopping_)return;}
    if(!wasapiManager_ || Snapshot().state!="running")return;
    try {
        auto candidate=wasapiManager_->Reconcile(WasapiBridgeManager::Clock::now(),triggered);
        if(!candidate)return;
        if(!TryHotSwapRoutes(desiredConfiguration_.routes,clients_.GetClientSnapshots(),candidate)) {
            wasapiManager_->DeferPublication(WasapiBridgeManager::Clock::now());
            auto status=Snapshot();
            status.lastError="WASAPI reconnection rejected by graph constraints";
            SetStatus(status);
            return;
        }
        for(const auto& bridge:wasapiManager_->Snapshots())
            Log(bridge.state=="failed" || bridge.state=="unavailable",
                "WASAPI bridge " + bridge.id + ": " + bridge.state);
        SetStatus(Snapshot());
    } catch(...) {
        // A slave preparation/allocation failure must not terminate the master.
        // The existing manager keeps the failed session until the next trigger.
        Log(true, "WASAPI bridge reconnection failed with an exception");
    }
}

std::vector<NativeRoutingBinding> AudioController::NativeBindings() const {
    if(!nativeManager_)return {};
    const auto status=nativeManager_->Snapshot(NativeAudioManager::Clock::now());
    if(status.state!=NativeAudioManagerState::Prepared && status.state!=NativeAudioManagerState::Attached)return {};
    const auto generation=nativeManager_->Generation();
    return generation?std::vector<NativeRoutingBinding>{{"windows",generation}}:std::vector<NativeRoutingBinding>{};
}

void AudioController::ReconcileNativeOnWorker(bool devicesChanged) noexcept {
    try {
        {std::lock_guard<std::mutex> lock(queueMutex_);if(stopping_)return;}
        const auto current=Snapshot();
        if(audioStoppedByCommand_ || current.state!="running" || !current.sampleRate || !current.bufferFrames)return;
        bool changed=!nativeManager_;
        if(!nativeManager_) {
            nativeManager_=std::make_shared<NativeAudioManager>(nativeTransportFactory_);
            nativeManager_->SetWakeEvent(wasapiWake_);
        }
        if(devicesChanged)nativeManager_->DevicesChanged();
        const auto before=nativeManager_->Snapshot(NativeAudioManager::Clock::now());
        changed=changed || before.enabled!=desiredConfiguration_.nativeAudio.enabled || !before.masterRunning ||
            before.desiredRate!=*current.sampleRate || before.desiredQuantum!=*current.bufferFrames;
        nativeManager_->SetDesired(desiredConfiguration_.nativeAudio.enabled,true,*current.sampleRate,*current.bufferFrames);
        const auto now=NativeAudioManager::Clock::now();
        auto action=nativeManager_->Inspect(now);
        changed=changed || action!=NativeAudioAction::None;
        if(action==NativeAudioAction::Detach) {
            // NativeBindings excludes detaching sessions. Keep the sole owner
            // until a graph without its IO has been published and quiesced.
            if(!TryHotSwapRoutes(desiredConfiguration_.routes,clients_.GetClientSnapshots()))return;
            nativeManager_->StopAfterQuiescence(now);
            action=nativeManager_->Inspect(now);
        }
        if(action==NativeAudioAction::AttemptOpen) {
            const auto opened=nativeManager_->AttemptOpen(now);
            if(opened.code==NativeTransferCode::Ok) {
                if(TryHotSwapRoutes(desiredConfiguration_.routes,clients_.GetClientSnapshots()))
                    nativeManager_->MarkAttached();
                else nativeManager_->StopAfterQuiescence(now,{NativeTransferCode::InvalidPacket});
            } else if(nativeManager_->Inspect(now)==NativeAudioAction::Detach) {
                // Failed preparation was never published, so no graph borrower.
                nativeManager_->StopAfterQuiescence(now);
            }
        }
        if(changed)SetStatus(Snapshot());
    } catch(...) {
        // An optional native preparation/publication must not stop the master.
        // Publication can succeed before a later snapshot allocation throws.
        // attached is an acknowledgement, not proof that no graph borrows IO.
        if(nativeManager_) {
            const auto generation=nativeManager_->Generation();
            if(generation && generation->epoch==nativePublishedEpoch_)nativeManager_->MarkAttached();
            else nativeManager_->StopAfterQuiescence(NativeAudioManager::Clock::now(),{NativeTransferCode::Failed});
        }
    }
}

std::optional<AudioControllerResult> AudioController::ApplyPreparedLive(
    const AudioControllerConfiguration& configuration,const AudioControllerConfiguration* durable) {
    const auto current=Snapshot();
    if(current.state!="running" || !runtime_ || !physicalHost_ || !current.sampleRate || !current.bufferFrames ||
       current.clockSource!=configuration.clockSource || current.physicalDriverId!=configuration.physicalDriverId ||
       (configuration.sampleRate && configuration.sampleRate!=current.sampleRate) ||
       (configuration.bufferFrames && configuration.bufferFrames!=current.bufferFrames))return std::nullopt;
    std::string error;
    auto candidate=WasapiBridgeManager::Prepare(configuration.wasapiBridges,*current.sampleRate,
        *current.bufferFrames,wasapiManager_,wasapiBackendFactory_,error,false,wasapiEndpointResolver_,{},configuration.routes,wasapiWake_);
    if(!candidate)return AudioControllerResult{false,error};
    auto clients=clients_.GetClientSnapshots();
    auto bindings=candidate->Bindings();
    const auto nativeBindings=configuration.nativeAudio.enabled?NativeBindings():std::vector<NativeRoutingBinding>{};
    const auto nativeEpoch=nativeBindings.empty()?0:nativeBindings.front().generation->epoch;
    const auto routes=PersistentRoutes::ResolveForClock(configuration.routes,clients,current.physicalDriverId,bindings,
        nativeBindings);
    AudioRoutingLayout layout;
    layout.physicalAsioClock = current.clockSource == AudioClockSource::Asio;
    layout.physicalDriverId=current.physicalDriverId.value_or("");
    layout.sampleRate=*current.sampleRate;layout.bufferFrames=*current.bufferFrames;
    layout.physicalInputChannels=current.physicalCapabilities.inputChannels;
    layout.physicalOutputChannels=current.physicalCapabilities.outputChannels;
    layout.clients=clients;layout.routes=routes;layout.wasapiBindings=std::move(bindings);
    layout.nativeBindings=nativeBindings;
    auto replacement=AudioRoutingRuntime::Create(std::move(layout),error);
    if(!replacement)return AudioControllerResult{false,error};
    const auto& requiredInputs=replacement->RoutedPhysicalInputChannels();
    const auto& requiredOutputs=replacement->RoutedPhysicalOutputChannels();
    if(!std::includes(hostPhysicalInputs_.begin(),hostPhysicalInputs_.end(),
          requiredInputs.begin(),requiredInputs.end()) ||
       !std::includes(hostPhysicalOutputs_.begin(),hostPhysicalOutputs_.end(),
          requiredOutputs.begin(),requiredOutputs.end()))
        return AudioControllerResult{false,"Routing requires channels outside the running audio stream"};
    // All fallible preparation precedes persistence and callback publication.
    auto updated=current;updated.routes=routes;updated.configuredRoutes=configuration.routes;
    updated.configuredWasapiBridges=configuration.wasapiBridges;
    updated.configuredNativeAudio=configuration.nativeAudio;
    updated.configuredDefaultClientChannels=configuration.defaultClientChannels;
    replacement->SetStageMeasurementsEnabled(ReadPerformanceMeasurements().enabled);
    if(durable && !configurationStore_.Save(*durable,error))return AudioControllerResult{false,error};
    ResetPerformanceMeasurementsWindow();
    AttachMeasurementsOnWorker(*replacement);
    auto retired=std::move(runtime_);runtime_=std::move(replacement);
    callbackSlot_.Publish(runtime_.get());nativePublishedEpoch_=nativeEpoch;
    callbackSlot_.WaitForQuiescence();PublishMetersOnWorker();retired.reset();
    wasapiManager_=std::move(candidate);
    acknowledgePublishedGenerations(clients,*current.sampleRate,*current.bufferFrames);
    SetStatus(updated);
    return AudioControllerResult{true,{}};
}

AudioControllerSnapshot AudioController::Snapshot() const {
    std::lock_guard<std::mutex> lock(stateMutex_);
    return state_;
}

std::vector<AudioControllerSnapshot> AudioController::EventsSince(std::uint64_t revision) const {
    std::lock_guard<std::mutex> lock(stateMutex_);
    std::vector<AudioControllerSnapshot> result;
    for (const auto& event : events_) if (event.revision > revision) result.push_back(event);
    return result;
}

void AudioController::AttachMeasurementsOnWorker(AudioRoutingRuntime& runtime) noexcept {
    runtime.SetMeasurementSignal(&measurementSignal_);
    if (!metersEnabled_.load()) return;
    try { runtime.AttachMeterTap(runtime.CreateMeterTap()); }
    catch (const std::exception& exception) { Log(true, std::string("Level meters unavailable: ") + exception.what()); }
}

void AudioController::PublishMetersOnWorker() noexcept {
    if (!runtime_ || !runtime_->AttachedMeterTap()) { ClearMeters(); return; }
    std::lock_guard<std::mutex> lock(meterTapsMutex_);
    try {
        // Retired taps wait for the reader; a stalled reader must not accumulate them. Their audio is
        // then missing, so the loudness windows start again.
        if (meterTaps_.size() > 3) {
            meterTaps_.erase(meterTaps_.begin());
            metersCleared_ = true;
        }
        meterTaps_.push_back(runtime_->AttachedMeterTap());
    } catch (...) { meterTaps_.clear(); }
}

void AudioController::ClearMeters() noexcept {
    std::lock_guard<std::mutex> lock(meterTapsMutex_);
    meterTaps_.clear();
    metersCleared_ = true;
}

void AudioController::SetMetersEnabled(bool enabled) {
    metersEnabled_.store(enabled);
    {
        std::lock_guard<std::mutex> lock(queueMutex_);
        if (!accepting_) return; // The next runtime reads metersEnabled_.
        queue_.emplace_back([this] {
            const bool wanted = metersEnabled_.load();
            if (!runtime_ || wanted == static_cast<bool>(runtime_->AttachedMeterTap())) return;
            if (wanted) AttachMeasurementsOnWorker(*runtime_);
            else {
                const auto retired = runtime_->DetachMeterTap();
                callbackSlot_.WaitForQuiescence();
            }
            PublishMetersOnWorker();
        });
    }
    SetEvent(queueEvent_);
}

std::vector<AudioMeterSnapshot> AudioController::ReadMeters() {
    std::lock_guard<std::mutex> reading(meterAnalyzerMutex_);
    std::vector<std::shared_ptr<MeterTap>> taps;
    bool cleared = false;
    {
        std::lock_guard<std::mutex> lock(meterTapsMutex_);
        taps = meterTaps_;
        cleared = std::exchange(metersCleared_, false);
    }
    // Nobody reads while the meters are off: the loudness window must not resume on old audio.
    if (cleared) meterAnalyzer_.Reset();
    auto meters = meterAnalyzer_.Read(taps);
    // Every tap but the last is retired and now drained.
    std::lock_guard<std::mutex> lock(meterTapsMutex_);
    for (std::size_t index = 0; index + 1 < taps.size(); ++index)
        meterTaps_.erase(std::remove(meterTaps_.begin(), meterTaps_.end(), taps[index]), meterTaps_.end());
    return meters;
}

AudioBufferHealthSnapshot AudioController::ReadBufferHealth() const {
    std::lock_guard<std::mutex> lock(bufferHealthMutex_);
    return bufferHealth_;
}

PerformanceMeasurementsSnapshot AudioController::ReadPerformanceMeasurements() const {
    std::lock_guard<std::mutex> lock(performanceMeasurementsMutex_);
    return performanceMeasurements_;
}

void AudioController::RefreshMeasurementWindows() {
    auto task = std::make_shared<std::packaged_task<void()>>([this] { RefreshMeasurementWindowsOnWorker(); });
    auto done = task->get_future();
    {
        std::lock_guard<std::mutex> lock(queueMutex_);
        if (!accepting_) return;
        queue_.emplace_back([task] { (*task)(); });
    }
    SetEvent(queueEvent_);
    done.wait_for(std::chrono::milliseconds(100));
}

// A window covers the counters accumulated since it opened; the first read opens it
// and discards older counters, a read at least 5 s later closes it. Bridge health
// counters are also taken at read time.
void AudioController::RefreshMeasurementWindowsOnWorker() {
    { std::lock_guard<std::mutex> lock(stateMutex_); ObserveBridgesLocked(); }
    const auto now = std::chrono::steady_clock::now();
    if (observedBufferHealthGeneration_ != bufferHealthGeneration_) {
        observedBufferHealthGeneration_ = bufferHealthGeneration_;
        bufferWindowStart_ = {};
    }
    const auto currentStatus = Snapshot();
    if (currentStatus.state == "running" && currentStatus.sampleRate &&
        currentStatus.bufferFrames && physicalHost_) {
        if (bufferWindowStart_ == std::chrono::steady_clock::time_point{}) {
            physicalHost_->consumeTimingCounters();
            bufferWindowStart_ = now;
        }
        const auto durationMs = std::chrono::duration_cast<std::chrono::milliseconds>(
            now - bufferWindowStart_).count();
        if (durationMs >= 5000) {
            const auto counters = physicalHost_->consumeTimingCounters();
            AsioBufferWindow window{*currentStatus.sampleRate, *currentStatus.bufferFrames,
                static_cast<std::uint64_t>(durationMs), counters.callbacks,
                counters.delayedStarts, counters.processingOverruns,
                counters.worstProcessingNs};
            const auto assessment = bufferHealthPolicy_.Assess(window);
            { std::lock_guard<std::mutex> lock(bufferHealthMutex_);
              bufferHealth_ = {true, window, assessment,
                  std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()).count(), counters.syncTail}; }
            bufferWindowStart_ = now;
        }
    } else {
        bufferWindowStart_ = {};
        bufferHealthPolicy_.Reset();
        { std::lock_guard<std::mutex> lock(bufferHealthMutex_); bufferHealth_ = {}; }
    }
    const auto discardStageCounters = [this] {
        if (runtime_) runtime_->ConsumeStageCounters();
        if (physicalHost_) physicalHost_->consumeOutputCopyStageCounters();
        for (const auto& client : clients_.GetClientSnapshots())
            if (client.mapping) client.mapping->ConsumeClientStageCounters();
    };
    if (observedPerformanceGeneration_ != performanceMeasurementsGeneration_) {
        observedPerformanceGeneration_ = performanceMeasurementsGeneration_;
        performanceWindowStart_ = {};
    }
    const bool measuring = ReadPerformanceMeasurements().enabled;
    if (!measuring || currentStatus.state != "running" || !runtime_ || !physicalHost_) {
        performanceWindowStart_ = {};
        return;
    }
    if (performanceWindowStart_ == std::chrono::steady_clock::time_point{}) {
        discardStageCounters();
        performanceWindowStart_ = now;
    }
    if (now - performanceWindowStart_ < std::chrono::seconds(5)) return;
    LARGE_INTEGER frequencyValue{};
    QueryPerformanceFrequency(&frequencyValue);
    const auto frequency = frequencyValue.QuadPart > 0
        ? static_cast<std::uint64_t>(frequencyValue.QuadPart) : 0;
    PerformanceMeasurementsWindow window;
    const auto runtimeCounters = runtime_->ConsumeStageCounters();
    window.physical.clientRead = durationFromTicks(runtimeCounters.clientRead, frequency);
    window.physical.routing = durationFromTicks(runtimeCounters.routing, frequency);
    window.physical.outputCopy = durationFromTicks(
        physicalHost_->consumeOutputCopyStageCounters(), frequency);
    for (const auto& client : clients_.GetClientSnapshots()) {
        PerformanceClientWindow item;
        item.processId = client.info.processId;
        item.driverId = client.info.driverId == 1
            ? "TimoxVasio" : std::to_string(client.info.driverId);
        if (client.mapping) {
            const auto counters = client.mapping->ConsumeClientStageCounters();
            if (client.mapping->EngineAttached() && counters.epoch &&
                counters.epoch == client.mapping->AudioEpoch() &&
                counters.epoch == client.mapping->PublishedAudioEpoch()) {
                item.hostCallback = durationFromTicks(counters.hostCallback, frequency);
                item.ringWrite = durationFromTicks(counters.ringWrite, frequency);
                item.ringWait = durationFromTicks(counters.ringWait, frequency);
                item.ringWaitDiscardedBlocks = counters.ringWaitDiscardedBlocks;
            }
        }
        window.clients.push_back(std::move(item));
    }
    { std::lock_guard<std::mutex> lock(performanceMeasurementsMutex_);
      performanceMeasurements_.window = std::move(window); }
    performanceWindowStart_ = now;
}

void AudioController::ResetPerformanceMeasurementsWindow() noexcept {
    ++performanceMeasurementsGeneration_;
    std::lock_guard<std::mutex> lock(performanceMeasurementsMutex_);
    performanceMeasurements_.window.reset();
}

AudioControllerResult AudioController::SetPerformanceMeasurementsEnabled(bool enabled) {
    try {
        return Invoke([this, enabled] {
            {
                std::lock_guard<std::mutex> lock(performanceMeasurementsMutex_);
                if (performanceMeasurements_.enabled == enabled) return AudioControllerResult{true, {}};
                performanceMeasurements_.enabled = enabled;
                performanceMeasurements_.window.reset();
            }
            ++performanceMeasurementsGeneration_;
            if (runtime_) runtime_->SetStageMeasurementsEnabled(enabled);
            if (physicalHost_) physicalHost_->setStageMeasurementsEnabled(enabled);
            for (const auto& client : clients_.GetClientSnapshots())
                if (client.mapping) client.mapping->SetStageMeasurementsEnabled(enabled);
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::ApplyConfiguration(
    const AudioControllerConfiguration& configuration,
    std::optional<std::uint64_t> expectedConfigurationRevision, bool preserveClockSource,bool preserveWasapiBridges,
    bool preserveNativeAudio, bool preserveDefaultClientChannels, const ConnectionChurn::Origin& origin) {
    try {
        return InvokeDriver([this, configuration, expectedConfigurationRevision, preserveClockSource,preserveWasapiBridges,preserveNativeAudio,preserveDefaultClientChannels,origin] {
            if (!blockingError_.empty()) return AudioControllerResult{false, blockingError_};
            if (expectedConfigurationRevision &&
                *expectedConfigurationRevision != configurationRevision_)
                return AudioControllerResult{false,
                    "Saved configuration changed in another application; refresh and retry", true};
            auto effective = configuration;
            if (preserveClockSource) effective.clockSource = desiredConfiguration_.clockSource;
            if (preserveWasapiBridges) effective.wasapiBridges=desiredConfiguration_.wasapiBridges;
            if (preserveNativeAudio) effective.nativeAudio=desiredConfiguration_.nativeAudio;
            if (preserveDefaultClientChannels) effective.defaultClientChannels=desiredConfiguration_.defaultClientChannels;
            return ApplyOnWorker(effective, true, origin);
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::AddConnections(const std::vector<AudioRoute>& routes,
        const ConnectionChurn::Origin& origin) {
    try {
        return InvokeDriver([this, routes, origin] {
            if (!blockingError_.empty()) return AudioControllerResult{false, blockingError_};
            return AddConnectionsOnWorker(routes, origin, true);
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::SetNativeAudioEnabled(bool enabled, const ConnectionChurn::Origin& origin) {
    try {
        return InvokeDriver([this, enabled, origin] {
            if (!blockingError_.empty()) return AudioControllerResult{false, blockingError_};
            if (desiredConfiguration_.nativeAudio.enabled == enabled) return AudioControllerResult{true, {}};
            auto effective = desiredConfiguration_;
            effective.nativeAudio.enabled = enabled;
            return ApplyOnWorker(effective, true, origin);
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::AddConnectionsOnWorker(const std::vector<AudioRoute>& routes,
        const ConnectionChurn::Origin& origin, bool generateIds) {
    std::vector<DeclaredCables::Cable> cables;
    for (const auto& route : routes)
        cables.push_back({route.sourceEndpointId, route.destinationEndpointId, route.gainDb, route.mute});
    const auto clients = clients_.GetClientSnapshots();
    const auto absent = DeclaredCables::NewRoutes(desiredConfiguration_.routes, cables, clients,
        generateIds ? static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count()) : 0);
    if (absent.empty()) return AudioControllerResult{true, {}};
    auto effective = desiredConfiguration_;
    if (generateIds) {
        effective.routes.insert(effective.routes.end(), absent.begin(), absent.end());
        return ApplyOnWorker(effective, true, origin);
    }
    // The absent connections are an ordered subset of the given ones: keep the caller's IDs.
    std::size_t next = 0;
    for (const auto& route : routes)
        if (next < absent.size() && absent[next].sourceEndpointId == route.sourceEndpointId &&
            absent[next].destinationEndpointId == route.destinationEndpointId) {
            effective.routes.push_back(route);
            ++next;
        }
    return ApplyOnWorker(effective, true, origin);
}

ProfileCatalogResult AudioController::ListProfiles(const std::string& query) {
    std::lock_guard<std::mutex> lock(profileGraphsMutex_);
    ProfileCatalogResult result;
    std::vector<ProfileGraph> profiles;
    if (!profileGraphs_.Load(profiles, result.error)) return result;
    result.profiles = ProfileGraphs::Find(profiles, query);
    result.success = true;
    return result;
}

AudioControllerResult AudioController::PutProfile(const ProfileGraph& profile) {
    std::lock_guard<std::mutex> lock(profileGraphsMutex_);
    AudioControllerResult result;
    result.success = profileGraphs_.Put(profile, result.error);
    return result;
}

ProfileDeleteResult AudioController::DeleteProfile(const std::string& id) {
    std::lock_guard<std::mutex> lock(profileGraphsMutex_);
    ProfileDeleteResult result;
    result.success = profileGraphs_.Remove(id, result.found, result.error);
    return result;
}

ProfileApplyResult AudioController::ApplyProfile(const ProfileApplyRequest& request, const ProfileRouteCheck& check) {
    using Code = ProfileApplyResult::Code;
    ProfileGraph profile;
    {
        std::lock_guard<std::mutex> lock(profileGraphsMutex_);
        std::vector<ProfileGraph> profiles;
        ProfileApplyResult failed;
        if (!profileGraphs_.Load(profiles, failed.error)) return failed;
        const auto found = std::find_if(profiles.begin(), profiles.end(),
            [&](const ProfileGraph& item) { return item.id == request.profileId; });
        if (found == profiles.end()) return {Code::NotFound, "No profile has the id " + request.profileId};
        profile = *found;
    }
    if (request.rememberChannels && (profile.nodes.size() != 1 ||
        profile.nodes.front().type != "asio-client" || !profile.connections.empty()))
        return {Code::Failed, "rememberChannels requires one ASIO client without connections"};
    ProfileApplyResult timedOut{Code::Failed, kDriverNotResponding};
    try {
        return InvokeDriverFor([this, profile, request, check]() -> ProfileApplyResult {
            if (!blockingError_.empty()) return {Code::Failed, blockingError_};
            if (request.expectedConfigurationRevision && *request.expectedConfigurationRevision != configurationRevision_)
                return {Code::Conflict, "Saved configuration changed in another application; refresh and retry"};
            const bool accepting = request.acceptProposalId.has_value();
            const auto issued = accepting && std::find(profileProposals_.begin(), profileProposals_.end(),
                *request.acceptProposalId) != profileProposals_.end();
            if (accepting && !issued) return {Code::ProposalStale, "This proposal is unknown or was already used"};
            const auto clients = clients_.GetClientSnapshots();
            auto plan = ProfileGraphs::Plan(profile, request.bindings, ProfileGraphs::ProcessViews(clients), accepting);
            ProfileApplyResult result;
            result.mismatches = plan.mismatches;
            result.adaptations = plan.channels;
            switch (plan.outcome) {
            case ProfileApplyPlan::Outcome::Mismatch:
                result.code = Code::Mismatch;
                result.error = "The profile does not match the bound objects";
                return result;
            case ProfileApplyPlan::Outcome::ProcessMismatch:
                result.code = Code::ProcessMismatch;
                result.error = "A bound process is not the application its node targets";
                return result;
            case ProfileApplyPlan::Outcome::AdaptationRequired:
                result.code = Code::AdaptationRequired;
                result.error = "The bound processes have other channel counts; accept the proposal to impose the profile's";
                result.proposalId = plan.proposalId;
                profileProposals_.erase(std::remove(profileProposals_.begin(), profileProposals_.end(), plan.proposalId),
                    profileProposals_.end());
                profileProposals_.push_back(plan.proposalId);
                while (profileProposals_.size() > 32) profileProposals_.pop_front();
                return result;
            case ProfileApplyPlan::Outcome::Ready:
                break;
            }
            if (accepting && plan.proposalId != *request.acceptProposalId)
                return {Code::ProposalStale, "The profile, the bindings or the channels changed since the proposal"};
            // Physical and test-signal ends: the shared endpoint check of configuration.apply.
            for (const auto& planned : plan.routes)
                if (const auto error = check ? check(planned.route, clients, accepting) : std::nullopt) {
                    const bool sourceVirtual = PersistentRoutes::Detail::parseVirtual(planned.route.sourceEndpointId).has_value();
                    result.mismatches.push_back({sourceVirtual ? planned.destinationNodeId : planned.sourceNodeId,
                        "endpoint-unavailable", *error});
                }
            if (!result.mismatches.empty()) {
                result.code = Code::Mismatch;
                result.error = "A connection point of the profile is unavailable";
                return result;
            }
            // Impose the channels; any later failure restores what was there, so a refused or failed
            // application leaves no override behind. Restoring unchanged counts bumps no generation (no
            // host reset); counts really changed and then restored may still make that host reset once.
            std::vector<std::pair<ClientIdentity, std::optional<std::pair<std::uint32_t, std::uint32_t>>>> previous;
            const auto restore = [&] {
                for (auto it = previous.rbegin(); it != previous.rend(); ++it) {
                    const auto& [identity, counts] = *it;
                    if (counts) clients_.SetClientChannels(identity.pid, identity.processStart, counts->first, counts->second);
                    else clients_.ClearClientChannels(identity);
                }
            };
            for (const auto& node : plan.channels) {
                const auto before = clients_.ClientChannels(node.identity);
                if (!clients_.SetClientChannels(node.identity.pid, node.identity.processStart,
                        node.imposedInputs, node.imposedOutputs)) {
                    restore();
                    result.code = Code::Mismatch;
                    result.mismatches = {{node.nodeId, "process-absent", "Process " + std::to_string(node.identity.pid) +
                        " is no longer attached to TimoxVasio"}};
                    result.error = "A bound process has gone";
                    return result;
                }
                previous.emplace_back(node.identity, before);
            }
            if (request.rememberChannels && !LoadChannelDefaults(&profile.nodes.front(), result.error)) {
                restore();
                result.code = Code::Failed;
                return result;
            }
            PendingProfile pending{{profile.id, {}, {}, configurationRevision_}, request.origin};
            for (const auto& node : plan.channels)
                pending.application.nodes.push_back({node.nodeId, node.identity, node.imposedInputs, node.imposedOutputs});
            for (const auto& planned : plan.routes) pending.application.routes.push_back(planned.route);
            // Only a successful application uses the proposal and replaces the waits of the same processes.
            bool hadPending = false;
            const auto commit = [&] {
                if (accepting)
                    profileProposals_.erase(std::remove(profileProposals_.begin(), profileProposals_.end(), plan.proposalId),
                        profileProposals_.end());
                const auto replaced = std::remove_if(pendingProfiles_.begin(), pendingProfiles_.end(), [&](const PendingProfile& item) {
                    for (const auto& a : item.application.nodes)
                        for (const auto& b : pending.application.nodes) if (a.identity == b.identity) return true;
                    return false;
                });
                for (auto it = replaced; it != pendingProfiles_.end(); ++it)
                    Log(false, "Profile " + it->application.profileId + ": pending application replaced by profile " + profile.id);
                hadPending = replaced != pendingProfiles_.end();
                pendingProfiles_.erase(replaced, pendingProfiles_.end());
            };
            result.connections = plan.routes.size();
            if (accepting && !ProfileGraphs::PendingReady(pending.application, ProfileGraphs::ProcessViews(clients_.GetClientSnapshots()))) {
                commit();
                pendingProfiles_.push_back(std::move(pending));
                Log(false, "Profile " + profile.id + ": channels imposed, waiting for the client reset");
                SetStatus(Snapshot());
                result.code = Code::WaitingForClientReset;
                return result;
            }
            profileOwnRevision_ = true;
            const auto added = AddConnectionsOnWorker(pending.application.routes, request.origin, true);
            profileOwnRevision_ = false;
            if (!added.success) {
                restore();
                Log(true, "Profile " + profile.id + ": connections could not be created, channels restored: " + added.error);
                return {Code::Failed, added.error};
            }
            commit();
            // That revision is the profile's own: the other waits stay valid.
            for (auto& other : pendingProfiles_) other.application.configurationRevision = configurationRevision_;
            if (hadPending) SetStatus(Snapshot());
            Log(false, "Profile " + profile.id + " applied");
            result.code = Code::Applied;
            return result;
        }, timedOut);
    } catch (const std::exception& exception) {
        return {Code::Failed, exception.what()};
    }
}

void AudioController::ProgressPendingProfilesOnWorker(const std::vector<EndedVasioClient>& ended) {
    if (pendingProfiles_.empty()) return;
    bool changed = false;
    for (auto it = pendingProfiles_.begin(); it != pendingProfiles_.end();) {
        std::string reason;
        for (const auto& node : it->application.nodes)
            for (const auto& client : ended)
                if (reason.empty() && client.identity == node.identity)
                    reason = "process " + utf8(client.processName) + " pid " + std::to_string(node.identity.pid) + " ended";
        if (reason.empty() && it->application.configurationRevision != configurationRevision_)
            reason = "the configuration changed";
        if (reason.empty()) { ++it; continue; }
        Log(false, "Profile " + it->application.profileId + ": pending application abandoned (" + reason + ")");
        it = pendingProfiles_.erase(it);
        changed = true;
    }
    const auto views = ProfileGraphs::ProcessViews(clients_.GetClientSnapshots());
    for (std::size_t index = 0; index < pendingProfiles_.size();) {
        if (!ProfileGraphs::PendingReady(pendingProfiles_[index].application, views)) { ++index; continue; }
        const auto ready = std::move(pendingProfiles_[index]);
        pendingProfiles_.erase(pendingProfiles_.begin() + static_cast<std::ptrdiff_t>(index));
        changed = true;
        profileOwnRevision_ = true;
        const auto added = AddConnectionsOnWorker(ready.application.routes, ready.origin, true);
        profileOwnRevision_ = false;
        if (added.success) Log(false, "Profile " + ready.application.profileId + ": channels open, connections created");
        else {
            // The host has already reset to the imposed channels: they stay; withdrawing them would reset it again.
            std::string processes;
            for (const auto& node : ready.application.nodes)
                processes += (processes.empty() ? "" : ", ") + node.nodeId + " pid " + std::to_string(node.identity.pid);
            Log(true, "Profile " + ready.application.profileId + ": pending application dropped, connections could not be "
                "created (" + added.error + "); channels stay imposed on " + processes);
        }
        // That revision is the profile's own: the other waits stay valid.
        for (auto& other : pendingProfiles_) other.application.configurationRevision = configurationRevision_;
    }
    if (changed) SetStatus(Snapshot());
}

void AudioController::DropStalePendingProfilesOnWorker() {
    if (profileOwnRevision_) return;
    for (auto it = pendingProfiles_.begin(); it != pendingProfiles_.end();) {
        if (it->application.configurationRevision == configurationRevision_) { ++it; continue; }
        Log(false, "Profile " + it->application.profileId + ": pending application abandoned (the configuration changed)");
        it = pendingProfiles_.erase(it);
    }
}

AudioControllerResult AudioController::StartAudio() {
    try {
        return InvokeDriver([this] {
            if (!blockingError_.empty()) return AudioControllerResult{false, blockingError_};
            if (!audioStoppedByCommand_ && Snapshot().state == "running")
                return AudioControllerResult{true, {}};
            const auto result = ApplyConfigurationCore(desiredConfiguration_);
            if (result.success) {audioStoppedByCommand_ = false;ReconcileNativeOnWorker();}
            return result;
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::ResetAudio() {
    try {
        return InvokeDriver([this] {
            if (!blockingError_.empty()) return AudioControllerResult{false, blockingError_};
            // A real restart: nothing of the previous driver instance is reused.
            StopPhysicalRuntime();
            if (physicalHost_) physicalHost_->close();
            RefreshPhysicalDriversOnWorker();
            const auto result = ApplyConfigurationCore(desiredConfiguration_);
            Log(!result.success, "Physical driver reset: " +
                (result.success ? std::string("opened") : result.error));
            if (result.success) {audioStoppedByCommand_ = false;ReconcileNativeOnWorker();}
            else {
                // The previous runtime is gone: never leave a stale « running » state behind.
                auto failed = Snapshot();
                failed.state = "error";
                failed.lastError = result.error;
                SetStatus(failed);
            }
            return result;
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

std::vector<AsioDriverDiagnosticStep> AudioController::DiagnoseDriver(const std::string& driverId) {
    try {
        return InvokeDriverFor<std::vector<AsioDriverDiagnosticStep>>([this, driverId] {
            const auto id = driverId.empty() ? desiredConfiguration_.physicalDriverId.value_or(std::string()) : driverId;
            if (id.empty() || id.rfind("wasapi-", 0) == 0)
                return std::vector<AsioDriverDiagnosticStep>{{"Physical ASIO driver", false,
                    id.empty() ? "no physical ASIO driver is configured" : "the clock is a Windows output, not an ASIO driver"}};
            // The engine holds the driver as soon as its session is open, running or idle: never init() it twice.
            const std::wstring wide(id.begin(), id.end());
            const bool inUse = physicalHost_ && _wcsicmp(physicalHost_->openDriverId().c_str(), wide.c_str()) == 0;
            return DiagnoseAsioDriver(wide, hostWindow_, inUse);
        }, {{"Diagnosis", false, "the audio thread did not answer within 5 s"}});
    } catch (const std::exception& exception) {
        return {{"Diagnosis", false, exception.what()}};
    }
}

AudioControllerResult AudioController::StopAudio() {
    try {
        return InvokeDriver([this] {
            if (audioStoppedByCommand_) return AudioControllerResult{true, {}};
            auto status = Snapshot();
            status.state = "reconfiguring";
            SetStatus(status);
            if (runtime_) runtime_->StopCorrelation();
            if (runtime_) runtime_->StopTestSignal();
            StopPhysicalRuntime();
            ++bufferHealthGeneration_;
            bufferHealthPolicy_.Reset();
            { std::lock_guard<std::mutex> lock(bufferHealthMutex_); bufferHealth_ = {}; }
            status.state = "stopped";
            status.lastError.clear();
            SetStatus(status);
            audioStoppedByCommand_ = true;
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::StartRecording(const std::string& leftEndpointId,
    const std::string& rightEndpointId, const std::string& filePath) {
    try {
        return Invoke([this, leftEndpointId, rightEndpointId, filePath] {
            const auto state = Snapshot();
            if (state.state != "running" || !runtime_ || !state.sampleRate)
                return AudioControllerResult{false, "Audio engine is not running"};
            if (recording_) return AudioControllerResult{false, "A recording is already active"};
            if (retiredRecording_) {
                callbackSlot_.Publish(nullptr);
                callbackSlot_.WaitForQuiescence();
                retiredRecording_.reset();
                callbackSlot_.Publish(runtime_.get());
            }
            auto recording = std::make_unique<AudioFileRecording>(leftEndpointId, rightEndpointId, filePath, *state.sampleRate);
            if (!runtime_->SetRecordingEndpoints(leftEndpointId, rightEndpointId, recording->Ring(), recording->Filled()))
                return AudioControllerResult{false, "Recording endpoints are not active routed endpoints"};
            lastRecordingDroppedBlocks_.store(0, std::memory_order_relaxed);
            recording_ = std::move(recording);
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) { return {false, exception.what()}; }
}

AudioControllerResult AudioController::StopRecording() {
    try {
        return Invoke([this] {
            if (!recording_) return AudioControllerResult{true, {}};
            if (runtime_) runtime_->SetRecordingEndpoints({}, {}, nullptr);
            recording_->Stop();
            lastRecordingDroppedBlocks_.store(recording_->DroppedBlocks(), std::memory_order_relaxed);
            const bool failed = recording_->Failed();
            retiredRecording_ = std::move(recording_);
            if (failed) return AudioControllerResult{false, "The WAV could not be written or finalized completely"};
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) { return {false, exception.what()}; }
}

AudioRecordingStatus AudioController::ReadRecordingStatus() {
    try { return Invoke([this] { return AudioRecordingStatus{static_cast<bool>(recording_), recording_ ? recording_->DroppedBlocks() : lastRecordingDroppedBlocks_.load()}; }); }
    catch (...) { return {false, lastRecordingDroppedBlocks_.load()}; }
}

AudioControllerResult AudioController::StartCorrelation(const std::string& leftEndpointId,
                                                          const std::string& rightEndpointId) {
    try {
        return Invoke([this, leftEndpointId, rightEndpointId] {
            if (Snapshot().state != "running" || !runtime_)
                return AudioControllerResult{false, "Audio engine is not running"};
            if (!runtime_->SetCorrelationPair(leftEndpointId, rightEndpointId))
                return AudioControllerResult{false, "Stereo pair is not an active routed client output"};
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

void AudioController::StopCorrelation() {
    try {
        Invoke([this] { if (runtime_) runtime_->StopCorrelation(); });
    } catch (...) {}
}

std::shared_ptr<const SignalQuality> AudioController::Quality(const QualityRequest& request) {
    return Invoke([this, request] {
        if (!runtime_ || Snapshot().state != "running") throw std::runtime_error("Engine unavailable");
        return runtime_->Quality(request);
    });
}

AudioControllerResult AudioController::StartTestSignal() {
    try {
        return Invoke([this] {
            if (Snapshot().state != "running" || !runtime_)
                return AudioControllerResult{false, "Audio engine is not running"};
            if (!runtime_->StartTestSignal())
                return AudioControllerResult{false, "Test signal source is unavailable"};
            return AudioControllerResult{true, {}};
        });
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioControllerResult AudioController::StopTestSignal() {
    try {
        Invoke([this] { if (runtime_) runtime_->StopTestSignal(); });
        return {true, {}};
    } catch (const std::exception& exception) {
        return {false, exception.what()};
    }
}

AudioCorrelationSnapshot AudioController::ReadCorrelation() {
    try {
        return Invoke([this] {
            return runtime_ ? runtime_->ReadCorrelation() : AudioCorrelationSnapshot{};
        });
    } catch (...) {
        return {};
    }
}

void AudioController::SetStatus(const AudioControllerSnapshot& snapshot) {
    std::string previousState, previousError;
    {
        std::lock_guard<std::mutex> lock(stateMutex_);
        previousState = state_.state;
        previousError = state_.lastError;
        const auto revision = state_.revision + 1;
        state_ = snapshot;
        ObserveBridgesLocked();
        state_.wasapiDevices=wasapiDevices_;
        state_.wasapiInventoryError=wasapiInventoryError_;
        state_.wasapiProcesses=wasapiProcesses_;
        state_.wasapiProcessInventoryError=wasapiProcessInventoryError_;
        state_.revision = revision;
        state_.configurationRevision = configurationRevision_;
        state_.pendingProfileApplications.clear();
        for (const auto& pending : pendingProfiles_) state_.pendingProfileApplications.push_back(pending.application);
        events_.push_back(state_);
        if (events_.size() > 64) events_.pop_front();
    }
    // Every state change and every new error is logged, even if a later action succeeds.
    if (snapshot.state != previousState) Log(false, "Audio state: " + previousState + " -> " + snapshot.state);
    if (!snapshot.lastError.empty() && snapshot.lastError != previousError) Log(true, snapshot.lastError);
    std::lock_guard<std::mutex> lock(statusListenerMutex_);
    if (statusListener_) statusListener_();
}

// Bridge health counters are measurements: refreshed in place, without a new revision.
void AudioController::ObserveBridgesLocked() {
    if(nativeManager_)state_.nativeAudio=nativeManager_->Snapshot(NativeAudioManager::Clock::now());
    else {
        state_.nativeAudio={};state_.nativeAudio.enabled=state_.configuredNativeAudio.enabled;
        state_.nativeAudio.masterRunning=state_.state=="running";
        state_.nativeAudio.state=state_.configuredNativeAudio.enabled?NativeAudioManagerState::WaitingForMaster:NativeAudioManagerState::Disabled;
    }
    state_.wasapiBridges=wasapiManager_?wasapiManager_->Snapshots():std::vector<WasapiBridgeSnapshot>{};
    if(!wasapiManager_)for(const auto& config:state_.configuredWasapiBridges) {
        WasapiBridgeSnapshot bridge;bridge.id=config.id;bridge.state=config.enabled?"stopped":"disabled";
        bridge.health.state=WasapiBridgeState::Stopped;state_.wasapiBridges.push_back(std::move(bridge));
    }
}

void AudioController::RefreshPhysicalDriversOnWorker() {
    std::vector<PhysicalAsioDriverInfo> drivers;
    try {
        if (hostClockSource_ == AudioClockSource::Asio && physicalHost_) drivers = physicalHost_->enumerate();
        else if (auto catalog = clockHostFactory_ ? clockHostFactory_() : std::make_unique<PhysicalAsioHost>())
            drivers = catalog->enumerate();
    } catch (...) { Log(true, "Unable to read the installed ASIO drivers"); }
    {
        std::lock_guard<std::mutex> lock(physicalDriversMutex_);
        physicalDrivers_ = std::move(drivers);
    }
    if (!clockHostFactory_) RefreshWasapiInventoryOnWorker();
}

std::vector<PhysicalAsioDriverInfo> AudioController::PhysicalDrivers() const {
    std::lock_guard<std::mutex> lock(physicalDriversMutex_);
    auto drivers = physicalDrivers_;
    drivers.insert(drivers.end(), windowsOutputs_.begin(), windowsOutputs_.end());
    return drivers;
}

void AudioController::Run() noexcept {
    // Keep COM alive through observer unregistration AND ASIO host destruction.
    // The controller owns a message pump; STA also matches the ASIO host model.
    const auto apartment=CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED);
    struct Apartment {HRESULT result;~Apartment(){if(SUCCEEDED(result))CoUninitialize();}} release{apartment};
    WasapiDeviceNotifications deviceNotifications;
    try {
        hostWindow_ = createHostWindow();
        if (!hostWindow_) throw std::runtime_error("Unable to create ASIO message window");
        physicalHost_ = clockHostFactory_ ? clockHostFactory_() : std::make_unique<PhysicalAsioHost>();
        hostClockSource_ = AudioClockSource::Asio;
        if (!physicalHost_) throw std::runtime_error("Audio clock host factory returned null");
        // Without the TimoxVasio driver the engine has nothing to do: blocking error, no audio.
        if (!clockHostFactory_ && !timoxVasioDriverRegistered()) {
            blockingError_ = "The TimoxVasio ASIO driver is not installed; reinstall TimoxVasio";
            auto status = Snapshot();
            status.state = "error";
            status.lastError = blockingError_;
            SetStatus(status);
        } else {
            RestoreConfigurationOnWorker();
        }
        // Subscribe before anything reads device state, so no change is missed.
        const auto deviceSubscription = deviceNotifications.Start();
        const bool notificationsAvailable = SUCCEEDED(deviceSubscription);
        if (!notificationsAvailable)
            deviceNotificationsError_ = "Windows device notifications unavailable (HRESULT " +
                std::to_string(static_cast<long>(deviceSubscription)) + ")";
        AudioSessionNotifications sessionNotifications(wasapiWake_);
        const auto sessionSubscription = sessionNotifications.Start();
        if (FAILED(sessionSubscription))
            Log(true, "Windows audio session notifications unavailable (HRESULT " +
                std::to_string(static_cast<long>(sessionSubscription)) + ")");
        if (!deviceNotificationsError_.empty()) Log(true, deviceNotificationsError_);
        // Installed ASIO drivers: Windows signals each change of their registry key.
        // Subscribe first, then read, so an installation in between is not missed.
        HKEY asioKey = nullptr;
        HANDLE asioChanged = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        struct AsioWatch { HKEY& key; HANDLE& event; ~AsioWatch() { if (key) RegCloseKey(key); if (event) CloseHandle(event); } }
            asioWatch{asioKey, asioChanged};
        const auto watchAsioDrivers = [&] {
            return asioKey && asioChanged && RegNotifyChangeKeyValue(asioKey, TRUE,
                REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET, asioChanged, TRUE) == ERROR_SUCCESS;
        };
        if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\ASIO", 0, KEY_NOTIFY | KEY_READ, &asioKey) != ERROR_SUCCESS)
            asioKey = nullptr;
        if (!watchAsioDrivers()) Log(true, "Windows will not report ASIO driver installations (registry watch unavailable)");
        RefreshPhysicalDriversOnWorker();
        if (startupEvent_) SetEvent(startupEvent_);
        // Wake sources: queued commands, client changes, device changes, bridge and
        // process events, and window messages (physical ASIO host). Never a timer.
        std::vector<HANDLE> wakeHandles{queueEvent_};
        if (clients_.ChangedEvent()) wakeHandles.push_back(clients_.ChangedEvent());
        const DWORD audioWakeIndex = static_cast<DWORD>(wakeHandles.size());
        if (wasapiWake_) wakeHandles.push_back(wasapiWake_);
        const DWORD deviceWakeIndex = static_cast<DWORD>(wakeHandles.size());
        if (deviceWake_) wakeHandles.push_back(deviceWake_);
        const DWORD windowsDeviceIndex = static_cast<DWORD>(wakeHandles.size());
        if (notificationsAvailable && deviceNotifications.Event()) wakeHandles.push_back(deviceNotifications.Event());
        const DWORD asioDriversIndex = static_cast<DWORD>(wakeHandles.size());
        if (asioKey && asioChanged) wakeHandles.push_back(asioChanged);
        for (;;) {
            const DWORD waitResult = MsgWaitForMultipleObjectsEx(static_cast<DWORD>(wakeHandles.size()),
                wakeHandles.data(), INFINITE, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            if (waitResult == WAIT_FAILED) throw std::runtime_error("Audio controller message wait failed");
            // Consume before scanning so a change during enumeration remains pending.
            const bool windowsChanged = deviceNotifications.ConsumeChange();
            const bool devicesChanged = waitResult == WAIT_OBJECT_0 + deviceWakeIndex ||
                (notificationsAvailable && waitResult == WAIT_OBJECT_0 + windowsDeviceIndex) || windowsChanged;
            const bool audioTriggered = devicesChanged || waitResult == WAIT_OBJECT_0 + audioWakeIndex;
            if (devicesChanged) sessionNotifications.Refresh();
            // Logged at the end of this pass: what the event actually changed, not only that it happened.
            std::optional<AudioControllerSnapshot> beforeEvent;
            if (audioTriggered) beforeEvent = Snapshot();
            if (asioKey && waitResult == WAIT_OBJECT_0 + asioDriversIndex) {
                Log(false, "Windows reported a change of the installed ASIO drivers");
                if (!watchAsioDrivers()) Log(true, "ASIO driver registry watch could not be renewed");
                RefreshPhysicalDriversOnWorker();
                SetStatus(Snapshot());
            }
            // A device notification updates inventory and checks a running driver.
            // A failed driver requires an explicit start or reset.
            if (devicesChanged) {
                RefreshPhysicalDriversOnWorker();
                SetStatus(Snapshot());
            }
            if (devicesChanged && desiredConfiguration_.physicalDriverId && !audioStoppedByCommand_ &&
                    blockingError_.empty()) {
                const auto current = Snapshot();
                if (current.state == "running") {
                    AudioClockCapabilities capabilities;
                    std::string error;
                    if (!physicalHost_->refreshCapabilities(capabilities, error)) {
                        StopPhysicalRuntime();
                        audioStoppedByCommand_ = true;
                        auto failed = Snapshot();
                        failed.state = "error";
                        failed.physicalCapabilities = {};
                        failed.lastError = "The audio device stopped responding after a Windows device change: " + error;
                        SetStatus(failed);
                    }
                } else if (current.state == "idle") {
                    ApplyConfigurationCore(desiredConfiguration_);
                }
            }
            // A client process ended: nothing can revive its connections.
            const auto ended = clients_.TakeEndedClients();
            if (!ended.empty()) ProgressPendingProfilesOnWorker(ended);
            if (!ended.empty())
                DestroyConnectionsOnWorker([&ended](const ClientIdentity& identity) -> std::optional<std::string> {
                    for (const auto& client : ended) if (client.identity == identity) return utf8(client.processName);
                    return std::nullopt;
                });
            for (;;) {
                std::function<void()> task;
                {
                    std::lock_guard<std::mutex> lock(queueMutex_);
                    if (queue_.empty()) break;
                    task = std::move(queue_.front());
                    queue_.pop_front();
                }
                task();
            }
            MSG message{};
            while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
            const auto clockError = physicalHost_ ? physicalHost_->consumeErrorCode() : 0;
            if (clockError) {
                auto failed = Snapshot();
                StopPhysicalRuntime();
                // The failed clock may only be restarted by an explicit request.
                audioStoppedByCommand_ = true;
                reconcileFailedAt_ = std::make_pair(clients_.Revision(), configurationRevision_);
                failed.state = "error";
                failed.clockCapabilities = {};
                failed.physicalCapabilities = {};
                failed.lastError = "Audio clock backend failed (Windows error " +
                    std::to_string(clockError) + "); explicitly start or reset audio to retry";
                SetStatus(failed);
            }
            if (!clockError && physicalHost_ && physicalHost_->consumeSampleRateChange()) {
                const auto previous = Snapshot();
                StopPhysicalRuntime();
                audioStoppedByCommand_ = true;
                AudioControllerSnapshot failed = previous;
                failed.state = "error";
                failed.physicalCapabilities = {};
                failed.lastError = "Physical ASIO driver reported a sample-rate change; reapply the configuration to resynchronize TimoxVasio";
                SetStatus(failed);
            }
            if (!clockError && physicalHost_ && physicalHost_->consumeLatencyChange() && !audioStoppedByCommand_)
                publishAsioLatencies(*physicalHost_, clients_);
            // kAsioResetRequest / kAsioBufferSizeChange: the driver asks to be reopened once.
            if (!clockError && physicalHost_ && physicalHost_->consumeResetRequest() && !audioStoppedByCommand_)
                ApplyConfigurationCore(desiredConfiguration_);
            if (!audioStoppedByCommand_ && (desiredConfiguration_.physicalDriverId ||
                    desiredConfiguration_.clockSource == AudioClockSource::Software)) {
                ReconcileWasapiOnWorker(audioTriggered);
                ReconcileNativeOnWorker(devicesChanged);
                const auto clients = clients_.GetClientSnapshots();
                const auto resolved = PersistentRoutes::ResolveForClock(desiredConfiguration_.routes,
                    clients, desiredConfiguration_.physicalDriverId,
                    wasapiManager_?wasapiManager_->Bindings():std::vector<WasapiRoutingBinding>{},NativeBindings());
                const auto current = Snapshot();
                const bool attachedClient = hasAttachedClient(clients);
                const bool routesChanged = !sameRoutes(resolved, current.routes);
                const bool generationChanged = runtime_ &&
                    !runtime_->MatchesClientGenerations(clients);
                const bool callbackNeeded = attachedClient && current.state != "running";
                const std::pair<std::uint64_t, std::uint64_t> reconcileKey{clients_.Revision(), configurationRevision_};
                if ((routesChanged || generationChanged || callbackNeeded) && reconcileFailedAt_ != reconcileKey) {
                    // One attempt per client or configuration change; a failure stays displayed.
                    std::string rejection;
                    const auto applied = current.state == "running"
                        ? (TryHotSwapRoutes(resolved, clients, {}, &rejection)
                            ? AudioControllerResult{true, {}}
                            : AudioControllerResult{false, rejection})
                        : current.state == "error"
                            ? AudioControllerResult{false, current.lastError}
                            : ApplyConfigurationCore(desiredConfiguration_);
                    if (applied.success) reconcileFailedAt_.reset();
                    else {
                        reconcileFailedAt_ = reconcileKey;
                        auto failed = Snapshot();
                        if (failed.lastError != applied.error) { failed.lastError = applied.error; SetStatus(failed); }
                    }
                }
            }
            ProgressPendingProfilesOnWorker();
            if (beforeEvent)
                for (const auto& change : DescribeAudioChanges(*beforeEvent, Snapshot()))
                    Log(false, (devicesChanged ? "Windows device change: " : "Audio event: ") + change);
            bool shouldStop = false;
            {
                std::lock_guard<std::mutex> lock(queueMutex_);
                shouldStop = stopping_ && queue_.empty();
            }
            if (shouldStop) break;
        }
        StopPhysicalRuntime();
        physicalHost_.reset();
        if (hostWindow_) DestroyWindow(hostWindow_);
        hostWindow_ = nullptr;
    } catch (...) {
        StopPhysicalRuntime();
        physicalHost_.reset();
        if (hostWindow_) DestroyWindow(hostWindow_);
        hostWindow_ = nullptr;
        {
            std::lock_guard<std::mutex> lock(queueMutex_);
            accepting_ = false;
            stopping_ = true;
        }
        AudioControllerSnapshot failed;
        failed.state = "error";
        failed.lastError = "Audio controller worker failed";
        SetStatus(failed);
        started_.store(false);
        if (startupEvent_) SetEvent(startupEvent_);
    }
    started_.store(false);
}

AudioControllerResult AudioController::ApplyOnWorker(
    const AudioControllerConfiguration& configuration, bool persist, const ConnectionChurn::Origin& origin) {
    const auto previous=Snapshot();
    const auto oldConfiguration=desiredConfiguration_;
    // Keep the exclusive native owner alive across a master reconstruction.
    // It is detached from the member before Core tears down the old runtime;
    // failed persistence can then reattach the same IO/epoch without reopening.
    auto retainedNative=nativeManager_;
    bool coreStarted=false,committed=false;
    const auto restore=[&] {
        if(!coreStarted || committed)return;
        if((previous.state=="running" || previous.state=="idle") && Snapshot().revision!=previous.revision) {
            const auto result=ApplyConfigurationCore(oldConfiguration,true,retainedNative);
            if(!result.success) {
                StopPhysicalRuntime();
                auto failed=Snapshot();failed.lastError="Configuration rollback failed: "+result.error;
                SetStatus(failed);
            }
        }else nativeManager_=retainedNative;
    };
    try {
        std::string routeError;
        AudioControllerConfiguration durable = configuration;
        if (IsWasapiMaster(configuration.clockSource)) {
            durable.sampleRate.reset();
            durable.bufferFrames.reset();
        }
        durable.routes = PersistentRoutes::ToDurable(configuration.routes,
            clients_.GetClientSnapshots(), routeError);
        if (!routeError.empty()) return {false, routeError};
        const auto live=ApplyPreparedLive(configuration,persist?&durable:nullptr);
        AudioControllerResult applied;
        if(live)applied=*live;
        else {
            coreStarted=true;nativeManager_.reset();
            // An unavailable configured endpoint must not prevent applying
            // unrelated routes or bridges. Keep an unchanged existing bridge
            // in retry state; a newly selected invalid endpoint still fails.
            std::vector<std::string> unavailableBridgeIds;
            for(const auto& bridge:configuration.wasapiBridges) {
                if(!bridge.enabled)continue;
                const auto old=std::find_if(oldConfiguration.wasapiBridges.begin(),oldConfiguration.wasapiBridges.end(),
                    [&](const auto& candidate){return candidate.id==bridge.id;});
                if(old==oldConfiguration.wasapiBridges.end() || !old->enabled)continue;
                const auto& a=old->open;const auto& b=bridge.open;
                if(a.kind==b.kind && a.endpointId==b.endpointId && a.defaultRole==b.defaultRole &&
                    a.processId==b.processId && a.processCreationTime==b.processCreationTime &&
                    a.processImagePath==b.processImagePath && a.bufferDuration100ns==b.bufferDuration100ns)
                    unavailableBridgeIds.push_back(bridge.id);
            }
            applied=ApplyConfigurationCore(configuration,false,{},unavailableBridgeIds);
        }
        if (!applied.success) {restore();return applied;}
        if(!persist)return applied;
        std::string error;
        if (!live && !configurationStore_.Save(durable, error)) {
            if(previous.state=="running" || previous.state=="idle")restore();
            else {StopPhysicalRuntime();auto failed=previous;failed.lastError=error;SetStatus(failed);}
            return {false, error};
        }
        committed=true;
        desiredConfiguration_ = std::move(durable);
        ++configurationRevision_;
        DropStalePendingProfilesOnWorker();
        // Only what drivers announce changes: clients pick it up through the reset signal, audio keeps running.
        PushDefaultClientChannels(desiredConfiguration_.defaultClientChannels);
        if(coreStarted && retainedNative) {
            // Core already retired every old graph borrower. Only now, after
            // durable commit, release the old owner before a replacement Open.
            retainedNative->StopAfterQuiescence(NativeAudioManager::Clock::now());
            retainedNative.reset();
        }
        RecordChurnOnWorker(oldConfiguration.routes, origin);
        auto status = Snapshot();
        status.configuredRoutes = desiredConfiguration_.routes;
        status.configuredWasapiBridges=desiredConfiguration_.wasapiBridges;
        status.configuredNativeAudio=desiredConfiguration_.nativeAudio;
        status.configuredDefaultClientChannels=desiredConfiguration_.defaultClientChannels;
        SetStatus(status);
        audioStoppedByCommand_ = false;
        ReconcileNativeOnWorker();
        return applied;
    } catch (const std::exception& exception) {
        restore();return {false, exception.what()};
    } catch (...) {
        restore();return {false,"Unknown audio controller failure"};
    }
}
void AudioController::PushDefaultClientChannels(const DefaultClientChannels& channels) {
    clients_.SetDefaultChannels(channels.inputs, channels.outputs);
}

namespace {
// Legacy name-based files are set aside under this suffix, never read nor applied, and never
// overwritten: the first backup holds the state before profile graphs.
constexpr wchar_t kLegacyBackupSuffix[] = L".pre-profile-graphs.bak";
std::string LegacyBackupName(const std::filesystem::path& path) {
    return path.filename().string() + ".pre-profile-graphs.bak";
}
}

void AudioController::RestoreConfigurationOnWorker() {
    // application-profiles.json lives beside configuration.json: renamed aside, never read.
    const std::filesystem::path configurationPath(configurationStore_.Path());
    if (!configurationPath.empty()) {
        const auto profiles = configurationPath.parent_path() / L"application-profiles.json";
        if (GetFileAttributesW(profiles.c_str()) != INVALID_FILE_ATTRIBUTES) {
            const auto name = LegacyBackupName(profiles);
            const std::wstring backup = profiles.wstring() + kLegacyBackupSuffix;
            if (MoveFileExW(profiles.c_str(), backup.c_str(), 0))
                Log(false, "application-profiles.json renamed " + name + ", not applied");
            else if (const auto code = GetLastError(); code == ERROR_ALREADY_EXISTS || code == ERROR_FILE_EXISTS)
                Log(false, "application-profiles.json not applied, earlier backup " + name + " kept");
            else
                Log(true, "application-profiles.json not applied, renaming it " + name + " failed (error " +
                    std::to_string(code) + ")");
        }
    }
    AudioControllerConfiguration configuration;
    std::string error;
    const auto status = configurationStore_.Load(configuration, error);
    if (status == ConfigurationLoadStatus::Missing) {
        PushDefaultClientChannels(desiredConfiguration_.defaultClientChannels);
        return;
    }
    if (status == ConfigurationLoadStatus::Error) {
        AudioControllerSnapshot failed;
        failed.state = "error";
        failed.lastError = std::move(error);
        SetStatus(failed);
        return;
    }
    // Stored routes without pid@processStart are neither applied nor converted.
    // Copied (it holds the rest of the configuration) before any save rewrites it without them (R12).
    if (const auto skipped = PersistentRoutes::DropLegacyVirtualRoutes(configuration.routes)) {
        auto line = std::to_string(skipped) + " stored TimoxVasio routes without process identity skipped";
        const auto name = LegacyBackupName(configurationPath);
        const std::wstring backup = configurationPath.wstring() + kLegacyBackupSuffix;
        bool failed = false;
        if (CopyFileW(configurationPath.c_str(), backup.c_str(), TRUE))
            line += ", copy kept in " + name;
        else if (const auto code = GetLastError(); code == ERROR_FILE_EXISTS || code == ERROR_ALREADY_EXISTS)
            line += ", earlier copy " + name + " kept";
        else {
            failed = true;
            line += ", copying to " + name + " failed (error " + std::to_string(code) + ")";
        }
        Log(failed, line);
        if (failed) {
            blockingError_ = line;
            AudioControllerSnapshot blocked;
            blocked.state = "error";
            blocked.lastError = line;
            SetStatus(blocked);
            return;
        }
    }
    desiredConfiguration_ = configuration;
    // Connections of a process the OS confirms gone; one still running keeps them, attached or not.
    DestroyConnectionsOnWorker([](const ClientIdentity& identity) -> std::optional<std::string> {
        if (VasioClientManager::ProcessEnded(identity)) return std::string("?");
        return std::nullopt;
    });
    configuration = desiredConfiguration_;
    PushDefaultClientChannels(configuration.defaultClientChannels);
    const auto restored = ApplyConfigurationCore(configuration,true);
    if (restored.success) {
        ++configurationRevision_;
        SetStatus(Snapshot());
        ReconcileNativeOnWorker();
    }
    if (!restored.success) {
        // Kept as the desired configuration, but not attempted again until clients or configuration change.
        reconcileFailedAt_ = std::make_pair(clients_.Revision(), configurationRevision_);
        StopPhysicalRuntime();
        auto failed = Snapshot();
        failed.state = "error";
        failed.physicalCapabilities = {};
        failed.lastError = restored.error;
        SetStatus(failed);
    }
}

void AudioController::DestroyConnectionsOnWorker(
        const std::function<std::optional<std::string>(const ClientIdentity&)>& endedName) {
    auto configuration = desiredConfiguration_;
    std::vector<std::string> lines;
    const auto ended = [&](const AudioRoute& route) {
        for (const auto* id : {&route.sourceEndpointId, &route.destinationEndpointId}) {
            const auto port = PersistentRoutes::Detail::parseVirtual(*id);
            if (!port || !port->processStart) continue;
            const auto name = endedName({port->pid, *port->processStart});
            if (!name) continue;
            lines.push_back("Connexion d\xC3\xA9truite : " + route.id + " (processus " + *name + " pid " +
                std::to_string(port->pid) + " termin\xC3\xA9)");
            return true;
        }
        return false;
    };
    auto& routes = configuration.routes;
    routes.erase(std::remove_if(routes.begin(), routes.end(), ended), routes.end());
    if (lines.empty()) return;
    std::string error;
    if (!configurationStore_.Save(configuration, error)) {
        Log(true, "Connections of an ended process could not be removed from the saved configuration: " + error);
        return;
    }
    const auto before = std::move(desiredConfiguration_.routes);
    desiredConfiguration_ = std::move(configuration);
    ++configurationRevision_;
    DropStalePendingProfilesOnWorker();
    for (const auto& line : lines) Log(false, line);
    RecordChurnOnWorker(before, {});
    auto status = Snapshot();
    status.configuredRoutes = desiredConfiguration_.routes;
    SetStatus(status);
}

void AudioController::RecordChurnOnWorker(const std::vector<AudioRoute>& before,
        const ConnectionChurn::Origin& origin) {
    std::vector<std::string> lines;
    {
        std::lock_guard<std::mutex> lock(churnMutex_);
        const auto now = ConnectionChurn::Clock::now();
        const auto ended = churn_.Expire(now);
        lines = PublishContestedLocked(ended, churn_.Record(before, desiredConfiguration_.routes, origin, now));
    }
    for (const auto& line : lines) Log(false, line);
}

std::vector<std::string> AudioController::PublishContestedLocked(
        const std::vector<ConnectionChurn::Contested>& ended, const std::vector<ConnectionChurn::Contested>& started) {
    std::vector<std::string> lines;
    const auto publish = [&](const ConnectionChurn::Contested& contested, bool begins) {
        contestedEvents_.push_back({++contestedSequence_, begins, contested});
        if (contestedEvents_.size() > 64) contestedEvents_.pop_front();
        lines.push_back(begins ? ConnectionChurn::LogLine(contested) : ConnectionChurn::EndLogLine(contested));
    };
    for (const auto& contested : ended) publish(contested, false);
    for (const auto& contested : started) publish(contested, true);
    return lines;
}

std::optional<ConnectionChurn::Clock::time_point> AudioController::NextContestedEnd() const {
    std::lock_guard<std::mutex> lock(churnMutex_);
    return churn_.NextEnd(ConnectionChurn::Clock::now());
}

void AudioController::ExpireContested() {
    std::vector<std::string> lines;
    {
        std::lock_guard<std::mutex> lock(churnMutex_);
        lines = PublishContestedLocked(churn_.Expire(ConnectionChurn::Clock::now()), {});
    }
    for (const auto& line : lines) Log(false, line);
}

std::vector<ConnectionChurn::Contested> AudioController::ContestedConnections() const {
    std::lock_guard<std::mutex> lock(churnMutex_);
    return churn_.Current(ConnectionChurn::Clock::now());
}

std::vector<AudioController::ContestedEvent> AudioController::ContestedSince(std::uint64_t sequence) const {
    std::lock_guard<std::mutex> lock(churnMutex_);
    std::vector<ContestedEvent> result;
    for (const auto& event : contestedEvents_) if (event.sequence > sequence) result.push_back(event);
    return result;
}

std::uint64_t AudioController::ContestedSequence() const {
    std::lock_guard<std::mutex> lock(churnMutex_);
    return contestedSequence_;
}

AudioControllerResult AudioController::ApplyConfigurationCore(
    const AudioControllerConfiguration& configuration,bool allowUnavailable,const std::shared_ptr<NativeAudioManager>& retainedNative,
    const std::vector<std::string>& unavailableBridgeIds) try {
    const bool software = configuration.clockSource == AudioClockSource::Software;
    const bool wasapi = IsWasapiMaster(configuration.clockSource);
    if (wasapi && (!configuration.physicalDriverId || WasapiMasterEndpoint(*configuration.physicalDriverId).empty()))
        return {false, "Select a Windows playback device for the WASAPI master"};
    if (!wasapi && configuration.physicalDriverId && configuration.physicalDriverId->find("wasapi-") == 0)
        return {false, "A Windows playback device requires a WASAPI clock"};
    if (configuration.clockSource != AudioClockSource::Asio && !software && !wasapi)
        return {false, "Unsupported audio clock source"};
    if (software && (configuration.physicalDriverId || !configuration.sampleRate ||
            *configuration.sampleRate < SoftwareClockLimits::MinimumSampleRate || *configuration.sampleRate > SoftwareClockLimits::MaximumSampleRate ||
            !configuration.bufferFrames || *configuration.bufferFrames < SoftwareClockLimits::MinimumBufferFrames ||
            *configuration.bufferFrames > SoftwareClockLimits::MaximumBufferFrames))
        return {false, "Software clock requires no physical driver, a sample rate from 8000 to 384000 and a buffer size from 16 to 8192"};
    if (!software && !configuration.physicalDriverId &&
            (!configuration.routes.empty() || configuration.sampleRate || configuration.bufferFrames))
        return {false, "A physical ASIO clock is required for sample-rate, buffer and routing configuration"};
    std::string preparationError;
    if(!ValidateWasapiBridgeConfigurations(configuration.wasapiBridges,preparationError))return {false,preparationError};
    std::shared_ptr<WasapiBridgeManager> candidate;
    if(configuration.sampleRate && configuration.bufferFrames) {
        candidate=WasapiBridgeManager::Prepare(configuration.wasapiBridges,*configuration.sampleRate,
            *configuration.bufferFrames,{},wasapiBackendFactory_,preparationError,allowUnavailable,wasapiEndpointResolver_,unavailableBridgeIds,configuration.routes,wasapiWake_);
        if(!candidate)return {false,preparationError};
    }
    ++bufferHealthGeneration_;
    bufferHealthPolicy_.Reset();
    { std::lock_guard<std::mutex> lock(bufferHealthMutex_); bufferHealth_ = {}; }
    AudioControllerSnapshot next;
    next.clockSource = configuration.clockSource;
    next.state = "reconfiguring";
    next.configuredRoutes = configuration.routes;
    next.configuredWasapiBridges=configuration.wasapiBridges;
    next.configuredNativeAudio=configuration.nativeAudio;
    next.configuredDefaultClientChannels=configuration.defaultClientChannels;
    SetStatus(next);
    StopPhysicalRuntime();
    if (hostClockSource_ != configuration.clockSource) {
        std::unique_ptr<AudioClockHost> replacement;
        if (software) replacement = std::make_unique<SoftwareClockHost>();
        else if (wasapi) replacement = CreateWasapiClockHost(
            configuration.clockSource == AudioClockSource::WasapiExclusive, wasapiWake_, wasapiBackendFactory_);
        else replacement = clockHostFactory_ ? clockHostFactory_() : std::make_unique<PhysicalAsioHost>();
        if (!replacement) throw std::runtime_error("Audio clock host factory returned null");
        physicalHost_ = std::move(replacement);
        hostClockSource_ = configuration.clockSource;
    }
    if (!software && !configuration.physicalDriverId) {
        next.state = "idle";
        SetStatus(next);
        return {true, {}};
    }

    const auto selectedId = configuration.physicalDriverId.value_or("software");
    const std::wstring driverId(selectedId.begin(), selectedId.end());
    std::string error;
    PhysicalAsioCapabilities capabilities;
    if (!physicalHost_->open(driverId, hostWindow_, capabilities, error)) {
        return RefuseConfigurationOnWorker(configuration, std::move(error));
    }

    const double requestedRate = configuration.sampleRate.value_or(
        static_cast<std::uint32_t>(capabilities.currentSampleRate));
    if (!std::isfinite(requestedRate) || requestedRate < 1.0 || std::floor(requestedRate) != requestedRate ||
        requestedRate > UINT32_MAX || !physicalHost_->setSampleRate(requestedRate, error) ||
        !physicalHost_->refreshCapabilities(capabilities, error) ||
        capabilities.currentSampleRate != requestedRate) {
        return RefuseConfigurationOnWorker(configuration,
            error.empty() ? "Physical driver did not confirm the requested sample rate" : std::move(error));
    }
    const auto sampleRate = static_cast<std::uint32_t>(requestedRate);
    const auto physicalBufferFrames = configuration.bufferFrames.value_or(
        capabilities.preferredBufferFrames > 0 ? static_cast<std::uint32_t>(capabilities.preferredBufferFrames) : 0u);
    if (!supportedBufferFrames(capabilities, physicalBufferFrames)) {
        return RefuseConfigurationOnWorker(configuration, "A buffer of " + std::to_string(physicalBufferFrames) +
            " frames is not supported by this device at " + std::to_string(sampleRate) + " Hz (" +
            std::to_string(capabilities.minBufferFrames) + " to " + std::to_string(capabilities.maxBufferFrames) +
            " frames, preferred " + std::to_string(capabilities.preferredBufferFrames) + "); select another size in Clock");
    }

    if(!candidate)candidate=WasapiBridgeManager::Prepare(configuration.wasapiBridges,sampleRate,
        physicalBufferFrames,{},wasapiBackendFactory_,error,allowUnavailable,wasapiEndpointResolver_,unavailableBridgeIds,configuration.routes,wasapiWake_);
    if(!candidate)return RefuseConfigurationOnWorker(configuration,std::move(error));
    nativeManager_=retainedNative;
    const auto bindings=candidate->Bindings();
    const auto nativeBindings=NativeBindings();
    const auto nativeEpoch=nativeBindings.empty()?0:nativeBindings.front().generation->epoch;
    const auto activeRoutes=PersistentRoutes::ResolveForClock(configuration.routes,
        clients_.GetClientSnapshots(),configuration.physicalDriverId,bindings,nativeBindings);
    configureVasioClients(clients_, physicalBufferFrames, sampleRate);
    AudioRoutingLayout layout;
    layout.physicalAsioClock = configuration.clockSource == AudioClockSource::Asio;
    layout.physicalDriverId = configuration.physicalDriverId.value_or("");
    layout.sampleRate = sampleRate;
    layout.bufferFrames = physicalBufferFrames;
    layout.physicalInputChannels = capabilities.inputChannels;
    layout.physicalOutputChannels = capabilities.outputChannels;
    layout.clients = clients_.GetClientSnapshots();
    const auto generationClients = layout.clients;
    layout.routes = activeRoutes;
    layout.wasapiBindings=bindings;layout.nativeBindings=nativeBindings;
    runtime_ = AudioRoutingRuntime::Create(std::move(layout), error);
    if (!runtime_) return RefuseConfigurationOnWorker(configuration, std::move(error));
    wasapiManager_=std::move(candidate);
    runtime_->SetStageMeasurementsEnabled(ReadPerformanceMeasurements().enabled);
    for (const auto& client : generationClients)
        if (client.mapping) client.mapping->SetStageMeasurementsEnabled(
            ReadPerformanceMeasurements().enabled);

    // Without an attached client the physical driver remains configured for
    // endpoint discovery. An attached client needs the clock-only callback to
    // exchange compact frames and receive its signal even without routes.
    // An enabled slave needs a live selected master even while its routes are
    // dormant, so WASAPI or native recovery can resume routed flow. Explicit
    // StopAudio destroys this manager and prevents retries until StartAudio.
    const bool enabledBridge=std::any_of(configuration.wasapiBridges.begin(),configuration.wasapiBridges.end(),
        [](const WasapiBridgeConfiguration& bridge){return bridge.enabled;});
    if (!software && !wasapi && activeRoutes.empty() && !hasAttachedClient(generationClients) &&
        !enabledBridge && !configuration.nativeAudio.enabled) {
        next.state = "idle";
        next.physicalDriverId = configuration.physicalDriverId;
        next.sampleRate = sampleRate;
        next.bufferFrames = physicalBufferFrames;
        next.routes = activeRoutes;
        next.clockCapabilities = capabilities;
        next.physicalCapabilities = std::move(capabilities);
        SetStatus(next);
        return {true, {}};
    }

    // ASIO fixes the buffer list at start. Reserve the master's ports once,
    // just as for WASAPI render, so a cable edit only publishes a new graph.
    std::vector<std::uint32_t> reservedInputs(software || wasapi ? 0 : capabilities.inputChannels);
    std::vector<std::uint32_t> reservedOutputs(software ? 0 : capabilities.outputChannels);
    std::iota(reservedInputs.begin(),reservedInputs.end(),0u);
    std::iota(reservedOutputs.begin(),reservedOutputs.end(),0u);
    AttachMeasurementsOnWorker(*runtime_);
    PublishMetersOnWorker();
    callbackSlot_.Publish(runtime_.get());
    nativePublishedEpoch_=nativeEpoch;
    if (!physicalHost_->start(physicalBufferFrames, reservedInputs,
                               reservedOutputs,
                               &RealtimeCallbackSlot::Dispatch, &callbackSlot_, error))
        return RefuseConfigurationOnWorker(configuration, std::move(error));
    hostPhysicalInputs_ = std::move(reservedInputs);
    hostPhysicalOutputs_ = std::move(reservedOutputs);
    physicalHost_->setStageMeasurementsEnabled(ReadPerformanceMeasurements().enabled);
    publishAsioLatencies(*physicalHost_, clients_);
    acknowledgePublishedGenerations(generationClients, sampleRate, physicalBufferFrames);
    next.state = "running";
    next.physicalDriverId = configuration.physicalDriverId;
    next.sampleRate = sampleRate;
    next.bufferFrames = physicalBufferFrames;
    next.routes = activeRoutes;
    next.clockCapabilities = capabilities;
    if (!software) next.physicalCapabilities = std::move(capabilities);
    SetStatus(next);
    return {true, {}};
} catch (const std::exception& exception) {
    // Without this, the state would stay "reconfiguring" and no command would be offered any more.
    return RefuseConfigurationOnWorker(configuration, exception.what());
}

AudioControllerResult AudioController::RefuseConfigurationOnWorker(
    const AudioControllerConfiguration& refused, std::string error) {
    StopPhysicalRuntime();
    if (refused.physicalDriverId && refused.physicalDriverId != desiredConfiguration_.physicalDriverId) {
        auto name = *refused.physicalDriverId;
        for (const auto& driver : PhysicalDrivers())
            if (utf8(driver.id) == name) { name = driver.name; break; }
        error = name + " was not applied: " + error;
    }
    AudioControllerSnapshot saved;
    saved.clockSource = desiredConfiguration_.clockSource;
    saved.state = "error";
    saved.physicalDriverId = desiredConfiguration_.physicalDriverId;
    saved.sampleRate = desiredConfiguration_.sampleRate;
    saved.bufferFrames = desiredConfiguration_.bufferFrames;
    saved.configuredRoutes = desiredConfiguration_.routes;
    saved.configuredWasapiBridges = desiredConfiguration_.wasapiBridges;
    saved.configuredNativeAudio = desiredConfiguration_.nativeAudio;
    saved.configuredDefaultClientChannels = desiredConfiguration_.defaultClientChannels;
    saved.lastError = error;
    SetStatus(saved);
    return {false, std::move(error)};
}

void AudioController::FinishDriverCall(DriverCall& call) {
    bool late = false;
    {
        std::lock_guard<std::mutex> lock(driverCallMutex_);
        call.finished = true;
        late = driverNotResponding_.exchange(false);
    }
    if (late) SetStatus(Snapshot());
}

bool AudioController::DriverCallTimedOut(DriverCall& call) {
    // The worker is blocked inside the driver: tell the interfaces from here, or they stay on
    // "reconfiguring". The state itself still belongs to the worker. FinishDriverCall waits for
    // this event, so the one of a late reply always follows it.
    {
        std::lock_guard<std::mutex> callLock(driverCallMutex_);
        if (call.finished) return false;
        driverNotResponding_.store(true);
        std::lock_guard<std::mutex> lock(stateMutex_);
        ++state_.revision;
        events_.push_back(state_);
        events_.back().state = "error";
        events_.back().lastError = kDriverNotResponding;
        if (events_.size() > 64) events_.pop_front();
    }
    Log(true, kDriverNotResponding);
    std::lock_guard<std::mutex> lock(statusListenerMutex_);
    if (statusListener_) statusListener_();
    return true;
}
