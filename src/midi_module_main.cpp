#include <httplib.h>
#include <nlohmann/json.hpp>
#include "midi_module.h"
#include "midi_service.h"
#include "midi_patchbay.h"
#include "windows_midi_services_backend.h"
#include "engine_diagnostics.h"
#include <charconv>
#include <chrono>
#include <cstring>
#include <filesystem>
#include <map>
#include <set>

namespace {
using Json = nlohmann::json;

// Reuse the engine handlers without opening another network listener.
struct MidiCommands {
    struct Routes {
        using Handler = std::function<void(const httplib::Request&, httplib::Response&)>;
        std::map<std::string, Handler> handlers;
        void Get(const char* path, Handler fn) { handlers.emplace(path, std::move(fn)); }
        void Put(const char* path, Handler fn) { handlers.emplace(path, std::move(fn)); }
    } server;
    MidiPatchbay* midi = nullptr;
    EngineDiagnostics diagnostics;
    static void setCors(const httplib::Request&, httplib::Response&) {}
#include "midi_control_api.inl"

    void Dispatch(MidiChannel& channel) {
        try {
            if (channel.bytes > sizeof(channel.data)) throw std::invalid_argument("size");
            const auto command = Json::parse(channel.data, channel.data + channel.bytes);
            httplib::Request request;
            request.body = command.at("body").get<std::string>();
            for (const auto& pair : command.at("params"))
                request.params.emplace(pair.at(0).get<std::string>(), pair.at(1).get<std::string>());
            httplib::Response response;
            server.handlers.at(command.at("path").get<std::string>())(request, response);
            if (response.body.size() > sizeof(channel.data)) throw std::length_error("MIDI response too large");
            std::memcpy(channel.data, response.body.data(), response.body.size());
            channel.bytes = static_cast<unsigned>(response.body.size());
            channel.status = response.status < 0 ? 200 : response.status;
        } catch (const std::exception&) {
            channel.bytes = 0;
            channel.status = 500;
        }
    }
};
}

int wmain(int argc, wchar_t** argv) {
    if (argc != 7) return 2;
    auto handle = [&](int i) { return reinterpret_cast<HANDLE>(_wcstoui64(argv[i], nullptr, 10)); };
    auto channel = static_cast<MidiChannel*>(MapViewOfFile(handle(1), FILE_MAP_ALL_ACCESS, 0, 0, sizeof(MidiChannel)));
    if (!channel || channel->protocol != MidiChannel::version ||
        std::memcmp(channel->revision, TIMOX_ENGINE_REVISION, 41) != 0) return 3;
    const auto updates = handle(5), changed = handle(6);
    HANDLE events[]{handle(4), handle(2), changed};
    if (WaitForSingleObject(events[0], 0) != WAIT_TIMEOUT) return 4;
    AudioTimebase::BindShared(&channel->clock);
    std::filesystem::path store;
    if (const auto local = _wgetenv(L"LOCALAPPDATA"); local && *local)
        store = std::filesystem::path(local) / L"TimoxVasio" / L"midi-patchbay.json";
    MidiCommands commands;
    std::string error;
    if (!store.empty()) commands.diagnostics.Initialize((store.parent_path() / L"logs" / L"midi").wstring(), error);
    const auto report = [&](MidiStage stage) {
        channel->stage.store(stage);
        commands.diagnostics.Write(EngineDiagnostics::Level::Info, "midi", midiStageLabel(stage));
    };
    report(MidiStage::Service);
    std::string reason;
    std::error_code portError;
    const bool publish = !store.empty() &&
        std::filesystem::exists(store.parent_path() / L"virtual-midi.enabled", portError);
    if (portError) commands.diagnostics.Write(EngineDiagnostics::Level::Error, "midi", portError.message());
    commands.diagnostics.Write(EngineDiagnostics::Level::Info, "midi",
        publish ? "Virtual MIDI device enabled" : "Virtual MIDI device disabled in MIDI ports and groups");
    auto backend = CreateWindowsMidiServicesBackend(reason, publish, report);
    const DWORD servicePid = backend ? backend->ServicePid() : 0;
    const std::string warning = backend ? backend->PublicationError() : std::string{};
    if (!warning.empty())
        commands.diagnostics.Write(EngineDiagnostics::Level::Warning, "midi", warning);
    auto devicesChanged = std::make_shared<std::atomic<bool>>(false);
    if (backend) {
        try {
            backend->WatchDevices([devicesChanged, changed] {
                if (!devicesChanged->exchange(true)) SetEvent(changed);
            });
        } catch (...) {
            commands.diagnostics.Write(EngineDiagnostics::Level::Warning, "midi", "Device notifications unavailable. Refresh MIDI devices manually.");
        }
    }
    MidiPatchbay patchbay(std::move(backend), store, reason, MidiPatchbay::Ports::ExistingOnly);
    patchbay.SetActivityListener([channel, changed] {
        if (channel->subscription.load() & 1u) SetEvent(changed);
    });
    commands.midi = &patchbay;
    commands.configureMidiRoutes();
    const auto started = patchbay.Start(report);
    if (!started.success) commands.diagnostics.Write(EngineDiagnostics::Level::Error, "midi", started.error);
    else report(MidiStage::Ready);
    // Immutable once ready is published. Include partial availability in diagnostics.
    const auto& detail = started.success ? warning : started.error;
    strcpy_s(channel->startupError, detail.size() < sizeof(channel->startupError)
        ? detail.c_str() : "See the MIDI log for startup details.");
    channel->ready.store(true);
    // Independent of traffic: a steady stream of requests must not starve the check.
    auto nextCheck = GetTickCount64();
    unsigned previous = 0;
    std::uint64_t cursor = 0;
    ULONGLONG nextTrace = 0;
    std::map<std::string, std::uint64_t> after;
    SetEvent(changed);
    auto publish = [&] {
        const auto version = channel->subscription.load();
        const auto mode = version & 7u;
        if (previous != version) {
            cursor = 0;
            after.clear();
            nextTrace = 0;
            previous = version;
        }
        if (!mode) return;
        // Never block a control request behind a slow consumer. Acknowledge only
        // a missed publication, never an ordinary successful delivery.
        if (channel->full.load()) {
            channel->delayed.store(true);
            if (channel->full.load()) return;
            channel->delayed.store(false);
        }
        if (devicesChanged->exchange(false)) patchbay.Refresh(false);
        const auto now = GetTickCount64();
        const bool trace = (mode & 2u) && now >= nextTrace;
        if (trace) nextTrace = now + ((mode & 4u) ? 200 : 500);
        const auto state = patchbay.Snapshot(after, trace ? std::optional<std::uint64_t>(cursor) : std::nullopt);
        auto json = commands.midiSnapshotJson(state);
        if (trace && (mode & 4u)) commands.addInputProbe(json);
        auto data = json.dump();
        if (data.size() > sizeof(channel->stream)) {
            data = R"({"error":"MIDI event exceeds shared memory capacity"})";
        } else {
            if (state.clockTrace) cursor = state.clockTrace->cursor;
            for (const auto& port : state.ports)
                if (!port.recentMessages.empty()) after[port.id] = port.recentMessages.back().sequence;
        }
        std::memcpy(channel->stream, data.data(), data.size());
        channel->streamBytes = static_cast<unsigned>(data.size());
        channel->streamVersion = version;
        channel->full.store(true);
        SetEvent(updates);
    };
    while (!channel->stopping.load()) {
        DWORD wait = servicePid ? 1000 : INFINITE;
        if ((channel->subscription.load() & 2u) && !channel->full.load()) {
            const auto now = GetTickCount64();
            wait = (std::min)(wait, static_cast<DWORD>(nextTrace > now ? nextTrace - now : 0));
        }
        const auto signal = WaitForMultipleObjects(3, events, FALSE, wait);
        if (signal == WAIT_OBJECT_0 || signal == WAIT_FAILED || channel->stopping.load()) break;
        if (servicePid && GetTickCount64() >= nextCheck) {
            const auto service = midi_service::query();
            if (!service.sameSession(servicePid)) {
                channel->lostService.store(service.state);
                channel->ready.store(false);
                if (signal == WAIT_OBJECT_0 + 1) {
                    channel->bytes = 0;
                    channel->status = 503;
                    SetEvent(handle(3));
                }
                commands.diagnostics.Write(EngineDiagnostics::Level::Error, "midi",
                    std::string(service.description()) + " · MIDI session lost");
                break;
            }
            nextCheck = GetTickCount64() + 2000;
        }
        if ((channel->subscription.load() & 2u) && GetTickCount64() >= nextTrace && channel->full.load()) {
            channel->delayed.store(true);
            if (!channel->full.load()) SetEvent(changed);
        }
        if (signal != WAIT_OBJECT_0 + 1) {
            if (signal == WAIT_OBJECT_0 + 2 || ((channel->subscription.load() & 2u) && GetTickCount64() >= nextTrace)) {
                try { publish(); }
                catch (const std::exception& e) { commands.diagnostics.Write(EngineDiagnostics::Level::Error, "midi", e.what()); }
            }
            continue;
        }
        commands.Dispatch(*channel);
        SetEvent(changed);
        if (!SetEvent(handle(3))) break;
    }
    channel->ready.store(false);
    patchbay.Stop();
    return 0;
}
