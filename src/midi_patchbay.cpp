#ifdef TIMOX_MIDI_LINK
#include "midi_link_session.h"
#include "midi_link_lead.h"
#include "mixxx_link_peer.h"
#endif
#include "midi_patchbay.h"

#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <fstream>
#include <future>
#include <set>
#include <sstream>
#include <system_error>
#include <unordered_map>

namespace {
using Json = nlohmann::json;
constexpr std::size_t kMaximumVirtualPorts = 64;
constexpr std::size_t kMaximumRoutes = 512;
constexpr std::uintmax_t kMaximumStoreBytes = 1024 * 1024;

struct CategoryName { const char* name; std::uint32_t bit; };
constexpr CategoryName kLegacyCategories[] = {
    {"notes", midi_ump::Notes},
    {"controlChange", midi_ump::ControlChange},
    {"systemRealtime", midi_ump::SystemRealtime},
    {"systemCommon", midi_ump::SystemCommon},
};
constexpr CategoryName kCategories[] = {
    {"noteOff", midi_ump::NoteOff},
    {"noteOn", midi_ump::NoteOn},
    {"polyPressure", midi_ump::PolyPressure},
    {"ordinaryControlChange", midi_ump::OrdinaryControlChange},
    {"programChange", midi_ump::ProgramChange},
    {"channelPressure", midi_ump::ChannelPressure},
    {"pitchBend", midi_ump::PitchBend},
    {"sysex", midi_ump::SysEx},
    {"quarterFrame", midi_ump::QuarterFrame},
    {"songPosition", midi_ump::SongPosition},
    {"songSelect", midi_ump::SongSelect},
    {"tuneRequest", midi_ump::TuneRequest},
    {"clock", midi_ump::Clock},
    {"start", midi_ump::Start},
    {"continue", midi_ump::Continue},
    {"stop", midi_ump::Stop},
    {"activeSensing", midi_ump::ActiveSensing},
    {"systemReset", midi_ump::SystemReset},
    {"rpn", midi_ump::Rpn},
    {"nrpn", midi_ump::Nrpn},
};

bool startsWith(const std::string& value, const char* prefix) {
    return value.rfind(prefix, 0) == 0;
}

bool validVirtualId(const std::string& id) {
    // Becomes the loopback unique ids "tx-<id>-in" / "tx-<id>-out" (32 max).
    if (id.empty() || id.size() > 24) return false;
    for (const char c : id)
        if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-')) return false;
    return true;
}

bool validDisplayName(const std::string& name) {
    // MIDI 1.0 port names are limited to 31 characters once Windows appends
    // the function block name, so names stay short.
    if (name.empty() || name.size() > 24 || name.front() == ' ' || name.back() == ' ') return false;
    for (const unsigned char c : name)
        if (c < 0x20 || c > 0x7E) return false;
    return true;
}

bool decodeMask(const Json& value, std::uint16_t& mask, const char* field, std::string& error) {
    if (!value.is_array() || value.empty() || value.size() > 16) {
        error = std::string(field) + " must list 1 to 16 values between 1 and 16";
        return false;
    }
    mask = 0;
    for (const auto& item : value) {
        if (!item.is_number_integer() || item.get<std::int64_t>() < 1 || item.get<std::int64_t>() > 16) {
            error = std::string(field) + " values must be integers between 1 and 16";
            return false;
        }
        mask |= static_cast<std::uint16_t>(1u << (item.get<int>() - 1));
    }
    return true;
}

Json encodeMask(std::uint16_t mask) {
    Json result = Json::array();
    for (int i = 0; i < 16; ++i)
        if ((mask >> i) & 1u) result.push_back(i + 1);
    return result;
}

bool decodeOptionalNumber(const Json& value, std::optional<std::uint8_t>& result, const char* field,
                          std::string& error) {
    if (value.is_null()) { result.reset(); return true; }
    if (!value.is_number_integer() || value.get<std::int64_t>() < 1 || value.get<std::int64_t>() > 16) {
        error = std::string(field) + " must be null or an integer between 1 and 16";
        return false;
    }
    result = static_cast<std::uint8_t>(value.get<int>() - 1);
    return true;
}

bool decodeRoute(const Json& item, MidiRoute& route, std::string& error) {
    static const std::set<std::string> allowed{"id", "source", "destination", "enabled",
        "channels", "messages", "outputChannel", "transpose", "reclock", "action", "restartTicks", "startOnFirstTick", "startOnly", "mixxxPeer"};
    if (!item.is_object()) { error = "Each MIDI route must be an object"; return false; }
    for (const auto& entry : item.items())
        if (!allowed.count(entry.key())) { error = "Unknown MIDI route field " + entry.key(); return false; }
    for (const char* field : {"id", "source", "destination"})
        if (!item.contains(field) || !item[field].is_string()) {
            error = std::string("MIDI route field ") + field + " must be a string";
            return false;
        }
    route = MidiRoute{};
    if (item.contains("action")) {
        if (item["action"] != "allow" && item["action"] != "deny") {
            error = "MIDI route action must be allow or deny";
            return false;
        }
        route.deny = item["action"] == "deny";
    }
    route.id = item["id"].get<std::string>();
    route.sourcePortId = item["source"].get<std::string>();
    route.destinationPortId = item["destination"].get<std::string>();
    if (item.contains("enabled")) {
        if (!item["enabled"].is_boolean()) { error = "enabled must be a boolean"; return false; }
        route.enabled = item["enabled"].get<bool>();
    }
    if (item.contains("channels") && !decodeMask(item["channels"], route.channelMask, "channels", error)) return false;
    if (item.contains("messages")) {
        const auto& messages = item["messages"];
        if (!messages.is_array() || messages.empty()) { error = "messages must be a non-empty array"; return false; }
        route.messages = 0;
        for (const auto& name : messages) {
            std::uint32_t bit = 0;
            if (name.is_string()) {
                for (const auto& category : kCategories)
                    if (name == category.name) bit = category.bit;
                for (const auto& category : kLegacyCategories)
                    if (name == category.name) bit = category.bit;
            }
            if (!bit) { error = "Unknown MIDI message category " + name.dump(); return false; }
            route.messages |= bit;
        }
    }
    if (item.contains("outputChannel") && !decodeOptionalNumber(item["outputChannel"], route.outputChannel, "outputChannel", error))
        return false;
    if (item.contains("mixxxPeer")) {
        if (!item["mixxxPeer"].is_boolean()) { error = "mixxxPeer must be a boolean"; return false; }
        route.mixxxPeer = item["mixxxPeer"].get<bool>();
    }
    if (item.contains("reclock")) {
        if (!item["reclock"].is_boolean()) { error = "reclock must be a boolean"; return false; }
        route.reclock = item["reclock"].get<bool>();
    }
    if (item.contains("restartTicks")) {
        const auto& ticks = item["restartTicks"];
        if (!ticks.is_number_integer() || ticks < 1 || ticks > 65535) {
            error = "restartTicks must be an integer from 1 to 65535"; return false;
        }
        route.restartTicks = ticks.get<unsigned>();
    }
    if (item.contains("startOnly")) {
        if (!item["startOnly"].is_boolean()) { error = "startOnly must be a boolean"; return false; }
        route.startOnly = item["startOnly"].get<bool>();
    }
    if (item.contains("startOnFirstTick")) {
        if (!item["startOnFirstTick"].is_boolean()) { error = "startOnFirstTick must be a boolean"; return false; }
        route.startOnFirstTick = item["startOnFirstTick"].get<bool>();
    }
    if (item.contains("transpose")) {
        if (!item["transpose"].is_number_integer() || item["transpose"].get<std::int64_t>() < -127 ||
            item["transpose"].get<std::int64_t>() > 127) {
            error = "transpose must be an integer between -127 and 127";
            return false;
        }
        route.transpose = item["transpose"].get<int>();
    }
    return true;
}

Json encodeRoute(const MidiRoute& route) {
    Json messages = Json::array();
    auto remaining = route.messages;
    for (const auto& category : kLegacyCategories) {
        if ((remaining & category.bit) != category.bit) continue;
        messages.push_back(category.name);
        remaining &= ~category.bit;
    }
    for (const auto& category : kCategories)
        if (remaining & category.bit) messages.push_back(category.name);
    Json result{{"id", route.id}, {"source", route.sourcePortId}, {"destination", route.destinationPortId},
        {"enabled", route.enabled}, {"action", route.deny ? "deny" : "allow"},
        {"channels", encodeMask(route.channelMask)}, {"messages", std::move(messages)},
        {"outputChannel", route.outputChannel ? Json(*route.outputChannel + 1) : Json(nullptr)},
        {"transpose", route.transpose}, {"reclock", route.reclock}};
    if (route.mixxxPeer) result["mixxxPeer"] = true;
    if (route.restartTicks) result["restartTicks"] = route.restartTicks;
    if (route.startOnly) result["startOnly"] = true;
    if (route.startOnFirstTick) result["startOnFirstTick"] = true;
    return result;
}

std::int64_t nowUnixMs() noexcept {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}

std::int64_t nowSteadyNs() noexcept {
    return std::chrono::duration_cast<std::chrono::nanoseconds>(
        std::chrono::steady_clock::now().time_since_epoch()).count();
}

constexpr std::int64_t kClockTimeoutNs = 1'000'000'000;  // signal freshness only, independent of transport

enum Transport : int { TransportNone = 0, TransportStart, TransportContinue, TransportStop };

bool isClockTick(std::uint32_t word0) noexcept {
    return midi_ump::Type(word0) == 0x1 && ((word0 >> 16) & 0xFF) == 0xF8;
}

MidiClockLearnBinding learnBinding(const std::string& portId, std::uint32_t word) {
    const auto rawStatus = static_cast<std::uint8_t>((word >> 16) & 0xFF);
    MidiClockLearnBinding result;
    result.portId = portId;
    result.status = midi_ump::IsChannelVoice(word) ? rawStatus & 0xF0 : rawStatus;
    if (midi_ump::IsChannelVoice(word)) result.channel = rawStatus & 0x0F;
    result.data1 = static_cast<std::uint8_t>((word >> 8) & 0xFF);
    result.data2 = static_cast<std::uint8_t>(word & 0xFF);
    return result;
}

bool matchesLearnBinding(const MidiClockLearnBinding& binding, std::uint32_t word) noexcept {
    if (midi_ump::Type(word) != 0x1 && midi_ump::Type(word) != 0x2) return false;
    const auto rawStatus = static_cast<std::uint8_t>((word >> 16) & 0xFF);
    const auto status = midi_ump::IsChannelVoice(word) ? rawStatus & 0xF0 : rawStatus;
    if (status != binding.status || (binding.channel && (*binding.channel != (rawStatus & 0x0F)))) return false;
    if (static_cast<std::uint8_t>((word >> 8) & 0xFF) != binding.data1) return false;
    return !binding.data2 || static_cast<std::uint8_t>(word & 0xFF) == *binding.data2;
}
}

namespace {
struct MidiMonitorBuffer {
    static constexpr std::size_t kRecentMessages = 64;
    mutable std::mutex messagesMutex;
    std::atomic<bool> monitoring{false};
    std::vector<MidiMessageSnapshot> messages;
    std::uint64_t nextMessageSequence = 1;
    std::size_t retained = 0;

    void SetMonitoring(bool enabled) {
        if (monitoring.load(std::memory_order_relaxed) == enabled) return;
        std::vector<MidiMessageSnapshot> slots(enabled ? 1024 : 0);
        std::lock_guard<std::mutex> lock(messagesMutex);
        messages.swap(slots);
        retained = 0;
        monitoring.store(enabled, std::memory_order_release);
    }

    void ReadMessages(std::vector<MidiMessageSnapshot>& output, std::optional<std::uint64_t> after) const {
        std::lock_guard<std::mutex> lock(messagesMutex);
        auto first = nextMessageSequence - retained;
        if (!after) first = nextMessageSequence - std::min(retained, kRecentMessages);
        else if (*after < nextMessageSequence) first = std::max(first, *after + 1);
        // A cursor beyond the newest packet belongs to an earlier engine instance.
        output.reserve(nextMessageSequence - first);
        for (auto seq = first; seq < nextMessageSequence; ++seq)
            output.push_back(messages[seq % messages.size()]);
    }

    void Capture(const std::uint32_t* words, std::size_t count, std::int64_t steadyNs, std::int64_t unixMs,
                 bool fromService, std::optional<double> frame, std::uint64_t generation, bool scheduled = false) noexcept {
        // A slow reader may miss a display sample but never holds up routing.
        if (monitoring.load(std::memory_order_acquire)) {
            std::unique_lock<std::mutex> lock(messagesMutex, std::try_to_lock);
            if (lock && !messages.empty()) {
                auto& packet = messages[nextMessageSequence % messages.size()];
                packet.sequence = nextMessageSequence++;
                packet.unixMs = unixMs;
                packet.eventNs = steadyNs;
                packet.fromService = fromService;
                packet.frame = frame;
                packet.scheduled = scheduled;
                packet.generation = generation;
                packet.wordCount = static_cast<std::uint8_t>(count);
                std::copy_n(words, count, packet.words.begin());
                retained = std::min(retained + 1, messages.size());
            }
        }
    }
};
}

struct MidiPatchbay::PortCounters {
    MidiMonitorBuffer incoming, outgoing;

    void Sent(const std::uint32_t* words, std::size_t count, std::int64_t at, std::int64_t wall, std::int64_t deadline) noexcept {
        sent.fetch_add(1, std::memory_order_relaxed);
        lastSentUnixMs.store(wall, std::memory_order_relaxed);
        if (isClockTick(words[0])) lastClockSentSteadyNs.store(at, std::memory_order_relaxed);
        outgoing.Capture(words, count, deadline > 0 ? deadline : at, wall, false, std::nullopt, 0, deadline > 0);
    }

    std::atomic<std::uint64_t> received{0};
    std::atomic<std::uint64_t> sent{0}, refused{0};
    std::atomic<std::int64_t> lastReceivedUnixMs{0};
    std::atomic<std::int64_t> lastSentUnixMs{0};
    std::atomic<std::uint64_t> activity{0};
    std::atomic<std::int64_t> lastActivityUnixMs{0};
    std::atomic<std::uint64_t> clockTicks{0};
    std::atomic<std::int64_t> lastClockUnixMs{0}, lastLightBeatUnixMs{0};
    std::atomic<std::int64_t> lastClockSteadyNs{0};
    // Last tick arrivals in sound card seconds; the tempo is a linear fit over
    // them (two beats), which removes most arrival jitter.
    static constexpr std::size_t kTempoHistory = 48;
    std::array<double, kTempoHistory> tickCardSeconds{};
    std::mutex tickMutex;
    std::uint64_t tickRun = 0;
    std::optional<std::uint64_t> tickGeneration;
    double predicted = 0, lastOutput = 0, period = 0;
    std::atomic<double> measuredBpm{0};

    // Fit once per input, including while only listening. New destinations immediately
    // share the existing phase. Keep the 2 ms scheduling margin after eight ticks.
    double ObserveTick(double arrival, std::int64_t eventNs, std::optional<std::uint64_t> generation) noexcept {
        std::lock_guard<std::mutex> lock(tickMutex);
        const auto previous = lastClockSteadyNs.exchange(eventNs, std::memory_order_relaxed);
        if (!previous || eventNs < previous || eventNs - previous > kClockTimeoutNs || generation != tickGeneration)
            tickRun = 0;
        tickGeneration = generation;
        double output = arrival;
        if (tickRun >= 8 && period > 0)
            output = std::max({arrival, predicted + 0.002, lastOutput + period / 2});
        lastOutput = output;
        tickCardSeconds[tickRun++ % kTempoHistory] = arrival;
        const auto n = static_cast<std::size_t>(std::min<std::uint64_t>(tickRun, kTempoHistory));
        const auto first = tickRun - n;
        const double origin = tickCardSeconds[first % kTempoHistory];
        double sx = 0, sy = 0, sxx = 0, sxy = 0;
        for (std::size_t i = 0; i < n; ++i) {
            const double x = static_cast<double>(i);
            const double y = tickCardSeconds[(first + i) % kTempoHistory] - origin;
            sx += x; sy += y; sxx += x * x; sxy += x * y;
        }
        const double denominator = static_cast<double>(n) * sxx - sx * sx;
        period = denominator > 0 ? (n * sxy - sx * sy) / denominator : 0;
        predicted = origin + (sy - period * sx) / n + period * n;
        measuredBpm.store(n >= 3 && period > 0 ? 60.0 / (24.0 * period) : 0, std::memory_order_relaxed);
        return output;
    }
    std::atomic<std::int64_t> lastClockSentSteadyNs{0};
    std::atomic<int> transport{TransportNone};
    std::atomic<std::int64_t> transportUnixMs{0};
    std::atomic<std::uint64_t> activeSensing{0};
    std::atomic<std::int64_t> lastActiveSensingUnixMs{0};

    // One port's messages arrive in order on one receive path, so relaxed
    // atomics are enough; a rare race only skews one tempo sample.
    // cardSeconds: event time on the sound card timebase, so the measured
    // tempo is the tempo the audio hears.
    double Observe(const std::uint32_t* words, std::size_t count, std::int64_t steadyNs, std::int64_t unixMs, double cardSeconds,
                 bool fromService, std::optional<double> frame, std::uint64_t generation) noexcept {
        incoming.Capture(words, count, steadyNs, unixMs, fromService, frame, generation);
        const auto word0 = words[0];
        received.fetch_add(1, std::memory_order_relaxed);
        lastReceivedUnixMs.store(unixMs, std::memory_order_relaxed);
        const auto status = midi_ump::Type(word0) == 0x1 ? static_cast<int>((word0 >> 16) & 0xFF) : 0;
        if (status == 0xF8) {
            clockTicks.fetch_add(1, std::memory_order_relaxed);
            lastClockUnixMs.store(unixMs, std::memory_order_relaxed);
            return ObserveTick(cardSeconds, steadyNs, frame ? std::optional<std::uint64_t>(generation) : std::nullopt);
        }
        if (status == 0xFE) {
            activeSensing.fetch_add(1, std::memory_order_relaxed);
            lastActiveSensingUnixMs.store(unixMs, std::memory_order_relaxed);
            return cardSeconds;
        }
        if (status == 0xFA || status == 0xFB || status == 0xFC) {
            std::lock_guard<std::mutex> lock(tickMutex);
            tickRun = 0;
            measuredBpm.store(0, std::memory_order_relaxed);
            transport.store(status == 0xFA ? TransportStart : status == 0xFB ? TransportContinue : TransportStop,
                std::memory_order_relaxed);
            transportUnixMs.store(unixMs, std::memory_order_relaxed);
        }
        activity.fetch_add(1, std::memory_order_relaxed);
        lastActivityUnixMs.store(unixMs, std::memory_order_relaxed);
        return cardSeconds;
    }
};

namespace {
template <class Counters>
struct PortTarget {
    std::uint64_t cookie = 0;
    std::uint8_t group = 0;
    bool destination = false;
    Counters* counters = nullptr;
    Counters* boundCounters = nullptr;
};

struct FrameEvent {
    double frame;
    std::uint64_t generation;
};

// Only the observer allocates storage. Never wait for a reader on a MIDI thread.
// A missing observer (including a crashed client) automatically ends collection.
struct ClockProbe {
    static constexpr std::size_t capacity = 512;
    std::atomic<std::int64_t> until{0};
    std::atomic<std::uint64_t> skipped{0};
    std::mutex mutex;
    std::vector<MidiClockSample> ring;
    std::uint64_t cursor = 0;
    std::int64_t session = 0;

    bool active(std::int64_t now) const noexcept {
        return now < until.load(std::memory_order_relaxed);
    }
    void record(MidiClockSample sample) noexcept {
        std::unique_lock<std::mutex> lock(mutex, std::try_to_lock);
        if (!lock) { skipped.fetch_add(1, std::memory_order_relaxed); return; }
        if (!active(sample.observedNs) || sample.observedNs < session) return;
        ring[cursor++ % capacity] = sample;
    }
    void read(MidiClockTrace& trace, std::int64_t now, std::uint64_t after) {
        trace.samples.reserve(capacity);
        std::lock_guard<std::mutex> lock(mutex);
        if (!active(now)) {
            ring.resize(capacity);
            session = now;
            cursor = 0;
            skipped.store(0, std::memory_order_relaxed);
        }
        until.store(now + 2'000'000'000, std::memory_order_relaxed);
        trace.session = session;
        trace.cursor = cursor;
        trace.missed = skipped.load(std::memory_order_relaxed);
        auto first = cursor > capacity ? cursor - capacity : 0;
        if (after <= cursor) first = std::max(first, after);
        for (auto i = first; i < cursor; ++i) trace.samples.push_back(ring[i % capacity]);
    }
};

std::uint64_t sourceKey(std::uint64_t cookie, std::uint8_t group) {
    return (cookie << 4) | (group & 0x0F);
}

std::string endpointKey(const std::string& endpointId) { return "endpoint:" + endpointId; }

std::string virtualKey(const std::string& id, bool toEngine) {
    return std::string("midi:virtual:") + id + (toEngine ? ":in" : ":out");
}

struct PresentPort {
    std::string endpointId;
    std::uint8_t group = 0;
    bool source = false;
    bool destination = false;
};
}

namespace midi_patchbay_json {
bool decodeLearnBinding(const Json& value, MidiClockLearnBinding& binding, std::string& error) {
    if (!value.is_object() || !value.contains("port") || !value["port"].is_string() ||
        !value.contains("status") || !value["status"].is_number_integer() ||
        !value.contains("data1") || !value["data1"].is_number_integer()) {
        error = "MIDI clock learn binding requires port, status and data1";
        return false;
    }
    binding.portId = value["port"].get<std::string>();
    binding.status = value["status"].get<std::uint8_t>();
    binding.data1 = value["data1"].get<std::uint8_t>();
    if (value.contains("channel") && !value["channel"].is_null()) binding.channel = value["channel"].get<std::uint8_t>();
    if (value.contains("data2") && !value["data2"].is_null()) binding.data2 = value["data2"].get<std::uint8_t>();
    return true;
}

Json encodeLearnBinding(const MidiClockLearnBinding& binding) {
    return {{"port", binding.portId}, {"status", binding.status},
        {"channel", binding.channel ? Json(*binding.channel) : Json(nullptr)}, {"data1", binding.data1},
        {"data2", binding.data2 ? Json(*binding.data2) : Json(nullptr)}};
}

bool Decode(const std::string& text, MidiPatchbayConfiguration& configuration, std::string& error) {
    Json body;
    try {
        body = Json::parse(text);
    } catch (const Json::exception&) {
        error = "MIDI configuration is not valid JSON";
        return false;
    }
    if (!body.is_object()) { error = "MIDI configuration must be an object"; return false; }
    for (const auto& entry : body.items())
        if (entry.key() != "version" && entry.key() != "virtualPorts" && entry.key() != "routes" &&
            entry.key() != "engineClock" && entry.key() != "bridge") {
            error = "Unknown MIDI configuration field " + entry.key();
            return false;
        }
    if (body.contains("version") && body["version"] != 1) { error = "Unsupported MIDI configuration version"; return false; }
    if (!body.contains("virtualPorts") || !body["virtualPorts"].is_array() ||
        !body.contains("routes") || !body["routes"].is_array()) {
        error = "MIDI configuration requires virtualPorts and routes arrays";
        return false;
    }
    MidiPatchbayConfiguration decoded;
    for (const auto& item : body["virtualPorts"]) {
        bool valid = item.is_object() && item.contains("id") && item["id"].is_string() &&
            item.contains("name") && item["name"].is_string();
        if (valid)
            for (const auto& entry : item.items())
                if (entry.key() != "id" && entry.key() != "name" &&
                    !((entry.key() == "input" || entry.key() == "output") && entry.value().is_boolean()))
                    valid = false;
        if (!valid) {
            error = "Each virtual MIDI port requires id and name strings and accepts input and output booleans";
            return false;
        }
        decoded.virtualPorts.push_back({item["id"].get<std::string>(), item["name"].get<std::string>(),
            item.value("input", true), item.value("output", true)});
    }
    if (body.contains("bridge")) {
        const auto& bridge = body["bridge"];
        if (!bridge.is_object() || bridge.size() != 2 || !bridge.contains("enabled") ||
            !bridge["enabled"].is_boolean() || !bridge.contains("ports") || !bridge["ports"].is_array()) {
            error = "bridge requires enabled boolean and ports array"; return false;
        }
        decoded.bridge.enabled = bridge["enabled"].get<bool>();
        for (const auto& port : bridge["ports"]) {
            if (!port.is_object() || port.size() != 3 || !port.contains("id") || !port["id"].is_string() ||
                !port.contains("name") || !port["name"].is_string() || !port.contains("portId") || !port["portId"].is_string()) {
                error = "Bridge ports require id, name and portId strings"; return false;
            }
            decoded.bridge.ports.push_back({port["id"].get<std::string>(), port["name"].get<std::string>(), port["portId"].get<std::string>()});
        }
    }
    for (const auto& item : body["routes"]) {
        MidiRoute route;
        if (!decodeRoute(item, route, error)) return false;
        decoded.routes.push_back(std::move(route));
    }
    if (body.contains("engineClock")) {
        const auto& clock = body["engineClock"];
        if (!clock.is_object() || !clock.contains("bpm") || !clock["bpm"].is_number()) {
            error = "engineClock requires a numeric bpm";
            return false;
        }
        decoded.engineClockBpm = clock["bpm"].get<double>();
        for (const auto& entry : clock.items()) {
            if (entry.key() == "bpm") continue;
            if (entry.key() == "mode" && entry.value().is_string()) decoded.engineClockMode = entry.value().get<std::string>();
            else if (entry.key() == "source" && (entry.value().is_null() || entry.value().is_string()))
                decoded.engineClockSource = entry.value().is_string() ? entry.value().get<std::string>() : std::string{};
            else if (entry.key() == "ratio" && entry.value().is_number()) decoded.engineClockRatio = entry.value().get<double>();
            else if (entry.key() == "learn" && entry.value().is_object()) {
                for (const auto& signal : entry.value().items()) {
                    if (signal.key() != "beat" && signal.key() != "start" && signal.key() != "stop" && signal.key() != "continue") {
                        error = "engineClock learn slots must be beat, start, stop or continue"; return false;
                    }
                    MidiClockLearnBinding binding;
                    if (!decodeLearnBinding(signal.value(), binding, error)) return false;
                    decoded.engineClockLearn[signal.key()] = std::move(binding);
                }
            }
            else { error = "engineClock accepts bpm, mode, source, ratio and learn"; return false; }
        }
    }
    configuration = std::move(decoded);
    return true;
}

std::string Encode(const MidiPatchbayConfiguration& configuration) {
    Json ports = Json::array();
    for (const auto& port : configuration.virtualPorts)
        ports.push_back({{"id", port.id}, {"name", port.name}, {"input", port.input}, {"output", port.output}});
    Json bridgePorts = Json::array();
    for (const auto& port : configuration.bridge.ports)
        bridgePorts.push_back({{"id", port.id}, {"name", port.name}, {"portId", port.portId}});
    Json routes = Json::array();
    for (const auto& route : configuration.routes) routes.push_back(encodeRoute(route));
    Json learn = Json::object();
    for (const auto& entry : configuration.engineClockLearn) learn[entry.first] = encodeLearnBinding(entry.second);
    Json document{{"version", 1}, {"bridge", {{"enabled", configuration.bridge.enabled}, {"ports", std::move(bridgePorts)}}}, {"virtualPorts", std::move(ports)}, {"routes", std::move(routes)},
        {"engineClock", {{"bpm", configuration.engineClockBpm}, {"mode", configuration.engineClockMode},
            {"source", configuration.engineClockSource.empty() ? Json(nullptr) : Json(configuration.engineClockSource)},
            {"learn", std::move(learn)}}}};
    if (configuration.engineClockRatio != 1.0) document["engineClock"]["ratio"] = configuration.engineClockRatio;
    return document.dump(2);
}
}

namespace {
bool mixxxClock(const std::string& mode) {
    return mode == "mixxx" || mode == "mixxx-sync";
}

// Updated only by the input callback, before the per-output handoff. One
// command occupies one slot even at a boundary. Never count wall time.
struct PatternCycle {
    static constexpr int waiting = -1, firstTick = -2;
    const unsigned length;
    const bool startOnly;
    std::atomic<int> remaining;
    explicit PatternCycle(const MidiRoute& route)
        : length(route.restartTicks), startOnly(route.startOnly), remaining(route.startOnFirstTick ? firstTick : waiting) {}
    enum class Action { None, Start, Restart };
    Action advance(std::uint32_t word) noexcept {
        const auto type = midi_ump::Category(word);
        if (type == midi_ump::Start) remaining.store(static_cast<int>(length), std::memory_order_relaxed);
        if (type == midi_ump::Stop) remaining.store(waiting, std::memory_order_relaxed);
        if (type != midi_ump::Clock) return Action::None;
        const int left = remaining.load(std::memory_order_relaxed);
        if (left == waiting) return Action::None;
        remaining.store((left > 0 ? left : static_cast<int>(length)) - 1, std::memory_order_relaxed);
        if (left == firstTick) return Action::Start;
        if (left > 0) return Action::None;
        return startOnly ? Action::Start : Action::Restart;
    }
};

// The input callback publishes just the newest beat. Only PumpClock reads
// and advances the subdivision, including across routing-table edits.
struct MixxxClock {
    std::atomic<std::int64_t> incoming{0};
    std::int64_t beat = 0;
    std::int64_t interval = 0;
    std::uint64_t generation = 0;
    int tick = 24;
    bool resync = false;  // clockMutex_
};
}

struct MidiPatchbay::Runtime : std::enable_shared_from_this<Runtime> {
    // Monitor-only snapshots share route lifetime. Packets keep their snapshot
    // alive, so the reverse reference to each output must be weak.
    std::shared_ptr<std::atomic<bool>> active = std::make_shared<std::atomic<bool>>(true);
    std::vector<std::weak_ptr<Output>> outputs;
    mutable ClockProbe probe;
    std::shared_ptr<MidiRoutingGraph> graph;
    std::unordered_map<std::uint64_t, std::size_t> sourceIndices;  // by sourceKey(cookie, group)
    std::vector<PortTarget<PortCounters>> targets;                  // by port index
    std::vector<std::shared_ptr<PortCounters>> counters;            // by port index
    std::vector<std::shared_ptr<PatternCycle>> cycles;
    std::vector<const PatternCycle*> engineCycles, linkCycles;  // by generated clock
    // Windows cannot retract a Start once submitted. Leave the generator
    // cursor at a transport boundary until that tick is due.
    bool nextTickStartsPattern(bool link = false) const noexcept {
        for (const auto* cycle : link ? linkCycles : engineCycles) {
            const auto left = cycle->remaining.load(std::memory_order_relaxed);
            if (left == 0 || left == PatternCycle::firstTick) return true;
        }
        return false;
    }
    std::vector<std::string> routeIds;
    std::vector<std::string> portIds;
#ifdef TIMOX_MIDI_LINK
    std::shared_ptr<MixxxLinkPeer> peer;
    std::optional<std::size_t> peerInput;
    std::shared_ptr<MidiLinkSession> linkSession;
    std::shared_ptr<MidiLinkLead> lead;
    std::optional<std::size_t> mixxxOutput;
    mutable std::int64_t nextMixxxNs = 0;
    std::shared_ptr<MidiLinkTransport> engineLink;  // set when the generator uses the session
    std::shared_ptr<MidiLinkBridge> linkBridge;     // set when a route starts from the Link clock
#endif
    std::optional<std::size_t> mixxxIndex;
    std::shared_ptr<MixxxClock> mixxx;
    std::optional<std::size_t> externalClockIndex;
    double clockRatio = 1.0;
    std::map<std::string, MidiClockLearnBinding> learnBindings;
    std::unordered_map<std::uint64_t, std::size_t> sourceCookies;
    std::unordered_map<std::size_t, std::size_t> bridgeSources; // ordinary index -> alias index
    std::vector<bool> bridgePorts;
    bool bridgeEnabled = false;
    std::size_t engineClockIndex = 0;
    std::size_t linkClockIndex = 0;
    struct ReclockTarget { std::size_t routeIndex, destination; std::shared_ptr<std::atomic<std::uint64_t>> sent; };
    std::vector<std::vector<ReclockTarget>> reclocks;               // by source port index
};

// One preallocated MPSC ring per routed endpoint. Never wait for an endpoint
// on a MIDI input or clock thread. Only the consumer calls the transport.
struct MidiPatchbay::Output {
    struct Packet {
        std::shared_ptr<const Runtime> runtime;
        std::array<std::uint32_t, 4> words{};
        std::size_t count, route, source, destination;
        std::uint32_t original;
        std::int64_t start, deadline, origin;
        std::optional<std::uint64_t> generation;
        std::shared_ptr<std::atomic<std::uint64_t>> corrected;
        bool measuring, direct, finalStop;
        PatternCycle::Action action = PatternCycle::Action::None;
    };
    struct Slot { Packet packet{}; std::atomic<bool> ready{false}; };
    static constexpr unsigned capacity = 64;
    std::array<Slot, capacity> slots;
    std::atomic<unsigned> head{0}, tail{0};
    std::atomic<std::uint64_t> wake{0};
    std::atomic<bool> stopped{false};
    std::int64_t discardThrough = -1; // consumer only
    MidiPatchbay& owner;
    std::thread thread;

    explicit Output(MidiPatchbay& bay) : owner(bay) {
        std::promise<bool> started;
        auto ready = started.get_future();
        thread = std::thread([this, &started] {
            const bool ok = owner.backend_->BeginOutputThread();
            started.set_value(ok);
            if (!ok) return;
            drain();
            owner.backend_->EndOutputThread();
        });
        if (!ready.get()) {
            thread.join();
            throw std::runtime_error("MIDI output thread initialization failed");
        }
    }
    void signal() noexcept {
        wake.fetch_add(1, std::memory_order_release);
        wake.notify_one();
    }
    void stop() noexcept {
        stopped.store(true);
        signal();
        if (thread.joinable()) thread.join();
    }
    ~Output() { stop(); }

    bool submit(Packet packet) noexcept {
        auto ticket = head.load(std::memory_order_relaxed);
        do {
            if (stopped.load() || ticket - tail.load(std::memory_order_acquire) >= capacity) return false;
        } while (!head.compare_exchange_weak(ticket, ticket + 1, std::memory_order_relaxed));
        auto& slot = slots[ticket % capacity];
        slot.packet = std::move(packet);
        slot.ready.store(true, std::memory_order_release);
        signal();
        return true;
    }
    void drain() noexcept {
        unsigned index = 0;
        for (;;) {
            auto observed = wake.load(std::memory_order_acquire);
            if (stopped.load()) {
                // A removed destination can still own the outgoing clock's final Stop.
                for (auto& pending : slots)
                    if (pending.ready.load(std::memory_order_acquire) && pending.packet.finalStop)
                        send(pending.packet);
                return;
            }
            auto& slot = slots[index % capacity];
            if (!slot.ready.load(std::memory_order_acquire)) {
                wake.wait(observed, std::memory_order_acquire);
                continue;
            }
            auto packet = std::move(slot.packet);
            slot.ready.store(false, std::memory_order_relaxed);
            tail.store(++index, std::memory_order_release);
            send(packet);
        }
    }
    void send(const Packet& p) noexcept {
        const auto& runtime = p.runtime;
        if (!runtime || (!p.finalStop && !runtime->active->load())) return;
        const auto& target = runtime->targets[p.destination];
        bool valid = p.start > discardThrough;
        if (valid && p.generation) {
            const auto card = owner.timebase_->Current();
            valid = card.referenceRunning && card.generation == *p.generation;
        }
        if (valid && p.action != PatternCycle::Action::None) {
            // Keep the entire sequence on this destination's worker.
            auto control = p;
            control.action = PatternCycle::Action::None;
            control.corrected.reset();
            control.measuring = control.direct = false;
            if (p.action == PatternCycle::Action::Restart) {
                control.words[0] = midi_ump::WithGroup(0x10FC0000u, target.group);
                send(control);
            }
            control.words[0] = midi_ump::WithGroup(0x10FA0000u, target.group);
            send(control);
            valid = p.start > discardThrough;
        }
        const auto at = owner.steadyNs_();
        using Result = MidiBackend::OutputResult;
        const auto result = valid ? owner.backend_->SendOutput(target.cookie, p.words.data(), p.count, p.deadline)
                                  : Result::Refused;
        const bool sent = result == Result::Sent;
        // A refused message says nothing about the next one (possibly Stop).
        const auto finished = p.measuring || result == Result::Closed ? owner.steadyNs_() : 0;
        if (result == Result::Closed) discardThrough = finished;
        if (p.measuring) runtime->probe.record({p.source, p.destination, p.deadline > 0 ? p.deadline : at,
            at, false, sent, p.deadline > 0, p.origin, p.route, valid ? finished - at : -1, at - p.start});
        if (!sent) { target.counters->refused.fetch_add(1, std::memory_order_relaxed); return; }
        if (p.corrected) p.corrected->fetch_add(1, std::memory_order_relaxed);
        else if (p.direct) runtime->graph->RecordForwarded(p.route, p.original);
        const auto wall = owner.unixMs_();
        for (auto* counters : {target.counters, target.boundCounters}) {
            if (!counters) continue;
            counters->Sent(p.words.data(), p.count, at, wall, p.deadline);
        }
    }
};

// Sends to the destination port's connection, on that port's group.
class MidiPatchbay::BackendSink final : public MidiOutputSink {
public:
    bool direct = true;
    bool finalStop = false;
    bool synchronizedOnly = false;
    std::optional<std::uint64_t> generation;
    std::shared_ptr<std::atomic<std::uint64_t>> corrected;
    const Runtime* runtime_ = nullptr;
    std::uint32_t original_ = 0;
    void measure(const Runtime& runtime, std::uint32_t original, std::size_t source, MidiPatchbay::TimeSource time, std::int64_t origin = 0) noexcept {
        runtime_ = &runtime;
        original_ = original;
        probe_ = &runtime.probe;
        source_ = source;
        time_ = time;
        origin_ = origin;
    }
    // atHostNs: 0 sends now, otherwise schedules for that host time.
    BackendSink(MidiBackend& backend, const std::vector<PortTarget<PortCounters>>& targets,
                std::int64_t steadyNs, std::int64_t unixMs, std::int64_t atHostNs = 0,
                AudioTimebase* timebase = nullptr, const FrameEvent* event = nullptr,
                const std::vector<bool>* bridgePorts = nullptr)
        : backend_(backend), targets_(targets), steadyNs_(steadyNs), unixMs_(unixMs), atHostNs_(atHostNs),
          timebase_(timebase), event_(event), bridgePorts_(bridgePorts) {}
    bool Send(std::size_t routeIndex, std::size_t destinationIndex, const std::uint32_t* words, std::size_t count) noexcept override {
        if (destinationIndex >= targets_.size() || !targets_[destinationIndex].destination || count == 0 || count > 4)
            return false;
        std::uint32_t message[4];
        for (std::size_t i = 0; i < count; ++i) message[i] = words[i];
        message[0] = midi_ump::WithGroup(message[0], targets_[destinationIndex].group);
        const auto cookie = targets_[destinationIndex].cookie;
        auto deadline = atHostNs_;
        const bool synchronized = !bridgePorts_ || (destinationIndex < bridgePorts_->size() && (*bridgePorts_)[destinationIndex]);
        if (synchronizedOnly && !synchronized) return false;
        // An immediate Stop must still reach a synchronized output after ASIO disappears.
        if (bridgePorts_ && synchronized && !event_ && midi_ump::Category(message[0]) != midi_ump::Stop) return false;
        if (event_ && synchronized) {
            const auto mapping = timebase_->Current();
            if (!mapping.referenceRunning || mapping.generation != event_->generation) return false;
            deadline = mapping.HostNs(event_->frame / mapping.nominalRate);
            if (deadline <= steadyNs_ && atHostNs_ == 0) deadline = 0;
        }
        const auto action = runtime_ && !runtime_->cycles.empty() && runtime_->cycles[routeIndex]
            ? runtime_->cycles[routeIndex]->advance(message[0]) : PatternCycle::Action::None;
        const bool measuring = probe_ && isClockTick(message[0]) && probe_->active(steadyNs_);
        if (runtime_ && !runtime_->outputs.empty()) {
            const auto output = runtime_->outputs[destinationIndex].lock();
            Output::Packet p{runtime_->shared_from_this(), {}, count, routeIndex, source_, destinationIndex,
                original_, steadyNs_, deadline, origin_, {}, corrected, measuring, direct, finalStop, action};
            if (event_ && synchronized) p.generation = event_->generation;
            else if (generation) p.generation = generation;
            std::copy_n(message, count, p.words.begin());
            if (!output || !output->submit(std::move(p))) {
                targets_[destinationIndex].counters->refused.fetch_add(1, std::memory_order_relaxed);
                if (measuring) probe_->record({source_, destinationIndex, deadline ? deadline : steadyNs_,
                    steadyNs_, false, false, deadline > 0, origin_, routeIndex, -1, -1});
            }
            // The consumer records forwarding only after the actual backend call.
            return false;
        }
        if (action != PatternCycle::Action::None) {
            const auto control = [&](std::uint32_t status) {
                const auto word = midi_ump::WithGroup(status, targets_[destinationIndex].group);
                if (backend_.SendOutput(cookie, &word, 1, deadline) != MidiBackend::OutputResult::Sent) {
                    targets_[destinationIndex].counters->refused.fetch_add(1, std::memory_order_relaxed);
                    return;
                }
                for (auto* c : {targets_[destinationIndex].counters, targets_[destinationIndex].boundCounters})
                    if (c) c->Sent(&word, 1, time_ ? time_() : steadyNs_, unixMs_, deadline);
            };
            if (action == PatternCycle::Action::Restart) control(0x10FC0000u);
            control(0x10FA0000u);
        }
        const auto submission = time_ ? time_() : steadyNs_;
        const bool sent = deadline > 0 ? backend_.SendAt(cookie, message, count, deadline)
                                        : backend_.Send(cookie, message, count);
        if (measuring) probe_->record({source_, destinationIndex, deadline > 0 ? deadline : submission,
            submission, false, sent, deadline > 0, origin_, routeIndex, time_() - submission});
        if (sent) for (auto* counters : {targets_[destinationIndex].counters, targets_[destinationIndex].boundCounters}) {
            if (!counters) continue;
            counters->Sent(message, count, submission, unixMs_, deadline);
        }
        return sent;
    }
private:
    ClockProbe* probe_ = nullptr;
    std::size_t source_ = 0;
    MidiPatchbay::TimeSource time_ = nullptr;
    std::int64_t origin_ = 0;
    MidiBackend& backend_;
    const std::vector<PortTarget<PortCounters>>& targets_;
    std::int64_t steadyNs_;
    std::int64_t unixMs_;
    std::int64_t atHostNs_;
    AudioTimebase* timebase_;
    const FrameEvent* event_;
    const std::vector<bool>* bridgePorts_;
};

bool MidiPatchbay::generatedClock(const std::string& portId) noexcept {
    return portId == kEngineClockPort || portId == kLinkClockPort || portId == kLinkMixxxPort;
}

bool MidiPatchbay::ParsePortId(const std::string& portId, std::uint8_t& group, std::string& endpointId) {
    if (!startsWith(portId, kPortPrefix)) return false;
    const auto start = std::char_traits<char>::length(kPortPrefix);
    const auto colon = portId.find(':', start);
    if (colon == std::string::npos || colon == start || colon - start > 2 || colon + 1 >= portId.size()) return false;
    int value = 0;
    for (auto i = start; i < colon; ++i) {
        if (portId[i] < '0' || portId[i] > '9') return false;
        value = value * 10 + (portId[i] - '0');
    }
    if (value < 1 || value > 16 || (colon - start == 2 && portId[start] == '0')) return false;
    group = static_cast<std::uint8_t>(value - 1);
    endpointId = portId.substr(colon + 1);
    return true;
}

std::string MidiPatchbay::PortId(std::uint8_t group, const std::string& endpointId) {
    return kPortPrefix + std::to_string(group + 1) + ":" + endpointId;
}

MidiPatchbay::MidiPatchbay(std::unique_ptr<MidiBackend> backend, std::filesystem::path storePath,
    std::string unavailableReason, Ports ports)
    : backend_(std::move(backend)), storePath_(std::move(storePath)),
      unavailableReason_(std::move(unavailableReason)), ports_(ports), steadyNs_(nowSteadyNs), unixMs_(nowUnixMs) {
    if (backend_)
        backend_->SetReceiveHandler([this](std::uint64_t cookie, const std::uint32_t* words, std::size_t count, std::int64_t hostNs) {
            OnReceive(cookie, words, count, hostNs);
        });
    else if (unavailableReason_.empty())
        unavailableReason_ = "No MIDI backend is available";
}

MidiPatchbay::~MidiPatchbay() { Stop(); }

void MidiPatchbay::SetTimeSourcesForTesting(TimeSource steadyNs, TimeSource unixMs) noexcept {
    steadyNs_ = steadyNs;
    unixMs_ = unixMs;
    clockThreadEnabled_ = false;
}

bool MidiPatchbay::ValidateConfiguration(const MidiPatchbayConfiguration& configuration, std::string& error) const {
    if (ports_ == Ports::ExistingOnly) {
        bool legacy = !configuration.virtualPorts.empty() || startsWith(configuration.engineClockSource, kVirtualPrefix);
        for (const auto& signal : configuration.engineClockLearn)
            legacy |= startsWith(signal.second.portId, kVirtualPrefix);
        if (legacy) {
            error = "Use the TimoxVasio endpoint or an existing MIDI device. Loopback creation is disabled.";
            return false;
        }
    }
    return Validate(configuration, error);
}

bool MidiPatchbay::Validate(const MidiPatchbayConfiguration& configuration, std::string& error) {
    if (configuration.virtualPorts.size() > kMaximumVirtualPorts) {
        error = "At most 64 virtual MIDI ports are supported";
        return false;
    }
    if (configuration.routes.size() > kMaximumRoutes) {
        error = "At most 512 MIDI routes are supported";
        return false;
    }
    std::set<std::string> virtualIds, names, routeIds;
    for (const auto& port : configuration.virtualPorts) {
        if (!validVirtualId(port.id)) {
            error = "Virtual MIDI port ids use 1 to 24 lowercase letters, digits or hyphens";
            return false;
        }
        if (!port.input && !port.output) {
            error = "Virtual MIDI port " + port.id + " needs its In port, its Out port or both";
            return false;
        }
        if (!validDisplayName(port.name)) {
            error = "Virtual MIDI port names use 1 to 24 printable ASCII characters without edge spaces";
            return false;
        }
        if (!virtualIds.insert(port.id).second || !names.insert(port.name).second) {
            error = "Virtual MIDI port ids and names must be unique";
            return false;
        }
    }
    if (configuration.bridge.ports.size() > kMaximumVirtualPorts) {
        error = "At most 64 bridge ports are supported"; return false;
    }
    std::set<std::string> bridgeIds, boundPorts;
    for (const auto& port : configuration.bridge.ports) {
        std::uint8_t group = 0;
        std::string endpoint;
        if (!validVirtualId(port.id) || !validDisplayName(port.name) ||
            !bridgeIds.insert(port.id).second || !boundPorts.insert(port.portId).second) {
            error = "Bridge ports require valid ids/names and unique ids and bound ports"; return false;
        }
        if (startsWith(port.portId, kVirtualPrefix)) {
            if (!virtualIds.count(port.portId.substr(std::char_traits<char>::length(kVirtualPrefix)))) {
                error = "Bridge binding references an undefined virtual port"; return false;
            }
        } else if (!ParsePortId(port.portId, group, endpoint)) {
            error = "Bridge bindings must reference ordinary MIDI ports"; return false;
        }
    }
    if (!(configuration.engineClockBpm >= 20.0 && configuration.engineClockBpm <= 300.0)) {
        error = "The engine clock tempo must be between 20 and 300 BPM";
        return false;
    }
    if (configuration.engineClockRatio != 1.0 && (configuration.engineClockMode != "midi-clock" ||
        (configuration.engineClockRatio != 0.5 && configuration.engineClockRatio != 2.0))) {
        error = "The clock ratio must be 0.5, 1 or 2 and only applies to an external MIDI Clock";
        return false;
    }
    if (configuration.engineClockMode != "manual" && configuration.engineClockMode != "midi-clock" &&
        configuration.engineClockMode != "midi-learn" && configuration.engineClockMode != "mixxx"
#ifdef TIMOX_MIDI_LINK
        && configuration.engineClockMode != "link-lead" && configuration.engineClockMode != "mixxx-sync" && configuration.engineClockMode != "link" && configuration.engineClockMode != "mixxx-link"
#endif
    ) {
        error = "Unsupported MIDI clock mode";
        return false;
    }
    if (mixxxClock(configuration.engineClockMode) || configuration.engineClockMode == "midi-clock" || configuration.engineClockMode == "link-lead" || configuration.engineClockMode == "mixxx-link") {
        std::uint8_t group = 0;
        std::string endpoint;
        const bool mixxxVirtual = configuration.engineClockMode == "mixxx-link" &&
            startsWith(configuration.engineClockSource, kVirtualPrefix) &&
            virtualIds.count(configuration.engineClockSource.substr(std::char_traits<char>::length(kVirtualPrefix)));
        if (!mixxxVirtual && !ParsePortId(configuration.engineClockSource, group, endpoint)) {
            error = "The midi-clock engine mode requires a native MIDI source port";
            return false;
        }
    } else if ((configuration.engineClockMode == "manual" || configuration.engineClockMode == "link") && !configuration.engineClockSource.empty()) {
        error = "The manual engine clock cannot have an external MIDI source";
        return false;
    }
    if (configuration.engineClockMode == "midi-learn" &&
        (!configuration.engineClockLearn.count("beat") || !configuration.engineClockLearn.count("start") ||
         !configuration.engineClockLearn.count("stop"))) {
        error = "The MIDI Learn clock requires beat, start and stop signals";
        return false;
    }
    for (const auto& route : configuration.routes) {
        if (!MidiRoutingGraph::ValidateRoute(route, error)) return false;
        if (route.mixxxPeer) {
            const char* reason = nullptr;
            if (route.sourcePortId != kLinkMixxxPort)
                reason = "Mixxx Link Peer requires the Link to Mixxx source";
            else if (startsWith(route.destinationPortId, kBridgePrefix))
                reason = "Mixxx Link Peer requires a direct MIDI group. The destination uses audio sync.";
            else if (route.deny || !(route.messages & midi_ump::OrdinaryControlChange))
                reason = "Mixxx Link Peer requires an allow filter for Control Change";
            else if (!(route.channelMask & 0x8000))
                reason = "Mixxx Link Peer input filter excludes channel 16";
            else if (route.outputChannel && *route.outputChannel != 15)
                reason = "Mixxx Link Peer cannot remap output away from channel 16";
            if (reason) { error = reason; return false; }
        }
        constexpr auto required = midi_ump::Clock | midi_ump::Start | midi_ump::Stop;
        if (((route.startOnFirstTick || route.startOnly) && !route.restartTicks) || route.restartTicks > 65535 ||
            (route.restartTicks && (route.AllowedTypes() & required) != required)) {
            error = "Pattern restart requires Clock, Start and Stop and a tick interval (1–65535)";
            return false;
        }
        if (!routeIds.insert(route.id).second) { error = "Duplicate MIDI route id " + route.id; return false; }
        if (generatedClock(route.destinationPortId)) {
            error = "MIDI route " + route.id + " cannot send to a generated clock";
            return false;
        }
#ifndef TIMOX_MIDI_LINK
        if (route.sourcePortId == kLinkClockPort || route.sourcePortId == kLinkMixxxPort) {
            error = "Ableton Link is not available in this engine";
            return false;
        }
#endif
        const bool bridgeSource = startsWith(route.sourcePortId, kBridgePrefix);
        const bool bridgeDestination = startsWith(route.destinationPortId, kBridgePrefix);
        if ((bridgeSource || bridgeDestination) &&
            !(bridgeDestination && (bridgeSource || generatedClock(route.sourcePortId)))) {
            error = "Bridge routes must stay inside the synchronized domain"; return false;
        }
        for (const auto* portId : {&route.sourcePortId, &route.destinationPortId}) {
            if (generatedClock(*portId)) continue;
            if (startsWith(*portId, kBridgePrefix)) {
                if (!bridgeIds.count(portId->substr(std::char_traits<char>::length(kBridgePrefix)))) {
                    error = "MIDI route references an undefined bridge port"; return false;
                }
            } else if (startsWith(*portId, kVirtualPrefix)) {
                if (!virtualIds.count(portId->substr(std::char_traits<char>::length(kVirtualPrefix)))) {
                    error = "MIDI route " + route.id + " references undefined virtual port " + *portId;
                    return false;
                }
            } else {
                std::uint8_t group = 0;
                std::string endpointId;
                if (!ParsePortId(*portId, group, endpointId)) {
                    error = "MIDI route " + route.id + " requires an existing MIDI port ID or the engine clock as a source";
                    return false;
                }
            }
        }
    }
    return true;
}

// Keep native Windows endpoints (including existing Windows loopback devices).
// Only the isolated SDK test harness needs to synthesize its own ports.
static void removeLegacyVirtualPorts(MidiPatchbayConfiguration& config) {
    std::set<std::string> removed;
    for (const auto& port : config.virtualPorts) removed.insert(MidiPatchbay::kVirtualPrefix + port.id);
    config.virtualPorts.clear();
    auto& bindings = config.bridge.ports;
    for (const auto& binding : bindings)
        if (removed.count(binding.portId)) removed.insert(MidiPatchbay::kBridgePrefix + binding.id);
    bindings.erase(std::remove_if(bindings.begin(), bindings.end(), [&](const auto& binding) {
        return removed.count(binding.portId);
    }), bindings.end());
    auto& routes = config.routes;
    routes.erase(std::remove_if(routes.begin(), routes.end(), [&](const auto& route) {
        return removed.count(route.sourcePortId) || removed.count(route.destinationPortId);
    }), routes.end());
    auto& learn = config.engineClockLearn;
    for (auto it = learn.begin(); it != learn.end();)
        if (removed.count(it->second.portId)) it = learn.erase(it);
        else ++it;
    if (removed.count(config.engineClockSource) || (config.engineClockMode == "midi-learn" &&
        (!learn.count("start") || !learn.count("stop") || !learn.count("beat")))) {
        config.engineClockMode = "manual";
        config.engineClockRatio = 1.0;
        config.engineClockSource.clear();
    }
}

MidiApplyResult MidiPatchbay::Start(const MidiProgress& progress) {
    std::lock_guard<std::mutex> lock(controlMutex_);
    if (!backend_) return {false, unavailableReason_};
    endpoints_.clear();
    enumerationError_.clear();
    if (progress) progress(MidiStage::Enumerate);
    if (!backend_->Enumerate(endpoints_, enumerationError_)) endpoints_.clear();

    if (progress) progress(MidiStage::Load);
    MidiPatchbayConfiguration loaded;
    std::error_code code;
    if (!storePath_.empty() && std::filesystem::exists(storePath_, code)) {
        const auto size = std::filesystem::file_size(storePath_, code);
        if (code || size > kMaximumStoreBytes) return {false, "The MIDI patchbay file has an invalid size"};
        std::ifstream input(storePath_, std::ios::binary);
        std::stringstream buffer;
        buffer << input.rdbuf();
        std::string error;
        if (!input.good() && !input.eof()) return {false, "Unable to read the MIDI patchbay file"};
        if (!midi_patchbay_json::Decode(buffer.str(), loaded, error))
            return {false, "Ignored invalid MIDI patchbay file: " + error};
        const bool migrate = ports_ == Ports::ExistingOnly && !loaded.virtualPorts.empty();
        if (migrate) removeLegacyVirtualPorts(loaded);
        if (!ValidateConfiguration(loaded, error)) return {false, "Ignored invalid MIDI patchbay file: " + error};
        if (migrate) {
            input.close();
            auto backup = storePath_;
            backup += ".before-loopbacks-" + std::to_string(nowUnixMs()) + ".bak";
            if (!std::filesystem::copy_file(storePath_, backup, code))
                return {false, "Unable to back up the legacy MIDI configuration"};
            if (!Save(loaded, error)) return {false, error};
        }
    }
    if (progress) progress(MidiStage::Apply);
    auto result = ApplyLocked(loaded);
    if (!result.success) configuration_ = loaded;  // keep it visible so it can be corrected
    if (clockThreadEnabled_ && !clockThread_.joinable()) {
        { std::lock_guard<std::mutex> wakeLock(clockThreadMutex_); clockThreadStop_ = false; }
        clockThread_ = std::thread([this] { ClockThread(); });
    }
    return result;
}

void MidiPatchbay::ClockThread() {
    // 2 ms wake-ups with a 20 ms look-ahead: ticks are scheduled ahead with a
    // timestamp, so their timing does not depend on when this thread wakes.
    std::unique_lock<std::mutex> lock(clockThreadMutex_);
    std::int64_t nextNotice = 0, expiry = 0;
    bool running = false, reference = false;
    while (!clockThreadStop_) {
        lock.unlock();
        const auto now = steadyNs_();
        PumpClock(now);
        if (now >= nextNotice) {
            nextNotice = now + 250'000'000; // preserve the existing monitor display cadence
            bool active;
            { std::lock_guard<std::mutex> guard(clockMutex_); active = clockRunning_; }
            const auto audio = timebase_->Current().referenceRunning;
            const bool traffic = activityChanged_->exchange(false, std::memory_order_relaxed);
            if (traffic || active != running || audio != reference || (expiry && now >= expiry)) {
                running = active;
                reference = audio;
                if (traffic) expiry = now + kClockTimeoutNs + 1;
                else if (now >= expiry) expiry = 0;
                std::lock_guard<std::mutex> guard(listenerMutex_);
                if (activityListener_) activityListener_();
            }
        }
        lock.lock();
        clockThreadWake_.wait_for(lock, std::chrono::milliseconds(2), [this] { return clockThreadStop_; });
    }
}

void MidiPatchbay::Stop(const MidiProgress& progress) noexcept {
    if (progress) progress(MidiStage::StopClock);
    if (clockThread_.joinable()) {
        { std::lock_guard<std::mutex> wakeLock(clockThreadMutex_); clockThreadStop_ = true; }
        clockThreadWake_.notify_all();
        clockThread_.join();
    }
    std::lock_guard<std::mutex> lock(controlMutex_);
    {
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        EmitFinalStop();
#ifdef TIMOX_MIDI_LINK
        EmitLinkFinalStop();
#endif
        clockRunning_ = false;
        clockTransport_.clear();
        std::lock_guard<std::mutex> runtimeLock(runtimeMutex_);
        if (runtime_) runtime_->active->store(false);
        runtime_.reset();
    }
    if (progress) progress(MidiStage::StopOutputs);
    for (auto& entry : outputs_) entry.second->stop();
    outputs_.clear();
    if (progress) progress(MidiStage::ClosePorts);
    if (backend_)
        for (const auto& entry : connections_) backend_->Close(entry.second.cookie);
    connections_.clear();
}

MidiApplyResult MidiPatchbay::Apply(const MidiPatchbayConfiguration& configuration, bool persist) {
    std::string error;
    if (!ValidateConfiguration(configuration, error)) return {false, error};
    std::lock_guard<std::mutex> lock(controlMutex_);
    if (!backend_) return {false, unavailableReason_};
    auto result = ApplyLocked(configuration);
    if (result.success && persist && !Save(configuration, error))
        return {false, "MIDI routes are active but could not be saved: " + error};
    return result;
}

void MidiPatchbay::Refresh(bool retryConnections, std::optional<std::set<std::string>> monitoredPorts) {
    std::lock_guard<std::mutex> lock(controlMutex_);
    if (!backend_) return;
    // Repeated manual requests for an unchanged monitor set can share the inventory.
    const bool polling = !retryConnections && monitoredPorts && !monitoredPorts->empty();
    if (polling && *monitoredPorts == monitoredPorts_ && steadyNs_() < nextMonitorInventoryNs_) return;
    std::vector<MidiEndpointInfo> endpoints;
    std::string error;
    if (!backend_->Enumerate(endpoints, error)) {
        enumerationError_ = error;
        return;
    }
    nextMonitorInventoryNs_ = steadyNs_() + 1'500'000'000;
    const auto topology = [](const auto& inventory) {
        std::map<std::string, std::pair<bool, bool>> ports;
        for (const auto& endpoint : inventory)
            for (const auto& port : endpoint.ports)
                ports[PortId(port.group, endpoint.endpointId)] = {port.source, port.destination};
        return ports;
    };
    const bool topologyChanged = topology(endpoints_) != topology(endpoints);
    endpoints_ = std::move(endpoints);
    enumerationError_.clear();
    const bool monitorsChanged = monitoredPorts && *monitoredPorts != monitoredPorts_;
    if (monitorsChanged) monitoredPorts_ = std::move(*monitoredPorts);
    if (retryConnections || topologyChanged || monitorsChanged)
        ApplyLocked(configuration_, monitorsChanged && !retryConnections && !topologyChanged);
}

MidiApplyResult MidiPatchbay::ApplyLocked(const MidiPatchbayConfiguration& configuration, bool onlyMonitorsChanged) {
    std::string error;
    if (!ValidateConfiguration(configuration, error)) return {false, error};

    std::map<std::string, PresentPort> present;
    for (const auto& endpoint : endpoints_)
        for (const auto& port : endpoint.ports)
            present[PortId(port.group, endpoint.endpointId)] = {endpoint.endpointId, port.group, port.source, port.destination};
    std::map<std::string, const MidiVirtualPortConfig*> virtualPorts;
    for (const auto& port : configuration.virtualPorts) virtualPorts[kVirtualPrefix + port.id] = &port;
    std::map<std::string, std::string> bindings;
    for (const auto& port : configuration.bridge.ports) bindings[kBridgePrefix + port.id] = port.portId;
    const auto ordinaryId = [&](const std::string& id) -> const std::string& {
        const auto binding = bindings.find(id);
        return binding == bindings.end() ? id : binding->second;
    };
    const auto usable = [&](const std::string& id, bool asSource) {
        if (bindings.count(id) && !configuration.bridge.enabled) return false;
        const auto& portId = ordinaryId(id);
        if (generatedClock(portId)) return asSource;
        const auto application = virtualPorts.find(portId);
        if (application != virtualPorts.end()) return asSource ? application->second->input : application->second->output;
        const auto found = present.find(portId);
        return found != present.end() && (asSource ? found->second.source : found->second.destination);
    };

    // A route is live only when its source can send and its destination can
    // receive; otherwise it stays configured but inactive.
    for (const auto& peer : configuration.routes) {
        if (!peer.enabled || !peer.mixxxPeer) continue;
        const auto& id = peer.destinationPortId;
        if (usable(id, false) && !usable(id, true))
            return {false, "Mixxx Link Peer requires a duplex group"};
        const auto& mode = configuration.engineClockMode;
        if (mode == "link-lead" || mode == "mixxx-link" || mode == "mixxx-sync" ||
                configuration.engineClockSource == id)
            return {false, "Release the MIDI clock source before enabling Mixxx Link Peer"};
        for (const auto& binding : configuration.engineClockLearn)
            if (mode == "midi-learn" && binding.second.portId == id)
                return {false, "Mixxx Link Peer cannot be the MIDI Learn clock"};
        for (const auto& other : configuration.routes) {
            if (&other == &peer || !other.enabled) continue;
            if (other.sourcePortId == kLinkMixxxPort || ordinaryId(other.sourcePortId) == id ||
                    ordinaryId(other.destinationPortId) == id)
                return {false, "Mixxx Link Peer conflicts with route " + other.id + " (" +
                    ordinaryId(other.sourcePortId) + " -> " + ordinaryId(other.destinationPortId) + ")"};
        }
    }
    auto routes = configuration.routes;
    std::set<std::string> wantedEndpoints;
    for (auto& route : routes) {
        if (route.enabled && configuration.engineClockMode == "link-lead" &&
            generatedClock(route.sourcePortId) && ordinaryId(route.destinationPortId) == configuration.engineClockSource)
            return {false, "Do not return a generated clock to the Link Lead input"};
        if (route.enabled && (!usable(route.sourcePortId, true) || !usable(route.destinationPortId, false)))
            route.enabled = false;
        if (!route.enabled) continue;
        for (const auto* id : {&route.sourcePortId, &route.destinationPortId}) {
            const auto& portId = ordinaryId(*id);
            if (!startsWith(portId, kVirtualPrefix) && !generatedClock(portId))
                wantedEndpoints.insert(present.at(portId).endpointId);
        }
    }
    if (mixxxClock(configuration.engineClockMode) || configuration.engineClockMode == "midi-clock" || configuration.engineClockMode == "link-lead" || configuration.engineClockMode == "mixxx-link") {
        const auto source = present.find(configuration.engineClockSource);
        if (!usable(configuration.engineClockSource, true))
            return {false, "The external MIDI clock source is not available"};
        if (source != present.end()) wantedEndpoints.insert(source->second.endpointId);
    }
    if (configuration.engineClockMode == "midi-learn") {
        for (const auto& binding : configuration.engineClockLearn) {
            const auto source = present.find(binding.second.portId);
            if (source == present.end() || !source->second.source)
                return {false, "The MIDI Learn source is not available"};
            wantedEndpoints.insert(source->second.endpointId);
        }
    }
    if (learningArmed_.load(std::memory_order_acquire)) {
        const auto virtualSource = virtualPorts.find(learningPortId_);
        if (virtualSource != virtualPorts.end()) {
            if (!virtualSource->second->input) return {false, "The selected MIDI Learn port cannot receive messages"};
        } else {
            const auto source = present.find(learningPortId_);
            if (source == present.end() || !source->second.source)
                return {false, "The selected MIDI Learn source is not available"};
            wantedEndpoints.insert(source->second.endpointId);
        }
    }

    std::map<std::string, OpenConnection> next;
    std::vector<std::uint64_t> created;
    std::map<std::string, std::string> errors;
    const auto rollback = [&] { for (const auto cookie : created) backend_->Close(cookie); };

    // Application ports: each enabled direction is its own loopback. Unchanged
    // ones stay open; turning one direction on or off leaves the other alone.
    for (const auto& port : configuration.virtualPorts) {
        for (const auto direction : {MidiVirtualDirection::ToEngine, MidiVirtualDirection::FromEngine}) {
            const bool toEngine = direction == MidiVirtualDirection::ToEngine;
            if (!(toEngine ? port.input : port.output)) continue;
            const auto key = virtualKey(port.id, toEngine);
            const auto existing = connections_.find(key);
            if (existing != connections_.end() && existing->second.displayName == port.name) {
                next[key] = existing->second;
                continue;
            }
            OpenConnection connection;
            connection.cookie = nextCookie_++;
            connection.displayName = port.name;
            if (!backend_->CreateVirtualPort(connection.cookie, port.id, port.name, direction,
                    connection.endpointId, error)) {
                rollback();
                return {false, "Unable to create MIDI port " + port.name + (toEngine ? " In: " : " Out: ") + error};
            }
            created.push_back(connection.cookie);
            next[key] = connection;
        }
    }
    // Endpoints: one connection carries all of its MIDI 1.0 ports. A failure
    // only deactivates the routes using it.
    const auto routedEndpoints = wantedEndpoints;
    for (const auto& id : monitoredPorts_) {
        const auto port = present.find(id);
        if (port != present.end() && port->second.source) wantedEndpoints.insert(port->second.endpointId);
    }
    for (const auto& endpointId : wantedEndpoints) {
        const auto key = endpointKey(endpointId);
        const auto existing = connections_.find(key);
        if (existing != connections_.end()) { next[key] = existing->second; continue; }
        OpenConnection connection;
        connection.cookie = nextCookie_++;
        if (!backend_->OpenEndpoint(connection.cookie, endpointId, error)) {
            errors[endpointId] = error;
            continue;
        }
        created.push_back(connection.cookie);
        next[key] = connection;
    }

    auto runtime = std::make_shared<Runtime>();
    std::vector<std::string> ports;
    // The engine clock is a source only; nothing is received from it.
    runtime->engineClockIndex = ports.size();
    runtime->targets.push_back({0, 0, false, nullptr});
    ports.push_back(kEngineClockPort);
    runtime->linkClockIndex = ports.size();
    runtime->targets.push_back({0, 0, false, nullptr});
    ports.push_back(kLinkClockPort);
#ifdef TIMOX_MIDI_LINK
    if (std::any_of(routes.begin(), routes.end(), [](const auto& r) {
            return r.enabled && r.sourcePortId == kLinkMixxxPort;
        })) runtime->mixxxOutput = ports.size();
    runtime->targets.push_back({0, 0, false, nullptr});
    ports.push_back(kLinkMixxxPort);
#endif
    for (const auto& port : configuration.virtualPorts) {
        // A MIDI 1.0 loopback carries one port; accept whatever group it uses.
        if (port.input) {
            const auto cookie = next.at(virtualKey(port.id, true)).cookie;
            for (std::uint8_t group = 0; group < 16; ++group)
                runtime->sourceIndices.emplace(sourceKey(cookie, group), ports.size());
        }
        runtime->targets.push_back({port.output ? next.at(virtualKey(port.id, false)).cookie : 0, 0, port.output, nullptr});
        ports.push_back(kVirtualPrefix + port.id);
    }
    const auto appendPort = [&](const auto& entry) {
        const auto connection = next.find(endpointKey(entry.second.endpointId));
        if (connection == next.end()) return;
        if (entry.second.source)
        {
            runtime->sourceIndices.emplace(sourceKey(connection->second.cookie, entry.second.group), ports.size());
            runtime->sourceCookies.emplace(connection->second.cookie, ports.size());
        }
        runtime->targets.push_back({connection->second.cookie, entry.second.group, entry.second.destination, nullptr});
        ports.push_back(entry.first);
    };
    for (const auto& entry : present)
        if (routedEndpoints.count(entry.second.endpointId)) appendPort(entry);
    runtime->bridgeEnabled = configuration.bridge.enabled;
    for (const auto& binding : bindings) {
        const auto ordinary = std::find(ports.begin(), ports.end(), binding.second);
        const auto aliasIndex = ports.size();
        if (ordinary != ports.end()) {
            const auto index = static_cast<std::size_t>(ordinary - ports.begin());
            runtime->bridgeSources.emplace(index, aliasIndex);
            runtime->targets.push_back(runtime->targets[index]);
        } else runtime->targets.push_back({0, 0, false, nullptr});
        ports.push_back(binding.first);
    }
    runtime->bridgePorts.resize(ports.size(), false);
    for (std::size_t i = 0; i < ports.size(); ++i) runtime->bridgePorts[i] = startsWith(ports[i], kBridgePrefix);
    for (auto& route : routes)
        if (route.enabled && (std::find(ports.begin(), ports.end(), route.sourcePortId) == ports.end() ||
                              std::find(ports.begin(), ports.end(), route.destinationPortId) == ports.end()))
            route.enabled = false;
    // Monitoring leaves the active routes, their counters and controller state intact.
    if (onlyMonitorsChanged && runtime_ && runtime_->graph->PortCount() == ports.size() &&
        std::equal(ports.begin(), ports.end(), runtime_->portIds.begin()))
        runtime->graph = runtime_->graph;
    else
        runtime->graph = MidiRoutingGraph::Create(ports, routes, error);
    if (!runtime->graph) {
        rollback();
        return {false, error};
    }
    for (const auto& entry : present)
        if (!routedEndpoints.count(entry.second.endpointId)) appendPort(entry);
    for (std::size_t i = 0; i < ports.size(); ++i) {
        auto& counters = counters_[ports[i]];
        if (!counters) counters = std::make_shared<PortCounters>();
        runtime->counters.push_back(counters);
        runtime->targets[i].counters = counters.get();
    }
    for (auto& entry : counters_) {
        entry.second->incoming.SetMonitoring(monitoredPorts_.count(entry.first) != 0);
        entry.second->outgoing.SetMonitoring(monitoredPorts_.count("sent:" + entry.first) != 0);
    }
    for (const auto& binding : runtime->bridgeSources)
        runtime->targets[binding.second].boundCounters = runtime->counters[binding.first].get();
    for (const auto& route : configuration.routes) runtime->routeIds.push_back(route.id);
    for (std::size_t i = 0; i < routes.size(); ++i) {
        const auto& route = routes[i];
        if (!route.enabled || !route.restartTicks) continue;
        if (runtime->cycles.empty()) runtime->cycles.resize(routes.size());
        auto& cycle = runtime->cycles[i];
        if (runtime_ && !runtime_->cycles.empty()) {
            for (std::size_t j = 0; j < configuration_.routes.size(); ++j) {
                const auto& old = configuration_.routes[j];
                if (old.id == route.id && old.sourcePortId == route.sourcePortId &&
                    old.destinationPortId == route.destinationPortId && old.restartTicks == route.restartTicks &&
                    old.startOnFirstTick == route.startOnFirstTick && old.startOnly == route.startOnly) {
                    cycle = runtime_->cycles[j];
                    break;
                }
            }
        }
        if (!cycle) cycle = std::make_shared<PatternCycle>(route);
        if (generatedClock(route.sourcePortId) && runtime->graph->RouteActive(i))
            (route.sourcePortId == kLinkClockPort ? runtime->linkCycles : runtime->engineCycles).push_back(cycle.get());
    }
    runtime->portIds = ports;
    runtime->clockRatio = configuration.engineClockRatio;
    if (mixxxClock(configuration.engineClockMode) || configuration.engineClockMode == "midi-clock" || configuration.engineClockMode == "link-lead" || configuration.engineClockMode == "mixxx-link") {
        const auto source = std::find(ports.begin(), ports.end(), configuration.engineClockSource);
        if (source != ports.end()) runtime->externalClockIndex = static_cast<std::size_t>(source - ports.begin());
        else { rollback(); return {false, "The external MIDI clock source is not available"}; }
    }
    if (configuration.engineClockMode == "midi-learn") {
        runtime->learnBindings = configuration.engineClockLearn;
        const auto source = std::find(ports.begin(), ports.end(), configuration.engineClockLearn.at("beat").portId);
        if (source != ports.end()) runtime->externalClockIndex = static_cast<std::size_t>(source - ports.begin());
        else { rollback(); return {false, "The MIDI Learn beat source is not available"}; }
    }
    const bool sameClock = runtime_ && configuration_.engineClockMode == configuration.engineClockMode &&
        configuration_.engineClockSource == configuration.engineClockSource;
    if (mixxxClock(configuration.engineClockMode) || configuration.engineClockMode == "mixxx-link") {
        runtime->mixxxIndex = runtime->externalClockIndex;
        runtime->externalClockIndex.reset();
        if (mixxxClock(configuration.engineClockMode))
            runtime->mixxx = sameClock ? runtime_->mixxx : std::make_shared<MixxxClock>();
    }
#ifdef TIMOX_MIDI_LINK
    const bool engineLink = configuration.engineClockMode == "link" || configuration.engineClockMode == "mixxx-link" ||
        configuration.engineClockMode == "mixxx-sync";
    // Unplugged devices keep the session: only the configured routes decide.
    const bool linkBridge = std::any_of(configuration.routes.begin(), configuration.routes.end(), [](const MidiRoute& route) {
        return route.enabled && route.sourcePortId == kLinkClockPort;
    });
    if (configuration.engineClockMode == "link-lead")
        runtime->lead = sameClock ? runtime_->lead : std::make_shared<MidiLinkLead>();
    if (engineLink || linkBridge || runtime->lead || runtime->mixxxOutput) {
        if (runtime_) runtime->linkSession = runtime_->linkSession;
        if (!runtime->linkSession) runtime->linkSession = linkControl_.standalone;
        if (!runtime->linkSession) {
            try { runtime->linkSession = std::make_shared<MidiLinkSession>(configuration.engineClockBpm, clockThreadEnabled_, activityChanged_); }
            catch (const std::exception& e) { rollback(); return {false, e.what()}; }
        }
        for (const auto& route : routes) {
            if (!route.enabled || !route.mixxxPeer) continue;
            const auto& id = route.destinationPortId;
            runtime->peerInput = std::find(ports.begin(), ports.end(), id) - ports.begin();
            if (runtime_ && runtime_->peer && runtime_->peer->port == id)
                runtime->peer = runtime_->peer;
            else try {
                runtime->peer = std::make_shared<MixxxLinkPeer>(id,
                    runtime->linkSession->link.captureAppSessionState().tempo(), clockThreadEnabled_, activityChanged_);
            } catch (const std::exception& e) { rollback(); return {false, e.what()}; }
        }
        if (engineLink) runtime->engineLink = sameClock ? runtime_->engineLink : std::make_shared<MidiLinkTransport>();
        if (linkBridge) runtime->linkBridge = runtime_ && runtime_->linkBridge ? runtime_->linkBridge : std::make_shared<MidiLinkBridge>();
    }
#endif
    // Reclocked routes: their clock ticks are re-emitted on the card grid.
    runtime->reclocks.resize(ports.size());
    const auto indexOf = [&](const std::string& portId) {
        return static_cast<std::size_t>(std::find(ports.begin(), ports.end(), portId) - ports.begin());
    };
    std::set<std::string> reclockIds;
    for (std::size_t i = 0; i < routes.size(); ++i) {
        const auto& route = routes[i];
        if (!route.enabled || !route.reclock || !(route.AllowedTypes() & midi_ump::Clock) ||
            generatedClock(route.sourcePortId)) continue;  // generated ticks are already timestamped
        auto& sent = reclocked_[route.id];
        if (!sent) sent = std::make_shared<std::atomic<std::uint64_t>>(0);
        runtime->reclocks[indexOf(route.sourcePortId)].push_back({i, indexOf(route.destinationPortId), sent});
        reclockIds.insert(route.id);
    }
    for (auto it = reclocked_.begin(); it != reclocked_.end();)
        it = reclockIds.count(it->first) ? std::next(it) : reclocked_.erase(it);

    std::map<std::uint64_t, std::shared_ptr<Output>> outputs;
    if (backend_->IsolateOutputs()) {
        runtime->outputs.resize(ports.size());
        try {
            for (const auto& route : routes) {
                if (!route.enabled) continue;
                const auto index = indexOf(route.destinationPortId);
                const auto cookie = runtime->targets[index].cookie;
                if (!cookie || !runtime->targets[index].destination) continue;
                auto& output = outputs[cookie];
                if (!output) {
                    const auto old = outputs_.find(cookie);
                    output = old != outputs_.end() ? old->second : std::make_shared<Output>(*this);
                }
                runtime->outputs[index] = output;
            }
        } catch (const std::exception& e) { rollback(); return {false, e.what()}; }
    }
    std::shared_ptr<const Runtime> previous;
    {
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        if (!sameClock) EmitFinalStop();
#ifdef TIMOX_MIDI_LINK
        if (!runtime->linkBridge) EmitLinkFinalStop();
        // Keep transport sharing enabled until the previous leader has sent Stop.
        if (runtime->linkSession)
            runtime->linkSession->link.enableStartStopSync(linkControl_.standalone || runtime->peer || runtime->lead || linkBridge || configuration.engineClockMode == "link");
#endif
        {
            std::lock_guard<std::mutex> runtimeLock(runtimeMutex_);
            previous = std::move(runtime_);
            if (previous && onlyMonitorsChanged) runtime->active = previous->active;
            else if (previous) previous->active->store(false);
            runtime_ = std::move(runtime);
        }
        if (!sameClock) {
            clockRunning_ = false;
            clockTransport_.clear();
            clockWaiting_ = false;
        }
        if (!sameClock || !mixxxClock(configuration.engineClockMode)) clockBpm_ = configuration.engineClockBpm;
    }
    for (auto& entry : outputs_) if (!outputs.count(entry.first)) entry.second->stop();
    outputs_ = std::move(outputs);
    for (const auto& entry : connections_) {
        const auto kept = next.find(entry.first);
        if (kept == next.end() || kept->second.cookie != entry.second.cookie) backend_->Close(entry.second.cookie);
    }
    connections_ = std::move(next);
    endpointErrors_ = std::move(errors);
    configuration_ = configuration;
    if (!sameClock || (configuration.engineClockMode != "midi-clock" && configuration.engineClockMode != "link-lead" && configuration.engineClockMode != "midi-learn")) {
        follower_.Reset();
        externalClockTransport_.store(TransportNone, std::memory_order_relaxed);
        externalClockPreviousTickNs_.store(0, std::memory_order_relaxed);
        externalClockLastTickNs_.store(0, std::memory_order_relaxed);
        externalClockBpm_.store(0, std::memory_order_relaxed);
        externalClockRunning_.store(false, std::memory_order_relaxed);
    }
    return {true, {}};
}

void MidiPatchbay::OnReceive(std::uint64_t cookie, const std::uint32_t* words, std::size_t count,
                            std::int64_t hostNs) noexcept {
    std::shared_ptr<const Runtime> runtime;
    {
        std::lock_guard<std::mutex> lock(runtimeMutex_);
        runtime = runtime_;
    }
    if (!runtime || !backend_ || !words) return;
    std::size_t offset = 0;
    while (offset < count) {
        const auto length = midi_ump::WordCount(words[offset]);
        if (offset + length > count) return;
        // MIDI Learn must see the raw packet; normal routing still drops non-MIDI-1.0 categories.
        if (learningArmed_.load(std::memory_order_relaxed) || midi_ump::Category(words[offset]) != 0)
            Route(*runtime, cookie, words + offset, length, hostNs);
        offset += length;
    }
}

void MidiPatchbay::Route(const Runtime& runtime, std::uint64_t cookie, const std::uint32_t* words,
                         std::size_t count, std::int64_t hostNs) noexcept {
    const auto source = runtime.sourceIndices.find(sourceKey(cookie, midi_ump::Group(words[0])));
    std::size_t sourceIndex = 0;
    const bool mappedGroup = source != runtime.sourceIndices.end();
    if (mappedGroup) sourceIndex = source->second;
    else {
        if (!learningArmed_.load(std::memory_order_relaxed)) return;
        const auto fallback = runtime.sourceCookies.find(cookie);
        if (fallback == runtime.sourceCookies.end()) return;
        sourceIndex = fallback->second;
    }
    if (midi_ump::Category(words[0]) == 0 && !learningArmed_.load(std::memory_order_relaxed)) return;
    activityChanged_->store(true, std::memory_order_relaxed);
    // Measure event time, not the jitter of the receive callback.
    const auto steady = steadyNs_(), wall = unixMs_();
    const auto eventNs = hostNs > 0 ? hostNs : steady;
    const auto mapping = timebase_->Current();
    const double card = mapping.CardSeconds(eventNs);
    auto& sourceCounters = runtime.counters[sourceIndex];
    const std::optional<double> frame = mapping.referenceRunning
        ? std::optional<double>(std::round(card * mapping.nominalRate)) : std::nullopt;
    const double tickTime = sourceCounters->Observe(words, count, eventNs, wall, card, hostNs > 0, frame, mapping.generation);
#ifdef TIMOX_MIDI_LINK
    if (mappedGroup && runtime.peerInput == sourceIndex) {
        runtime.peer->receive(words[0], steady);
        return; // A dedicated command port never feeds the routing graph.
    }
#endif
    if (learningArmed_.load(std::memory_order_relaxed) && sourceIndex < runtime.portIds.size()) {
        std::lock_guard<std::mutex> lock(learnMutex_);
        if (runtime.portIds[sourceIndex] == learningPortId_ && !learningSlot_.empty() && !pendingLearn_)
            pendingLearn_ = learnBinding(runtime.portIds[sourceIndex], words[0]);
    }
    if (!mappedGroup) return; // Learn can identify a legacy endpoint even when its UMP group is misdeclared.
    // A matching note identifies a format, never the sending application.
    const bool lightBeat = (words[0] & 0xF0F0FFFFu) == 0x20903264u;
    if (lightBeat) sourceCounters->lastLightBeatUnixMs.store(wall, std::memory_order_relaxed);
    const bool mixxxBeat = runtime.mixxxIndex == sourceIndex && lightBeat;
    if ((mixxxBeat || isClockTick(words[0])) && runtime.probe.active(steady))
        runtime.probe.record({sourceIndex, sourceIndex, eventNs, steady, mixxxBeat, true, false});
    if (runtime.mixxxIndex == sourceIndex) {
        if (runtime.mixxx) {
            // MIDI for light: note-on 50, velocity 100, any channel on the chosen group.
            if (mixxxBeat)
                runtime.mixxx->incoming.store(eventNs, std::memory_order_relaxed);
        }
#ifdef TIMOX_MIDI_LINK
        else runtime.linkSession->receiveMixxx(words[0], eventNs);
#endif
    }
    if (runtime.externalClockIndex && *runtime.externalClockIndex == sourceIndex && mappedGroup) {
        const auto status = midi_ump::Type(words[0]) == 0x1 ? static_cast<int>((words[0] >> 16) & 0xFF) : 0;
        // A duplex port may receive independent messages immediately after sending F8.
        // Echo suspicion is diagnostic only.
        const bool learned = !runtime.learnBindings.empty();
        const bool beat = learned ? matchesLearnBinding(runtime.learnBindings.at("beat"), words[0]) : status == 0xF8;
        const bool start = learned ? matchesLearnBinding(runtime.learnBindings.at("start"), words[0]) : status == 0xFA;
        const bool stop = learned ? matchesLearnBinding(runtime.learnBindings.at("stop"), words[0]) : status == 0xFC;
        const bool continueClock = learned && runtime.learnBindings.count("continue")
            ? matchesLearnBinding(runtime.learnBindings.at("continue"), words[0]) : status == 0xFB;
#ifdef TIMOX_MIDI_LINK
        if (runtime.lead) {
            auto& input = runtime.lead->input;
            if (start) input.Start();
            else if (continueClock) input.Continue();
            else if (stop) input.Stop();
            else if (beat) input.Receive(eventNs * 1e-9, std::nullopt);
        }
#endif
        if (beat) {
            if (!learned) follower_.Receive(card, frame ? std::optional<std::uint64_t>(mapping.generation) : std::nullopt);
            const auto previous = externalClockPreviousTickNs_.exchange(eventNs, std::memory_order_relaxed);
            externalClockLastTickNs_.store(eventNs, std::memory_order_relaxed);
            const auto bpm = learned && previous > 0 ? 60'000'000'000.0 / static_cast<double>(eventNs - previous)
                : sourceCounters->measuredBpm.load(std::memory_order_relaxed);
            if (bpm >= 20.0 && bpm <= 300.0) externalClockBpm_.store(bpm, std::memory_order_relaxed);
        } else if (!learned && status == 0xF2) {
            // Song Position is a two-byte position in six-clock units, independent of tempo.
            const int units = static_cast<int>(((words[0] >> 8) & 0x7F) | ((words[0] & 0x7F) << 7));
            follower_.Locate(units);
            const int scaled = std::min(0x3FFF, static_cast<int>(std::ceil(units * runtime.clockRatio)));
            const std::uint32_t position = 0x10F20000u | static_cast<std::uint32_t>((scaled & 0x7F) << 8 | scaled >> 7);
            EmitEngineClock(runtime, position, hostNs > steady ? hostNs : 0);
        } else if (start || continueClock || stop) {
            if (!learned) {
                // A pre-roll clock must not launch playback before the next F8.
                externalClockLastTickNs_.store(0, std::memory_order_relaxed);
                externalClockBpm_.store(0, std::memory_order_relaxed);
                if (start) follower_.Start();
                else if (continueClock) follower_.Continue();
                else follower_.Stop();
            }
            const bool running = !stop;
            externalClockTransport_.store(start ? TransportStart : continueClock ? TransportContinue : TransportStop,
                std::memory_order_relaxed);
            externalClockRunning_.store(running, std::memory_order_relaxed);
            const std::uint32_t emitted = start ? 0x10FA0000u : continueClock ? 0x10FB0000u : 0x10FC0000u;
            EmitEngineClock(runtime, emitted, hostNs > steady ? hostNs : 0);
        }
    }
    BackendSink sink(*backend_, runtime.targets, steady, wall, hostNs > steady ? hostNs : 0);
    sink.measure(runtime, words[0], sourceIndex, steadyNs_, eventNs);
    runtime.graph->Process(sourceIndex, words, count, sink);
    const auto alias = runtime.bridgeSources.find(sourceIndex);
    if (runtime.bridgeEnabled && frame && alias != runtime.bridgeSources.end()) {
        runtime.counters[alias->second]->Observe(words, count, eventNs, wall, card, hostNs > 0, frame, mapping.generation);
        const FrameEvent event{*frame, mapping.generation};
        BackendSink synchronized(*backend_, runtime.targets, steady, wall, hostNs > steady ? hostNs : 0, timebase_, &event);
        synchronized.measure(runtime, words[0], alias->second, steadyNs_, eventNs);
        runtime.graph->Process(alias->second, words, count, synchronized);
    }
    if (!isClockTick(words[0])) return;
    if (!frame) {
        // Preserve the direct route fallback. The synchronized domain waits for audio.
        sink.direct = false;
        for (const auto& target : runtime.reclocks[sourceIndex]) sink.Send(target.routeIndex, target.destination, words, 1);
        return;
    }

    // One sample position and one host deadline for every participant, including
    // bridge aliases. Never reinterpret an old frame on a restarted clock.
    const FrameEvent tick{std::round(tickTime * mapping.nominalRate), mapping.generation};
    // Do not introduce a fractional-sample wait on the first or a late tick.
    const auto at = tickTime == card && eventNs <= steady ? 0 : mapping.HostNs(tick.frame / mapping.nominalRate);
    BackendSink timed(*backend_, runtime.targets, steady, wall, at);
    timed.generation = tick.generation;
    const auto sendTick = [&](std::size_t index) {
        timed.measure(runtime, words[0], index, steadyNs_, eventNs);
        for (const auto& target : runtime.reclocks[index]) {
            const auto current = timebase_->Current();
            if (!current.referenceRunning || current.generation != tick.generation) return;
            timed.corrected = target.sent;
            if (timed.Send(target.routeIndex, target.destination, words, 1))
                target.sent->fetch_add(1, std::memory_order_relaxed);
        }
    };
    sendTick(sourceIndex);
    if (runtime.bridgeEnabled && alias != runtime.bridgeSources.end()) sendTick(alias->second);
}

void MidiPatchbay::EmitEngineClock(const Runtime& runtime, std::uint32_t word, std::int64_t atHostNs, bool finalStop, bool link,
                                    bool synchronizedOnly) noexcept {
    const auto steady = steadyNs_();
    const auto mapping = timebase_->Current();
    const FrameEvent event{std::round(mapping.CardSeconds(atHostNs > 0 ? atHostNs : steady) * mapping.nominalRate), mapping.generation};
    BackendSink sink(*backend_, runtime.targets, steady, unixMs_(), atHostNs, timebase_,
        !finalStop && runtime.bridgeEnabled && mapping.referenceRunning ? &event : nullptr, &runtime.bridgePorts);
    sink.finalStop = finalStop;
    sink.synchronizedOnly = synchronizedOnly;
    const auto port = link ? runtime.linkClockIndex : runtime.engineClockIndex;
    sink.measure(runtime, word, port, steadyNs_);
    runtime.graph->Process(port, &word, 1, sink);
    activityChanged_->store(true, std::memory_order_relaxed);
}

// Devices started by Mixxx beats or a Link session must not keep running once
// that source is gone. Requires clockMutex_.
void MidiPatchbay::EmitFinalStop() noexcept {
#ifdef TIMOX_MIDI_LINK
    if (runtime_ && runtime_->lead) runtime_->lead->stop(runtime_->linkSession->link);
#endif
    if (!runtime_ || clockTransport_ != "start") return;
    std::int64_t at = 0;
#ifdef TIMOX_MIDI_LINK
    if (!runtime_->mixxx && runtime_->engineLink)
        at = runtime_->engineLink->FinalStopTime(runtime_->linkSession->link.clock().micros().count()) * 1000;
    else
#endif
    if (!runtime_->mixxx) return;
    EmitEngineClock(*runtime_, 0x10FC0000u, at, true);
}

#ifdef TIMOX_MIDI_LINK
int MidiPatchbay::LinkRequest(const std::string& body, std::string& response) {
    std::lock_guard<std::mutex> control(controlMutex_);
    std::lock_guard<std::mutex> clock(clockMutex_);
    const auto& mode = configuration_.engineClockMode;
    const bool publishing = runtime_ && (runtime_->lead || mode == "mixxx-sync" || mode == "mixxx-link");
    std::int64_t queuedThroughUs = 0;
    if (runtime_ && runtime_->linkBridge) queuedThroughUs = runtime_->linkBridge->transport.queuedThroughUs();
    if (runtime_ && runtime_->engineLink)
        queuedThroughUs = std::max(queuedThroughUs, runtime_->engineLink->queuedThroughUs());
    return linkControl_.request(body, response, runtime_ ? runtime_->linkSession : nullptr,
        runtime_ && (runtime_->peer || runtime_->lead || runtime_->linkBridge || mode == "link"),
        publishing ? mode : "", clockThreadEnabled_, runtime_ ? runtime_->peer.get() : nullptr, queuedThroughUs);
}

void MidiPatchbay::EmitLinkFinalStop() noexcept {
    if (!runtime_ || !runtime_->linkBridge || !runtime_->linkBridge->transport.started()) return;
    const auto now = runtime_->linkSession->link.clock().micros().count();
    EmitEngineClock(*runtime_, 0x10FC0000u, runtime_->linkBridge->transport.FinalStopTime(now) * 1000, true, true);
}

// Sends the shared position as F8, Start and Stop from one generated clock.
// Returns the number of ticks. Requires clockMutex_.
std::uint64_t MidiPatchbay::PumpLink(const Runtime& runtime, MidiLinkTransport& transport, bool link,
                                     std::int64_t lookaheadNs, double& bpm, bool& running, std::string& lastTransport) {
    auto& session = runtime.linkSession->link;
    const auto state = session.captureAppSessionState();
    bpm = state.tempo();
    running = linkControl_.standalone || session.numPeers() > 0 || (runtime.lead && runtime.lead->active);
    // Windows Link, steady_clock and MIDI Services all use QPC, so Link times
    // go straight to the MIDI timestamp queue.
    const auto emit = [&](std::uint8_t status, std::int64_t atUs, bool rejoin) {
        EmitEngineClock(runtime, 0x10000000u | std::uint32_t{status} << 16, atUs * 1000, false, link, rejoin);
        if (rejoin) return;
        if (status == 0xFA) lastTransport = "start";
        else if (status == 0xFC) lastTransport = "stop";
    };
    const auto reference = timebase_->Current();
    transport.SetReference(reference.referenceRunning ? std::optional<std::uint64_t>(reference.generation) : std::nullopt);
    const auto now = session.clock().micros().count();
    if (!running) { transport.Suspend(now, emit); return 0; }
    constexpr auto quantum = MidiLinkTransport::kQuantum;
    return transport.Pump(now, now + lookaheadNs / 1000, state.isPlaying(), state.timeForIsPlaying().count(),
        [&](std::int64_t at) { return state.beatAtTime(std::chrono::microseconds(at), quantum); },
        [&](double beat) { return static_cast<std::int64_t>(state.timeAtBeat(beat, quantum).count()); },
        [&] { return runtime.nextTickStartsPattern(link); }, emit);
}
#endif

void MidiPatchbay::PumpClock(std::int64_t hostNs) {
    constexpr std::int64_t kLookaheadNs = 20'000'000;
    const auto mapping = timebase_->Update(hostNs);
    std::lock_guard<std::mutex> clockLock(clockMutex_);
    std::shared_ptr<const Runtime> runtime;
    {
        std::lock_guard<std::mutex> lock(runtimeMutex_);
        runtime = runtime_;
    }
    if (!runtime || !backend_) return;
#ifdef TIMOX_MIDI_LINK
    if (runtime->lead)
        runtime->lead->pump(runtime->linkSession->link, externalClockRunning_.load(), hostNs);
    if (runtime->mixxxOutput && hostNs >= runtime->nextMixxxNs) {
        runtime->nextMixxxNs = hostNs + 10'000'000;
        bool changed = false;
        auto& session = runtime->peer ? runtime->peer->session.link : runtime->linkSession->link;
        const bool send = runtime->peer ? runtime->peer->pump(hostNs, changed)
            : linkControl_.standalone || session.numPeers() || (runtime->lead && runtime->lead->active);
        if (changed) activityChanged_->store(true, std::memory_order_relaxed);
        if (send) {
            const auto state = session.captureAppSessionState();
            if (state.tempo() >= 20 && state.tempo() <= 300) {
                activityChanged_->store(true, std::memory_order_relaxed);
                // Keep all five CCs on one frame. Direct outputs stay immediate.
                const auto steady = steadyNs_();
                const FrameEvent event{std::round(mapping.CardSeconds(steady) * mapping.nominalRate), mapping.generation};
                BackendSink sink(*backend_, runtime->targets, steady, unixMs_(), 0, timebase_,
                    runtime->bridgeEnabled && mapping.referenceRunning ? &event : nullptr, &runtime->bridgePorts);
                const auto emitCC = [&](std::uint32_t word) {
                    sink.measure(*runtime, word, *runtime->mixxxOutput, steadyNs_);
                    runtime->graph->Process(*runtime->mixxxOutput, &word, 1, sink);
                };
                const auto frameTime = session.clock().micros();
                for (auto word : mixxxLinkFrame(state.tempo(), state.phaseAtTime(frameTime, 1)))
                    emitCC(word);
                // Link announces a scheduled start before it takes effect. CC25 has no timestamp.
                if (runtime->peer) {
                    const bool playing = state.isPlaying() && !MidiLinkSession::startPending(state, frameTime);
                    emitCC(0x20BF1900u | (runtime->peer->transport ? unsigned(playing) : 2u));
                }
            }
        }
    }
    if (runtime->linkBridge) {
        auto& bridge = *runtime->linkBridge;
        bridge.ticks += PumpLink(*runtime, bridge.transport, true, kLookaheadNs, bridge.bpm, bridge.running, bridge.lastTransport);
    }
#endif
    if (runtime->mixxx) {
        auto& clock = *runtime->mixxx;
        const auto beat = clock.incoming.load(std::memory_order_relaxed);
        const bool asio = mapping.referenceRunning && mapping.source == AudioTimebaseSource::Asio;
        // MIDI for light has no playhead. One transport run per uninterrupted
        // beat train, without guessing a song position or replaying old ticks.
        const auto stop = [&] {
            if (clockTransport_ == "start") {
                EmitEngineClock(*runtime, 0x10FC0000u, 0);
                clockTransport_ = "stop";
            }
            clockRunning_ = false;
            clock.resync = false;
        };
        if (clock.generation != mapping.generation || !asio) {
            stop();
            clock.generation = mapping.generation;
            clock.tick = 24; // never replay a subdivision after an audio restart
        }
        if (beat > clock.beat && beat <= hostNs) {
            const auto delta = beat - clock.beat;
            // Accept the same 20–300 BPM range as the engine. A gap requires
            // two fresh beats instead of interpreting a loss as half tempo.
            if (!clock.beat || delta >= 200'000'000) {
                clock.interval = clock.beat && delta <= 3'000'000'000 &&
                    (!clock.interval || delta <= clock.interval * 3 / 2) ? delta : 0;
                clock.beat = beat;
                clock.tick = asio && clock.interval ? 0 : 24;
                if (clock.interval) {
                    clockBpm_ = 60'000'000'000.0 / clock.interval;
#ifdef TIMOX_MIDI_LINK
                    if (runtime->engineLink) runtime->linkSession->publishBeat(beat, clockBpm_);
#endif
                }
            }
        }
        clockWaiting_ = !asio;
        if (!asio || !clock.interval || hostNs - clock.beat >= clock.interval * 3 / 2) {
            stop();
            return;
        }
        if (clock.tick == 24) return;
        const double start = mapping.CardSeconds(clock.beat);
        const double step = (mapping.CardSeconds(clock.beat + clock.interval) - start) / 24.0;
        // A new beat owns exactly one quarter note. Skip expired ticks in
        // one step. The initial pulse may be sent immediately on receipt.
        const auto elapsed = hostNs - clock.beat;
        // A boundary withheld from lookahead is still due on the first
        // wakeup in its half-tick window. Compare against this subdivision.
        const bool dueBoundary = runtime->nextTickStartsPattern() &&
            elapsed * 24 - clock.tick * clock.interval < clock.interval / 2;
        if (!dueBoundary && elapsed > clock.interval / 48)
            clock.tick = std::max(clock.tick, static_cast<int>((elapsed * 24 + clock.interval - 1) / clock.interval));
        if (clock.resync && clock.tick == 0) stop();
        if (!clockRunning_ && clock.tick != 0) return; // enter on a beat, never mid-quarter
        while (clock.tick < 24) {
            const auto frame = std::round((start + clock.tick * step) * mapping.nominalRate);
            const auto at = mapping.HostNs(frame / mapping.nominalRate);
            if (at > hostNs + kLookaheadNs || (at > hostNs && runtime->nextTickStartsPattern())) break;
            const bool starting = !clockRunning_;
            if (starting) {
                EmitEngineClock(*runtime, 0x10FA0000u, 0);
                clockTransport_ = "start";
                clockRunning_ = true;
            }
            // Same Start-to-first-clock separation as the manual clock. All
            // subsequent ticks stay on the original ASIO grid.
            EmitEngineClock(*runtime, 0x10F80000u, starting ? hostNs + 1'000'000 : (at > hostNs ? at : 0));
            ++clockTicks_;
            ++clock.tick;
        }
        return;
    }
#ifdef TIMOX_MIDI_LINK
    if (runtime->engineLink) {
        clockWaiting_ = false;
        if (!runtime->mixxxIndex) {
            clockTicks_ += PumpLink(*runtime, *runtime->engineLink, false, kLookaheadNs, clockBpm_, clockRunning_, clockTransport_);
            return;
        }
        // Mixxx publishes to Link only: the generator stays off.
        runtime->linkSession->publishMixxx();
        clockBpm_ = runtime->linkSession->link.captureAppSessionState().tempo();
        clockRunning_ = false;
        return;
    }
#endif
    const bool external = runtime->externalClockIndex.has_value();
    if (external) {
        const auto last = externalClockLastTickNs_.load(std::memory_order_relaxed);
        const bool timedOut = last == 0 || steadyNs_() - last > kClockTimeoutNs;
        clockRunning_ = externalClockRunning_.load(std::memory_order_relaxed) && !timedOut;
        const auto bpm = externalClockBpm_.load(std::memory_order_relaxed);
        if (bpm >= 20.0 && bpm <= 300.0) clockBpm_ = bpm * runtime->clockRatio;
        if (timedOut) clockWaiting_ = false;
        const auto transport = externalClockTransport_.load(std::memory_order_relaxed);
        if (transport == TransportStart) clockTransport_ = "start";
        else if (transport == TransportContinue) clockTransport_ = "continue";
        else if (transport == TransportStop) clockTransport_ = "stop";
    }
    if (!clockRunning_ || !runtime || !backend_) return;
    // Ticks are only ever placed on the reference clock's samples. Without a
    // running reference clock it waits; Windows timers are never used instead.
    clockWaiting_ = !mapping.referenceRunning;
    if (clockWaiting_) return;
    if (external && runtime->learnBindings.empty()) {
        PumpFollowedClock(*runtime, mapping, hostNs);
        return;
    }
    const double now = mapping.CardSeconds(hostNs);
    if (mapping.generation != clockGeneration_) {  // the reference clock (re)started: new sample count
        clockGeneration_ = mapping.generation;
        nextTickCardSeconds_ = now;
    }
    const double horizon = mapping.CardSeconds(hostNs + kLookaheadNs);
    const double period = 60.0 / (clockBpm_ * 24.0);  // 24 ticks per quarter note, in card seconds
    // Never replay elapsed clock pulses. Keep the existing phase, including
    // after a long scheduler stall.
    const double late = now - nextTickCardSeconds_;
    if (late > 0 && !(runtime->nextTickStartsPattern() && late < period / 2))
        nextTickCardSeconds_ += std::ceil(late / period) * period;
    while (nextTickCardSeconds_ <= horizon) {
        const auto at = mapping.HostNs(nextTickCardSeconds_);
        if (at > hostNs && runtime->nextTickStartsPattern()) break;
        EmitEngineClock(*runtime, 0x10F80000u, at > hostNs ? at : 0);
        ++clockTicks_;
        nextTickCardSeconds_ += period;
    }
}

// Each tick leaves at the fitted time of the source tick with the same number
// (scaled by the ratio). While the tempo is being measured, it waits for that
// source tick to arrive.
void MidiPatchbay::PumpFollowedClock(const Runtime& runtime, const AudioTimebase::Mapping& mapping, std::int64_t hostNs) {
    constexpr std::int64_t kLookaheadNs = 20'000'000;
    constexpr std::int64_t kMaximumCatchUp = 4;
    const auto source = follower_.Current();
    if (source.last < 0 || source.generation != mapping.generation) return;
    const double ratio = runtime.clockRatio;
    const auto first = static_cast<double>(ratio < 1 ? source.halfTimeFirst : 0);
    const auto sourceTick = [&](std::int64_t tick) { return first + static_cast<double>(tick) / ratio; };
    const auto lastDue = [&](double sourcePosition) {
        return static_cast<std::int64_t>(std::floor((sourcePosition - first) * ratio + 1e-9));
    };
    if (source.epoch != followedEpoch_) {
        followedTick_ = 0;
        followedAt_ = -1;
    } else if (ratio != followedRatio_) {
        followedTick_ = std::max<std::int64_t>(0, lastDue(static_cast<double>(source.last)) + 1);
    }
    followedEpoch_ = source.epoch;
    followedRatio_ = ratio;
    const double now = mapping.CardSeconds(hostNs);
    const double horizon = mapping.CardSeconds(hostNs + kLookaheadNs);
    const double period = source.period > 0 ? source.period / ratio : 60.0 / (clockBpm_ * 24.0);
    // A few late ticks are sent closer together so the receiver keeps its
    // position. After a longer stall, elapsed ticks are dropped, not replayed.
    const auto last = static_cast<double>(source.last);
    const auto due = lastDue(source.predictive ? last + (now - source.origin) / source.period : last);
    if (due - followedTick_ > kMaximumCatchUp) followedTick_ = due;
    for (;;) {
        const double tick = sourceTick(followedTick_);
        if (!source.predictive && (std::floor(tick) > last || (tick > last && source.period <= 0))) break;
        const double time = std::max({source.TimeOf(tick), now, followedAt_ < 0 ? now : followedAt_ + period / 2});
        if (time > horizon || (time > now && runtime.nextTickStartsPattern())) break;
        EmitEngineClock(runtime, 0x10F80000u, time > now ? mapping.HostNs(time) : 0);
        ++clockTicks_;
        followedAt_ = time;
        ++followedTick_;
    }
}

MidiApplyResult MidiPatchbay::SetEngineClock(std::optional<double> bpm, const std::string& transport,
                                             std::optional<std::string> source, std::optional<double> ratio) {
    if (bpm && !(*bpm >= 20.0 && *bpm <= 300.0)) return {false, "The engine clock tempo must be between 20 and 300 BPM"};
    if (!transport.empty() && transport != "start" && transport != "stop" && transport != "continue")
        return {false, "transport must be start, stop or continue"};
    std::lock_guard<std::mutex> lock(controlMutex_);
    // Link times come from the session, not from the audio clock.
    if (configuration_.engineClockMode != "link" && (transport == "start" || transport == "continue") && !timebase_->Current().referenceRunning)
        return {false, "No reference clock is running: start audio on an ASIO driver, WASAPI output or the software clock"};
    if (!backend_) return {false, unavailableReason_};
    if (source && !source->empty() && !transport.empty())
        return {false, "Select the external MIDI clock source before starting its transport"};
    if (ratio && !source) {
        if (bpm || !transport.empty()) return {false, "Change the clock ratio on its own or with the source"};
        auto next = configuration_;
        next.engineClockRatio = *ratio;
        const auto applied = ApplyLocked(next);
        if (!applied.success) return applied;
        std::string error;
        if (!Save(next, error)) return {false, "The clock ratio could not be saved: " + error};
        return {true, {}};
    }
    if (source) {
        auto next = configuration_;
        next.engineClockRatio = ratio.value_or(1.0);
        next.engineClockSource = *source;
        next.engineClockMode = source->empty() ? "manual" : "midi-clock";
        if (*source == "link") { next.engineClockMode = "link"; next.engineClockSource.clear(); }
        if (startsWith(*source, "link-lead:") || startsWith(*source, "mixxx:") || startsWith(*source, "mixxx-sync:") || startsWith(*source, "mixxx-link:")) {
            const auto separator = source->find(':');
            next.engineClockMode = source->substr(0, separator);
            next.engineClockSource = source->substr(separator + 1);
        }
        const auto applied = ApplyLocked(next);
        if (!applied.success) return applied;
        std::string error;
        if (!Save(next, error)) return {false, "The clock source could not be saved: " + error};
        follower_.Reset();
        externalClockLastTickNs_.store(0, std::memory_order_relaxed);
        externalClockPreviousTickNs_.store(0, std::memory_order_relaxed);
        externalClockBpm_.store(0, std::memory_order_relaxed);
        externalClockRunning_.store(false, std::memory_order_relaxed);
        return {true, {}};
    }
    if (mixxxClock(configuration_.engineClockMode) && !bpm && transport == "start") {
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        if (!runtime_ || !runtime_->mixxx || !clockRunning_)
            return {false, "Wait for Mixxx beats and ASIO before restarting the pattern"};
        runtime_->mixxx->resync = true;
        return {true, {}};
    }
    if (mixxxClock(configuration_.engineClockMode) && (bpm || !transport.empty()))
        return {false, "Tempo and ticks follow Mixxx beats"};
#ifdef TIMOX_MIDI_LINK
    if (configuration_.engineClockMode == "link" && !bpm && (transport == "start" || transport == "stop")) {
        // Local to the MIDI devices: the other Link participants are not started or stopped.
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        if (!runtime_ || !runtime_->engineLink || !clockRunning_)
            return {false, "Connect another Link participant before starting MIDI devices"};
        runtime_->engineLink->Request(transport == "start");
        return {true, {}};
    }
#endif
    if ((configuration_.engineClockMode == "link" || configuration_.engineClockMode == "link-lead" || configuration_.engineClockMode == "mixxx-link") && (bpm || !transport.empty()))
        return {false, "Tempo and ticks are controlled by the selected Link bridge"};
    if (configuration_.engineClockMode != "manual" && !transport.empty())
        return {false, "The engine clock is controlled by the external MIDI clock source"};
    if (bpm) {
        auto next = configuration_;
        next.engineClockBpm = *bpm;
        std::string error;
        if (!Save(next, error)) return {false, "The tempo could not be saved: " + error};
        configuration_ = next;
    }
    std::shared_ptr<const Runtime> runtime;
    {
        std::lock_guard<std::mutex> runtimeLock(runtimeMutex_);
        runtime = runtime_;
    }
    const auto steady = steadyNs_();
    {
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        if (bpm) clockBpm_ = *bpm;
        if (!transport.empty() && runtime) {
            const std::uint32_t word = transport == "start" ? 0x10FA0000u : transport == "continue" ? 0x10FB0000u : 0x10FC0000u;
            EmitEngineClock(*runtime, word, 0);
            clockTransport_ = transport;
            clockRunning_ = transport != "stop";
            // The first tick follows start/continue by 1 ms, on the reference clock's samples.
            if (clockRunning_) {
                const auto mapping = timebase_->Current();
                nextTickCardSeconds_ = mapping.CardSeconds(steady) + 0.001;
                clockGeneration_ = mapping.generation;
                clockWaiting_ = false;
            }
        }
    }
    clockThreadWake_.notify_all();
    return {true, {}};
}

MidiApplyResult MidiPatchbay::SetLinkClock(const std::string& transport) {
    if (transport != "start" && transport != "stop") return {false, "The Link clock transport must be start or stop"};
#ifdef TIMOX_MIDI_LINK
    std::lock_guard<std::mutex> lock(controlMutex_);
    if (!backend_) return {false, unavailableReason_};
    std::lock_guard<std::mutex> clockLock(clockMutex_);
    if (!runtime_ || !runtime_->linkBridge) return {false, "Route the Link clock to a MIDI output first"};
    if (!runtime_->linkBridge->running) return {false, "Connect another Link participant before starting MIDI devices"};
    runtime_->linkBridge->transport.Request(transport == "start");
    return {true, {}};
#else
    return {false, "Ableton Link is not available in this engine"};
#endif
}

MidiApplyResult MidiPatchbay::BeginMidiClockLearn(const std::string& slot, const std::string& portId) {
    if (slot != "beat" && slot != "start" && slot != "stop" && slot != "continue")
        return {false, "MIDI Learn slot must be beat, start, stop or continue"};
    if (portId.empty()) return {false, "MIDI Learn requires a source MIDI port"};
    {
        std::lock_guard<std::mutex> lock(learnMutex_);
        learningSlot_ = slot;
        learningPortId_ = portId;
        pendingLearn_.reset();
        learningArmed_.store(true, std::memory_order_release);
    }
    std::lock_guard<std::mutex> controlLock(controlMutex_);
    if (!backend_) return {false, unavailableReason_};
    const auto applied = ApplyLocked(configuration_);
    if (!applied.success) return applied;
    return {true, {}};
}

MidiApplyResult MidiPatchbay::CommitMidiClockLearn(const std::string& slot) {
    std::optional<MidiClockLearnBinding> captured;
    {
        std::lock_guard<std::mutex> lock(learnMutex_);
        if (learningSlot_ != slot || !pendingLearn_) return {false, "No captured MIDI Learn signal is waiting"};
        captured = pendingLearn_;
    }
    auto next = configuration_;
    next.engineClockLearn[slot] = *captured;
    const bool complete = next.engineClockLearn.count("beat") && next.engineClockLearn.count("start") && next.engineClockLearn.count("stop");
    if (!complete) {
        std::string error;
        {
            std::lock_guard<std::mutex> controlLock(controlMutex_);
            configuration_ = next;
            if (!Save(next, error)) return {false, "The MIDI Learn signal could not be saved: " + error};
        }
        std::lock_guard<std::mutex> lock(learnMutex_);
        learningSlot_.clear();
        pendingLearn_.reset();
        return {true, {}};
    }
    next.engineClockMode = "midi-learn";
    next.engineClockRatio = 1.0;
    next.engineClockSource.clear();
    learningArmed_.store(false, std::memory_order_release);
    std::string error;
    const auto applied = Apply(next, false);
    if (!applied.success) {
        learningArmed_.store(true, std::memory_order_release);
        return applied;
    }
    if (!Save(next, error)) return {false, "The MIDI Learn signal could not be saved: " + error};
    std::lock_guard<std::mutex> lock(learnMutex_);
    learningSlot_.clear();
    learningPortId_.clear();
    pendingLearn_.reset();
    learningArmed_.store(false, std::memory_order_release);
    return {true, {}};
}

MidiApplyResult MidiPatchbay::CancelMidiClockLearn() {
    std::lock_guard<std::mutex> lock(learnMutex_);
    learningSlot_.clear();
    learningPortId_.clear();
    pendingLearn_.reset();
    learningArmed_.store(false, std::memory_order_release);
    return {true, {}};
}

bool MidiPatchbay::Save(const MidiPatchbayConfiguration& configuration, std::string& error) const {
    if (storePath_.empty()) { error = "No MIDI patchbay file location"; return false; }
    std::error_code code;
    std::filesystem::create_directories(storePath_.parent_path(), code);
    if (code) { error = "Unable to create the configuration directory"; return false; }
    auto temporary = storePath_;
    temporary += ".tmp";
    {
        std::ofstream output(temporary, std::ios::binary | std::ios::trunc);
        output << midi_patchbay_json::Encode(configuration);
        output.flush();
        if (!output) { error = "Unable to write the MIDI patchbay file"; return false; }
    }
    std::filesystem::rename(temporary, storePath_, code);
    if (code) {
        std::filesystem::remove(temporary, code);
        error = "Unable to replace the MIDI patchbay file";
        return false;
    }
    return true;
}

MidiPatchbaySnapshot MidiPatchbay::Snapshot(const std::map<std::string, std::uint64_t>& after,
        std::optional<std::uint64_t> clockAfter) const {
    std::lock_guard<std::mutex> lock(controlMutex_);
    MidiPatchbaySnapshot snapshot;
    snapshot.available = backend_ != nullptr;
    snapshot.backend = backend_ ? backend_->Name() : std::string{};
    snapshot.error = backend_ ? enumerationError_ : unavailableReason_;
    if (backend_ && snapshot.error.empty()) snapshot.error = backend_->PublicationError();
    snapshot.configuration = configuration_;
    if (clockAfter && runtime_) {
        auto& trace = snapshot.clockTrace.emplace();
        trace.ports = runtime_->portIds;
        trace.generation = timebase_->Current().generation;
        runtime_->probe.read(trace, steadyNs_(), *clockAfter);
    }

    if (backend_) {
        MidiPortStatus clock;
        clock.id = kEngineClockPort;
        clock.name = "Engine clock";
        clock.kind = "engineClock";
        clock.source = true;
        clock.online = clock.open = true;
        snapshot.ports.push_back(std::move(clock));
#ifdef TIMOX_MIDI_LINK
        MidiPortStatus link;
        link.id = kLinkClockPort;
        link.name = "Link clock";
        link.kind = "linkClock";
        link.source = link.online = link.open = true;
        snapshot.ports.push_back(std::move(link));
        MidiPortStatus mixxx;
        mixxx.id = kLinkMixxxPort;
        mixxx.name = "Link to Mixxx";
        mixxx.kind = "linkClock";
        mixxx.source = mixxx.online = mixxx.open = true;
        snapshot.ports.push_back(std::move(mixxx));
#endif
    }
    for (const auto& port : configuration_.virtualPorts) {
        MidiPortStatus status;
        status.id = kVirtualPrefix + port.id;
        status.name = port.name;
        status.kind = "virtual";
        status.source = port.input;
        status.destination = port.output;
        const auto input = connections_.find(virtualKey(port.id, true));
        const auto output = connections_.find(virtualKey(port.id, false));
        if (input != connections_.end()) status.inputEndpointId = input->second.endpointId;
        if (output != connections_.end()) status.outputEndpointId = output->second.endpointId;
        for (const auto& endpoint : endpoints_) {
            if (endpoint.endpointId != status.inputEndpointId && endpoint.endpointId != status.outputEndpointId) continue;
            status.clients.insert(status.clients.end(), endpoint.clients.begin(), endpoint.clients.end());
        }
        status.online = status.open = (!port.input || input != connections_.end()) &&
                                      (!port.output || output != connections_.end());
        snapshot.ports.push_back(std::move(status));
    }
    std::set<std::string> listed;
    for (const auto& endpoint : endpoints_)
        for (const auto& port : endpoint.ports) {
            MidiPortStatus status;
            status.id = PortId(port.group, endpoint.endpointId);
            if (!listed.insert(status.id).second) continue;
            status.name = port.name.empty() ? endpoint.name : port.name;
            status.kind = "port";
            status.endpointId = endpoint.endpointId;
            status.inputEndpointId = status.outputEndpointId = endpoint.applicationEndpointId;
            status.endpointName = endpoint.name;
            status.framework = endpoint.framework;
            status.endpointTransport = endpoint.transport;
            status.manufacturer = endpoint.manufacturer;
            status.serialNumber = endpoint.serialNumber;
            status.vendorId = endpoint.vendorId;
            status.productId = endpoint.productId;
            status.nativeDataFormat = endpoint.nativeDataFormat;
            status.supportsMultiClient = endpoint.supportsMultiClient;
            status.activeClients = endpoint.activeClients;
            status.clients = endpoint.clients;
            status.group = port.group + 1;
            status.source = port.source;
            status.destination = port.destination;
            status.online = true;
            status.open = connections_.count(endpointKey(endpoint.endpointId)) != 0;
            const auto error = endpointErrors_.find(endpoint.endpointId);
            if (error != endpointErrors_.end()) status.error = error->second;
            snapshot.ports.push_back(std::move(status));
        }
    // Routed ports that are currently absent (unplugged device, stopped app).
    for (const auto& route : configuration_.routes)
        for (const auto* portId : {&route.sourcePortId, &route.destinationPortId}) {
            std::uint8_t group = 0;
            std::string endpointId;
            if (!ParsePortId(*portId, group, endpointId) || !listed.insert(*portId).second) continue;
            MidiPortStatus status;
            status.id = *portId;
            status.kind = "port";
            status.endpointId = endpointId;
            status.group = group + 1;
            snapshot.ports.push_back(std::move(status));
        }

    for (const auto& binding : configuration_.bridge.ports) {
        MidiPortStatus alias;
        const auto bound = std::find_if(snapshot.ports.begin(), snapshot.ports.end(), [&](const auto& port) { return port.id == binding.portId; });
        if (bound != snapshot.ports.end()) {
            alias.source = bound->source;
            alias.destination = bound->destination;
            alias.online = bound->online;
            alias.open = bound->open;
            alias.group = bound->group;
            alias.error = bound->error;
        }
        alias.id = kBridgePrefix + binding.id;
        alias.name = binding.name;
        alias.kind = "bridge";
        alias.endpointId = binding.portId;
        snapshot.ports.push_back(std::move(alias));
    }

    const auto now = steadyNs_();
    for (auto& status : snapshot.ports) {
        const auto counters = counters_.find(status.id);
        if (counters == counters_.end()) continue;
        status.received = counters->second->received.load(std::memory_order_relaxed);
        status.sent = counters->second->sent.load(std::memory_order_relaxed);
        status.refused = counters->second->refused.load(std::memory_order_relaxed);
        status.lastReceivedUnixMs = counters->second->lastReceivedUnixMs.load(std::memory_order_relaxed);
        status.lastSentUnixMs = counters->second->lastSentUnixMs.load(std::memory_order_relaxed);
        const auto& c = *counters->second;
        status.activity = c.activity.load(std::memory_order_relaxed);
        status.lastActivityUnixMs = c.lastActivityUnixMs.load(std::memory_order_relaxed);
        status.clockTicks = c.clockTicks.load(std::memory_order_relaxed);
        status.lastLightBeatUnixMs = c.lastLightBeatUnixMs.load(std::memory_order_relaxed);
        status.lastClockUnixMs = c.lastClockUnixMs.load(std::memory_order_relaxed);
        const auto lastTick = c.lastClockSteadyNs.load(std::memory_order_relaxed);
        status.clockRunning = lastTick != 0 && now - lastTick <= kClockTimeoutNs;
        // Measured in sound card time.
        if (status.clockRunning) status.clockBpm = std::round(c.measuredBpm.load(std::memory_order_relaxed) * 100.0) / 100.0;
        const auto lastClockSent = c.lastClockSentSteadyNs.load(std::memory_order_relaxed);
        status.clockEchoSuspected = status.clockRunning && lastClockSent != 0 && now - lastClockSent <= kClockTimeoutNs;
        switch (c.transport.load(std::memory_order_relaxed)) {
        case TransportStart: status.transport = "start"; break;
        case TransportContinue: status.transport = "continue"; break;
        case TransportStop: status.transport = "stop"; break;
        default: break;
        }
        status.transportUnixMs = c.transportUnixMs.load(std::memory_order_relaxed);
        status.activeSensing = c.activeSensing.load(std::memory_order_relaxed);
        status.lastActiveSensingUnixMs = c.lastActiveSensingUnixMs.load(std::memory_order_relaxed);
        const auto cursor = after.find(status.id);
        c.incoming.ReadMessages(status.recentMessages, cursor == after.end() ? std::nullopt :
            std::optional<std::uint64_t>(cursor->second));
        const auto sentCursor = after.find("sent:" + status.id);
        c.outgoing.ReadMessages(status.recentSentMessages, sentCursor == after.end() ? std::nullopt :
            std::optional<std::uint64_t>(sentCursor->second));
    }

    const auto mapping = timebase_->Current();
    snapshot.referenceClock.running = mapping.referenceRunning;
    snapshot.referenceClock.source = !mapping.referenceRunning ? "none"
        : mapping.source == AudioTimebaseSource::Software ? "software"
        : mapping.source == AudioTimebaseSource::Wasapi ? "wasapi" : "asio";
    snapshot.referenceClock.nominalRate = mapping.nominalRate;
    snapshot.referenceClock.measuredRate = mapping.measuredRate;
    snapshot.referenceClock.driftPpm = mapping.spanSeconds > 0 ? mapping.driftPpm : 0;
    snapshot.referenceClock.spanSeconds = mapping.spanSeconds;
    {
        std::lock_guard<std::mutex> clockLock(clockMutex_);
        snapshot.engineClock.bpm = clockBpm_;
        snapshot.engineClock.running = clockRunning_;
        snapshot.engineClock.waitingForReferenceClock = clockRunning_ && (clockWaiting_ || !mapping.referenceRunning);
        snapshot.engineClock.ticks = clockTicks_;
        snapshot.engineClock.transport = clockTransport_;
    snapshot.engineClock.mode = configuration_.engineClockMode;
    snapshot.engineClock.source = configuration_.engineClockSource;
    snapshot.engineClock.ratio = configuration_.engineClockRatio;
    const auto lastExternalTick = externalClockLastTickNs_.load(std::memory_order_relaxed);
    snapshot.engineClock.locked = (configuration_.engineClockMode == "midi-clock" || configuration_.engineClockMode == "midi-learn") &&
        externalClockBpm_.load(std::memory_order_relaxed) >= 20.0 &&
        lastExternalTick != 0 && now - lastExternalTick <= kClockTimeoutNs;
#ifdef TIMOX_MIDI_LINK
    auto& link = snapshot.linkClock.emplace();
    if (runtime_ && runtime_->peer) link.mixxxPeer = runtime_->peer->status();
    if (linkControl_.standalone) {
        auto& session = linkControl_.standalone->link;
        link.standalone = true;
        link.peers = session.numPeers();
        link.bpm = session.captureAppSessionState().tempo();
    }
    if (runtime_ && runtime_->linkBridge) {
        const auto& bridge = *runtime_->linkBridge;
        link.enabled = true;
        link.peers = runtime_->linkSession->link.numPeers();
        link.running = bridge.running;
        link.bpm = bridge.bpm;
        link.ticks = bridge.ticks;
        link.transport = bridge.lastTransport;
        link.startPending = bridge.running && bridge.transport.pending();
    }
    if (runtime_ && (runtime_->lead || runtime_->mixxxOutput)) {
        auto& session = runtime_->linkSession->link;
        if (!runtime_->linkBridge) {
            link.enabled = true;
            link.peers = session.numPeers();
            link.running = linkControl_.standalone || link.peers || (runtime_->lead && runtime_->lead->active);
            link.bpm = session.captureAppSessionState().tempo();
        }
        if (runtime_->lead) {
            snapshot.engineClock.linkPeers = link.peers;
            snapshot.engineClock.locked = runtime_->lead->active;
        }
    }
    if (runtime_ && runtime_->engineLink) {
        snapshot.engineClock.linkPeers = runtime_->linkSession->link.numPeers();
        snapshot.engineClock.waitingForReferenceClock = false;
        snapshot.engineClock.locked = snapshot.engineClock.linkPeers > 0;
        snapshot.engineClock.startPending = snapshot.engineClock.locked && runtime_->engineLink->pending();
    }
#endif
    if (mixxxClock(configuration_.engineClockMode)) {
        snapshot.engineClock.waitingForReferenceClock = !mapping.referenceRunning || mapping.source != AudioTimebaseSource::Asio;
        snapshot.engineClock.locked = clockRunning_;
    }
    snapshot.engineClock.learnedSignals = configuration_.engineClockLearn;
    {
        std::lock_guard<std::mutex> learnLock(learnMutex_);
        snapshot.engineClock.learningSlot = learningSlot_;
        if (pendingLearn_ && !learningSlot_.empty()) snapshot.engineClock.learnedSignals[learningSlot_] = *pendingLearn_;
    }
    }
    if (backend_) {
        // The engine clock port reports the clock it generates, like a received clock.
        auto& clock = snapshot.ports.front();
        clock.clockTicks = snapshot.engineClock.ticks;
        clock.clockRunning = snapshot.engineClock.running && !snapshot.engineClock.waitingForReferenceClock;
        clock.clockBpm = clock.clockRunning ? snapshot.engineClock.bpm : 0;
        clock.transport = snapshot.engineClock.transport;
        if (snapshot.linkClock) {
            auto& link = snapshot.ports[1];
            link.clockTicks = snapshot.linkClock->ticks;
            link.clockRunning = snapshot.linkClock->running;
            link.clockBpm = link.clockRunning ? snapshot.linkClock->bpm : 0;
            link.transport = snapshot.linkClock->transport;
        }
    }

    std::shared_ptr<const Runtime> runtime;
    {
        std::lock_guard<std::mutex> runtimeLock(runtimeMutex_);
        runtime = runtime_;
    }
    for (std::size_t i = 0; i < configuration_.routes.size(); ++i) {
        MidiRouteStatus status;
        status.id = configuration_.routes[i].id;
        if (runtime && i < runtime->routeIds.size() && runtime->routeIds[i] == status.id) {
            status.active = runtime->graph->RouteActive(i);
            const auto& route = configuration_.routes[i];
            if (startsWith(route.sourcePortId, kBridgePrefix) || startsWith(route.destinationPortId, kBridgePrefix))
                status.active = status.active && configuration_.bridge.enabled && mapping.referenceRunning;
            status.forwarded = runtime->graph->Forwarded(i);
            status.filtered = runtime->graph->Filtered(i);
            std::uint64_t best = 0;
            bool tie = false;
            for (std::uint8_t channel = 0; channel < 16; ++channel) {
                const auto count = runtime->graph->ChannelForwarded(i, channel);
                if (count > best) {
                    best = count;
                    status.dominantChannel = channel;
                    tie = false;
                } else if (count > 0 && count == best) {
                    tie = true;
                }
            }
            status.dominantChannelMessages = best;
            status.dominantChannelTie = tie;
            if (tie) status.dominantChannel.reset();
        }
        const auto sent = reclocked_.find(status.id);
        if (sent != reclocked_.end()) status.reclocked = sent->second->load(std::memory_order_relaxed);
        snapshot.routes.push_back(std::move(status));
    }
    return snapshot;
}
