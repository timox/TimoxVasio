#include "windows_midi_services_backend.h"

#if !defined(TIMOX_ENABLE_WINDOWS_MIDI_SERVICES)

std::unique_ptr<MidiBackend> CreateWindowsMidiServicesBackend(std::string& unavailableReason, bool, const MidiProgress&) {
    unavailableReason = "This engine was built without Windows MIDI Services support";
    return nullptr;
}

#else

// Publish one bidirectional MIDI 1.0 device. SDK clients only open existing devices.
// Built against the Windows.Devices.Midi2 NuGet metadata 0.99.92-preview.11,
// which is the API for the Windows MIDI Services preview 12 runtime
// (Tools 0.99.94-preview.12, Transports 1.0.43-preview.12). The using
// directives below are the only place to change if a later SDK renames them.
#include <windows.h>
#include "midi_service.h"
#include "midi_virtual_shutdown.h"
#ifdef TIMOX_MIDI_GROUPS
#include "midi_groups.h"
#endif

#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Devices.Midi2.h>
#include <winrt/Windows.Devices.Midi2.Enumeration.h>
#include <winrt/Windows.Devices.Midi2.Reporting.h>
#include <winrt/Windows.Devices.Midi2.Transports.Virtual.h>

#include <condition_variable>
#include <cstdio>
#include <cwctype>
#include <deque>
#include <functional>
#include <future>
#include <limits>
#include <mutex>
#include <set>
#include <thread>
#include <unordered_map>

#include <array>

namespace {
// Block and port-name types are documented under both the root and the
// Enumeration namespace depending on the page; using directives let the
// compiler find them in whichever namespace the metadata declares.
using namespace winrt::Windows::Devices::Midi2;
using namespace winrt::Windows::Devices::Midi2::Enumeration;
using namespace winrt::Windows::Devices::Midi2::Transports::Virtual;

std::string utf8(std::wstring_view value) {
    if (value.empty()) return {};
    const int bytes = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()),
        nullptr, 0, nullptr, nullptr);
    if (bytes <= 0) return {};
    std::string result(static_cast<std::size_t>(bytes), '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), bytes,
        nullptr, nullptr);
    return result;
}

std::wstring wide(const std::string& value) {
    if (value.empty()) return {};
    const int characters = MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (characters <= 0) return {};
    std::wstring result(static_cast<std::size_t>(characters), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), characters);
    return result;
}

std::string describe(const winrt::hresult_error& error) {
    char code[16];
    std::snprintf(code, sizeof(code), "0x%08X", static_cast<unsigned>(error.code().value));
    const auto message = utf8(error.message());
    return message.empty() ? std::string("Windows MIDI Services error ") + code : message + " (" + code + ")";
}

std::string hex16(std::uint16_t value) {
    char text[7];
    std::snprintf(text, sizeof(text), "0x%04X", value);
    return text;
}

std::string nativeDataFormat(MidiEndpointNativeDataFormat format) {
    switch (format) {
    case MidiEndpointNativeDataFormat::Midi1ByteFormat: return "MIDI 1.0 Byte Format";
    case MidiEndpointNativeDataFormat::UniversalMidiPacketFormat: return "Universal MIDI Packet Format";
    default: return {};
    }
}

// All control calls run on one MTA thread so WinRT objects are never created
// on a caller thread that COM initialized differently (WASAPI, HTTP threads).
class MtaWorker final {
public:
    MtaWorker() : thread_([this] { Loop(); }) {}
    ~MtaWorker() {
        { std::lock_guard<std::mutex> lock(mutex_); stopping_ = true; }
        ready_.notify_one();
        thread_.join();
    }
    void Run(const std::function<void()>& work) {
        std::packaged_task<void()> task([&work] { work(); });
        auto done = task.get_future();
        { std::lock_guard<std::mutex> lock(mutex_); queue_.push_back(std::move(task)); }
        ready_.notify_one();
        done.get();
    }
private:
    void Loop() {
        winrt::init_apartment(winrt::apartment_type::multi_threaded);
        for (;;) {
            std::packaged_task<void()> task;
            {
                std::unique_lock<std::mutex> lock(mutex_);
                ready_.wait(lock, [this] { return stopping_ || !queue_.empty(); });
                if (queue_.empty()) break;
                task = std::move(queue_.front());
                queue_.pop_front();
            }
            task();
        }
        winrt::uninit_apartment();
    }
    std::mutex mutex_;
    std::condition_variable ready_;
    std::deque<std::packaged_task<void()>> queue_;
    bool stopping_ = false;
    std::thread thread_;
};

class WindowsMidiServicesBackend final : public MidiBackend {
public:
    bool IsolateOutputs() const noexcept override { return true; }
    bool BeginOutputThread() noexcept override {
        try { winrt::init_apartment(winrt::apartment_type::multi_threaded); return true; }
        catch (...) { return false; }
    }
    void EndOutputThread() noexcept override { winrt::uninit_apartment(); }

    ~WindowsMidiServicesBackend() override {
        worker_.Run([this] {
            if (progress_) progress_(MidiStage::StopWatcher);
            try { if (watcher_) watcher_.Stop(); } catch (...) {}
            watcher_ = nullptr;
            std::unordered_map<std::uint64_t, std::shared_ptr<Connection>> remaining;
            { std::lock_guard<std::mutex> lock(mutex_); remaining.swap(connections_); }
            for (auto& entry : remaining) Disconnect(*entry.second);
            for (auto& entry : published_) {
                auto& device = entry.second;
                releaseMidiEndpoint(session_, device.connection, device.plugin, true, progress_);
            }
            if (progress_) progress_(MidiStage::ReleaseDevices);
            published_.clear();
            if (progress_) progress_(MidiStage::CloseSession);
            try { if (session_) session_.Close(); } catch (...) {}
            if (progress_) progress_(MidiStage::ReleaseSession);
            session_ = nullptr;
            if (progress_) progress_(MidiStage::ExitWorker);
        });
    }

    bool Initialize(std::string& reason, bool publishTimox, const MidiProgress& progress) {
        progress_ = progress;
        bool ok = false;
        worker_.Run([&] {
            try {
                auto service = midi_service::query();
                for (int i = 0; service.state == SERVICE_START_PENDING && i < 40; ++i) {
                    Sleep(250);
                    service = midi_service::query();
                }
                if (!service.canConnect()) {
                    reason = std::string(service.description()) + " · MIDI suspended before connecting";
                    return;
                }
                if (!MidiApi::EnsureServiceAvailable()) {
                    reason = "The Windows MIDI Services service is not running or not installed";
                    return;
                }
                service = midi_service::query();
                if (service.state != SERVICE_RUNNING || !service.pid) {
                    reason = service.description();
                    return;
                }
                servicePid_ = service.pid;
                if (progress) progress(MidiStage::Session);
                session_ = MidiSession::Create(L"Timox MIDI patchbay");
                ok = session_ != nullptr;
                if (!ok) reason = "Unable to create a Windows MIDI Services session";
            } catch (const winrt::hresult_error& error) {
                reason = "Windows MIDI Services is unavailable: " + describe(error);
            }
            if (!ok || !publishTimox) return;
            try {
                const auto service = midi_service::query();
                if (!service.sameSession(servicePid_)) {
                    reason = std::string(service.description()) + " · MIDI service changed during startup";
                    ok = false;
                    return;
                }
                if (progress) progress(MidiStage::Publish);
                Publish("timox-bridge", "TimoxVasio");
#ifdef TIMOX_SDK_TEST_PEER
                Publish("test-peer", "Test peer");
#endif
            } catch (const winrt::hresult_error& error) {
                publicationError_ = std::string(midiStageLabel(lastStep_)) + " failed: " + describe(error);
            }
        });
        return ok;
    }

    void WatchDevices(std::function<void()> notify) override {
        worker_.Run([&] {
            step(MidiStage::CreateWatcher);
            watcher_ = MidiEndpointDeviceWatcher::Create();
            if (!watcher_) return;
            const auto changed = [notify](const auto&, const auto&) { notify(); };
            step(MidiStage::WatchAdded);
            watcher_.Added(changed);
            step(MidiStage::WatchRemoved);
            watcher_.Removed(changed);
            step(MidiStage::WatchUpdated);
            watcher_.Updated(changed);
            step(MidiStage::StartWatcher);
            watcher_.Start();
        });
    }
    std::uint32_t ServicePid() const override { return servicePid_; }
    std::string PublicationError() const override { return publicationError_; }
    std::string Name() const override { return "windows-midi-services"; }

    void SetReceiveHandler(ReceiveHandler handler) override {
        std::lock_guard<std::mutex> lock(mutex_);
        handler_ = std::make_shared<ReceiveHandler>(std::move(handler));
    }

    bool Enumerate(std::vector<MidiEndpointInfo>& endpoints, std::string& error) override {
        bool ok = false;
        worker_.Run([&] {
            try {
                endpoints.clear();
                for (const auto& item : published_) {
                    const auto& device = item.second;
                    MidiEndpointInfo endpoint{item.first, device.name, "Virtual", device.ports};
                    endpoint.supportsMultiClient = true;
                    endpoint.applicationEndpointId = utf8(MidiVirtualDeviceManager::GetAssociatedClientEndpointDeviceId(
                        device.plugin.AssociationId()));
                    if (!endpoint.applicationEndpointId.empty())
                        ReportClients(endpoint, wide(endpoint.applicationEndpointId));
                    endpoints.push_back(std::move(endpoint));
                }
                for (const auto& device : MidiEndpointDeviceInformation::FindAll()) {
                    const std::wstring id{device.EndpointDeviceId()};
                    const auto transport = device.GetTransportSuppliedInfo();
                    // Basic MIDI 1.0 loopbacks are reported as UMP endpoints by Windows MIDI Services.
                    const bool midi1 = MidiEndpointDeviceInformation::DeviceMatchesFilter(device,
                            MidiEndpointDeviceInformationFilters::StandardNativeMidi1ByteFormat);
                    const bool basicLoopback = transport && utf8(transport.TransportCode()) == "BLOOP";
                    if (!midi1 && !basicLoopback) continue;
                    MidiEndpointInfo endpoint{utf8(id), utf8(device.Name()),
                        transport ? utf8(transport.TransportCode()) : std::string{}, Midi1Ports(device)};
                    endpoint.framework = "windows-midi-services";
                    if (transport) {
                        endpoint.manufacturer = utf8(transport.ManufacturerName());
                        endpoint.serialNumber = utf8(transport.SerialNumber());
                        endpoint.vendorId = hex16(transport.VendorId());
                        endpoint.productId = hex16(transport.ProductId());
                        endpoint.nativeDataFormat = nativeDataFormat(transport.NativeDataFormat());
                        endpoint.supportsMultiClient = transport.SupportsMultiClient();
                    }
                    ReportClients(endpoint, id);
                    if (!endpoint.ports.empty()) endpoints.push_back(std::move(endpoint));
                }
                ok = true;
            } catch (const winrt::hresult_error& failure) {
                error = describe(failure);
            }
        });
        return ok;
    }

    bool OpenEndpoint(std::uint64_t cookie, const std::string& endpointId, std::string& error) override {
        bool ok = false;
        worker_.Run([&] {
            auto connection = std::make_shared<Connection>();
            try {
                const auto published = published_.find(endpointId);
                connection->published = published != published_.end();
                connection->connection = connection->published ? published->second.connection :
                    session_.CreateEndpointConnection(wide(endpointId), MidiEndpointConnectionSettings(false));
                if (!connection->connection) { error = "Unknown MIDI endpoint"; return; }
                Subscribe(cookie, *connection);
                if (!connection->published && !connection->connection.Open()) {
                    error = "The MIDI endpoint could not be opened";
                    Disconnect(*connection);
                    return;
                }
            } catch (const winrt::hresult_error& failure) {
                error = describe(failure);
                Disconnect(*connection);
                return;
            }
            std::lock_guard<std::mutex> lock(mutex_);
            connections_[cookie] = std::move(connection);
            ok = true;
        });
        return ok;
    }

    bool CreateVirtualPort(std::uint64_t, const std::string&, const std::string&,
                           MidiVirtualDirection, std::string&, std::string& error) override {
        error = "Use the TimoxVasio MIDI endpoint";
        return false;
    }

    void Close(std::uint64_t cookie) noexcept override {
        try {
            worker_.Run([&] {
                std::shared_ptr<Connection> connection;
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    const auto found = connections_.find(cookie);
                    if (found == connections_.end()) return;
                    connection = std::move(found->second);
                    connections_.erase(found);
                }
                Disconnect(*connection);
            });
        } catch (...) {}
    }

    bool Send(std::uint64_t cookie, const std::uint32_t* words, std::size_t count) noexcept override {
        return SendOutput(cookie, words, count, 0) == OutputResult::Sent;
    }

    // hostNs is std::chrono::steady_clock time. On Windows both steady_clock
    // and MIDI timestamps count QueryPerformanceCounter ticks, so the
    // conversion is exact; Windows MIDI Services sends the message at that tick.
    bool SendAt(std::uint64_t cookie, const std::uint32_t* words, std::size_t count, std::int64_t hostNs) noexcept override {
        return SendOutput(cookie, words, count, hostNs) == OutputResult::Sent;
    }

    OutputResult SendOutput(std::uint64_t cookie, const std::uint32_t* words, std::size_t count,
                            std::int64_t hostNs) noexcept override {
        if (hostNs <= 0) return SendWithTimestamp(cookie, words, count, MidiClock::TimestampConstantSendImmediately());
        LARGE_INTEGER frequency{};
        if (!QueryPerformanceFrequency(&frequency)) return OutputResult::Refused;
        const auto ticksPerSecond = static_cast<std::uint64_t>(frequency.QuadPart);
        const auto ns = static_cast<std::uint64_t>(hostNs);
        const auto ticks = (ns / 1'000'000'000ull) * ticksPerSecond + (ns % 1'000'000'000ull) * ticksPerSecond / 1'000'000'000ull;
        if (!ticks) return OutputResult::Refused;
        return SendWithTimestamp(cookie, words, count, ticks);
    }

private:
    static void ReportClients(MidiEndpointInfo& endpoint, const std::wstring& id) {
        try {
            const auto sessions = winrt::Windows::Devices::Midi2::Reporting::MidiReporting::FindAllSessionsWithMatchingOpenUmpEndpoint(id, true);
            endpoint.activeClients = static_cast<std::uint32_t>(sessions.Size());
            for (const auto& session : sessions) {
                endpoint.clients.push_back({session.ProcessId(), utf8(session.ProcessName()), utf8(session.SessionName())});
            }
        } catch (...) {
            endpoint.activeClients = std::nullopt;
            endpoint.clients.clear();
        }
    }

    // MIDI 1.0 ports of an endpoint: one per UMP group. Direction comes from
    // the function blocks, or from USB group terminal blocks when the device
    // declares none. Block directions are from the block's point of view:
    // BlockOutput sends (a source for us), BlockInput receives (a destination).
    static std::vector<Midi1PortInfo> Midi1Ports(const MidiEndpointDeviceInformation& device) {
        struct Group { bool source = false, destination = false; std::wstring blockName; };
        std::array<Group, 16> groups{};
        bool declared = false;
        const auto mark = [&](std::uint8_t first, std::uint32_t count, bool sends, bool receives,
                              const winrt::hstring& name) {
            for (std::uint32_t g = first; g < first + count && g < 16; ++g) {
                groups[g].source |= sends;
                groups[g].destination |= receives;
                if (groups[g].blockName.empty()) groups[g].blockName = name;
                declared = true;
            }
        };
        for (const auto& block : device.GetDeclaredFunctionBlocks()) {
            if (!block.IsActive()) continue;
            const auto direction = block.Direction();
            mark(block.FirstGroup().Index(), block.GroupCount(),
                direction == MidiFunctionBlockDirection::BlockOutput || direction == MidiFunctionBlockDirection::Bidirectional,
                direction == MidiFunctionBlockDirection::BlockInput || direction == MidiFunctionBlockDirection::Bidirectional,
                block.Name());
        }
        if (!declared)
            for (const auto& block : device.GetGroupTerminalBlocks()) {
                const auto direction = block.Direction();
                mark(block.FirstGroup().Index(), block.GroupCount(),
                    direction != MidiGroupTerminalBlockDirection::BlockInput,
                    direction != MidiGroupTerminalBlockDirection::BlockOutput,
                    block.Name());
            }
        if (!declared) groups[0] = {true, true, {}};  // plain single-port endpoint

        // Names Windows gives the MIDI 1.0 ports, as MIDI 1.0 applications show them.
        std::array<std::wstring, 16> names{};
        for (const auto& entry : device.GetNameTable()) {
            const auto group = entry.Group().Index();
            if (group >= 16 || !names[group].empty()) continue;
            names[group] = entry.CustomName().empty() ? std::wstring{entry.NewStyleName()} : std::wstring{entry.CustomName()};
        }

        std::vector<Midi1PortInfo> ports;
        const std::wstring endpointName{device.Name()};
        for (std::uint8_t g = 0; g < 16; ++g) {
            if (!groups[g].source && !groups[g].destination) continue;
            auto name = names[g];
            if (name.empty())
                name = groups[g].blockName.empty() ? endpointName + L" " + std::to_wstring(g + 1)
                                                   : endpointName + L" " + groups[g].blockName;
            ports.push_back({g, utf8(name), groups[g].source, groups[g].destination});
        }
        return ports;
    }

    OutputResult SendWithTimestamp(std::uint64_t cookie, const std::uint32_t* words, std::size_t count,
                           std::uint64_t timestamp) noexcept {
        std::shared_ptr<Connection> connection;
        {
            std::lock_guard<std::mutex> lock(mutex_);
            const auto found = connections_.find(cookie);
            if (found == connections_.end()) return OutputResult::Closed;
            connection = found->second;
        }
        try {
            // Windows dispatches past timestamps immediately. Keep the original
            // timestamp and let its scheduler make that decision once.
            const auto& target = connection->connection;
            MidiSendMessageResults result{};
            switch (count) {
            case 1: result = target.SendSingleMessageWords(timestamp, words[0]); break;
            case 2: result = target.SendSingleMessageWords(timestamp, words[0], words[1]); break;
            case 3: result = target.SendSingleMessageWords(timestamp, words[0], words[1], words[2]); break;
            case 4: result = target.SendSingleMessageWords(timestamp, words[0], words[1], words[2], words[3]); break;
            default: return OutputResult::Refused;
            }
            if (MidiEndpointConnection::SendMessageSucceeded(result)) return OutputResult::Sent;
            if ((static_cast<std::uint32_t>(result) &
                 static_cast<std::uint32_t>(MidiSendMessageResults::EndpointConnectionClosedOrInvalid)) != 0)
                return OutputResult::Closed;
            return OutputResult::Refused;
        } catch (...) {
            return OutputResult::Refused;
        }
    }

    struct Connection {
        MidiEndpointConnection connection{nullptr};
        winrt::event_token token{};
        bool published = false;
    };

    DWORD servicePid_ = 0;
    struct PublishedDevice {
        std::string name;
        std::vector<Midi1PortInfo> ports;
        MidiVirtualDevice plugin{nullptr};
        MidiEndpointConnection connection{nullptr};
    };

    void step(MidiStage stage) {
        lastStep_ = stage;
        if (progress_) progress_(stage);
    }

    void Publish(const std::string& id, const std::string& name) {
        publicationError_ = "Windows MIDI Services Virtual Device transport unavailable";
        step(MidiStage::Transport);
        if (!MidiVirtualDeviceManager::IsTransportAvailable()) return;
        step(MidiStage::Description);
        MidiDeclaredEndpointInfo info{};
        info.Name(wide(name));
        info.ProductInstanceId(wide(id));
        info.SpecificationVersionMajor(1);
        info.SpecificationVersionMinor(1);
        info.SupportsMidi10Protocol(true);
        info.SupportsMidi20Protocol(false);
        info.HasStaticFunctionBlocks(true);
        std::vector<Midi1PortInfo> ports{{0, name, true, true}};
#ifdef TIMOX_MIDI_GROUPS
        if (const auto local = _wgetenv(L"LOCALAPPDATA"); local && *local && id == "timox-bridge") {
            try {
                step(MidiStage::Groups);
                ports = timoxMidiGroups(std::filesystem::path(local) / L"TimoxVasio" / L"midi-groups.json");
            } catch (const std::exception&) {
                publicationError_ = "Invalid midi-groups.json. Check MIDI ports in TimoxVasio.";
                return;
            }
        }
#endif
        info.DeclaredFunctionBlockCount(static_cast<std::uint8_t>(ports.size()));
        step(MidiStage::Config);
        MidiVirtualDeviceCreationConfig config(wide(name), L"MIDI bridge", L"TimoxVasio", info);
        config.CreateOnlyUmpEndpoints(false);
        step(MidiStage::Blocks);
        for (const auto& port : ports) {
            MidiFunctionBlock block{};
            block.Number(static_cast<std::uint8_t>(config.FunctionBlocks().Size()));
            block.Name(wide(port.name));
            block.IsActive(true);
            block.Direction(MidiFunctionBlockDirection::Bidirectional);
            block.FirstGroup(MidiGroup(port.group));
            block.GroupCount(1);
            config.FunctionBlocks().Append(block);
        }
        publicationError_ = "Could not publish " + name + " in Windows MIDI Services";
        step(MidiStage::CreateDevice);
        auto plugin = MidiVirtualDeviceManager::CreateVirtualDevice(config);
        if (!plugin) { publicationError_ = "CreateVirtualDevice returned no device"; return; }
        step(MidiStage::DeviceId);
        const auto deviceId = plugin.DeviceEndpointDeviceId();
        step(MidiStage::Settings);
        const MidiEndpointConnectionSettings settings(false);
        step(MidiStage::Connect);
        auto connection = session_.CreateEndpointConnection(deviceId, settings);
        if (!connection) { publicationError_ = "CreateEndpointConnection returned no connection"; return; }
        step(MidiStage::Plugin);
        const auto added = connection.AddMessageProcessingPlugin(plugin);
        bool opened = false;
        if (added == MidiMessageProcessingPluginAddResult::Succeeded) {
            step(MidiStage::OpenEndpoint);
            try {
                opened = connection.Open();
            } catch (...) {
                releaseMidiEndpoint(session_, connection, plugin, true, progress_);
                throw;
            }
            if (!opened) publicationError_ = "MidiEndpointConnection::Open returned false";
        } else {
            publicationError_ = "AddMessageProcessingPlugin failed (" + std::to_string(static_cast<int>(added)) + ")";
        }
        if (!opened) {
            releaseMidiEndpoint(session_, connection, plugin,
                added == MidiMessageProcessingPluginAddResult::Succeeded, progress_);
            return;
        }
        publicationError_.clear();
        step(MidiStage::Published);
        // Keep the device registered even when no route or monitor is subscribed.
        published_.emplace(id, PublishedDevice{name, std::move(ports), plugin, connection});
    }

    void Subscribe(std::uint64_t cookie, Connection& connection) {
        connection.token = connection.connection.MessageReceived(
            [this, cookie](const IMidiMessageReceivedEventSource&, const MidiMessageReceivedEventArgs& args) {
                OnMessage(cookie, args);
            });
    }

    void OnMessage(std::uint64_t cookie, const MidiMessageReceivedEventArgs& args) noexcept {
        try {
            std::shared_ptr<ReceiveHandler> handler;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                handler = handler_;
            }
            if (!handler || !*handler) return;
            std::uint32_t words[4]{};
            const auto count = args.FillWords(words[0], words[1], words[2], words[3]);
            if (count == 0 || count > 4) return;
            // MIDI Services and steady_clock share the Windows QPC time origin.
            const auto ns = MidiClock::ConvertTimestampTicksToNanoseconds(args.Timestamp());
            const auto hostNs = ns > 0 && ns < static_cast<double>((std::numeric_limits<std::int64_t>::max)())
                ? static_cast<std::int64_t>(ns) : 0;
            (*handler)(cookie, words, count, hostNs);
        } catch (...) {
            // A malformed packet must never take the receive thread down.
        }
    }

    // Runs on the worker thread.
    void Disconnect(Connection& connection) noexcept {
        try {
            if (connection.connection) {
                if (connection.token) connection.connection.MessageReceived(connection.token);
                if (!connection.published) session_.DisconnectEndpointConnection(connection.connection.ConnectionId());
            }
        } catch (...) {}
        // In-flight sends hold a shared reference. Leave its WinRT handle immutable.
    }

    MidiStage lastStep_ = MidiStage::Publish;
    MidiProgress progress_;
    MtaWorker worker_;
    MidiEndpointDeviceWatcher watcher_{nullptr};
    MidiSession session_{nullptr};
    std::unordered_map<std::string, PublishedDevice> published_;
    std::string publicationError_;
    std::mutex mutex_;
    std::unordered_map<std::uint64_t, std::shared_ptr<Connection>> connections_;
    std::shared_ptr<ReceiveHandler> handler_;
};
}

std::unique_ptr<MidiBackend> CreateWindowsMidiServicesBackend(std::string& unavailableReason, bool publishTimox, const MidiProgress& progress) {
    auto backend = std::make_unique<WindowsMidiServicesBackend>();
    if (!backend->Initialize(unavailableReason, publishTimox, progress)) return nullptr;
    return backend;
}

#endif
