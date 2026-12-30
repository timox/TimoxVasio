#include <nlohmann/json.hpp>
#include "midi_virtual_shutdown.h"
#include "midi_link_transport.h"
#ifdef TIMOX_TEST_MIDI_LINK
#include "../src/midi_link_lead.h"
#endif
#include "midi_patchbay.h"
#include "midi_groups.h"

#include <algorithm>
#include <chrono>
#include <thread>
#include <cmath>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <set>
#include <string>
#include <vector>

namespace {
#define CHECK(condition) do { if (!(condition)) { \
    std::fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #condition); return false; } } while (0)

bool testVirtualMidiShutdown() {
    struct Device {
        std::string calls;
        bool fail = false;
        int PluginId() { return 7; }
        int ConnectionId() { return 9; }
        void RemoveMessageProcessingPlugin(int id) {
            calls += id == 7 ? "detach " : "wrong ";
            if (fail) throw 1;
        }
        void DisconnectEndpointConnection(int id) {
            calls += id == 9 ? "disconnect" : "wrong";
            if (fail) throw 2;
        }
    } device;
    std::vector<MidiStage> stages;
    const MidiProgress progress = [&](MidiStage stage) { stages.push_back(stage); };
    for (int i = 0; i < 3; ++i) {
        device.calls.clear();
        stages.clear();
        releaseMidiEndpoint(device, device, device, true, progress);
        CHECK(device.calls == "detach disconnect");
        CHECK((stages == std::vector<MidiStage>{MidiStage::RemovePlugin,
            MidiStage::ConnectionId, MidiStage::DisconnectEndpoint}));
    }
    device.calls.clear();
    releaseMidiEndpoint(device, device, device, false, progress);
    CHECK(device.calls == "disconnect");
    device.calls.clear();
    device.fail = true;
    stages.clear();
    releaseMidiEndpoint(device, device, device, true, progress);
    CHECK(device.calls == "detach disconnect");
    CHECK((stages == std::vector<MidiStage>{MidiStage::RemovePlugin, MidiStage::RemovePluginFailed,
        MidiStage::ConnectionId, MidiStage::DisconnectEndpoint, MidiStage::DisconnectError}));
    return true;
}

class FakeBackend : public MidiBackend {
public:
    struct State {
        std::vector<MidiEndpointInfo> endpoints;
        std::map<std::uint64_t, std::string> open;  // cookie -> endpoint id or "virtual:<name>"
        std::vector<std::pair<std::uint64_t, std::vector<std::uint32_t>>> sent;
        std::vector<std::int64_t> sentAt;  // 0 = sent immediately
        std::set<std::string> failOpen;
        unsigned enumerations = 0;
        bool failVirtual = false;
        bool rejectSend = false;
        std::function<void()> afterSend;
        ReceiveHandler handler;
    };
    explicit FakeBackend(State& state) : state_(state) {}
    std::string Name() const override { return "fake"; }
    void SetReceiveHandler(ReceiveHandler handler) override { state_.handler = std::move(handler); }
    bool Enumerate(std::vector<MidiEndpointInfo>& endpoints, std::string&) override {
        ++state_.enumerations;
        endpoints = state_.endpoints;
        return true;
    }
    bool OpenEndpoint(std::uint64_t cookie, const std::string& endpointId, std::string& error) override {
        if (state_.failOpen.count(endpointId)) { error = "busy"; return false; }
        state_.open[cookie] = endpointId;
        return true;
    }
    bool CreateVirtualPort(std::uint64_t cookie, const std::string&, const std::string& name,
                           MidiVirtualDirection direction, std::string& endpointId, std::string& error) override {
        if (state_.failVirtual) { error = "transport unavailable"; return false; }
        endpointId = name + (direction == MidiVirtualDirection::ToEngine ? " In" : " Out");
        state_.open[cookie] = "virtual:" + endpointId;
        return true;
    }
    void Close(std::uint64_t cookie) noexcept override { state_.open.erase(cookie); }
    bool Send(std::uint64_t cookie, const std::uint32_t* words, std::size_t count) noexcept override {
        state_.sent.push_back({cookie, std::vector<std::uint32_t>(words, words + count)});
        state_.sentAt.push_back(0);
        if (state_.afterSend) state_.afterSend();
        return !state_.rejectSend;
    }
    bool SendAt(std::uint64_t cookie, const std::uint32_t* words, std::size_t count, std::int64_t at) noexcept override {
        state_.sent.push_back({cookie, std::vector<std::uint32_t>(words, words + count)});
        state_.sentAt.push_back(at);
        if (state_.afterSend) state_.afterSend();
        return !state_.rejectSend;
    }
private:
    State& state_;
};

std::uint64_t cookieOf(const FakeBackend::State& state, const std::string& target) {
    for (const auto& entry : state.open) if (entry.second == target) return entry.first;
    return 0;
}

std::filesystem::path tempStore(const char* name) {
    const auto path = std::filesystem::temp_directory_path() / "timox-midi-tests" / name;
    std::error_code code;
    std::filesystem::remove(path, code);
    return path;
}

// Endpoints as Windows MIDI Services lists them, with their MIDI 1.0 ports.
std::vector<MidiEndpointInfo> endpoints() {
    return {
        {"usb-synth", "Synth", "KS", {{0, "Synth MIDI In", false, true}}},
        {"usb-keys", "Keys", "KS", {{0, "Keys MIDI Out", true, false}}},
        {"usb-multi", "Multi", "KS", {{0, "Multi Port 1", true, true}, {1, "Multi Port 2", true, true}}},
    };
}

const char* kConfiguration = R"({
  "virtualPorts": [{"id": "daw", "name": "Timox DAW"}],
  "routes": [
    {"id": "to-synth", "source": "midi:virtual:daw", "destination": "midi:port:1:usb-synth",
     "channels": [1], "outputChannel": 2},
    {"id": "from-keys", "source": "midi:port:1:usb-keys", "destination": "midi:virtual:daw"},
    {"id": "to-multi-2", "source": "midi:virtual:daw", "destination": "midi:port:2:usb-multi"},
    {"id": "to-absent", "source": "midi:virtual:daw", "destination": "midi:port:1:unplugged"},
    {"id": "wrong-way", "source": "midi:virtual:daw", "destination": "midi:port:1:usb-keys"}
  ]
})";

bool testApplyRoutesAndPersists() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    const auto store = tempStore("apply.json");
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), store);
    CHECK(patchbay.Start().success);

    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    // DAW In and DAW Out, plus one connection per endpoint used by live routes.
    CHECK(state.open.size() == 5);
    const auto daw = cookieOf(state, "virtual:Timox DAW In");
    const auto dawOut = cookieOf(state, "virtual:Timox DAW Out");
    const auto synth = cookieOf(state, "usb-synth");
    const auto keys = cookieOf(state, "usb-keys");
    const auto multi = cookieOf(state, "usb-multi");
    CHECK(daw && dawOut && synth && keys && multi);

    // DAW channel 1 goes to the synth on channel 2; channel 2 is filtered out.
    // Every DAW message also reaches port 2 of the multi-port interface (group 2).
    const std::uint32_t ch1 = 0x20903C64u, ch2 = 0x20913C64u;
    state.handler(daw, &ch1, 1, 0);
    CHECK(state.sent.size() == 2);
    CHECK(state.sent[0].first == synth && state.sent[0].second[0] == 0x20913C64u);
    CHECK(state.sent[1].first == multi && state.sent[1].second[0] == 0x21903C64u);
    state.handler(daw, &ch2, 1, 0);
    CHECK(state.sent.size() == 3 && state.sent[2].first == multi);

    // Keyboard to DAW. Another group of the same endpoint is another port.
    state.handler(keys, &ch2, 1, 0);
    CHECK(state.sent.size() == 4 && state.sent[3].first == dawOut && state.sent[3].second[0] == ch2);
    const std::uint32_t otherGroup = 0x23913C64u;
    state.handler(keys, &otherGroup, 1, 0);
    CHECK(state.sent.size() == 4);
    // MIDI 2.0 messages are never carried.
    const std::uint32_t midi2Note[] = {0x40923C00u, 0xFFFF0000u};
    state.handler(keys, midi2Note, 2, 0);
    CHECK(state.sent.size() == 4);
    state.handler(keys, &ch1, 1, 0);
    CHECK(state.sent.size() == 5 && state.sent[4].second[0] == ch1);

    const auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.available && snapshot.routes.size() == 5);
    CHECK(snapshot.routes[0].active && snapshot.routes[0].forwarded == 1 && snapshot.routes[0].filtered == 1);
    CHECK(snapshot.routes[2].active);
    CHECK(!snapshot.routes[3].active);  // unplugged
    CHECK(!snapshot.routes[4].active);  // keyboard port cannot receive
    bool absentListed = false, multiPort2 = false;
    for (const auto& port : snapshot.ports) {
        if (port.id == "midi:port:1:unplugged") absentListed = !port.online;
        if (port.id == "midi:port:2:usb-multi")
            multiPort2 = port.name == "Multi Port 2" && port.group == 2 && port.source && port.destination;
        if (port.id == "midi:virtual:daw")
            CHECK(port.inputEndpointId == "Timox DAW In" && port.outputEndpointId == "Timox DAW Out" &&
                  port.source && port.destination);
    }
    CHECK(absentListed && multiPort2);
    // Traffic is observed per port: everything that arrives, routed or not,
    // and everything delivered.
    for (const auto& port : snapshot.ports) {
        if (port.id == "midi:virtual:daw") CHECK(port.received == 2 && port.sent == 2 && port.lastSentUnixMs > 0 &&
            port.recentMessages.empty());
        if (port.id == "midi:port:1:usb-keys") CHECK(port.received == 2 && port.sent == 0 && port.lastReceivedUnixMs > 0);
        if (port.id == "midi:port:1:usb-synth") CHECK(port.sent == 1 && port.received == 0);
    }

    // Polling for active endpoints updates the published inventory without resetting route statistics.
    state.endpoints.front().activeClients = 2;
    patchbay.Refresh(false);
    const auto observed = patchbay.Snapshot();
    CHECK(observed.routes.size() == snapshot.routes.size());
    for (std::size_t index = 0; index < observed.routes.size(); ++index) {
        CHECK(observed.routes[index].forwarded == snapshot.routes[index].forwarded);
        CHECK(observed.routes[index].filtered == snapshot.routes[index].filtered);
    }

    // Persisted file reloads into an equivalent configuration.
    std::ifstream input(store);
    std::string text((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    MidiPatchbayConfiguration reloaded;
    CHECK(midi_patchbay_json::Decode(text, reloaded, error));
    CHECK(midi_patchbay_json::Encode(reloaded) == midi_patchbay_json::Encode(configuration));
    return true;
}

bool testReapplyKeepsConnectionsAndHotplugReopens() {
    FakeBackend::State state;
    state.endpoints = {endpoints()[0]};
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("hotplug.json"));
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto daw = cookieOf(state, "virtual:Timox DAW In");
    CHECK(daw && !cookieOf(state, "usb-keys"));

    const std::uint32_t note = 0x20903C64u;
    state.handler(daw, &note, 1, 0);
    // Same configuration: the virtual port is not recreated (apps keep it open)
    // and its traffic counters are kept.
    CHECK(patchbay.Apply(configuration).success);
    CHECK(cookieOf(state, "virtual:Timox DAW In") == daw);
    for (const auto& port : patchbay.Snapshot().ports)
        if (port.id == "midi:virtual:daw") CHECK(port.received == 1);

    // Keyboard plugged in later.
    state.endpoints.push_back(endpoints()[1]);
    patchbay.Refresh(false);
    CHECK(cookieOf(state, "usb-keys") != 0);
    // Synth unplugged: its connection is released.
    state.endpoints.erase(state.endpoints.begin());
    patchbay.Refresh();
    CHECK(cookieOf(state, "usb-synth") == 0);

    // Renaming recreates the virtual port; removing everything closes everything.
    configuration.virtualPorts[0].name = "Timox Live";
    CHECK(patchbay.Apply(configuration).success);
    CHECK(!cookieOf(state, "virtual:Timox DAW In") && cookieOf(state, "virtual:Timox Live In"));
    CHECK(patchbay.Apply(MidiPatchbayConfiguration{}).success);
    CHECK(state.open.empty());
    return true;
}

bool testMonitorReceivesClockWithoutRoute() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("monitor.json"));
    CHECK(patchbay.Start().success);
    const std::string id = "midi:port:2:usb-multi";
    patchbay.Refresh(false, std::set<std::string>{id});
    const auto cookie = cookieOf(state, "usb-multi");
    CHECK(cookie && state.open.size() == 1);
    const std::uint32_t tick = 0x11F80000u;
    state.handler(cookie, &tick, 1, 0);
    const auto scans = state.enumerations;
    patchbay.Refresh(false, std::set<std::string>{id});
    CHECK(state.enumerations == scans);
    const auto snapshot = patchbay.Snapshot();
    const auto port = std::find_if(snapshot.ports.begin(), snapshot.ports.end(),
        [&](const auto& entry) { return entry.id == id; });
    CHECK(port != snapshot.ports.end() && port->open && port->clockTicks == 1);
    CHECK(port->recentMessages.size() == 1 && port->recentMessages.front().words[0] == tick);
    CHECK(snapshot.routes.empty() && state.sent.empty());
    patchbay.Refresh(false, std::set<std::string>{});
    CHECK(state.open.empty());
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[{"id":"keys","source":"midi:port:1:usb-keys","destination":"midi:port:1:usb-synth"}]})", configuration, error));
    CHECK(patchbay.Apply(configuration, false).success);
    const std::uint32_t note = 0x20903C64u;
    state.handler(cookieOf(state, "usb-keys"), &note, 1, 0);
    const std::string destination = "midi:port:1:usb-synth";
    patchbay.Refresh(false, std::set<std::string>{id, "sent:" + destination});
    state.handler(cookieOf(state, "usb-keys"), &note, 1, 0);
    state.rejectSend = true;
    state.handler(cookieOf(state, "usb-keys"), &note, 1, 0);
    const auto monitored = patchbay.Snapshot();
    const auto out = std::find_if(monitored.ports.begin(), monitored.ports.end(),
        [&](const auto& entry) { return entry.id == destination; });
    CHECK(out != monitored.ports.end() && out->recentMessages.empty() && out->sent == 2);
    CHECK(out->recentSentMessages.size() == 1 && out->recentSentMessages.front().words[0] == note);
    const auto delta = patchbay.Snapshot({{"sent:" + destination, out->recentSentMessages.front().sequence}});
    for (const auto& entry : delta.ports) CHECK(entry.recentSentMessages.empty());
    CHECK(patchbay.Snapshot().routes.front().forwarded == 2);
    patchbay.Refresh(false, std::set<std::string>{});
    CHECK(patchbay.Snapshot().routes.front().forwarded == 2);
    CHECK(cookieOf(state, "usb-keys") && !cookieOf(state, "usb-multi"));
    return true;
}

bool testFailuresKeepPreviousConfiguration() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("failure.json"));
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));

    // Endpoint failure is not fatal: only its routes are inactive.
    state.failOpen.insert("usb-keys");
    CHECK(patchbay.Apply(configuration).success);
    auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.routes[0].active && !snapshot.routes[1].active);
    for (const auto& port : snapshot.ports)
        if (port.id == "midi:port:1:usb-keys") CHECK(port.error == "busy");

    // Virtual port failure rejects the whole change.
    auto changed = configuration;
    changed.virtualPorts.push_back({"live", "Timox Live"});
    state.failVirtual = true;
    CHECK(!patchbay.Apply(changed).success);
    snapshot = patchbay.Snapshot();
    CHECK(snapshot.configuration.virtualPorts.size() == 1);
    CHECK(!cookieOf(state, "virtual:Timox Live In") && cookieOf(state, "virtual:Timox DAW In"));
    return true;
}

bool testInAndOutAreSwitchedIndependently() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("directions.json"));
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto dawIn = cookieOf(state, "virtual:Timox DAW In");

    // Out turned off: only "Timox DAW Out" goes away; routes to the DAW go inactive.
    configuration.virtualPorts[0].output = false;
    CHECK(patchbay.Apply(configuration).success);
    CHECK(cookieOf(state, "virtual:Timox DAW In") == dawIn && !cookieOf(state, "virtual:Timox DAW Out"));
    auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.routes[0].active && !snapshot.routes[1].active);
    for (const auto& port : snapshot.ports)
        if (port.id == "midi:virtual:daw") CHECK(port.source && !port.destination && port.outputEndpointId.empty());
    const std::uint32_t note = 0x20903C64u;
    const auto keys = cookieOf(state, "usb-keys");
    state.handler(keys, &note, 1, 0);
    CHECK(state.sent.empty());

    // Out back on, In off: In goes away, Out is created again.
    configuration.virtualPorts[0].output = true;
    configuration.virtualPorts[0].input = false;
    CHECK(patchbay.Apply(configuration).success);
    CHECK(!cookieOf(state, "virtual:Timox DAW In") && cookieOf(state, "virtual:Timox DAW Out"));
    snapshot = patchbay.Snapshot();
    CHECK(!snapshot.routes[0].active && snapshot.routes[1].active);

    // Both off is rejected, and the direction flags round-trip through JSON.
    configuration.virtualPorts[0].output = false;
    CHECK(!patchbay.Apply(configuration).success);
    MidiPatchbayConfiguration decoded;
    CHECK(midi_patchbay_json::Decode(
        R"({"virtualPorts":[{"id":"daw","name":"Timox DAW","input":false}],"routes":[]})", decoded, error));
    CHECK(!decoded.virtualPorts[0].input && decoded.virtualPorts[0].output);
    CHECK(!midi_patchbay_json::Decode(
        R"({"virtualPorts":[{"id":"daw","name":"Timox DAW","input":"no"}],"routes":[]})", decoded, error));
    return true;
}

bool testValidation() {
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[],"extra":1})", configuration, error));
    // Groups are not a route option: each MIDI 1.0 port already is one group.
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[{"id":"r","source":"a","destination":"b","groups":[1]}]})",
        configuration, error));
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[{"id":"r","source":"a","destination":"b","channels":[17]}]})",
        configuration, error));
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[{"id":"r","source":"a","destination":"b","messages":["noise"]}]})",
        configuration, error));
    CHECK(midi_patchbay_json::Decode(
        R"({"virtualPorts":[],"routes":[{"id":"r","source":"midi:port:1:a","destination":"midi:port:1:b","messages":["notes","controlChange","stop","quarterFrame"]}]})",
        configuration, error));
    const auto filter = midi_ump::Notes | midi_ump::ControlChange | midi_ump::Stop | midi_ump::QuarterFrame;
    CHECK(configuration.routes[0].messages == filter);
    CHECK(midi_patchbay_json::Decode(midi_patchbay_json::Encode(configuration), configuration, error));
    CHECK(configuration.routes[0].messages == filter);
    CHECK(midi_patchbay_json::Decode(
        R"({"virtualPorts":[],"routes":[{"id":"r","source":"midi:virtual:missing","destination":"midi:port:1:x"}]})",
        configuration, error));
    CHECK(!MidiPatchbay::Validate(configuration, error));  // undefined virtual port
    for (const char* badPort : {"midi:port:0:x", "midi:port:17:x", "midi:port:01:x", "midi:port:1:", "midi:endpoint:x"}) {
        MidiPatchbayConfiguration bad;
        bad.virtualPorts.push_back({"daw", "Timox DAW"});
        MidiRoute route;
        route.id = "r"; route.sourcePortId = "midi:virtual:daw"; route.destinationPortId = badPort;
        bad.routes.push_back(route);
        CHECK(!MidiPatchbay::Validate(bad, error));
    }
    std::uint8_t group = 0;
    std::string endpointId;
    CHECK(MidiPatchbay::ParsePortId("midi:port:16:\\\\?\\swd#midisrv#a:b", group, endpointId));
    CHECK(group == 15 && endpointId == "\\\\?\\swd#midisrv#a:b");
    CHECK(MidiPatchbay::PortId(15, endpointId) == "midi:port:16:\\\\?\\swd#midisrv#a:b");
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[{"id":"abcdefghijklmnopqrstuvwxy","name":"x"}],"routes":[]})",
        configuration, error));
    CHECK(!MidiPatchbay::Validate(configuration, error));  // 25 characters: loopback unique id too long
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[{"id":"Bad Id","name":"x"}],"routes":[]})", configuration, error));
    CHECK(!MidiPatchbay::Validate(configuration, error));
    CHECK(midi_patchbay_json::Decode(
        R"({"virtualPorts":[{"id":"a","name":"Same"},{"id":"b","name":"Same"}],"routes":[]})", configuration, error));
    CHECK(!MidiPatchbay::Validate(configuration, error));

    MidiPatchbay unavailable(nullptr, {}, "Windows MIDI Services is not installed");
    CHECK(!unavailable.Start().success);
    const auto snapshot = unavailable.Snapshot();
    CHECK(!snapshot.available && snapshot.error == "Windows MIDI Services is not installed");
    return true;
}
}

std::int64_t gSteadyNs = 1'000'000'000;
std::int64_t fakeSteadyNs() { return gSteadyNs; }
std::int64_t fakeUnixMs() { return 1'700'000'000'000 + gSteadyNs / 1'000'000; }

const MidiPortStatus* findPort(const MidiPatchbaySnapshot& snapshot, const std::string& id) {
    for (const auto& port : snapshot.ports) if (port.id == id) return &port;
    return nullptr;
}

bool testEndpointMetadataReachesSnapshot() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    state.endpoints[2].framework = "windows-midi-services";
    state.endpoints[2].manufacturer = "ALLEN&HEATH LTD.";
    state.endpoints[2].serialNumber = "53514F8F";
    state.endpoints[2].vendorId = "0x22F0";
    state.endpoints[2].productId = "0x002B";
    state.endpoints[2].nativeDataFormat = "MIDI 1.0 Byte Format";
    state.endpoints[2].supportsMultiClient = true;
    state.endpoints[2].activeClients = 5;
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("endpoint-metadata.json"));
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"multi-route","source":"midi:port:1:usb-multi","destination":"midi:port:2:usb-multi"}]})", configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto snapshot = patchbay.Snapshot();
    const auto port = findPort(snapshot, "midi:port:1:usb-multi");
    CHECK(port && port->framework == "windows-midi-services" && port->endpointTransport == "KS");
    CHECK(port->manufacturer == "ALLEN&HEATH LTD." && port->nativeDataFormat == "MIDI 1.0 Byte Format");
    CHECK(port->supportsMultiClient && port->activeClients == 5);
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration, false).success);
    MidiEndpointInfo loopbackInput;
    loopbackInput.endpointId = "Timox DAW In";
    loopbackInput.clients.push_back({123, "Renoise.exe", "Client WinMM"});
    state.endpoints.push_back(loopbackInput);
    MidiEndpointInfo loopbackOutput;
    loopbackOutput.endpointId = "Timox DAW Out";
    loopbackOutput.clients.push_back({456, "Traktor.exe", "Client WinMM"});
    state.endpoints.push_back(loopbackOutput);
    patchbay.Refresh(false);
    const auto updated = patchbay.Snapshot();
    const auto loopback = findPort(updated, "midi:virtual:daw");
    CHECK(loopback && loopback->clients.size() == 2);
    CHECK(loopback->clients[0].processName == "Renoise.exe" && loopback->clients[1].processName == "Traktor.exe");
    return true;
}

bool testClockIsToldApartFromActivity() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto keys = cookieOf(state, "usb-keys");
    const auto dawIn = cookieOf(state, "virtual:Timox DAW In");

    // The keyboard is a clock source at 120 BPM: 24 ticks per quarter note.
    const std::uint32_t tick = 0x10F80000u, start = 0x10FA0000u, sensing = 0x10FE0000u, note = 0x20903C64u;
    const std::int64_t interval = 60'000'000'000LL / (120 * 24);
    state.handler(keys, &start, 1, 0);
    for (int i = 0; i < 48; ++i) {
        gSteadyNs += interval;
        state.handler(keys, &tick, 1, 0);
    }
    state.handler(keys, &sensing, 1, 0);
    auto snapshot = patchbay.Snapshot();
    auto port = findPort(snapshot, "midi:port:1:usb-keys");
    CHECK(port && port->clockTicks == 48 && port->clockRunning && port->clockBpm == 120.0);
    CHECK(port->activity == 1 && port->transport == "start");  // ticks and sensing are not activity
    CHECK(port->activeSensing == 1 && port->received == 50 && !port->clockEchoSuspected);

    // The DAW gets that clock through the patchbay. If it sends clock back on
    // its own In (MIDI thru), it is flagged as a possible echo, not a source.
    auto daw = findPort(snapshot, "midi:virtual:daw");
    CHECK(daw && daw->sent == 50 && daw->clockTicks == 0);
    gSteadyNs += interval;
    state.handler(dawIn, &tick, 1, 0);
    gSteadyNs += interval;
    state.handler(dawIn, &tick, 1, 0);
    snapshot = patchbay.Snapshot();
    daw = findPort(snapshot, "midi:virtual:daw");
    CHECK(daw->clockRunning && daw->clockEchoSuspected && daw->activity == 0);

    // A note is activity; one second without ticks stops the clock.
    state.handler(dawIn, &note, 1, 0);
    gSteadyNs += 2'000'000'000;
    snapshot = patchbay.Snapshot();
    port = findPort(snapshot, "midi:port:1:usb-keys");
    daw = findPort(snapshot, "midi:virtual:daw");
    CHECK(!port->clockRunning && port->clockBpm == 0 && port->lastClockUnixMs > 0);
    CHECK(daw->activity == 1 && daw->lastActivityUnixMs > 0 && !daw->clockEchoSuspected);
    return true;
}

// A card running 100 ppm fast against the host clock, published like the
// ASIO callback does (256-frame buffers at 48 kHz).
struct SimulatedCard {
    AudioTimebase timebase;
    double nominal = 48000.0;
    double actual = 48000.0 * (1.0 + 100e-6);
    std::int64_t startNs = 0;
    std::uint64_t frames = 0;
    void Begin(std::int64_t now) { timebase.Begin(nominal, AudioTimebaseSource::Asio); startNs = now; frames = 0; }
    // Publishes every buffer that has started by host time `now`.
    void Advance(std::int64_t now) {
        for (;;) {
            const auto at = startNs + static_cast<std::int64_t>(static_cast<double>(frames) / actual * 1e9);
            if (at > now) return;
            timebase.Publish(frames, at);
            frames += 256;
        }
    }
    double TrueCardSeconds(std::int64_t hostNs) const { return static_cast<double>(hostNs - startNs) * 1e-9 * actual / nominal; }
};

bool testPassiveCapture() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("capture.json"));
    SimulatedCard card;
    gSteadyNs = 1000000000;
    bay.SetTimebaseForTesting(&card.timebase);
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(bay.Start().success);
    const std::string id = "midi:port:1:usb-keys";
    bay.Refresh(false, std::set<std::string>{id});
    const auto cookie = cookieOf(state, "usb-keys");
    const std::uint32_t note = 0x20903C64u;
    state.handler(cookie, &note, 1, 0);
    const auto initial = bay.Snapshot();
    const auto& first = findPort(initial, id)->recentMessages.front();
    CHECK(!first.frame && !first.fromService && first.eventNs == gSteadyNs);
    card.Begin(gSteadyNs);
    gSteadyNs += 100000000;
    card.Advance(gSteadyNs);
    const auto mapping = card.timebase.Update();
    CHECK(mapping.referenceRunning);
    const auto timestamp = gSteadyNs - 5000000;
    for (int i = 0; i < 1000; ++i) state.handler(cookie, &note, 1, timestamp + i);
    const auto burst = bay.Snapshot({{id, 1}});
    const auto& packets = findPort(burst, id)->recentMessages;
    CHECK(packets.size() == 1000 && packets.front().sequence == 2 && packets.back().sequence == 1001);
    CHECK(packets.front().fromService && packets.front().eventNs == timestamp);
    CHECK(packets.front().frame == std::round(mapping.CardSeconds(timestamp) * mapping.nominalRate));
    CHECK(packets.front().generation == mapping.generation && packets.back().eventNs == timestamp + 999);
    CHECK(findPort(bay.Snapshot(), id)->recentMessages.size() == 64);
    CHECK(findPort(bay.Snapshot({{id, 1001}}), id)->recentMessages.empty());
    for (int i = 0; i < 1200; ++i) state.handler(cookie, &note, 1, timestamp + 1000 + i);
    const auto overflow = bay.Snapshot({{id, 1001}});
    const auto& tail = findPort(overflow, id)->recentMessages;
    CHECK(tail.size() == 1024 && tail.front().sequence == 1178 && tail.back().sequence == 2201);
    CHECK(overflow.routes.empty() && state.sent.empty() && state.open.size() == 1);
    bay.Refresh(false, std::set<std::string>{});
    CHECK(state.open.empty());
    return true;
}

bool testStopCancelsPatternBoundary() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("boundary.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    bay.SetTimebaseForTesting(&card.timebase);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"cycle", "midi:clock:engine", "midi:port:1:usb-synth"});
    config.routes.front().restartTicks = 1;
    CHECK(bay.Apply(config).success);
    const auto pump = [&](int ms) {
        gSteadyNs += ms * 1'000'000;
        card.Advance(gSteadyNs);
        bay.PumpClock(gSteadyNs);
    };
    pump(0);
    CHECK(bay.SetEngineClock(300.0, "start").success);
    pump(0);
    CHECK(state.sent.size() == 2 && state.sent[1].second.front() == 0x10F80000);
    pump(5);
    CHECK(bay.SetEngineClock({}, "stop").success);
    pump(30);
    CHECK(state.sent.size() == 3 && state.sent.back().second.front() == 0x10FC0000);
    CHECK(bay.SetEngineClock(300.0, "start").success);
    pump(0);
    pump(10);
    CHECK(state.sent.size() == 8);
    CHECK(state.sent[5].second.front() == 0x10FC0000 && state.sent[6].second.front() == 0x10FA0000 &&
          state.sent[7].second.front() == 0x10F80000 && state.sentAt[6] == 0);
    return true;
}

bool testEngineClockFollowsTheSoundCard() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("engine-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"clock-to-synth","source":"midi:clock:engine","destination":"midi:port:1:usb-synth"},
        {"id":"keys-to-multi","source":"midi:port:1:usb-keys","destination":"midi:port:1:usb-multi"}]})", configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto synth = cookieOf(state, "usb-synth");

    // Let the timebase measure the card for 5 s, then start at 120 BPM.
    for (int ms = 0; ms < 5000; ++ms) { gSteadyNs += 1'000'000; card.Advance(gSteadyNs); if (ms % 2 == 0) patchbay.PumpClock(gSteadyNs); }
    CHECK(patchbay.SetEngineClock(120.0, "start").success);
    CHECK(state.sent.size() == 1 && state.sent[0].first == synth && state.sent[0].second[0] == 0x10FA0000u);
    std::vector<std::int64_t> ticks;
    for (int ms = 0; ms < 20000; ++ms) {
        gSteadyNs += 1'000'000;
        card.Advance(gSteadyNs);
        if (ms % 2 == 0) {
            const auto before = state.sent.size();
            patchbay.PumpClock(gSteadyNs);
            for (auto i = before; i < state.sent.size(); ++i) {
                CHECK(state.sent[i].second[0] == 0x10F80000u);
                // Scheduled ahead, within the 20 ms look-ahead.
                // Scheduled ahead within the 20 ms look-ahead, or sent now when already due.
                const auto at = state.sentAt[i] ? state.sentAt[i] : gSteadyNs;
                CHECK(at >= gSteadyNs - 1'000'000 && at <= gSteadyNs + 21'000'000);
                ticks.push_back(at);
            }
        }
    }
    // 20 s at 120 BPM = 960 ticks, on the card's clock, not Windows'.
    CHECK(ticks.size() >= 958 && ticks.size() <= 962);
    const double period = 60.0 / (120.0 * 24.0);
    double worst = 0;
    for (std::size_t i = 1; i < ticks.size(); ++i)
        worst = std::max(worst, std::fabs(card.TrueCardSeconds(ticks[i]) - card.TrueCardSeconds(ticks[i - 1]) - period));
    CHECK(worst < 20e-6);
    // Over the run the clock matches the card within a few ppm; on the Windows
    // clock it runs 100 ppm fast, exactly like the card.
    const double cardSpan = card.TrueCardSeconds(ticks.back()) - card.TrueCardSeconds(ticks.front());
    const double expected = period * static_cast<double>(ticks.size() - 1);
    CHECK(std::fabs(cardSpan / expected - 1.0) < 5e-6);
    const double hostSpan = static_cast<double>(ticks.back() - ticks.front()) * 1e-9;
    CHECK(std::fabs((expected / hostSpan - 1.0) * 1e6 - 100.0) < 5.0);

    // A delayed wake-up must skip expired deadlines, even when the oldest
    // pending pulse is less than 50 ms late. Preserve phase on the card grid.
    for (const int pauseMs : {58, 181}) {
        const auto before = state.sentAt.size();
        gSteadyNs += pauseMs * 1'000'000LL;
        card.Advance(gSteadyNs);
        patchbay.PumpClock(gSteadyNs);
        CHECK(state.sentAt.size() <= before + 1);
        for (auto i = before; i < state.sentAt.size(); ++i) {
            CHECK(state.sentAt[i] > gSteadyNs);
            const auto cycles = (card.TrueCardSeconds(state.sentAt[i]) -
                                 card.TrueCardSeconds(ticks.back())) / period;
            CHECK(std::abs(cycles - std::round(cycles)) < 0.002);
        }
    }

    // An incoming clock at exactly 120 BPM on the Windows clock is measured on
    // the card timebase: against a card running 100 ppm fast it is
    // 120 / 1.0001 = 119.988 BPM, the tempo the recorded audio will show.
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t keyTick = 0x10F80000u;
    for (int i = 0; i < 48; ++i) {
        gSteadyNs += 60'000'000'000LL / (120 * 24);
        card.Advance(gSteadyNs);
        patchbay.PumpClock(gSteadyNs);
        state.handler(keys, &keyTick, 1, 0);
    }
    const auto snapshot = patchbay.Snapshot();
    const auto keysPort = findPort(snapshot, "midi:port:1:usb-keys");
    CHECK(keysPort && std::fabs(keysPort->clockBpm - 119.99) < 0.006);
    CHECK(snapshot.referenceClock.running && std::fabs(snapshot.referenceClock.driftPpm - 100.0) < 5.0);
    CHECK(snapshot.engineClock.running && snapshot.engineClock.bpm == 120.0 && snapshot.engineClock.ticks >= ticks.size());
    const auto clockPort = findPort(snapshot, "midi:clock:engine");
    CHECK(clockPort && clockPort->clockRunning && clockPort->clockBpm == 120.0 && clockPort->transport == "start");

    CHECK(patchbay.SetEngineClock(std::nullopt, "stop").success);
    CHECK(state.sent.back().second[0] == 0x10FC0000u);
    const auto stopped = state.sent.size();
    gSteadyNs += 100'000'000;
    patchbay.PumpClock(gSteadyNs);
    CHECK(state.sent.size() == stopped);
    CHECK(!patchbay.SetEngineClock(400.0, "").success);
    CHECK(!patchbay.SetEngineClock(std::nullopt, "rewind").success);
    // A clock cannot be sent to the engine clock.
    configuration.routes[0].sourcePortId = "midi:port:1:usb-keys";
    configuration.routes[0].destinationPortId = "midi:clock:engine";
    CHECK(!MidiPatchbay::Validate(configuration, error));
    return true;
}

bool testClockProbe() {
    gSteadyNs = 1'000'000'000;
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("trace.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"path", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    CHECK(bay.Apply(config).success);
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t tick = 0x10F80000u, note = 0x20903264u;
    state.handler(keys, &tick, 1, 0);
    CHECK(!bay.Snapshot().clockTrace);
    const auto start = *bay.Snapshot({}, 0).clockTrace;
    CHECK(start.samples.empty());
    state.handler(keys, &note, 1, 0);
    state.handler(keys, &tick, 1, gSteadyNs + 500'000);
    const auto trace = *bay.Snapshot({}, start.cursor).clockTrace;
    CHECK(trace.samples.size() == 2 && trace.cursor == 2);
    const auto& input = trace.samples[0];
    const auto& output = trace.samples[1];
    CHECK(input.source == input.destination && output.source == input.source);
    CHECK(trace.ports[output.destination] == config.routes.front().destinationPortId);
    CHECK(output.accepted && output.scheduled && output.eventNs == state.sentAt.back());
    CHECK(output.originNs == input.eventNs);
    CHECK(output.eventNs - output.observedNs == 500'000);
    CHECK(bay.Snapshot({}, trace.cursor).clockTrace->samples.empty());
    for (int i = 0; i < 300; ++i) state.handler(keys, &tick, 1, 0);
    const auto overflow = *bay.Snapshot({}, trace.cursor).clockTrace;
    CHECK(overflow.cursor == 602 && overflow.samples.size() == 512);
    CHECK(state.sent.size() == 303);
    gSteadyNs += 3'000'000'000;
    state.handler(keys, &tick, 1, 0);
    const auto expired = *bay.Snapshot({}, overflow.cursor).clockTrace;
    CHECK(expired.samples.empty() && expired.session != start.session);
    CHECK(state.sent.size() == 304);
    config.routes.push_back({"second", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    CHECK(bay.Apply(config).success);
    const auto baseline = *bay.Snapshot({}, 0).clockTrace;
    bool first = true;
    state.afterSend = [&] {
        if (first) gSteadyNs += 10'000'000;
        first = false;
    };
    state.handler(cookieOf(state, "usb-keys"), &tick, 1, 0);
    const auto parallel = *bay.Snapshot({}, baseline.cursor).clockTrace;
    state.afterSend = {};
    CHECK(parallel.samples.size() == 3);
    CHECK(parallel.samples[1].sendDurationNs == 10'000'000);
    CHECK(parallel.samples[2].sendDurationNs == 0);
    CHECK(parallel.samples[2].observedNs - parallel.samples[1].observedNs == 10'000'000);
    CHECK(parallel.samples[1].routeIndex != parallel.samples[2].routeIndex);
    return true;
}

bool testNamedMidiGroups() {
    const auto path = tempStore("midi-groups.json");
    std::filesystem::create_directories(path.parent_path());
    CHECK(timoxMidiGroups(path).size() == 1);
    std::ofstream(path) << R"([null,"A very long MIDI port name"])";
    const auto sparse = timoxMidiGroups(path);
    CHECK(sparse.size() == 2 && sparse[1].group == 2 && sparse[1].name == "TimoxVasio A very long MIDI port name");
    std::ofstream(path) << R"(["Renoise","Mixxx"])";
    const auto groups = timoxMidiGroups(path);
    CHECK(groups.size() == 3 && groups[0].name == "TimoxVasio" &&
        groups[2].name == "TimoxVasio Mixxx" && groups[2].group == 2);
    FakeBackend::State state;
    state.endpoints = endpoints();
    state.endpoints.push_back({"timox-bridge", "TimoxVasio", "Virtual", groups});
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("group-route.json"));
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"renoise", "midi:port:2:timox-bridge", "midi:port:1:usb-synth"});
    config.routes.push_back({"mixxx", "midi:port:3:timox-bridge", "midi:port:1:usb-multi"});
    config.engineClockMode = "mixxx";
    config.engineClockSource = "midi:port:3:timox-bridge";
    CHECK(bay.Apply(config).success);
    const auto cookie = cookieOf(state, "timox-bridge");
    const std::uint32_t beat = 0x229F3264u, tick = 0x11F80000u;
    state.handler(cookie, &beat, 1, 0);
    state.handler(cookie, &tick, 1, 0);
    const auto snapshot = bay.Snapshot();
    const auto app = findPort(snapshot, "midi:port:2:timox-bridge");
    const auto dj = findPort(snapshot, "midi:port:3:timox-bridge");
    CHECK(app && app->clockTicks == 1 && app->lastLightBeatUnixMs == 0);
    CHECK(dj && dj->clockTicks == 0 && dj->lastLightBeatUnixMs > 0);
    CHECK(state.sent.size() == 2 && state.sent.back().first == cookieOf(state, "usb-synth"));
    return true;
}

bool testMixxxClock(const std::string& mode, bool changeSource = false, bool pattern = false) {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("mixxx-clock.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    bay.SetTimebaseForTesting(&card.timebase);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"clock", "midi:clock:engine", "midi:port:1:usb-synth"});
    if (pattern) config.routes.front().restartTicks = 1;
    CHECK(bay.Apply(config).success);
    CHECK(bay.SetEngineClock({}, "", mode + ":midi:port:1:usb-keys").success);
    CHECK(!bay.SetEngineClock(125., "").success);
    const auto keys = cookieOf(state, "usb-keys");
    const auto pump = [&](std::int64_t ns) {
        gSteadyNs = ns;
        card.Advance(ns);
        bay.PumpClock(ns);
    };
    const std::uint32_t beat = 0x209F3264u, release = 0x209F3200u, tempo = 0x209F344Fu;
    const auto first = gSteadyNs;
    pump(first);
    state.handler(keys, &beat, 1, first);
    pump(first + 1'000'000);
    state.handler(keys, &release, 1, first + 100'000'000);
    state.handler(keys, &tempo, 1, first + 100'000'000);
    pump(first + 100'000'000);
    CHECK(state.sent.empty());
    const auto interval = 462'250'000LL;
    const auto second = first + interval;
    state.handler(keys, &beat, 1, second);
    pump(second + 2'000'000);
    auto snapshot = bay.Snapshot();
    CHECK(snapshot.engineClock.locked && snapshot.engineClock.running && snapshot.engineClock.mode == mode);
    CHECK(std::abs(snapshot.engineClock.bpm - 60e9 / interval) < 0.001);
    CHECK(snapshot.engineClock.linkPeers == 0);
    for (int i = 3; i <= 460; ++i) {
        if (i == 100) CHECK(bay.Apply(snapshot.configuration).success);
        pump(second + i * 1'000'000LL);
    }
    if (pattern) {
        CHECK(state.sent.size() == 2 + 23 * 3);
        for (std::size_t tick = 0; tick < 24; ++tick) {
            const auto start = tick * 3;
            if (tick) CHECK(state.sent[start - 1].second.front() == 0x10FC0000);
            CHECK(state.sent[start].second.front() == 0x10FA0000 && state.sentAt[start] == 0);
            CHECK(state.sent[start + 1].second.front() == 0x10F80000);
        }
        return true;
    }
    CHECK(state.sent.size() == 25 && snapshot.engineClock.transport == "start");
    CHECK(state.sent[0].second[0] == 0x10FA0000u && state.sentAt[0] == 0);
    CHECK(state.sentAt[1] == second + 3'000'000);
    for (int i = 0; i < 24; ++i) {
        CHECK(state.sent[i + 1].second[0] == 0x10F80000u);
        if (i) CHECK(std::abs(state.sentAt[i + 1] - (second + i * interval / 24)) < 12'000);
    }
    if (changeSource) {
        CHECK(bay.SetEngineClock({}, "", mode + ":midi:port:1:usb-keys").success);
        CHECK(state.sent.size() == 25 && bay.Snapshot().engineClock.running);
        CHECK(bay.SetEngineClock({}, "", "").success);
        CHECK(state.sent.size() == 26 && state.sent.back().second.front() == 0x10FC0000);
        CHECK(!bay.Snapshot().engineClock.running);
        return true;
    }
    const auto third = second + interval;
    CHECK(bay.SetEngineClock({}, "start").success);
    CHECK(state.sent.size() == 25);
    state.handler(keys, &beat, 1, third);
    pump(third);
    CHECK(state.sent.size() >= 28 && state.sent[25].second[0] == 0x10FC0000u);
    CHECK(state.sent[26].second[0] == 0x10FA0000u && state.sent[27].second[0] == 0x10F80000u);
    const auto before = state.sent.size();
    pump(third + 250'000'000);
    CHECK(state.sent.size() <= before + 2);
    for (auto i = before; i < state.sent.size(); ++i) CHECK(state.sentAt[i] >= gSteadyNs);
    const auto stalled = state.sent.size() + 1;
    pump(third + 2 * interval);
    CHECK(!bay.Snapshot().engineClock.running && state.sent.size() == stalled);
    CHECK(state.sent.back().second[0] == 0x10FC0000u && bay.Snapshot().engineClock.transport == "stop");
    card.timebase.End();
    state.handler(keys, &beat, 1, gSteadyNs);
    bay.PumpClock(gSteadyNs);
    gSteadyNs += interval;
    state.handler(keys, &beat, 1, gSteadyNs);
    bay.PumpClock(gSteadyNs);
    CHECK(state.sent.size() == stalled && bay.Snapshot().engineClock.waitingForReferenceClock);
    card.Begin(gSteadyNs);
    pump(gSteadyNs + 5'000'000);
    CHECK(state.sent.size() == stalled);
    const auto restart = gSteadyNs + interval;
    state.handler(keys, &beat, 1, restart);
    pump(restart);
    CHECK(state.sent.size() > stalled && state.sent[stalled].second[0] == 0x10FA0000u);
    card.timebase.End();
    bay.PumpClock(gSteadyNs);
    CHECK(state.sent.back().second[0] == 0x10FC0000u);
    const auto stopped = state.sent.size();
    bay.PumpClock(gSteadyNs);
    CHECK(state.sent.size() == stopped);
    CHECK(!bay.SetEngineClock({}, "start").success);
    CHECK(bay.SetEngineClock({}, "", "").success);
    CHECK(!bay.Snapshot().engineClock.running);
    return true;
}

bool testEngineClockCanFollowExternalMidiClock() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("external-engine-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    configuration.engineClockMode = "midi-clock";
    configuration.engineClockSource = "midi:port:1:usb-multi";
    configuration.routes.push_back({"clock-to-synth", "midi:clock:engine", "midi:port:1:usb-synth"});
    configuration.routes.push_back({"outbound", "midi:port:1:usb-keys", "midi:port:1:usb-multi"});
    CHECK(patchbay.Apply(configuration).success);
    const auto keys = cookieOf(state, "usb-multi");
    const std::uint32_t start = 0x10FA0000u, tick = 0x10F80000u;
    const auto outbound = cookieOf(state, "usb-keys");
    state.handler(outbound, &tick, 1, 0);
    CHECK(state.sent.size() == 1);
    state.sent.clear();
    state.handler(keys, &tick, 1, 0);
    state.handler(keys, &start, 1, 0);
    patchbay.PumpClock(gSteadyNs);
    CHECK(state.sent.size() == 1 && state.sent.front().second[0] == start);
    for (int i = 0; i < 36; ++i) {
        gSteadyNs += 20'833'333;
        card.Advance(gSteadyNs);
        state.handler(outbound, &tick, 1, 0);
        state.handler(keys, &tick, 1, 0);
    }
    patchbay.PumpClock(gSteadyNs);
    const auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.engineClock.mode == "midi-clock" && snapshot.engineClock.source == "midi:port:1:usb-multi");
    CHECK(snapshot.engineClock.running && snapshot.engineClock.locked);
    CHECK(snapshot.engineClock.bpm > 119.0 && snapshot.engineClock.bpm < 121.0);
    const std::uint32_t stop = 0x10FC0000u, position = 0x10F20501u, resume = 0x10FB0000u;
    gSteadyNs += 2'000'000'000;
    card.Advance(gSteadyNs);
    const auto beforeLoss = state.sent.size();
    patchbay.PumpClock(gSteadyNs);
    const auto lost = patchbay.Snapshot().engineClock;
    CHECK(!lost.locked && lost.transport == "start" && state.sent.size() == beforeLoss);
    state.handler(outbound, &tick, 1, 0);
    state.handler(keys, &tick, 1, 0);
    patchbay.PumpClock(gSteadyNs);
    CHECK(patchbay.Snapshot().engineClock.running);
    const auto sent = state.sent.size();
    for (const auto word : {stop, position, resume}) state.handler(keys, &word, 1, 0);
    patchbay.PumpClock(gSteadyNs);
    CHECK(state.sent.size() == sent + 3);
    CHECK(state.sent[sent].second[0] == stop && state.sent[sent+1].second[0] == position &&
          state.sent[sent+2].second[0] == resume);
    return true;
}

// The generator must stay on the source's ticks, not only on its tempo.
struct FollowedClock {
    SimulatedCard card;
    FakeBackend::State state;
    std::unique_ptr<MidiPatchbay> patchbay;
    std::uint64_t source = 0;
    std::vector<double> in, out;   // seconds
    std::size_t seen = 0;
    double next = 0;

    explicit FollowedClock(double ratio) {
        gSteadyNs = 1'000'000'000;
        card.Begin(gSteadyNs);
        state.endpoints = endpoints();
        patchbay = std::make_unique<MidiPatchbay>(std::make_unique<FakeBackend>(state), tempStore("followed.json"));
        patchbay->SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
        patchbay->SetTimebaseForTesting(&card.timebase);
        patchbay->Start();
        while (gSteadyNs < 4'000'000'000) Pump(gSteadyNs + 2'000'000);
        MidiPatchbayConfiguration configuration;
        configuration.engineClockMode = "midi-clock";
        configuration.engineClockSource = "midi:port:1:usb-keys";
        configuration.engineClockRatio = ratio;
        configuration.routes.push_back({"clock", "midi:clock:engine", "midi:port:1:usb-synth"});
        patchbay->Apply(configuration);
        source = cookieOf(state, "usb-keys");
        next = static_cast<double>(gSteadyNs) * 1e-9;
    }
    void Collect() {
        for (; seen < state.sent.size(); ++seen)
            if (state.sent[seen].second[0] == 0x10F80000u)
                out.push_back(static_cast<double>(state.sentAt[seen] ? state.sentAt[seen] : gSteadyNs) * 1e-9);
    }
    void Pump(std::int64_t at) {
        gSteadyNs = at;
        card.Advance(at);
        patchbay->PumpClock(at);
        Collect();
    }
    void Send(std::uint32_t word) { state.handler(source, &word, 1, 0); Collect(); }
    void Play(double bpm, int ticks, double jitterMs = 0, int lost = -1) {
        for (int i = 0; i < ticks; ++i) {
            const double jitter = jitterMs * (static_cast<double>((i * 7919) % 31) / 15.0 - 1.0) * 1e-3;
            const auto at = static_cast<std::int64_t>((next + jitter) * 1e9);
            while (gSteadyNs + 2'000'000 < at) Pump(gSteadyNs + 2'000'000);
            in.push_back(next);
            next += 60.0 / (24.0 * bpm);
            if (i == lost) continue;
            gSteadyNs = std::max(gSteadyNs, at);
            card.Advance(gSteadyNs);
            Send(0x10F80000u);
        }
    }
    double WorstError(std::size_t from, double ratio = 1) const {
        double worst = 0;
        for (auto i = from; i < in.size(); ++i) {
            if (std::fmod(static_cast<double>(i) * ratio, 1.0) != 0) continue;
            const auto o = static_cast<std::size_t>(static_cast<double>(i) * ratio);
            if (o < out.size()) worst = std::max(worst, std::fabs(out[o] - in[i]));
            else if (i + 4 < in.size()) return 1;
        }
        return worst;
    }
};

bool testExternalClockKeepsThePhase() {
    constexpr std::uint32_t start = 0x10FA0000u, resume = 0x10FB0000u, stop = 0x10FC0000u;
    for (const auto& [before, after] : {std::pair{120.0, 128.0}, {128.0, 120.0}, {87.0, 174.0}, {174.0, 87.0}}) {
        FollowedClock clock(1);
        clock.Send(start);
        clock.Play(before, 200);
        clock.Play(after, 300);
        CHECK(clock.WorstError(260) < 0.1e-3);
        CHECK(clock.out.size() >= clock.in.size() - 1 && clock.out.size() <= clock.in.size() + 1);
    }
    {   // saved tempo 120, source 174, jitter, one lost tick
        FollowedClock clock(1);
        clock.Send(start);
        clock.Play(174, 2000, 1.5, 700);
        CHECK(clock.WorstError(60) < 1.0e-3);
        double worst = 0;
        for (std::size_t i = 100; i + 1 < clock.out.size(); ++i)
            worst = std::max(worst, std::fabs(clock.out[i + 1] - clock.out[i] - 60.0 / (24 * 174)));
        CHECK(worst < 0.5e-3);
    }
    for (const double ratio : {0.5, 2.0}) {
        FollowedClock clock(ratio);
        clock.Send(start);
        clock.Play(120, 400);
        CHECK(clock.WorstError(40, ratio) < 0.1e-3);
        const auto expected = static_cast<double>(clock.in.size()) * ratio;
        CHECK(std::fabs(static_cast<double>(clock.out.size()) - expected) <= 2);
        const auto status = clock.patchbay->Snapshot().engineClock;
        CHECK(status.ratio == ratio && std::fabs(status.bpm - 120 * ratio) < 0.1);
    }
    {   // Half tempo from an odd position (3 -> 2): wait for source position 4.
        FollowedClock clock(0.5);
        clock.Send(0x10F20300u);
        CHECK(clock.state.sent.back().second[0] == 0x10F20200u);
        clock.Send(resume);
        clock.Play(120, 100);
        CHECK(std::fabs(clock.out[0] - clock.in[6]) < 2.1e-3);
        CHECK(std::fabs(clock.out[20] - clock.in[46]) < 0.1e-3);
    }
    {   // Pausing after an odd number of ticks keeps the even ones.
        FollowedClock clock(0.5);
        clock.Send(start);
        clock.Play(120, 25);
        clock.Send(stop);
        clock.Send(resume);
        clock.out.clear();
        clock.in.clear();
        clock.Play(120, 60);
        CHECK(std::fabs(clock.out[0] - clock.in[1]) < 2.1e-3);
    }
    {   // The ratio is saved, and only applies to an external MIDI Clock.
        FollowedClock clock(1);
        CHECK(clock.patchbay->SetEngineClock({}, "", {}, 2.0).success);
        const auto saved = clock.patchbay->Snapshot().configuration;
        MidiPatchbayConfiguration decoded;
        std::string error;
        CHECK(midi_patchbay_json::Decode(midi_patchbay_json::Encode(saved), decoded, error) && decoded.engineClockRatio == 2.0);
        CHECK(!clock.patchbay->SetEngineClock({}, "", {}, 3.0).success);
        CHECK(clock.patchbay->SetEngineClock({}, "", "").success);
        CHECK(clock.patchbay->Snapshot().engineClock.ratio == 1.0);
        CHECK(!clock.patchbay->SetEngineClock({}, "", {}, 2.0).success);
    }
    return true;
}

// A simulated shared session: one position, moved by tempo or phase changes.
struct LinkBench {
    struct Sent { int status; std::int64_t at; bool rejoin = false; };
    MidiLinkTransport transport;
    std::int64_t now = 1'000'000, origin = 1'000'000, playingSince = 0;
    double originBeat = 1.5, bpm = 120;
    bool playing = false;
    std::vector<Sent> sent;

    double beatAt(std::int64_t at) const { return originBeat + (at - origin) * bpm / 60e6; }
    std::int64_t timeAt(double beat) const { return origin + std::llround((beat - originBeat) * 60e6 / bpm); }
    void move(double beats) { originBeat = beatAt(now) + beats; origin = now; }
    void pump() {
        transport.Pump(now, now + 20'000, playing, playingSince,
            [&](std::int64_t at) { return beatAt(at); }, [&](double beat) { return timeAt(beat); }, [] { return false; },
            [&](std::uint8_t status, std::int64_t at, bool rejoin) { sent.push_back({status, at ? at : now, rejoin}); });
    }
    void run(std::int64_t us) { for (const auto end = now + us; now < end; now += 2'000) pump(); }
    void play(bool value) { playing = value; playingSince = now; }
    int count(int status) const {
        return static_cast<int>(std::count_if(sent.begin(), sent.end(), [&](const Sent& s) { return s.status == status; }));
    }
    // Beat within the bar of the first F8 after the last Start.
    double startBeat() const {
        for (std::size_t i = sent.size(); i-- > 0;)
            if (sent[i].status == 0xFA && i + 1 < sent.size() && sent[i + 1].status == 0xF8)
                return std::abs(std::remainder(beatAt(sent[i + 1].at), 4.0));
        return 99;
    }
    bool ordered() const {
        return std::is_sorted(sent.begin(), sent.end(), [](const Sent& a, const Sent& b) { return a.at < b.at; });
    }
};

bool testLinkTransportStartsOnTheBar() {
    LinkBench s;
    s.run(3'000'000);  // ticks run without transport until someone plays
    CHECK(s.count(0xF8) >= 143 && s.count(0xFA) == 0 && s.count(0xFC) == 0);
    s.play(true);
    s.pump();
    CHECK(s.transport.pending() && !s.transport.started());
    s.run(2'100'000);
    CHECK(s.count(0xFA) == 1 && s.startBeat() < 0.001 && s.transport.started() && !s.transport.pending());
    s.play(false);
    s.run(100'000);
    CHECK(s.count(0xFC) == 1 && !s.transport.started() && s.ordered());

    // A Stop just after Start was queued must not overtake it.
    s.play(true);
    while (!s.transport.started()) s.run(2'000);
    s.play(false);
    s.run(10'000);
    CHECK(s.count(0xFA) == 2 && s.count(0xFC) == 2 && s.ordered());

    // A queued downbeat is no longer available to a new start request.
    LinkBench queued;
    queued.now = queued.timeAt(4) - 10'000;
    queued.pump();
    CHECK(queued.transport.queuedThroughUs() == queued.timeAt(4));

    // While playing stays true a faster peer moves the requested launch earlier.
    LinkBench faster;
    faster.playing = true;
    faster.playingSince = faster.timeAt(4);
    faster.run(500'000);
    faster.move(0);
    faster.bpm = 160;
    faster.playingSince = faster.timeAt(4);
    faster.run(faster.playingSince - faster.now + 10'000);
    CHECK(faster.count(0xFA) == 1 && faster.startBeat() < .001);

    // A start planned in the future waits for it.
    s.playing = true;
    s.playingSince = s.now + 3'000'000;
    s.run(2'900'000);
    CHECK(s.count(0xFA) == 2);
    s.run(2'200'000);
    CHECK(s.count(0xFA) == 3 && s.startBeat() < 0.001);
    return true;
}

bool testLinkTransportAtExtremeTempos() {
    for (const double bpm : {20.0, 760.0, 999.0}) {
        LinkBench s;
        s.bpm = bpm;
        s.transport.Request(true);
        s.run(20'000'000);
        CHECK(std::abs(s.count(0xF8) - bpm * 8) <= 10 && s.count(0xFA) == 1 && s.count(0xFC) == 0 && s.ordered());
        // Slowing down leaves the queue further ahead than the new tempo needs.
        s.move(0); s.bpm = 100; s.run(3'000'000);
        CHECK(s.count(0xFA) == 1 && s.ordered());
    }
    return true;
}

bool testLinkTransportRejoinsWithAudio() {
    LinkBench s;
    const auto rejoins = [&] { return std::count_if(s.sent.begin(), s.sent.end(), [](const LinkBench::Sent& e) { return e.rejoin; }); };
    s.transport.SetReference(7);  // nothing to rejoin before Start
    s.run(500'000);
    s.transport.SetReference(std::nullopt);
    s.transport.Request(true);
    s.run(3'000'000);
    CHECK(s.count(0xFA) == 1 && rejoins() == 0);
    s.transport.SetReference(8);
    s.run(3'000'000);
    s.transport.SetReference(8);
    s.run(3'000'000);
    // One Stop and one Start on the bar, for synchronized outputs only.
    CHECK(rejoins() == 2 && s.count(0xFA) == 2 && s.count(0xFC) == 1 && s.startBeat() < 0.001 && s.ordered());
    s.transport.SetReference(9);
    s.transport.Request(false);  // stopped before the bar: nobody rejoins
    s.run(3'000'000);
    CHECK(rejoins() == 2 && s.count(0xFA) == 2 && s.count(0xFC) == 2);
    return true;
}

bool testLinkTransportKeepsTheBar() {
    LinkBench s;
    s.transport.Request(true);  // for participants that do not share Start and Stop
    s.run(2'100'000);
    CHECK(s.count(0xFA) == 1 && s.startBeat() < 0.001);
    s.transport.Request(true);
    s.run(2'100'000);
    CHECK(s.count(0xFA) == 2 && s.count(0xFC) == 1 && s.startBeat() < 0.001);

    // Tempo changes, renumbered bars and short stalls lose no tick.
    s.sent.clear();
    const auto beats = s.beatAt(s.now);
    s.move(0); s.bpm = 174; s.run(1'000'000);
    s.move(0); s.bpm = 87; s.run(1'000'000);
    const auto passed = s.beatAt(s.now) - beats;
    s.move(400); s.run(500'000);
    s.now += 45'000; s.run(500'000);
    CHECK(s.count(0xFA) == 0);
    const auto expected = (passed + s.beatAt(s.now) - s.beatAt(s.origin)) * 24;
    CHECK(std::abs(s.count(0xF8) - expected) <= 2);

    // A phase jump or a long stall leaves the bar: restart on the next one.
    s.move(1.3); s.run(3'000'000);
    CHECK(s.count(0xFC) == 1 && s.count(0xFA) == 1 && s.startBeat() < 0.001);
    s.now += 900'000; s.run(3'000'000);
    CHECK(s.count(0xFC) == 2 && s.count(0xFA) == 2 && s.startBeat() < 0.001);

    // Losing every participant stops the devices, and they return on a bar.
    const auto emit = [&](std::uint8_t status, std::int64_t at, bool) { s.sent.push_back({status, at ? at : s.now}); };
    s.transport.Suspend(s.now, emit);
    s.transport.Suspend(s.now, emit);
    CHECK(s.count(0xFC) == 3 && !s.transport.started());
    s.now += 700'000; s.run(3'000'000);
    CHECK(s.count(0xFA) == 3 && s.startBeat() < 0.001);
    s.transport.Request(false);
    s.run(100'000);
    CHECK(s.count(0xFC) == 4);
    s.transport.Suspend(s.now, emit);
    s.run(3'000'000);
    CHECK(s.count(0xFA) == 3);
    return true;
}

#ifdef TIMOX_TEST_MIDI_LINK
// Opt in on an isolated network. This test advertises two real participants
// and changes the shared tempo. Only the activity listener reads the monitor.
bool testLinkObservers() {
    using namespace std::chrono_literals;
    std::mutex mutex;
    std::condition_variable changed;
    MidiLinkClockStatus observed;
    FakeBackend::State state;
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("link-observers.json"));
    bay.SetActivityListener([&] {
        const auto snapshot = bay.Snapshot();
        std::lock_guard<std::mutex> lock(mutex);
        observed = snapshot.linkClock.value();
        changed.notify_one();
    });
    const auto waitFor = [&](auto condition) {
        std::unique_lock<std::mutex> lock(mutex);
        return changed.wait_for(lock, 10s, condition);
    };
    CHECK(bay.Start().success);
    std::string reply;
    CHECK(bay.LinkRequest(R"({"standalone":true})", reply) == 200);
    LinkControl peer;
    CHECK(peer.request(R"({"standalone":true})", reply) == 200);
    CHECK(waitFor([&] { return observed.peers == 1; }));
    CHECK(peer.request(R"({"bpm":125})", reply) == 200);
    CHECK(waitFor([&] { return std::abs(observed.bpm - 125) < .01; }));
    CHECK(peer.request(R"({"standalone":false})", reply) == 200);
    CHECK(waitFor([&] { return observed.peers == 0; }));
    bay.Stop();
    return true;
}

MidiPatchbayConfiguration peerConfiguration() {
    MidiPatchbayConfiguration config;
    config.routes = {{"peer", "midi:clock:link-mixxx", "midi:port:1:usb-multi"}};
    config.routes.front().mixxxPeer = true;
    config.routes.front().channelMask = 0x8000;
    config.routes.front().messages = midi_ump::OrdinaryControlChange;
    return config;
}

// Isolated network only: the real peer publishes transport and tempo.
// The only MIDI input is the script protocol. Read the other SDK participant
// through the engine API, so looped-back MIDI cannot satisfy this test.
bool testMixxxPeerNetwork() {
    using namespace std::chrono_literals;
    FakeBackend::State state;
    state.endpoints = endpoints();
    std::atomic<int> returnedTempo{0}, returnedPlay{-1};
    int partial = 0;
    state.afterSend = [&] {
        const auto word = state.sent.back().second.front();
        const int cc = (word >> 8) & 127, value = word & 127;
        if (cc == 20) partial = value;
        if (cc == 21) partial = partial * 128 + value;
        if (cc == 22) returnedTempo.store(partial * 128 + value);
        if (cc == 25) returnedPlay.store(value);
    };
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("peer-network.json"));
    CHECK(bay.Start().success);
    CHECK(bay.Apply(peerConfiguration()).success);
    const auto port = cookieOf(state, "usb-multi");
    const auto input = [&](std::uint32_t word) { state.handler(port, &word, 1, 0); };
    std::string reply;
    CHECK(bay.LinkRequest(R"({"standalone":true})", reply) == 200);
    CHECK(nlohmann::json::parse(reply)["peers"] == 0);
    const auto waitFor = [&](auto condition, bool heartbeat = true) {
        for (int i = 0; i < 100; ++i) {
            if (heartbeat && i % 4 == 0) input(0x20BE1E09);
            std::this_thread::sleep_for(100ms);
            if (bay.LinkRequest("", reply) == 200 && condition(nlohmann::json::parse(reply))) return true;
        }
        return false;
    };
    CHECK(waitFor([&](const auto& s) { return s["peers"] == 1 && s["mixxxPeer"]["connected"] == true && returnedTempo.load() > 0; }));
    input(0x20BE1A00); input(0x20BE1B61); input(0x20BE1C54); input(0x20BE1D01);
    CHECK(waitFor([](const auto& s) { return s["bpm"] == 125 && s["playing"] == true; }));
    CHECK(bay.LinkRequest(R"({"bpm":128})", reply) == 200);
    CHECK(bay.LinkRequest(R"({"playing":false})", reply) == 200);
    CHECK(waitFor([&](const auto&) { return returnedTempo.load() == 12800 && returnedPlay.load() == 0; }));
    CHECK(waitFor([](const auto& s) { return s["phase"] >= .5 && s["phase"] < 1.; }));
    CHECK(bay.LinkRequest(R"({"startOnBar":true})", reply) == 200);
    CHECK(nlohmann::json::parse(reply).contains("startInMs"));
    // A peer changes tempo during count-in. Link's Controller::updateSessionTiming
    // maps the session start beat to a new host time on every participant.
    input(0x20BE1A00); input(0x20BE1B7D); input(0x20BE1C00); // 160 BPM
    CHECK(waitFor([](const auto& s) { return s["bpm"] == 160; }));
    const auto pending = nlohmann::json::parse(reply);
    CHECK(pending.contains("startInMs") && returnedPlay.load() == 0);
    const double beatAtLaunch = pending.at("phase").get<double>() +
        pending.at("startInMs").get<double>() * 160.0 / 60000.0;
    CHECK(std::abs(beatAtLaunch - MidiLinkTransport::kQuantum) < .001);
    CHECK(waitFor([&](const auto& s) { return s["playing"] == true || returnedPlay.load() == 1; }));
    CHECK(bay.LinkRequest("", reply) == 200 && nlohmann::json::parse(reply)["playing"] == true);
    CHECK(waitFor([&](const auto&) { return returnedPlay.load() == 1; }));
    CHECK(waitFor([](const auto& s) { return s["peers"] == 0 && s["mixxxPeer"]["deck"] == 0; }, false));
    bay.Stop();
    return true;
}

bool testMixxxPeer() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("peer.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(bay.Start().success);
    auto config = peerConfiguration();
    MidiPatchbayConfiguration decoded;
    std::string error, reply;
    CHECK(midi_patchbay_json::Decode(midi_patchbay_json::Encode(config), decoded, error));
    CHECK(decoded.routes.front().mixxxPeer);
    config.routes.front().destinationPortId = "midi:bridge:port";
    CHECK(bay.Apply(config).error.find("audio sync") != std::string::npos);
    config = decoded;
    config.routes.push_back({"loop", "midi:port:1:usb-multi", "midi:port:1:usb-synth"});
    CHECK(bay.Apply(config).error.find("route loop") != std::string::npos);
    config.routes.pop_back();
    config.routes.front().destinationPortId = "midi:port:1:usb-synth";
    CHECK(!bay.Apply(config).success);
    CHECK(bay.Apply(decoded).success);
    const auto port = cookieOf(state, "usb-multi");
    const auto input = [&](std::uint32_t word) { state.handler(port, &word, 1, 0); };
    const auto tick = [&] { gSteadyNs += 10'000'000; bay.PumpClock(gSteadyNs); };
    input(0x21BE1E09); // wrong group
    input(0x20BF1901); // reflected transport
    tick();
    CHECK(state.sent.empty());
    input(0x20BE1E09); // deck 1, Start Stop Sync
    bay.PumpClock(gSteadyNs + 9'999'999);
    CHECK(state.sent.empty());
    tick();
    CHECK(state.sent.size() == 6);
    input(0x20BE1A00); input(0x20BE1B61); input(0x20BE1C54); // 125.00
    input(0x20BE1D01);
    tick();
    CHECK(state.sent.size() == 12);
    const auto expected = mixxxLinkFrame(125, 0);
    for (int i = 0; i < 3; ++i) CHECK(state.sent[6+i].second[0] == expected[i]);
    CHECK(state.sent.back().second[0] == 0x20BF1901);
    for (int i = 6; i < 12; ++i) input(state.sent[i].second[0]);
    input(0x20BE1A00); input(0x20BE1C00); // partial command
    tick();
    CHECK(state.sent.size() == 18 && state.sent[13].second[0] == expected[1]);
    input(0x20BE1E09);
    input(0x20BE2800); input(0x20BE2961); input(0x20BE2A54); // target 125
    input(0x20BE2B00); input(0x20BE2C5E); input(0x20BE2D5D); // observed 121.25
    input(0x20BE2E06); // out of range
    tick();
    CHECK(bay.LinkRequest("", reply) == 200);
    const auto report = nlohmann::json::parse(reply)["mixxxPeer"]["report"];
    const auto monitor = bay.Snapshot().linkClock;
    CHECK(monitor && monitor->mixxxPeer && nlohmann::json(*monitor->mixxxPeer)["report"] == report);
    CHECK(report["target"] == 125 && report["measured"] == 121.25 && report["state"] == "range");
    CHECK(state.sent[19].second[0] == expected[1]); // report must not change Link
    auto sendPhase = [&](bool complete) {
        input(0x20BE1E09);
        input(0x20BE2800); input(0x20BE2961); input(0x20BE2A54);
        input(0x20BE2B00); input(0x20BE2C61); input(0x20BE2D54);
        input(0x20BE2E00);
        input(0x20BE2F48); // +1/16 beat at 125 BPM = 30 ms late
        if (complete) input(0x20BE3000);
        tick();
    };
    sendPhase(true);
    CHECK(bay.LinkRequest("", reply) == 200);
    CHECK(nlohmann::json::parse(reply)["mixxxPeer"]["report"]["phaseErrorMs"] == 30.0);
    sendPhase(false);
    CHECK(bay.LinkRequest("", reply) == 200);
    CHECK(!nlohmann::json::parse(reply)["mixxxPeer"]["report"].contains("phaseErrorMs"));
    gSteadyNs += 800'000'000;
    tick();
    CHECK(bay.LinkRequest("", reply) == 200);
    CHECK(!nlohmann::json::parse(reply)["mixxxPeer"].contains("report"));
    const auto sentBeforeStop = state.sent.size();
    input(0x20BE1E00);
    tick();
    CHECK(state.sent.size() == sentBeforeStop);
    input(0x20BE1E02);
    tick();
    CHECK(state.sent.back().second[0] == 0x20BF1902);
    gSteadyNs += 1'500'000'000;
    tick();
    CHECK(state.sent.size() == sentBeforeStop + 6);
    CHECK(bay.LinkRequest("", reply) == 200);
    CHECK(nlohmann::json::parse(reply)["mixxxPeer"]["deck"] == 0);
    return true;
}

bool testStandaloneLink() {
    // Use the real SDK timeline. Check the scheduled instant, not a UI timer or a sleep.
    {
        LinkControl control;
        std::string result;
        CHECK(control.request(R"({"standalone":true})", result, {}, false, "", false) == 200);
        CHECK(control.request(R"({"startOnBar":false})", result) == 409);
        CHECK(control.request(R"({"startOnBar":true})", result) == 200);
        const auto launch = nlohmann::json::parse(result);
        CHECK(launch.at("quantum")==MidiLinkTransport::kQuantum);
        CHECK(launch.at("clock")=="link-local-monotonic");
        const auto observed=std::stoll(launch.at("observedAtUs").get<std::string>());
        const auto downbeat=std::stoll(launch.at("nextQuantumAtUs").get<std::string>());
        CHECK(downbeat>observed);
        const auto captured=control.standalone->link.captureAppSessionState();
        CHECK(captured.timeAtBeat(launch.at("nextQuantumBeat").get<double>(),MidiLinkTransport::kQuantum).count()==downbeat);
        CHECK(captured.timeAtBeat(launch.at("quantumStartBeat").get<double>(),MidiLinkTransport::kQuantum).count()==
            std::stoll(launch.at("quantumStartAtUs").get<std::string>()));
        CHECK(std::abs(std::stoll(launch.at("transportAtUs").get<std::string>())-observed-
            launch.at("startInMs").get<double>()*1000)<1.0);
        CHECK(launch["playing"] == false && launch.at("startInMs").get<double>() > 0);
        const double beatsToStart = launch.at("startInMs").get<double>() * launch.at("bpm").get<double>() / 60000.0;
        CHECK(std::abs(launch.at("phase").get<double>() + beatsToStart - MidiLinkTransport::kQuantum) < .00001);
        CHECK(control.request(R"({"startOnBar":true})", result) == 409);
        CHECK(control.request(R"({"bpm":160})", result) == 409);
        CHECK(control.request(R"({"startOnBar":false})", result, {}, false, "", false, nullptr, INT64_MAX) == 409);
        CHECK(result.find("MIDI Start already queued") != std::string::npos);
        CHECK(control.request(R"({"startOnBar":false})", result) == 200);
        CHECK(!nlohmann::json::parse(result).contains("startInMs"));
    }
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("standalone.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    std::string reply;
    CHECK(bay.LinkRequest(R"({"playing":true})", reply) == 409);
    CHECK(bay.LinkRequest(R"({"standalone":true})", reply) == 200);
    CHECK(bay.LinkRequest(R"({"bpm":301})", reply) == 400);
    CHECK(bay.LinkRequest(R"({"bpm":125})", reply) == 200);
    CHECK(bay.LinkRequest(R"({"playing":true})", reply) == 200);
    auto snapshot = nlohmann::json::parse(reply);
    CHECK(snapshot["playing"] == true && snapshot["peers"] == 0);
    CHECK(snapshot["phase"] >= 0 && snapshot["phase"] < 4);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes = {{"direct", "midi:clock:link", "midi:port:1:usb-synth"}};
    CHECK(bay.Apply(config).success);
    CHECK(bay.LinkRequest("", reply) == 200);
    snapshot = nlohmann::json::parse(reply);
    CHECK(snapshot["routed"] == true && snapshot["bpm"] == 125);
    CHECK(bay.LinkRequest(R"({"playing":false})", reply) == 200);
    CHECK(nlohmann::json::parse(reply)["playing"] == false);
    CHECK(bay.LinkRequest(R"({"standalone":false})", reply) == 200);
    CHECK(nlohmann::json::parse(reply)["enabled"] == true);
    CHECK(bay.Apply(MidiPatchbayConfiguration{}).success);
    CHECK(bay.LinkRequest("", reply) == 200 && nlohmann::json::parse(reply)["enabled"] == false);
    return true;
}

bool testLinkMixxxAudioSync() {
    SimulatedCard card;
    card.actual = card.nominal;
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("link-mixxx-sync.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    bay.SetTimebaseForTesting(&card.timebase);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.engineClockMode = "link-lead";
    config.engineClockSource = "midi:port:1:usb-keys";
    config.bridge.enabled = true;
    config.bridge.ports = {{"synth", "Synth", "midi:port:1:usb-synth"}};
    config.routes = {{"direct", "midi:clock:link-mixxx", "midi:port:1:usb-synth"},
                     {"sync", "midi:clock:link-mixxx", "midi:bridge:synth"}};
    CHECK(bay.Apply(config).success);
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t start = 0x10FA0000, tick = 0x10F80000;
    state.handler(keys, &start, 1, 0);
    for (int i = 0; i < 24; ++i) {
        gSteadyNs += 20'000'000;
        state.handler(keys, &tick, 1, 0);
    }
    for (const double rate : {48000., 44100.}) {
        // Just over half a sample past the frame boundary, so rounding schedules ahead.
        card.nominal = card.actual = rate;
        card.Begin(gSteadyNs);
        gSteadyNs += 50'013'000;
        card.Advance(gSteadyNs);
        state.sentAt.clear();
        bay.PumpClock(gSteadyNs);
        const auto mapping = card.timebase.Current();
        const auto at = mapping.HostNs(std::round(mapping.CardSeconds(gSteadyNs) * rate) / rate);
        CHECK(at > gSteadyNs && bay.Snapshot().routes[1].active);
        CHECK(state.sentAt.size() == 10);
        CHECK(std::count(state.sentAt.begin(), state.sentAt.end(), 0) == 5);
        CHECK(std::count(state.sentAt.begin(), state.sentAt.end(), at) == 5);
        card.timebase.End();
        gSteadyNs += 50'000'000;
        state.sentAt.clear();
        bay.PumpClock(gSteadyNs);
        CHECK(!bay.Snapshot().routes[1].active);
        CHECK(state.sentAt.size() == 5 && std::count(state.sentAt.begin(), state.sentAt.end(), 0) == 5);
    }
    return true;
}

bool testLinkLead() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("link-lead.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(bay.Start().success);
    CHECK(bay.SetEngineClock({}, "", "link-lead:midi:port:1:usb-keys").success);
    CHECK(!bay.SetEngineClock(88, "").success);
    auto config = bay.Snapshot().configuration;
    config.routes.push_back({"loop", "midi:clock:link", config.engineClockSource});
    CHECK(!bay.Apply(config).success);
    config.routes.clear();
    config.routes.push_back({"to-mixxx", "midi:clock:link-mixxx", "midi:port:1:usb-synth"});
    CHECK(bay.Apply(config).success);
    const auto keys = cookieOf(state, "usb-keys");
    const auto send = [&](std::uint32_t word) {
        state.handler(keys, &word, 1, 0);
        bay.PumpClock(gSteadyNs);
    };
    const auto run = [&](double bpm) {
        const auto first = gSteadyNs + 50000000;
        for (int i = 0; i < 144; ++i) {
            gSteadyNs = first + std::llround(i * 2.5e9 / bpm) + (i * 1379 % 4001 - 2000) * 1000;
            if (i != 72) send(0x10F80000);
        }
    };
    run(120);
    CHECK(!bay.Snapshot().engineClock.locked && state.sent.empty());
    send(0x10FA0000);
    run(128);
    CHECK(bay.Snapshot().engineClock.locked);
    CHECK(std::abs(bay.Snapshot().linkClock->bpm - 128.) < .25);
    CHECK(state.sent.size() >= 5 && state.sent.size() % 5 == 0);
    for (std::size_t i = 0; i < state.sent.size(); ++i)
        CHECK((state.sent[i].second[0] & 0xFFFFFF00u) == 0x20BF1400u + ((i % 5) << 8));
    run(140);
    CHECK(std::abs(bay.Snapshot().linkClock->bpm - 140.) < .3);
    send(0x10FC0000);
    CHECK(!bay.Snapshot().engineClock.locked);
    send(0x10FA0000);
    run(120);
    CHECK(bay.Snapshot().engineClock.locked);
    gSteadyNs += 1100000000;
    bay.PumpClock(gSteadyNs);
    CHECK(!bay.Snapshot().engineClock.locked);
    return true;
}

bool testIntegratedLinkModes() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("link-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(patchbay.Start().success);
    CHECK(patchbay.SetEngineClock({}, "", "mixxx-link:midi:port:1:usb-keys").success);
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t bpm = 0x209F344Eu, beat = 0x209F3264u;
    state.handler(keys, &bpm, 1, 0);
    state.handler(keys, &beat, 1, 0);
    patchbay.PumpClock(gSteadyNs);
    auto clock = patchbay.Snapshot().engineClock;
    CHECK(clock.mode == "mixxx-link" && clock.source == "midi:port:1:usb-keys");
    CHECK(std::abs(clock.bpm - 128) < 0.01 && clock.ticks == 0);
    CHECK(patchbay.SetEngineClock({}, "", "link").success);
    CHECK(patchbay.Snapshot().engineClock.mode == "link");
    patchbay.PumpClock(gSteadyNs);
    CHECK(!patchbay.Snapshot().engineClock.running && state.sent.empty());
    CHECK(!patchbay.SetEngineClock({}, "stop").success);
    CHECK(patchbay.SetEngineClock({}, "", "").success);
    CHECK(patchbay.Snapshot().engineClock.mode == "manual");

    // The Link clock lives as long as one enabled route uses it, whatever drives the generator.
    CHECK(!patchbay.Snapshot().linkClock->enabled && !patchbay.SetLinkClock("start").success);
    MidiPatchbayConfiguration configuration;
    configuration.routes.push_back({"link", "midi:clock:link", "midi:port:1:usb-synth"});
    CHECK(patchbay.Apply(configuration).success);
    CHECK(patchbay.Snapshot().linkClock->enabled && patchbay.Snapshot().routes[0].active);
    CHECK(patchbay.SetEngineClock({}, "", "link").success && patchbay.SetEngineClock({}, "", "").success);
    patchbay.PumpClock(gSteadyNs);
    CHECK(patchbay.Snapshot().linkClock->enabled && !patchbay.Snapshot().linkClock->running);
    CHECK(!patchbay.SetLinkClock("start").success && !patchbay.SetLinkClock("continue").success);  // no participant
    configuration = patchbay.Snapshot().configuration;
    configuration.routes[0].enabled = false;
    CHECK(patchbay.Apply(configuration).success && !patchbay.Snapshot().linkClock->enabled);
    configuration.routes[0] = {"loop", "midi:port:1:usb-keys", "midi:clock:link"};
    CHECK(!patchbay.Apply(configuration).success);
    return true;
}
#endif

bool testMidiLearnCapturesMultipleClockSignals() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("midi-learn-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    CHECK(patchbay.BeginMidiClockLearn("beat", "midi:port:1:usb-keys").success);
    auto keys = cookieOf(state, "usb-keys");
    // Mixxx Clock commonly emits a channel-16 CC (controller 0, value 127) as its beat signal.
    const std::uint32_t beat = 0x20BF007Fu, start = 0x10FA0000u, stop = 0x10FC0000u;
    state.handler(keys, &beat, 1, 0);
    CHECK(patchbay.Snapshot().engineClock.learningSlot == "beat");
    CHECK(patchbay.CommitMidiClockLearn("beat").success);
    CHECK(patchbay.BeginMidiClockLearn("start", "midi:port:1:usb-keys").success);
    state.handler(keys, &start, 1, 0);
    CHECK(patchbay.CommitMidiClockLearn("start").success);
    CHECK(patchbay.BeginMidiClockLearn("stop", "midi:port:1:usb-keys").success);
    state.handler(keys, &stop, 1, 0);
    CHECK(patchbay.CommitMidiClockLearn("stop").success);
    auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.engineClock.mode == "midi-learn" && snapshot.engineClock.learnedSignals.size() == 3);
    CHECK(!patchbay.SetEngineClock(std::nullopt, "start").success);
    CHECK(!patchbay.SetEngineClock(std::nullopt, "stop").success);
    keys = cookieOf(state, "usb-keys");
    state.handler(keys, &start, 1, 0);
    for (int i = 0; i < 3; ++i) {
        gSteadyNs += 500'000'000;
        card.Advance(gSteadyNs);
        state.handler(keys, &beat, 1, 0);
    }
    patchbay.PumpClock(gSteadyNs);
    snapshot = patchbay.Snapshot();
    CHECK(snapshot.engineClock.running && snapshot.engineClock.locked && snapshot.engineClock.bpm > 119.0 && snapshot.engineClock.bpm < 121.0);
    return true;
}

bool testMidiLearnSeesPacketsBeforeRoutingCategoryFilter() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("midi-learn-raw.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    CHECK(patchbay.BeginMidiClockLearn("beat", "midi:port:1:usb-keys").success);
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t rawPacket = 0x22000000u; // UMP group 2, not necessarily declared by a legacy endpoint
    state.handler(keys, &rawPacket, 1, 0);
    const auto learned = patchbay.Snapshot().engineClock.learnedSignals;
    CHECK(learned.count("beat") == 1 && learned.at("beat").portId == "midi:port:1:usb-keys");
    return true;
}

bool testIncomingClockIsReclockedOnTheCardGrid() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("reclock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    for (int ms = 0; ms < 5000; ++ms) { gSteadyNs += 1'000'000; card.Advance(gSteadyNs); if (ms % 2 == 0) patchbay.PumpClock(gSteadyNs); }
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[{"id":"daw","name":"Timox DAW"}],"routes":[
        {"id":"keys-to-daw","source":"midi:port:1:usb-keys","destination":"midi:virtual:daw","reclock":true},
        {"id":"keys-to-multi","source":"midi:port:1:usb-keys","destination":"midi:port:1:usb-multi"}]})", configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    const auto keys = cookieOf(state, "usb-keys");
    const auto dawOut = cookieOf(state, "virtual:Timox DAW Out");
    const auto multi = cookieOf(state, "usb-multi");

    // A keyboard clock at exactly 120 BPM on the Windows clock, with ±1.5 ms
    // of USB and scheduling jitter on each tick.
    const std::uint32_t tick = 0x10F80000u;
    const std::int64_t period = 60'000'000'000LL / (120 * 24);
    const std::int64_t start = gSteadyNs;
    std::vector<std::int64_t> arrivals, outputs;
    for (int i = 0; i < 192; ++i) {
        const std::int64_t jitter = (static_cast<std::int64_t>((i * 7919) % 31) - 15) * 100'000;
        gSteadyNs = start + i * period + jitter;
        card.Advance(gSteadyNs);
        patchbay.PumpClock(gSteadyNs);
        const auto before = state.sent.size();
        state.handler(keys, &tick, 1, 0);
        arrivals.push_back(gSteadyNs);
        for (auto j = before; j < state.sent.size(); ++j)
            if (state.sent[j].first == dawOut) outputs.push_back(state.sentAt[j] ? state.sentAt[j] : gSteadyNs);
    }
    // One tick out for each tick in; the plain route still forwards raw ticks.
    CHECK(outputs.size() == arrivals.size());
    std::size_t raw = 0;
    for (const auto& message : state.sent) raw += message.first == multi;
    CHECK(raw == arrivals.size());
    // After the first ticks the output is regular: jitter drops from ±1.5 ms
    // to a few microseconds, with a few milliseconds of delay at most.
    double worstOut = 0, worstIn = 0, worstDelay = 0;
    for (std::size_t i = 16; i < outputs.size(); ++i) {
        worstOut = std::max(worstOut, std::fabs(card.TrueCardSeconds(outputs[i]) - card.TrueCardSeconds(outputs[i - 1]) -
            card.TrueCardSeconds(start + period) + card.TrueCardSeconds(start)));
        worstIn = std::max(worstIn, std::fabs(static_cast<double>(arrivals[i] - arrivals[i - 1] - period)) * 1e-9);
        worstDelay = std::max(worstDelay, static_cast<double>(outputs[i] - arrivals[i]) * 1e-9);
        CHECK(outputs[i] >= arrivals[i]);
    }
    CHECK(worstIn > 1e-3);
    CHECK(worstOut < 0.3e-3);
    CHECK(worstDelay < 5e-3);

    // Despite ±1.5 ms jitter the measured tempo stays within 0.2 BPM.
    const auto snapshot = patchbay.Snapshot();
    const auto keysPort = findPort(snapshot, "midi:port:1:usb-keys");
    CHECK(keysPort && keysPort->clockRunning && std::fabs(keysPort->clockBpm - 120.0) < 0.2);
    CHECK(snapshot.routes[0].reclocked == arrivals.size());

    // Start resets the history: the next ticks are forwarded at once.
    const std::uint32_t startMessage = 0x10FA0000u;
    state.handler(keys, &startMessage, 1, 0);
    gSteadyNs += period;
    const auto before = state.sent.size();
    state.handler(keys, &tick, 1, 0);
    for (auto j = before; j < state.sent.size(); ++j)
        if (state.sent[j].first == dawOut) CHECK(state.sentAt[j] == 0);
    return true;
}

bool testSharedClockJoiningInProgress() {
    gSteadyNs = 1000000000;
    SimulatedCard card;
    card.actual = card.nominal;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("participants.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    bay.SetTimebaseForTesting(&card.timebase);
    CHECK(bay.Start().success);
    const std::string source = "midi:port:1:usb-keys";
    bay.Refresh(false, std::set<std::string>{source});
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t tick = 0x10F80000u, note = 0x20903c64u;
    MidiPatchbayConfiguration config;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"a","source":"midi:port:1:usb-keys","destination":"midi:port:1:usb-synth","messages":["clock"],"reclock":true}]})", config, error));
    for (int i = 0; i < 48; ++i) {
        const auto timestamp = 1100000000LL + i * 1000000000LL / 48;
        // Variable Windows callback delay, regular service timestamps at 120 BPM.
        gSteadyNs = timestamp + (i % 6 == 5 ? 3000000 : (i % 6) * 250000);
        card.Advance(gSteadyNs);
        bay.PumpClock(gSteadyNs);
        if (i == 12) CHECK(bay.Apply(config, false).success);
        if (i == 24) {
            auto second = config.routes[0];
            second.id = "b";
            second.destinationPortId = "midi:port:2:usb-multi";
            config.routes.push_back(second);
            CHECK(bay.Apply(config, false).success);
        }
        const auto before = state.sent.size();
        state.handler(keys, &note, 1, timestamp);
        state.handler(keys, &tick, 1, timestamp);
        if (i < 12) {
            CHECK(state.sent.size() == before);
            continue;
        }
        CHECK(state.sent.size() == before + (i < 24 ? 1u : 2u));
        CHECK(std::abs(state.sentAt[before] - timestamp - 2000000) < 11000);
        if (i >= 24) {
            CHECK(state.sentAt[before] == state.sentAt[before + 1]);
            CHECK(state.sent[before].second[0] == tick && state.sent[before+1].second[0] == 0x11F80000u);
        }
    }
    const auto result = bay.Snapshot();
    CHECK(result.routes[0].reclocked == 36 && result.routes[1].reclocked == 24);
    CHECK(findPort(result,source)->clockBpm == 120);
    card.timebase.End();
    card.Begin(gSteadyNs);
    card.Advance(gSteadyNs);
    bay.PumpClock(gSteadyNs);
    state.handler(keys, &tick, 1, gSteadyNs);
    CHECK(state.sentAt.back() == 0 && findPort(bay.Snapshot(),source)->clockBpm == 0);
    return true;
}

bool testEngineClockNeverFallsBackToWindowsTime() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("reference-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[{"id":"daw","name":"Timox DAW"}],"routes":[
        {"id":"clock","source":"midi:clock:engine","destination":"midi:port:1:usb-synth"},
        {"id":"keys","source":"midi:port:1:usb-keys","destination":"midi:virtual:daw","reclock":true}]})", configuration, error));
    CHECK(patchbay.Apply(configuration).success);
    patchbay.PumpClock(gSteadyNs);

    // No reference clock running: the engine clock cannot start, and an incoming
    // clock on a reclock route passes through untouched.
    CHECK(!patchbay.SetEngineClock(std::nullopt, "start").success);
    CHECK(patchbay.Snapshot().referenceClock.source == "none");
    const std::uint32_t tick = 0x10F80000u;
    state.handler(cookieOf(state, "usb-keys"), &tick, 1, 0);
    CHECK(state.sent.size() == 1 && state.sent[0].first == cookieOf(state, "virtual:Timox DAW Out") && state.sentAt[0] == 0);

    // The software clock becomes the reference clock (no card): the engine clock follows it.
    card.actual = card.nominal;
    card.timebase.Begin(card.nominal, AudioTimebaseSource::Software);
    card.startNs = gSteadyNs;
    card.frames = 0;
    for (int ms = 0; ms < 3000; ++ms) { gSteadyNs += 1'000'000; card.Advance(gSteadyNs); if (ms % 2 == 0) patchbay.PumpClock(gSteadyNs); }
    CHECK(patchbay.Snapshot().referenceClock.source == "software");
    CHECK(patchbay.SetEngineClock(120.0, "start").success);
    const auto ticksBetween = [&](int milliseconds) {
        const auto before = state.sent.size();
        for (int ms = 0; ms < milliseconds; ++ms) { gSteadyNs += 1'000'000; card.Advance(gSteadyNs); if (ms % 2 == 0) patchbay.PumpClock(gSteadyNs); }
        std::size_t ticks = 0;
        for (auto i = before; i < state.sent.size(); ++i) ticks += state.sent[i].second[0] == 0x10F80000u;
        return ticks;
    };
    CHECK(ticksBetween(1000) >= 47);

    // The reference clock stops: no tick is sent on Windows time; the clock waits.
    card.timebase.End();
    CHECK(ticksBetween(1000) <= 1);  // at most one tick scheduled before the stop was seen
    auto snapshot = patchbay.Snapshot();
    CHECK(snapshot.engineClock.running && snapshot.engineClock.waitingForReferenceClock);
    CHECK(!findPort(snapshot, "midi:clock:engine")->clockRunning);

    // The card comes back (new session, new sample count): ticks resume on it.
    card.timebase.Begin(card.nominal, AudioTimebaseSource::Asio);
    card.startNs = gSteadyNs;
    card.frames = 0;
    CHECK(ticksBetween(1000) >= 47);
    snapshot = patchbay.Snapshot();
    CHECK(snapshot.referenceClock.source == "asio" && !snapshot.engineClock.waitingForReferenceClock);
    return true;
}

bool testTimestampedMidiBridge() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("time-bridge.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    configuration.routes[0].transpose = 12;
    CHECK(patchbay.Apply(configuration, false).success);
    for (int ms = 0; ms < 3000; ++ms) {
        gSteadyNs += 1'000'000;
        card.Advance(gSteadyNs);
        patchbay.PumpClock(gSteadyNs);
    }
    const auto daw = cookieOf(state, "virtual:Timox DAW In");
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t note = 0x20903C64u;
    const auto future = gSteadyNs + 10'123'456;
    const auto mapping = card.timebase.Current();
    const auto expected = future;
    CHECK(std::abs(expected - future) <= 10'417);
    state.handler(daw, &note, 1, future);
    CHECK(state.sent.size() == 2);
    CHECK(state.sentAt[0] == expected && state.sentAt[1] == expected);
    CHECK(state.sent[0].second[0] == 0x20914864u); // channel remap and transposition
    CHECK(state.sent[1].second[0] == 0x21903C64u); // destination group

    // Filtering still applies to scheduled messages.
    const std::uint32_t ch2 = 0x20913C64u;
    state.handler(daw, &ch2, 1, future);
    CHECK(state.sent.size() == 3 && state.sentAt.back() == expected);

    const std::uint32_t control = 0x20B00140u;
    state.handler(daw, &control, 1, future);
    CHECK(state.sent.size() == 5 && state.sentAt.back() == expected);
    CHECK(state.sent[3].second[0] == 0x20B10140u && state.sentAt[3] == expected);
    CHECK(state.sent[4].second[0] == 0x21B00140u);

    // Physical input to an ordinary application port keeps the same deadline.
    const std::uint32_t sysex[] = {0x30020102u, 0};
    state.handler(keys, sysex, 2, future);
    CHECK(state.sent.size() == 6 && state.sentAt.back() == expected);
    CHECK(state.sent.back().first == cookieOf(state, "virtual:Timox DAW Out"));
    CHECK(state.sent.back().second == std::vector<std::uint32_t>(sysex, sysex + 2));

    // Missing, invalid and already late timestamps never delay live MIDI.
    for (const auto at : {std::int64_t{0}, std::int64_t{-1}, gSteadyNs - 1, gSteadyNs}) {
        state.handler(keys, &note, 1, at);
        CHECK(state.sentAt.back() == 0);
    }

    // Stopping the audio clock preserves host scheduling without stale frames.
    card.timebase.End();
    patchbay.PumpClock(gSteadyNs);
    state.handler(keys, &note, 1, future);
    CHECK(state.sentAt.back() == future);

    // Restarting on a software reference uses the new sample origin/rate.
    card.nominal = card.actual = 44100;
    card.timebase.Begin(card.nominal, AudioTimebaseSource::Software);
    card.startNs = gSteadyNs;
    card.frames = 0;
    card.Advance(gSteadyNs);
    patchbay.PumpClock(gSteadyNs);
    const auto software = card.timebase.Current();
    CHECK(software.referenceRunning);
    state.handler(keys, &note, 1, future);
    CHECK(state.sentAt.back() == future);
    // Direct deadlines retain their exact host time, even near the current time.
    state.handler(keys, &note, 1, gSteadyNs + 1);
    CHECK(state.sentAt.back() == gSteadyNs + 1);
    return true;
}

bool testMidiClockUsesEventTimeInsteadOfCallbackJitter() {
    gSteadyNs = 1'000'000'000;
    AudioTimebase timebase;
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), tempStore("timestamp-clock.json"));
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&timebase);
    CHECK(patchbay.Start().success);
    MidiPatchbayConfiguration configuration;
    std::string error;
    CHECK(midi_patchbay_json::Decode(kConfiguration, configuration, error));
    CHECK(patchbay.Apply(configuration, false).success);
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t tick = 0x10F80000u;
    for (int i = 0; i < 48; ++i) {
        const auto eventNs = 1'000'000'000 + static_cast<std::int64_t>(std::llround(i * 1e9 / 48));
        // Increasing callback delay would bias the measured tempo without timestamps.
        gSteadyNs = eventNs + i * 100'000;
        state.handler(keys, &tick, 1, eventNs);
    }
    const auto snapshot = patchbay.Snapshot();
    const auto port = findPort(snapshot, "midi:port:1:usb-keys");
    CHECK(port && std::abs(port->clockBpm - 120.0) < 0.001);
    CHECK(std::all_of(state.sentAt.begin(), state.sentAt.end(), [](auto at) { return at == 0; }));
    return true;
}

bool testVirtualRouterBridge() {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    card.Advance(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    const auto store = tempStore("virtual-router.json");
    MidiPatchbay patchbay(std::make_unique<FakeBackend>(state), store);
    patchbay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    patchbay.SetTimebaseForTesting(&card.timebase);
    CHECK(patchbay.Start().success);
    patchbay.PumpClock(gSteadyNs);
    MidiPatchbayConfiguration configuration;
    configuration.virtualPorts.push_back({"daw", "DAW"});
    configuration.bridge.enabled = true;
    configuration.bridge.ports = {{"keys", "Keys", "midi:port:1:usb-keys"}, {"daw", "DAW", "midi:virtual:daw"},
        {"synth", "Synth", "midi:port:1:usb-synth"}};
    MidiRoute direct;
    direct.id = "direct"; direct.sourcePortId = "midi:port:1:usb-keys"; direct.destinationPortId = "midi:virtual:daw";
    MidiRoute bridge = direct;
    bridge.id = "bridge"; bridge.sourcePortId = "midi:bridge:keys"; bridge.destinationPortId = "midi:bridge:daw";
    bridge.channelMask = 1; bridge.transpose = 12;
    configuration.routes = {direct, bridge};
    std::string error;
    CHECK(patchbay.Apply(configuration).success);
    CHECK(state.open.size() == 3); // DAW In/Out and Keys; aliases never create OS endpoints.
    const auto keys = cookieOf(state, "usb-keys");
    const std::uint32_t note = 0x20903C64u;
    const auto future = gSteadyNs + 10'123'456;
    const auto mapping = card.timebase.Current();
    const auto expected = mapping.HostNs(std::round(mapping.CardSeconds(future) * card.nominal) / card.nominal);
    state.handler(keys, &note, 1, future);
    CHECK(state.sent.size() == 2 && state.sentAt[0] == future && state.sentAt[1] == expected);
    CHECK(state.sent[1].second[0] == 0x20904864u);
    CHECK(findPort(patchbay.Snapshot(), "midi:virtual:daw")->sent == 2);
    const auto initialSnapshot = patchbay.Snapshot();
    const auto alias = findPort(initialSnapshot, "midi:bridge:keys");
    CHECK(alias && alias->kind == "bridge" && alias->endpointId == "midi:port:1:usb-keys");
    CHECK(alias->source && !alias->destination && alias->online && alias->open && alias->received == 1);
    const std::uint32_t channel2 = 0x20913C64u;
    state.handler(keys, &channel2, 1, future);
    CHECK(state.sent.size() == 3 && patchbay.Snapshot().routes[1].filtered == 1);
    state.handler(keys, &note, 1, gSteadyNs - 1);
    CHECK(state.sent.size() == 5 && state.sentAt.back() == 0);
    card.timebase.End();
    patchbay.PumpClock(gSteadyNs);
    CHECK(!patchbay.Snapshot().routes[1].active && patchbay.Snapshot().routes[0].active);
    state.handler(keys, &note, 1, future);
    CHECK(state.sent.size() == 6 && state.sentAt.back() == future);
    card.nominal = card.actual = 44100;
    card.timebase.Begin(card.nominal, AudioTimebaseSource::Software);
    card.startNs = gSteadyNs; card.frames = 0;
    card.Advance(gSteadyNs);
    patchbay.PumpClock(gSteadyNs);
    const auto restarted = card.timebase.Current();
    state.handler(keys, &note, 1, future);
    CHECK(state.sent.size() == 8);
    CHECK(state.sentAt.back() == restarted.HostNs(std::round(restarted.CardSeconds(future) * card.nominal) / card.nominal));
    configuration.bridge.enabled = false;
    CHECK(patchbay.Apply(configuration).success);
    state.handler(keys, &note, 1, future);
    CHECK(state.sent.size() == 9 && !patchbay.Snapshot().routes[1].active);
    configuration.bridge.enabled = true;
    CHECK(patchbay.Apply(configuration).success);
    state.endpoints.erase(std::remove_if(state.endpoints.begin(), state.endpoints.end(), [](const auto& endpoint) {
        return endpoint.endpointId == "usb-keys";
    }), state.endpoints.end());
    patchbay.Refresh();
    CHECK(!patchbay.Snapshot().routes[1].active);
    CHECK(!findPort(patchbay.Snapshot(), "midi:bridge:keys")->online);
    state.endpoints = endpoints(); patchbay.Refresh();
    CHECK(patchbay.Snapshot().routes[1].active);
    // Virtual ingress uses the existing loopback, and a native assigned output is opened normally.
    configuration.routes[1].sourcePortId = "midi:bridge:daw";
    configuration.routes[1].destinationPortId = "midi:bridge:synth";
    CHECK(patchbay.Apply(configuration).success);
    state.handler(cookieOf(state, "virtual:DAW In"), &note, 1, future);
    CHECK(state.sent.back().first == cookieOf(state, "usb-synth"));
    CHECK(state.sent.back().second[0] == 0x20904864u);
    // Engine-clock routes enter the synchronized domain and honor enable/disable.
    auto clockRoute = bridge;
    clockRoute.id = "clock-bridge"; clockRoute.sourcePortId = MidiPatchbay::kEngineClockPort;
    clockRoute.destinationPortId = "midi:bridge:synth";
    configuration.routes.push_back(clockRoute);
    CHECK(patchbay.Apply(configuration).success);
    CHECK(patchbay.SetEngineClock(std::nullopt, "start").success);
    CHECK(state.sent.back().second[0] == 0x10FA0000u);
    configuration.bridge.enabled = false;
    CHECK(patchbay.Apply(configuration).success);
    const auto disabledSent = state.sent.size();
    CHECK(patchbay.SetEngineClock(std::nullopt, "stop").success);
    CHECK(state.sent.size() == disabledSent);
    configuration.bridge.enabled = true;
    configuration.routes.pop_back();
    CHECK(patchbay.Apply(configuration).success);
    // Change the reference between two alias destinations: the old frame envelope
    // must not be decoded using the replacement generation.
    auto second = configuration.routes[1]; second.id = "second";
    second.destinationPortId = "midi:bridge:synth";
    configuration.routes.push_back(second);
    CHECK(patchbay.Apply(configuration).success);
    const auto beforeGenerationChange = state.sent.size();
    state.afterSend = [&] {
        card.timebase.Begin(card.nominal, AudioTimebaseSource::Software);
        card.frames = 0; card.startNs = gSteadyNs;
        card.Advance(gSteadyNs); card.timebase.Update();
    };
    state.handler(cookieOf(state, "virtual:DAW In"), &note, 1, future);
    state.afterSend = {};
    CHECK(state.sent.size() == beforeGenerationChange + 1);
    configuration.routes.pop_back();
    CHECK(patchbay.Apply(configuration).success);
    // Existing routes survive a failed transactional application.
    auto failed = configuration;
    failed.virtualPorts.push_back({"other", "Other"});
    state.failVirtual = true;
    CHECK(!patchbay.Apply(failed).success);
    state.failVirtual = false;
    CHECK(patchbay.Snapshot().configuration.virtualPorts.size() == 1);
    // Strict validation rejects nested/duplicate bindings and cross-domain cables.
    auto invalid = configuration;
    invalid.bridge.ports[0].portId = "midi:bridge:daw";
    CHECK(!MidiPatchbay::Validate(invalid, error));
    invalid = configuration; invalid.bridge.ports[0].portId = invalid.bridge.ports[1].portId;
    CHECK(!MidiPatchbay::Validate(invalid, error));
    invalid = configuration; invalid.bridge.ports[0].id = invalid.bridge.ports[1].id;
    CHECK(!MidiPatchbay::Validate(invalid, error));
    invalid = configuration; invalid.routes[1].destinationPortId = "midi:virtual:daw";
    CHECK(!MidiPatchbay::Validate(invalid, error));
    invalid = configuration; invalid.routes[1].sourcePortId = "midi:virtual:daw";
    CHECK(!MidiPatchbay::Validate(invalid, error));
    invalid = configuration; invalid.bridge.ports.clear();
    CHECK(!MidiPatchbay::Validate(invalid, error));
    MidiPatchbayConfiguration decoded;
    CHECK(midi_patchbay_json::Decode(midi_patchbay_json::Encode(configuration), decoded, error));
    CHECK(decoded.bridge.enabled && decoded.bridge.ports.size() == 3);
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[],"bridge":{"enabled":1,"ports":[]}})", decoded, error));
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[],"bridge":{"enabled":true,"ports":[{"id":"a","name":"A","portId":"midi:virtual:x","extra":1}]}})", decoded, error));
    patchbay.Stop();
    FakeBackend::State restoredState; restoredState.endpoints = endpoints();
    MidiPatchbay restored(std::make_unique<FakeBackend>(restoredState), store);
    restored.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    CHECK(restored.Start().success);
    CHECK(restored.Snapshot().configuration.bridge.enabled && restored.Snapshot().configuration.bridge.ports.size() == 3);
    CHECK(restored.Snapshot().configuration.routes.size() == 2);
    return true;
}

bool testRouteActions() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    state.endpoints.push_back({"timox-bridge", "TimoxVasio", "Virtual", {{0,"TimoxVasio",true,true}}});
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), {}, {}, MidiPatchbay::Ports::ExistingOnly);
    CHECK(bay.Start().success);
    bay.Refresh(false);
    CHECK(state.open.empty() && state.sent.empty());
    MidiPatchbayConfiguration config;
    std::string error;
    CHECK(!midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"bad","source":"a","destination":"b","action":"other"}]})", config, error));
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"clock-a","source":"midi:port:1:usb-keys","destination":"midi:port:1:usb-synth",
         "action":"allow","messages":["clock"],"reclock":true},
        {"id":"clock-b","source":"midi:port:1:usb-keys","destination":"midi:port:2:usb-multi","messages":["clock"]},
        {"id":"app","source":"midi:port:1:usb-keys","destination":"midi:port:1:timox-bridge",
         "action":"deny","channels":[4],"messages":["clock","controlChange"],"reclock":true}]})", config, error));
    const auto json = midi_patchbay_json::Encode(config);
    CHECK(midi_patchbay_json::Decode(json, config, error));
    CHECK(config.routes.back().deny && !config.routes[1].deny && bay.Apply(config,false).success);
    const auto keys = cookieOf(state,"usb-keys"), app = cookieOf(state,"timox-bridge");
    const std::uint32_t tick = 0x10F80000u;
    state.handler(keys, &tick, 1, 0);
    CHECK(state.sent.size() == 2 && state.sent[0].first != app && state.sent[1].first != app);
    CHECK(state.sent[0].first != state.sent[1].first);
    const std::uint32_t commands[] = {0x20B31340u, 0x20B36301u, 0x20B30601u, 0x20B41340u, 0x20933C40u, 0x20833C00u};
    state.handler(keys, commands, 6, 0);
    CHECK(state.sent.size() == 5);
    for (int i = 0; i < 3; ++i)
        CHECK(state.sent[i+2].first == app && state.sent[i+2].second[0] == commands[i+3]);
    CHECK(bay.Snapshot().routes.back().filtered == 4);
    // Excluding controllers must still allow corrected F8, with direct fallback without audio.
    config.routes.back().messages = midi_ump::ControlChange;
    CHECK(bay.Apply(config,false).success);
    state.handler(keys, &tick, 1, 0);
    CHECK(state.sent.size() == 8 && state.sent.back().first == app && state.sentAt.back() == 0);
    return true;
}

bool testBidirectionalApplicationDevice() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    state.endpoints.push_back({"timox-bridge", "TimoxVasio", "Virtual", {{0,"TimoxVasio",true,true}}});
    state.endpoints.back().applicationEndpointId = "windows-client";
    state.failVirtual = true;
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), {}, {}, MidiPatchbay::Ports::ExistingOnly);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    std::string error;
    CHECK(midi_patchbay_json::Decode(R"({"virtualPorts":[],"routes":[
        {"id":"out","source":"midi:port:1:timox-bridge","destination":"midi:port:1:usb-synth"},
        {"id":"in","source":"midi:port:1:usb-keys","destination":"midi:port:1:timox-bridge"}]})", config, error));
    CHECK(bay.Apply(config, false).success);
    const auto snapshot = bay.Snapshot();
    const auto port = findPort(snapshot, "midi:port:1:timox-bridge");
    CHECK(port && port->source && port->destination && port->inputEndpointId == "windows-client" &&
          port->outputEndpointId == port->inputEndpointId);
    const auto device = cookieOf(state, "timox-bridge");
    CHECK(device && state.open.size() == 3);
    const std::uint32_t note = 0x20903C64u;
    state.handler(device, &note, 1, 0);
    state.handler(cookieOf(state, "usb-keys"), &note, 1, 0);
    CHECK(state.sent.size() == 2 && state.sent[0].first == cookieOf(state, "usb-synth") && state.sent[1].first == device);
    state.rejectSend = true;
    state.handler(device, &note, 1, 0);
    CHECK(state.sent.size() == 3 && bay.Snapshot().routes.front().forwarded == 1);
    state.rejectSend = false;
    state.handler(device, &note, 1, 0);
    CHECK(state.sent.size() == 4 && bay.Snapshot().routes.front().forwarded == 2);
    return true;
}

bool testExistingPortsOnly() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    state.failVirtual = true;
    const auto path = tempStore("existing-only.json");
    MidiPatchbayConfiguration legacy;
    legacy.virtualPorts = {{"send", "Send"}, {"return", "Return"}};
    legacy.bridge.ports = {{"old", "Old", "midi:virtual:send"}, {"keys", "Keys", "midi:port:1:usb-keys"}};
    MidiRoute route;
    route.id = "loop"; route.sourcePortId = "midi:virtual:send"; route.destinationPortId = "midi:virtual:return";
    legacy.routes.push_back(route);
    route.id = "alias"; route.sourcePortId = "midi:bridge:old"; route.destinationPortId = "midi:bridge:keys";
    legacy.routes.push_back(route);
    route.id = "keep"; route.sourcePortId = "midi:port:1:usb-keys"; route.destinationPortId = "midi:port:1:usb-synth";
    legacy.routes.push_back(route);
    std::filesystem::create_directories(path.parent_path());
    std::ofstream(path) << midi_patchbay_json::Encode(legacy);
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), path, {}, MidiPatchbay::Ports::ExistingOnly);
    CHECK(bay.Start().success);
    const auto config = bay.Snapshot().configuration;
    CHECK(config.virtualPorts.empty() && config.bridge.ports.size() == 1 && config.bridge.ports.front().id == "keys");
    CHECK(config.routes.size() == 1 && config.routes.front().id == "keep");
    CHECK(!bay.Apply(legacy).success);
    CHECK(state.open.size() == 2);
    std::ifstream saved(path);
    std::string data((std::istreambuf_iterator<char>(saved)), {});
    CHECK(data.find("midi:virtual:") == std::string::npos);
    return true;
}

#ifdef TIMOX_FANOUT_TEST
#include <semaphore>
#include "midi_fanout.inl"
#endif
bool testPatternRestart() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<FakeBackend>(state), tempStore("cycle.json"));
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"pattern", "midi:port:1:usb-keys", "midi:port:2:usb-multi"});
    config.routes.push_back({"normal", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    auto& route = config.routes[0];
    route.restartTicks = 96;
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys"), multi = cookieOf(state, "usb-multi");
    const auto emit = [&](std::uint32_t word) { state.handler(source, &word, 1, 0); };
    const auto tick = [&] { emit(0x10F80000); };
    for (int i = 0; i < 100; ++i) tick();
    CHECK(state.sent.size() == 200);
    emit(0x10FA0000);
    for (int i = 0; i < 96; ++i) {
        if (i == 42) bay.Refresh(false, std::set<std::string>{"sent:midi:port:2:usb-multi"});
        tick();
    }
    CHECK(state.sent.size() == 394);
    state.sent.clear();
    tick();
    std::vector<std::uint32_t> pattern, normal;
    for (const auto& packet : state.sent)
        (packet.first == multi ? pattern : normal).push_back(packet.second.front());
    CHECK((pattern == std::vector<std::uint32_t>{0x11FC0000, 0x11FA0000, 0x11F80000}));
    CHECK((normal == std::vector<std::uint32_t>{0x10F80000}));
    emit(0x10FC0000);
    state.sent.clear();
    for (int i = 0; i < 100; ++i) tick();
    CHECK(state.sent.size() == 200);
    route.restartTicks = 8;
    route.startOnFirstTick = route.startOnly = true;
    std::string error;
    MidiPatchbayConfiguration decoded;
    const auto json = midi_patchbay_json::Encode(config);
    CHECK(midi_patchbay_json::Decode(json, decoded, error));
    CHECK(midi_patchbay_json::Encode(decoded) == json);
    CHECK(bay.Apply(decoded).success);
    state.sent.clear();
    for (int i = 0; i < 17; ++i) {
        if (i == 3) emit(0x20903C60);
        tick();
    }
    pattern.clear();
    for (const auto& packet : state.sent)
        if (packet.first == multi) pattern.push_back(packet.second.front());
    CHECK(pattern.size() == 21 && pattern[0] == 0x11FA0000 && pattern[10] == 0x11FA0000 &&
          pattern[19] == 0x11FA0000 && pattern[20] == 0x11F80000);
    emit(0x10FC0000);
    state.sent.clear();
    for (int i = 0; i < 9; ++i) tick();
    CHECK(state.sent.size() == 18);
    route.restartTicks = 65536;
    CHECK(!bay.Apply(config).success);
    route.restartTicks = 8;
    route.messages = midi_ump::Clock;
    CHECK(!bay.Apply(config).success);
    return true;
}

#ifdef TIMOX_FANOUT_TEST
bool testMixxxWorkerStop(bool shutdown) {
    gSteadyNs = 1'000'000'000;
    SimulatedCard card;
    card.Begin(gSteadyNs);
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<DeadlineBackend>(state), tempStore("mixxx-worker.json"));
    bay.SetTimeSourcesForTesting(fakeSteadyNs, fakeUnixMs);
    bay.SetTimebaseForTesting(&card.timebase);
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"clock", "midi:clock:engine", "midi:port:1:usb-synth"});
    config.engineClockMode = "mixxx";
    config.engineClockSource = "midi:port:1:usb-keys";
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys");
    const std::uint32_t beat = 0x209F3264u;
    state.handler(source, &beat, 1, gSteadyNs);
    bay.PumpClock(gSteadyNs);
    gSteadyNs += 500'000'000;
    card.Advance(gSteadyNs);
    state.handler(source, &beat, 1, gSteadyNs);
    bay.PumpClock(gSteadyNs);
    for (int i = 0; i < 500 && bay.Snapshot().routes.front().forwarded < 2; ++i)
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    if (shutdown) {
        bay.Stop();
        bay.Stop();
    } else {
        CHECK(bay.Apply(MidiPatchbayConfiguration{}).success);
    }
    CHECK(state.sent.size() == 3 && state.sent.front().second.front() == 0x10FA0000 &&
          state.sent.back().second.front() == 0x10FC0000);
    return true;
}

bool testPatternWorker() {
    FakeBackend::State state;
    state.endpoints = endpoints();
    MidiPatchbay bay(std::make_unique<DeadlineBackend>(state), tempStore("pattern-worker.json"));
    CHECK(bay.Start().success);
    MidiPatchbayConfiguration config;
    config.routes.push_back({"cycle", "midi:port:1:usb-keys", "midi:port:1:usb-synth"});
    config.routes[0].restartTicks = 8;
    config.routes[0].startOnFirstTick = true;
    CHECK(bay.Apply(config).success);
    const auto source = cookieOf(state, "usb-keys");
    const std::uint32_t word = 0x10F80000;
    for (int i = 0; i < 9; ++i) state.handler(source, &word, 1, 0);
    for (int i = 0; i < 500 && bay.Snapshot().routes.front().forwarded < 9; ++i)
        std::this_thread::sleep_for(std::chrono::milliseconds(1));
    bay.Stop();
    CHECK(state.sent.size() == 12 && state.sent[0].second.front() == 0x10FA0000);
    CHECK(state.sent[9].second.front() == 0x10FC0000 && state.sent[10].second.front() == 0x10FA0000 &&
          state.sent[11].second.front() == word);
    return true;
}
#endif

int main(int argc, char** argv) {
#ifdef TIMOX_TEST_MIDI_LINK
    if (argc == 2 && std::string(argv[1]) == "--mixxx-peer") return testMixxxPeerNetwork() ? 0 : 1;
    if (argc == 2 && std::string(argv[1]) == "--link-observers") return testLinkObservers() ? 0 : 1;
#endif
#ifdef TIMOX_FANOUT_TEST
    if (!testMixxxWorkerStop(true) || !testMixxxWorkerStop(false) || !testPatternWorker() || !testOutputDeadlines()) return 1;
    if (!testHeldEndpoint(0, true) || !testHeldEndpoint(10) || !testHeldEndpoint(100)) return 1;
    if (argc == 2 && std::string(argv[1]) == "--fanout") return fanoutExperiment() ? 0 : 1;
#endif
    bool ok = true;
    ok &= testVirtualMidiShutdown();
    ok &= testPatternRestart();
    ok &= testRouteActions();
    ok &= testBidirectionalApplicationDevice();
    ok &= testExistingPortsOnly();
    ok &= testVirtualRouterBridge();
    ok &= testMidiClockUsesEventTimeInsteadOfCallbackJitter();
    ok &= testTimestampedMidiBridge();
    ok &= testApplyRoutesAndPersists();
    ok &= testReapplyKeepsConnectionsAndHotplugReopens();
    ok &= testMonitorReceivesClockWithoutRoute();
    ok &= testPassiveCapture();
    ok &= testFailuresKeepPreviousConfiguration();
    ok &= testInAndOutAreSwitchedIndependently();
    ok &= testClockIsToldApartFromActivity();
    ok &= testStopCancelsPatternBoundary();
    ok &= testEngineClockFollowsTheSoundCard();
    ok &= testEngineClockCanFollowExternalMidiClock();
    ok &= testExternalClockKeepsThePhase();
    ok &= testClockProbe();
    ok &= testNamedMidiGroups();
    ok &= testMixxxClock("mixxx");
    ok &= testMixxxClock("mixxx", true);
    ok &= testMixxxClock("mixxx", false, true);
    ok &= testLinkTransportStartsOnTheBar();
    ok &= testLinkTransportKeepsTheBar();
    ok &= testLinkTransportAtExtremeTempos();
    ok &= testLinkTransportRejoinsWithAudio();
#ifdef TIMOX_TEST_MIDI_LINK
    ok &= testMixxxClock("mixxx-sync");
    ok &= testMixxxClock("mixxx-sync", false, true);
    ok &= testMixxxPeer();
    ok &= testStandaloneLink();
    ok &= testLinkMixxxAudioSync();
    ok &= testLinkLead();
    ok &= testIntegratedLinkModes();
#endif
    ok &= testMidiLearnCapturesMultipleClockSignals();
    ok &= testMidiLearnSeesPacketsBeforeRoutingCategoryFilter();
    ok &= testIncomingClockIsReclockedOnTheCardGrid();
    ok &= testSharedClockJoiningInProgress();
    ok &= testEngineClockNeverFallsBackToWindowsTime();
    ok &= testValidation();
    ok &= testEndpointMetadataReachesSnapshot();
    if (!ok) return 1;
    std::puts("MidiPatchbayTests passed");
    return 0;
}
