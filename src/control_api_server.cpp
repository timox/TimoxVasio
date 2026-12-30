#include <httplib.h>
#ifdef TIMOX_STANDALONE_LINK
#include "link_control.h"
#include "link_audio_host.h"
#include "link_audio_client_pin.h"
#endif
#include <nlohmann/json.hpp>

#include "wasapi_original_output.h"
#include "wasapi_audition.h"
#include "wasapi_master.h"
#include "control_api_server.h"
#if defined(TIMOX_MIDI_COMPANION)
#include "midi_module.h"
#elif defined(TIMOX_ENGINE_MIDI)
#include "midi_patchbay.h"
#endif
#include "native_audio_api.h"
#include "audio_controller.h"
#include "connection_recovery_store.h"
#include "routing_graph.h"
#include "software_clock_limits.h"
#include "persistent_routes.h"
#include "graph_health.h"
#include "graph_loops.h"
#include "connection_churn.h"
#include "declared_cables.h"
#include "profile_graph_json.h"
#include "vasio_client_manager.h"
#include "engine_diagnostics.h"
#include "pwar_configuration_store.h"
#include "pwar_client_supervisor.h"
#include "pwar_start_request.h"
#include "virtual_sound_card.h"

#include <windows.h>
#include <winternl.h>
#include <tlhelp32.h>

#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <charconv>
#include <cmath>
#include <future>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <limits>
#include <mutex>
#include <condition_variable>
#include <map>
#include <optional>
#include <set>
#include <sstream>
#include <string>
#include <stdexcept>
#include <thread>
#include <unordered_map>
#include <vector>

namespace {
using Json = nlohmann::json;
using EndpointType = RoutingEndpointType;

constexpr std::array endpointKinds{
    std::pair{EndpointType::PhysicalInput, "physical-input"}, std::pair{EndpointType::PhysicalOutput, "physical-output"},
    std::pair{EndpointType::VirtualInput, "virtual-input"}, std::pair{EndpointType::VirtualOutput, "virtual-output"},
    std::pair{EndpointType::WasapiCapture, "wasapi-capture"}, std::pair{EndpointType::WasapiRender, "wasapi-render"},
    std::pair{EndpointType::NativeSource, "native-source"}, std::pair{EndpointType::NativeDestination, "native-destination"}
};

Json routingCapabilities() {
    using namespace SoftwareClockLimits;
    Json compatibility = Json::object();
    for (const auto& [source, sourceName] : endpointKinds) {
        Json allowed = Json::array();
        for (const auto& [destination, destinationName] : endpointKinds)
            if (RoutingGraph::SupportsLink(source, destination)) allowed.push_back(destinationName);
        compatibility[sourceName] = std::move(allowed);
    }
    return {{"softwareClock", {
        {"sampleRate", {{"minimum", MinimumSampleRate}, {"maximum", MaximumSampleRate}}},
        {"bufferFrames", {{"minimum", MinimumBufferFrames}, {"maximum", MaximumBufferFrames}}}}},
        {"routeCompatibility", std::move(compatibility)},
        {"meter", {{"presenceDbfs", -90}, {"floorDbfs", -90}, {"ceilingDbfs", 0},
            {"floorLufs", -60}, {"ceilingLufs", 0}}}};
}

Json suggestedBuffers(long minimum, long maximum, long preferred, long granularity) {
    Json sizes = Json::array();
    if (granularity == -1) {
        for (long size = 64; size <= 8192; size *= 2)
            if (size >= minimum && size <= maximum) sizes.push_back(size);
    } else if (granularity > 0) {
        for (long long size = minimum; size <= maximum && sizes.size() < 256; size += granularity)
            sizes.push_back(size);
    } else if (preferred > 0) {
        sizes.push_back(preferred);
    }
    return sizes;
}

Json endpointMetadata(const std::string& id) {
    if (id == "test-signal:source")
        return {{"id", id}, {"kind", "virtual-output"}, {"direction", "output"}, {"channel", 1},
            {"driverId", nullptr}, {"stereoPairId", nullptr}};
    const auto channelSeparator = id.rfind(':');
    if (channelSeparator == std::string::npos || channelSeparator == 0) return nullptr;
    const auto directionSeparator = id.rfind(':', channelSeparator - 1);
    if (directionSeparator == std::string::npos) return nullptr;
    const auto direction = id.substr(directionSeparator + 1, channelSeparator - directionSeparator - 1);
    long channel = 0;
    const auto end = id.data() + id.size();
    const auto parsed = std::from_chars(id.data() + channelSeparator + 1, end, channel);
    if (parsed.ec != std::errc{} || parsed.ptr != end || channel < 1 ||
        (direction != "input" && direction != "output")) return nullptr;
    const auto owner = id.substr(0, directionSeparator);
    const bool input = direction == "input";
    Json result{{"id", id}, {"direction", direction}, {"channel", channel}, {"stereoPairId", nullptr}};
    if (owner.rfind("physical:", 0) == 0) {
        result["kind"] = input ? "physical-input" : "physical-output";
        result["driverId"] = owner.substr(9);
    } else if (owner.rfind("wasapi:", 0) == 0) {
        result["kind"] = input ? "wasapi-capture" : "wasapi-render";
        result["driverId"] = nullptr;
        result["bridgeId"] = owner.substr(7);
    } else if (owner.rfind("virtual:", 0) == 0) {
        const auto clientSeparator = owner.find(':', 8);
        if (clientSeparator == std::string::npos) return nullptr;
        result["kind"] = input ? "virtual-input" : "virtual-output";
        result["driverId"] = owner.substr(8, clientSeparator - 8);
        // <pid> in API IDs, <pid>@<processStart> in stored IDs; anything else is not a port.
        const auto port = PersistentRoutes::Detail::parseVirtual(id);
        if (!port) return nullptr;
        result["processId"] = port->pid;
        if (port->processStart) result["processStart"] = std::to_string(*port->processStart);
    } else if (owner == "native:windows") {
        result["kind"] = input ? "native-source" : "native-destination";
        result["direction"] = input ? "output" : "input";
        result["driverId"] = nullptr;
    } else return nullptr;
    const auto left = channel % 2 ? channel : channel - 1;
    if (left < (std::numeric_limits<long>::max)()) {
        const auto scope = owner.rfind("virtual:", 0) == 0 ? owner.substr(8) : owner;
        result["stereoPairId"] = "stereo:" + scope + ":" + direction + ":" +
            std::to_string(left) + "-" + std::to_string(left + 1);
    }
    return result;
}

constexpr std::uint32_t kVasioId = 1;
constexpr char kSubprotocol[] = "vasio.api.v1";

bool supportsWasapiProcessLoopback() noexcept {
    using RtlGetVersionFn = LONG (WINAPI*)(PRTL_OSVERSIONINFOW);
    const auto ntdll = GetModuleHandleW(L"ntdll.dll");
    const auto getVersion = ntdll ? reinterpret_cast<RtlGetVersionFn>(
        GetProcAddress(ntdll, "RtlGetVersion")) : nullptr;
    if (!getVersion) return false;
    RTL_OSVERSIONINFOW version{};
    version.dwOSVersionInfoSize = sizeof(version);
    if (getVersion(&version) != 0) return false;
    return version.dwMajorVersion > 10 ||
        (version.dwMajorVersion == 10 && version.dwBuildNumber >= 20348);
}

const char* asioClientStateName(AudioClientMapping::ClientState state) noexcept {
    switch (state) {
    case AudioClientMapping::ClientState::Initialized: return "initialized";
    case AudioClientMapping::ClientState::BuffersReady: return "buffers-ready";
    case AudioClientMapping::ClientState::Running: return "running";
    case AudioClientMapping::ClientState::Stopped: return "stopped";
    case AudioClientMapping::ClientState::Detached: return "detached";
    }
    return "unknown";
}

std::string utf8(const std::wstring& value) {
    if (value.empty()) return {};
    const int bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
        static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (bytes <= 0) return {};
    std::string result(static_cast<std::size_t>(bytes), '\0');
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, value.data(),
        static_cast<int>(value.size()), result.data(), bytes, nullptr, nullptr) != bytes) return {};
    return result;
}

bool wide(const std::string& value, std::wstring& result) {
    if (value.empty()) { result.clear(); return true; }
    const int characters = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS,
        value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (characters <= 0) return false;
    result.resize(static_cast<std::size_t>(characters));
    return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(),
        static_cast<int>(value.size()), result.data(), characters) == characters;
}

bool validOrigin(const std::string& origin) {
    return origin.empty() || origin == "null" || origin == "file://" ||
           origin == "http://localhost:3000" || origin == "http://127.0.0.1:3000";
}

bool offersSubprotocol(const httplib::Request& request) {
    const auto value = request.get_header_value("Sec-WebSocket-Protocol");
    std::size_t begin = 0;
    while (begin < value.size()) {
        const auto comma = value.find(',', begin);
        const auto end = comma == std::string::npos ? value.size() : comma;
        const auto first = value.find_first_not_of(" \t", begin);
        if (first != std::string::npos && first < end) {
            const auto last = value.find_last_not_of(" \t", end - 1);
            if (value.substr(first, last - first + 1) == kSubprotocol) return true;
        }
        if (comma == std::string::npos) break;
        begin = comma + 1;
    }
    return false;
}

void setCors(const httplib::Request& request, httplib::Response& response) {
    const auto origin = request.get_header_value("Origin");
    if (!origin.empty()) {
        response.set_header("Access-Control-Allow-Origin", origin);
        response.set_header("Vary", "Origin");
    }
}

Json errorEnvelope(const std::string& id, const char* code, const std::string& message,
                   const std::string& operation = {}) {
    Json error{{"code", code}, {"message", message}};
    if (!operation.empty()) error["operation"] = operation;
    return Json{{"id", id}, {"success", false}, {"error", std::move(error)}};
}

Json clockSourceJson(const AudioControllerSnapshot& snapshot) {
    return Json{{"kind", AudioClockName(snapshot.clockSource)}};
}

Json clockCapabilitiesJson(const AudioControllerSnapshot& snapshot) {
    const auto& caps = snapshot.clockCapabilities;
    if (!snapshot.sampleRate || caps.preferredBufferFrames <= 0) return nullptr;
    return Json{{"sampleRates", caps.supportedSampleRates}, {"bufferSizes", {
        {"minimumFrames", caps.minBufferFrames}, {"maximumFrames", caps.maxBufferFrames},
        {"preferredFrames", caps.preferredBufferFrames}, {"granularity", caps.bufferGranularity}}}};
}

Json statusEvent(const AudioControllerSnapshot& snapshot) {
    Json physicalId = snapshot.physicalDriverId ? Json(*snapshot.physicalDriverId) : Json(nullptr);
    Json sampleRate = snapshot.sampleRate ? Json(*snapshot.sampleRate) : Json(nullptr);
    Json bufferFrames = snapshot.bufferFrames ? Json(*snapshot.bufferFrames) : Json(nullptr);
    Json lastError = snapshot.lastError.empty() ? Json(nullptr) :
        Json{{"code", "AUDIO_CONFIGURATION_FAILED"}, {"message", snapshot.lastError}, {"operation", "apply"}};
    return Json{{"event", "engine.status"},
        {"payload", {{"state", snapshot.state}, {"clockSource", clockSourceJson(snapshot)},
                      {"clockCapabilities", clockCapabilitiesJson(snapshot)}, {"physicalDriverId", std::move(physicalId)},
                      {"sampleRate", std::move(sampleRate)}, {"bufferFrames", std::move(bufferFrames)},
                      {"lastError", std::move(lastError)}}}};
}

Json routeJson(const AudioRoute& route) {
    return Json{{"id", route.id}, {"sourceEndpointId", route.sourceEndpointId},
        {"destinationEndpointId", route.destinationEndpointId}, {"gainDb", route.gainDb},
        {"mute", route.mute}};
}

const char* wasapiKind(WasapiStreamKind kind) {
    switch (kind) {
    case WasapiStreamKind::Capture: return "capture";
    case WasapiStreamKind::Render: return "render";
    case WasapiStreamKind::EndpointLoopback: return "endpointLoopback";
    default: return "processLoopback";
    }
}
Json wasapiFormat(const WasapiMixFormat& f) {
    return {{"sampleRate", f.sampleRate}, {"channels", f.channels}, {"containerBits", f.containerBits},
        {"validBits", f.validBits}, {"blockAlign", f.blockAlign}, {"channelMask", f.channelMask},
        {"encoding", f.encoding == WasapiSampleEncoding::IeeeFloat ? "ieeeFloat" : "pcmInteger"}};
}
Json wasapiDevicesJson(const AudioControllerSnapshot& state) {
    Json result = Json::array();
    for (const auto& device : state.wasapiDevices)
        result.push_back({{"id", utf8(device.id)}, {"name", utf8(device.name)},
            {"containerId", device.containerId.empty() ? Json(nullptr) : Json(utf8(device.containerId))},
            {"flow", device.flow == WasapiDataFlow::Capture ? "capture" : "render"}, {"state", device.state},
            {"mixFormat", device.mixFormat ? wasapiFormat(*device.mixFormat) : Json(nullptr)},
            {"error", device.formatError.empty() ? Json(nullptr) : Json(device.formatError)}});
    return result;
}
Json windowsAudioApplicationsJson(const AudioControllerSnapshot& state, bool discoverGroups) {
    Json result = Json::array();
    for (const auto& process : state.wasapiProcesses) {
        Json endpoints = Json::array();
        for (const auto& endpoint : process.renderEndpoints) endpoints.push_back(utf8(endpoint));
        result.push_back({{"processId", process.processId}, {"creationTime", std::to_string(process.creationTime)},
            {"imagePath", utf8(process.imagePath)}, {"displayName", utf8(process.displayName)},
            {"renderEndpoints", std::move(endpoints)}});
        if (discoverGroups) {
            result.back()["active"] = process.active;
            result.back()["sharedSession"] = process.sharedSession;
        }
    }
    return result;
}
Json wasapiConfigurationsJson(const std::vector<WasapiBridgeConfiguration>& bridges) {
    Json result = Json::array();
    for (const auto& bridge : bridges) {
        Json item{{"id", bridge.id}, {"enabled", bridge.enabled}, {"kind", wasapiKind(bridge.open.kind)},
            {"bufferDuration100ns", bridge.open.bufferDuration100ns}};
        if (bridge.open.defaultRole)
            item["defaultRole"] = *bridge.open.defaultRole == WasapiDefaultRole::Console ? "console" :
                *bridge.open.defaultRole == WasapiDefaultRole::Multimedia ? "multimedia" : "communications";
        else if (bridge.open.kind == WasapiStreamKind::ProcessLoopback) {
            if (!bridge.open.processName.empty()) item["processName"] = utf8(bridge.open.processName);
            else {
                item["processId"] = bridge.open.processId;
                item["processCreationTime"] = std::to_string(bridge.open.processCreationTime);
                item["processImagePath"] = utf8(bridge.open.processImagePath);
            }
        } else item["endpointId"] = utf8(bridge.open.endpointId);
        result.push_back(std::move(item));
    }
    return result;
}
bool parseWasapiConfigurations(const Json& value, std::vector<WasapiBridgeConfiguration>& result) {
    if (!value.is_array() || value.size() > 32) return false;
    std::vector<WasapiBridgeConfiguration> decoded;
    for (const auto& item : value) {
        if (!item.is_object() || !item.contains("id") || !item["id"].is_string() ||
            !item.contains("kind") || !item["kind"].is_string()) return false;
        for (auto field = item.begin(); field != item.end(); ++field)
            if (field.key() != "id" && field.key() != "kind" && field.key() != "enabled" &&
                field.key() != "endpointId" && field.key() != "defaultRole" && field.key() != "bufferDuration100ns" &&
                field.key() != "processId" && field.key() != "processCreationTime" && field.key() != "processImagePath" &&
                field.key() != "processName") return false;
        WasapiBridgeConfiguration bridge;
        bridge.id = item["id"].get<std::string>();
        if (item["kind"] == "capture") bridge.open.kind = WasapiStreamKind::Capture;
        else if (item["kind"] == "render") bridge.open.kind = WasapiStreamKind::Render;
        else if (item["kind"] == "endpointLoopback") bridge.open.kind = WasapiStreamKind::EndpointLoopback;
        else if (item["kind"] == "processLoopback") bridge.open.kind = WasapiStreamKind::ProcessLoopback;
        else return false;
        if (item.contains("enabled")) {
            if (!item["enabled"].is_boolean()) return false;
            bridge.enabled = item["enabled"].get<bool>();
        }
        if (bridge.open.kind == WasapiStreamKind::ProcessLoopback) {
            if (item.contains("endpointId") || item.contains("defaultRole")) return false;
            if (item.contains("processName")) {
                if (item.contains("processId") || item.contains("processCreationTime") || item.contains("processImagePath") ||
                    !item["processName"].is_string() ||
                    !WasapiEndpointFromUtf8(item["processName"].get<std::string>(), bridge.open.processName)) return false;
            } else {
                if (!item.contains("processId") || !item["processId"].is_number_unsigned() ||
                    item["processId"].get<std::uint64_t>() == 0 || item["processId"].get<std::uint64_t>() > UINT32_MAX ||
                    !item.contains("processCreationTime") || !item["processCreationTime"].is_string() ||
                    !item.contains("processImagePath") || !item["processImagePath"].is_string()) return false;
                const auto creation = item["processCreationTime"].get<std::string>();
                if (creation.empty() || creation.size() > 20 || !std::all_of(creation.begin(), creation.end(), [](unsigned char c) { return c >= '0' && c <= '9'; })) return false;
                try { bridge.open.processCreationTime = std::stoull(creation); } catch (...) { return false; }
                bridge.open.processId = item["processId"].get<std::uint32_t>();
                if (!WasapiEndpointFromUtf8(item["processImagePath"].get<std::string>(), bridge.open.processImagePath)) return false;
            }
        } else if (item.contains("endpointId")) {
            if (item.contains("defaultRole") || item.contains("processId") || item.contains("processCreationTime") || item.contains("processImagePath") || item.contains("processName")) return false;
            if (!item["endpointId"].is_string() ||
                !WasapiEndpointFromUtf8(item["endpointId"].get<std::string>(), bridge.open.endpointId)) return false;
        } else {
            if (item.contains("endpointId") || !item.contains("defaultRole") || item.contains("processId") || item.contains("processCreationTime") || item.contains("processImagePath") || item.contains("processName")) return false;
            if (!item["defaultRole"].is_string()) return false;
            if (item["defaultRole"] == "console") bridge.open.defaultRole = WasapiDefaultRole::Console;
            else if (item["defaultRole"] == "multimedia") bridge.open.defaultRole = WasapiDefaultRole::Multimedia;
            else if (item["defaultRole"] == "communications") bridge.open.defaultRole = WasapiDefaultRole::Communications;
            else return false;
        }
        if (item.contains("bufferDuration100ns")) {
            const auto& duration = item["bufferDuration100ns"];
            if (!duration.is_number_integer() ||
                (duration.is_number_unsigned() && duration.get<std::uint64_t>() > 10000000)) return false;
            bridge.open.bufferDuration100ns = duration.get<std::int64_t>();
        }
        decoded.push_back(std::move(bridge));
    }
    std::string error;
    if (!ValidateWasapiBridgeConfigurations(decoded, error)) return false;
    result = std::move(decoded);
    return true;
}
Json wasapiBridgesJson(const AudioControllerSnapshot& state) {
    Json result = Json::array();
    for (const auto& bridge : state.wasapiBridges) {
        Json effective = nullptr, graph = nullptr, nominal = nullptr, ppm = nullptr;
        Json inputs = Json::array(), outputs = Json::array();
        if (bridge.effectiveInfo) {
            const auto& info = *bridge.effectiveInfo;
            effective = {{"endpointId", utf8(info.endpointId)}, {"kind", wasapiKind(info.kind)},
                {"format", wasapiFormat(info.format)}, {"bufferFrames", info.bufferFrames},
                {"streamLatency100ns", info.streamLatency100ns}, {"defaultPeriod100ns", info.defaultPeriod100ns},
                {"minimumPeriod100ns", info.minimumPeriod100ns}};
        }
        if (bridge.graphFormat) {
            const auto& f = *bridge.graphFormat;
            graph = {{"sampleRate", f.graphSampleRate}, {"channels", f.channels},
                {"maxQuantum", f.maxQuantum}, {"capacityFrames", f.capacityFrames}};
            if (bridge.effectiveInfo && bridge.generation) {
                const bool render = f.direction == WasapiBridgeDirection::Render;
                const auto rate = bridge.effectiveInfo->format.sampleRate;
                if (rate && f.graphSampleRate) {
                    const double n = render ? static_cast<double>(rate) / f.graphSampleRate :
                        static_cast<double>(f.graphSampleRate) / rate;
                    nominal = n;
                    ppm = (bridge.health.ratio / n - 1.0) * 1000000.0;
                }
                for (std::size_t channel = 1; channel <= f.channels; ++channel) {
                    const auto direction = render ? "output" : "input";
                    Json port{{"id", "wasapi:" + bridge.id + ":" + direction + ":" + std::to_string(channel)},
                        {"name", bridge.id + " " + std::to_string(channel)}, {"direction", direction}, {"channel", channel}};
                    port.update(endpointMetadata(port["id"].get<std::string>()));
                    (render ? outputs : inputs).push_back(std::move(port));
                }
            }
        }
        const auto& h = bridge.health;
        Json matchedProcessIds = Json::array();
        for(const auto processId:bridge.matchedProcessIds)matchedProcessIds.push_back(processId);
        result.push_back({{"id", bridge.id}, {"state", bridge.state}, {"generationId", std::to_string(bridge.generation)},
            {"matchedProcessIds",std::move(matchedProcessIds)},
            {"effectiveInfo", std::move(effective)}, {"graphFormat", std::move(graph)},
            {"inputEndpoints", std::move(inputs)}, {"outputEndpoints", std::move(outputs)},
            {"health", {{"error", static_cast<std::int32_t>(h.error)}, {"mmcssError", static_cast<std::int32_t>(h.mmcssError)},
                {"mmcssActive", h.mmcssActive}, {"primingTimedOut", h.primingTimedOut},
                {"capturedFrames", h.capturedFrames}, {"renderedFrames", h.renderedFrames},
                {"droppedCaptureFrames", h.droppedCaptureFrames}, {"renderSilencedInputFrames", h.renderSilencedInputFrames},
                {"renderSilencedDeviceFrames", h.renderSilencedDeviceFrames}, {"discontinuities", h.discontinuities},
                {"timestampErrors", h.timestampErrors}, {"controlBacklogUpdates", h.controlBacklogUpdates},
                {"ratio", h.ratio}, {"nominalRatio", nominal}, {"correctionPpm", ppm},
                {"bufferedFrames", bridge.bufferedFrames}, {"rejectedFrames", bridge.rejectedFrames}, {"silencedFrames", bridge.silencedFrames}}}});
    }
    return result;
}

Json pendingProfileApplicationsJson(const AudioControllerSnapshot& state) {
    Json result = Json::array();
    for (const auto& pending : state.pendingProfileApplications) {
        Json nodes = Json::array();
        for (const auto& node : pending.nodes)
            nodes.push_back({{"nodeId", node.nodeId}, {"pid", node.identity.pid},
                {"processStart", std::to_string(node.identity.processStart)},
                {"inputChannels", node.inputChannels}, {"outputChannels", node.outputChannels}});
        result.push_back({{"profileId", pending.profileId}, {"nodes", std::move(nodes)},
            {"connectionCount", pending.routes.size()}});
    }
    return result;
}

bool parseUnsigned(const std::string& text, std::uint64_t& value) {
    const auto parsed = std::from_chars(text.data(), text.data() + text.size(), value);
    return parsed.ec == std::errc{} && parsed.ptr == text.data() + text.size() && !text.empty();
}

Json profileErrorJson(const char* code, const std::string& message) {
    return Json{{"code", code}, {"message", message}};
}

Json endpoint(const std::string& id, const std::string& name,
              const char* direction, long channel) {
    auto result = endpointMetadata(id);
    result["name"] = name;
    result["direction"] = direction;
    result["channel"] = channel;
    return result;
}

Json meterEvent(const AudioMeterSnapshot& meter) {
    const double peakDbfs = meter.peakLinear > 0.0f
        ? std::max(-120.0, 20.0 * std::log10(static_cast<double>(meter.peakLinear)))
        : -120.0;
    return Json{{"event", "audio.meter"},
        {"payload", {{"endpointId", meter.endpointId}, {"peakDbfs", peakDbfs},
            {"shortTermLufs", meter.shortTermLufsReady ? Json(meter.shortTermLufs) : Json(nullptr)},
            {"lufsWindowSeconds", 3.0},
            {"underruns", meter.underruns}, {"overruns", meter.overruns}}}};
}

std::uint64_t fileTimeTicks(const FILETIME& value) {
    return (static_cast<std::uint64_t>(value.dwHighDateTime) << 32) | value.dwLowDateTime;
}

// A running process opened once. While the handle is open its PID cannot be reused, so the
// PID and creation time (FILETIME ticks) identify one process instance for as long as it is
// held. `synchronize` is false when Windows denies waiting for its exit.
struct OpenedProcess {
    std::uint32_t processId = 0;
    std::uint64_t start = 0;
    HANDLE handle = nullptr;
    bool synchronize = false;
    OpenedProcess() = default;
    OpenedProcess(OpenedProcess&& other) noexcept
        : processId(other.processId), start(other.start), handle(std::exchange(other.handle, nullptr)),
          synchronize(other.synchronize) {}
    OpenedProcess& operator=(OpenedProcess&& other) noexcept {
        if (this != &other) {
            if (handle) CloseHandle(handle);
            processId = other.processId; start = other.start;
            handle = std::exchange(other.handle, nullptr); synchronize = other.synchronize;
        }
        return *this;
    }
    ~OpenedProcess() { if (handle) CloseHandle(handle); }
    HANDLE Release() { return std::exchange(handle, nullptr); }
};

std::optional<OpenedProcess> openRunningProcess(std::uint32_t pid) {
    if (!pid) return std::nullopt;
    OpenedProcess result;
    result.processId = pid;
    result.handle = OpenProcess(SYNCHRONIZE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    result.synchronize = result.handle != nullptr;
    if (!result.handle && GetLastError() == ERROR_ACCESS_DENIED)
        result.handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!result.handle) return std::nullopt;
    FILETIME created{}, exited{}, kernel{}, user{};
    DWORD code = 0;
    if (!GetProcessTimes(result.handle, &created, &exited, &kernel, &user) ||
        !GetExitCodeProcess(result.handle, &code) || code != STILL_ACTIVE) return std::nullopt;
    result.start = fileTimeTicks(created);
    return result;
}

struct ProcessEntry { std::uint32_t parentId = 0; std::string name; };

// Parent and executable name of every process, from one snapshot.
std::unordered_map<std::uint32_t, ProcessEntry> processTable() {
    std::unordered_map<std::uint32_t, ProcessEntry> table;
    const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return table;
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    for (BOOL more = Process32FirstW(snapshot, &entry); more; more = Process32NextW(snapshot, &entry))
        table[entry.th32ProcessID] = {entry.th32ParentProcessID, utf8(entry.szExeFile)};
    CloseHandle(snapshot);
    return table;
}

struct ProcessCpuReading {
    std::optional<double> percent;
    std::optional<std::uint64_t> windowMs;
};

class ProcessCpuMonitor {
public:
    ProcessCpuReading Read(std::uint32_t pid) {
        const HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
        if (!process) return {};
        FILETIME created{}, exited{}, kernel{}, user{};
        const bool measured = GetProcessTimes(process, &created, &exited, &kernel, &user) != FALSE;
        CloseHandle(process);
        if (!measured) return {};

        const auto now = std::chrono::steady_clock::now();
        const auto creationTicks = fileTimeTicks(created);
        const auto cpuTicks = fileTimeTicks(kernel) + fileTimeTicks(user);
        std::lock_guard<std::mutex> lock(mutex_);
        auto& sample = samples_[pid];
        if (sample.creationTicks != creationTicks || cpuTicks < sample.cpuTicks ||
            sample.at == std::chrono::steady_clock::time_point{}) {
            sample = {creationTicks, cpuTicks, now, {}, {}};
            return {};
        }
        const auto elapsedNs = std::chrono::duration_cast<std::chrono::nanoseconds>(now - sample.at).count();
        if (elapsedNs < 1000000000LL) return {sample.percent, sample.windowMs};
        const auto processors = GetActiveProcessorCount(ALL_PROCESSOR_GROUPS);
        if (!processors) return {};
        const auto deltaTicks = cpuTicks - sample.cpuTicks;
        sample.percent = std::clamp(100.0 * static_cast<double>(deltaTicks) * 100.0 /
            (static_cast<double>(elapsedNs) * processors), 0.0, 100.0);
        sample.windowMs = static_cast<std::uint64_t>(elapsedNs / 1000000);
        sample.cpuTicks = cpuTicks;
        sample.at = now;
        return {sample.percent, sample.windowMs};
    }

    void Retain(const std::set<std::uint32_t>& activePids) {
        std::lock_guard<std::mutex> lock(mutex_);
        for (auto it = samples_.begin(); it != samples_.end();) {
            if (!activePids.count(it->first)) it = samples_.erase(it);
            else ++it;
        }
    }

private:
    struct Sample {
        std::uint64_t creationTicks = 0;
        std::uint64_t cpuTicks = 0;
        std::chrono::steady_clock::time_point at{};
        std::optional<double> percent;
        std::optional<std::uint64_t> windowMs;
    };
    std::mutex mutex_;
    std::unordered_map<std::uint32_t, Sample> samples_;
};
}

struct ControlApiServer::Impl {
    VasioClientManager& clients;
    AudioController& controller;
    PwarConfigurationStore pwarConfiguration;
    PwarClientSupervisor pwarClient;
    VirtualSoundCard virtualSoundCard;
    // Le nœud « Windows » du graphe (flux natif) suit l'activation de la carte son virtuelle.
    // Tenu pendant la modification de la carte ET la synchronisation du nœud : leur ordre reste le même.
    std::mutex virtualSoundCardMutex;
    // Rend l'erreur (vide si le nœud suit la carte).
    std::string syncVirtualSoundCardNode(bool enabled) {
        const auto result = controller.SetNativeAudioEnabled(enabled);
        const std::string error = result.success ? std::string{} : "Nœud Windows du graphe : " + result.error;
        diagnostics.Write(result.success ? EngineDiagnostics::Level::Info : EngineDiagnostics::Level::Error, "virtual-sound-card",
            result.success ? std::string(enabled ? "Nœud Windows ajouté au graphe" : "Nœud Windows retiré du graphe") : error);
        return error;
    }
    ConnectionRecoveryStore connectionRecovery;
    std::atomic<std::uint64_t> connectionRecoveryRevision{0};
    EngineDiagnostics& diagnostics;
#if defined(TIMOX_MIDI_COMPANION)
    MidiModuleHost* module = nullptr;
#elif defined(TIMOX_ENGINE_MIDI)
    MidiPatchbay* midi = nullptr;
#endif
    std::function<void()> stopRequest;
    httplib::Server server;
    std::atomic<bool> running{false};
    bool configured = false;
    std::thread listenerThread;
    std::uint16_t port = 0;
    std::string openApiDocument;
    std::string schemaDocument;
    struct CorrelationSelection { std::string id, leftEndpointId, rightEndpointId; };
    std::mutex auditionMutex;
    std::mutex correlationMutex;
    std::optional<CorrelationSelection> correlationSelection;
    std::atomic<bool> testSignalActive{false};
    mutable std::mutex recordingMutex;
    Json recordingState = {{"active", false}};
    // Exit notifications for the processes an attachment depends on: the publishing client, the
    // plug-in process and the host application. Windows calls onProcessExit once when one of them
    // ends: the report is hidden at once and the dispatcher removes it. Destruction unregisters,
    // waits for a running callback, then closes the process handles.
    struct AttachmentWatch {
        Impl* impl = nullptr;
        std::atomic<bool> exited{false};
        std::vector<std::pair<HANDLE, HANDLE>> processes;  // process handle, wait handle
        ~AttachmentWatch() {
            for (auto& [process, wait] : processes) {
                if (wait) UnregisterWaitEx(wait, INVALID_HANDLE_VALUE);
                CloseHandle(process);
            }
        }
    };
    static void CALLBACK onProcessExit(PVOID context, BOOLEAN) {
        auto* watch = static_cast<AttachmentWatch*>(context);
        if (watch->exited.exchange(true)) return;
        ++watch->impl->clientRoutingsRevision;
        watch->impl->Trigger();
    }
    // The registry of published reports. Its revision increases on a publication, a closed
    // publisher connection and the exit of a followed process.
    struct ClientRouting {
        std::uint64_t connectionId; Json payload;
        std::unique_ptr<AttachmentWatch> watch;
        std::uint64_t processStart = 0;
    };
    mutable std::mutex clientRoutingMutex;
    mutable std::mutex allocationLogMutex;
    mutable std::map<std::pair<std::uint32_t, std::uint64_t>, std::string> allocationIssues;
    // Serialises publications from the stale check to the store, so a publication accepted by the
    // check cannot become stale before it is stored, whatever AddConnections takes in between.
    std::mutex publishMutex;
    std::unordered_map<std::string, ClientRouting> clientRoutings;
    struct ManualPortNames { OpenedProcess process; std::map<std::string, std::string> names; };
    std::unordered_map<std::string, ManualPortNames> manualPortNames;
    std::atomic<std::uint64_t> clientRoutingsRevision{0};
    std::atomic<std::uint64_t> nextWebSocketId{1};
    mutable ProcessCpuMonitor processCpu;

    // Event push. Producers (controller state, VASIO clients, PWAR client, commands,
    // connections) only call Trigger(). One dispatcher thread rebuilds what changed and
    // sends it to each subscribed connection. Measurements are events too: the audio callback
    // signals new levels (every half second of audio) and new correlation values. Without audio
    // or without a subscriber, the dispatcher sleeps.
    struct Connection {
        std::uint64_t id = 0;
        httplib::ws::WebSocket* socket = nullptr;
        std::optional<std::set<std::string>> events;  // nullopt: every event (?events= absent)
        std::uint64_t revision = 0;
        unsigned midiStream = 0;
        unsigned mapSince = 0, traceSince = 0;
        bool subscribedAt(unsigned version, unsigned mode) const {
            // Compare epochs modulo wraparound. Ignore queued frames only for
            // clients that actually joined after the frame was produced.
            const auto since = mode == 1u ? mapSince : traceSince;
            return (midiStream & version & mode) && ((version & ~15u) - since < 0x80000000u);
        }
        std::map<std::string, std::string> sent;     // last payload key per derived event
        bool Wants(const std::string& event) const { return !events || events->count(event) != 0; }
        void Send(const Json& message) const { socket->send(message.dump()); }
    };
    std::mutex connectionsMutex;
    std::vector<std::shared_ptr<Connection>> connections;
    std::mutex triggerMutex;
    std::condition_variable triggerChanged;
    bool triggered = false;
    bool measured = false;
    std::vector<EngineDiagnostics::Entry> loggedEntries; // Guarded by triggerMutex.
    bool dispatcherStopping = false;
    std::thread dispatcher;

    void Trigger() {
        { std::lock_guard<std::mutex> lock(triggerMutex); triggered = true; }
        triggerChanged.notify_one();
    }

    struct DerivedEvent { std::string name; Json payload; std::string key; };
    // Client activity and CPU are measurements: excluded from the devices.changed comparison
    // and sent in clients.activity instead.
    static std::string structureKey(Json devices) {
        for (auto& driver : devices["virtualDrivers"])
            for (auto& client : driver["clients"]) {
                client.erase("processCpuPercent");
                client.erase("processCpuWindowMs");
                for (const char* counter : {"callbackCount", "successfulExchangeCount", "exchangedFrames", "lastCallbackAgeMs", "syncTurns"})
                    client["activity"].erase(counter);
            }
        return devices.dump();
    }
    std::vector<DerivedEvent> derivedEvents() {
        std::vector<DerivedEvent> result;
        const auto add = [&result](std::string name, Json payload, std::string key = {}) {
            if (key.empty()) key = payload.dump();
            result.push_back({std::move(name), std::move(payload), std::move(key)});
        };
        add("audio.testSignal.changed", testSignalStateJson());
        add("audio.recording.changed", recordingJson());
        add("pwar.client.status", pwarClient.Snapshot());
#ifdef TIMOX_STANDALONE_LINK
        if(linkAudio)add("link.audio.changed",linkAudio->Snapshot());
#endif
        auto devices = driversJson();
        auto pairs = devices["stereoPairs"];
        const auto key = structureKey(devices);
        add("devices.changed", std::move(devices), key);
        add("audio.stereoPairs.changed", Json{{"stereoPairs", std::move(pairs)}});
        auto routings = routingSnapshot();
        add("client.routing.changed", Json{{"clientRoutingsRevision", routings.revision},
            {"clientRoutings", std::move(routings.reports)}, {"clientRoutingErrors", std::move(routings.errors)}},
            std::to_string(routings.revision));
        add("connection.recovery.changed", Json{{"connectionRecoveryRevision", connectionRecoveryRevision.load()}});
        add("virtualSoundCard.changed", virtualSoundCard.Snapshot());
        return result;
    }
    bool anyWants(std::initializer_list<const char*> names) {
        std::lock_guard<std::mutex> lock(connectionsMutex);
        for (const auto& connection : connections)
            for (const auto* name : names) if (connection->Wants(name)) return true;
        return false;
    }
    void broadcast(const char* event, const Json& message) {
        std::lock_guard<std::mutex> lock(connectionsMutex);
        for (const auto& connection : connections) if (connection->Wants(event)) connection->Send(message);
    }
    void sendChanges() {
        {
            // Reports whose followed process exited are already hidden; remove them here, off the
            // Windows wait callback.
            std::lock_guard<std::mutex> lock(clientRoutingMutex);
            for (auto it = clientRoutings.begin(); it != clientRoutings.end();) {
                if (it->second.watch && it->second.watch->exited) it = clientRoutings.erase(it);
                else ++it;
            }
            for (auto it = manualPortNames.begin(); it != manualPortNames.end();) {
                DWORD code = 0;
                if (!GetExitCodeProcess(it->second.process.handle, &code) || code != STILL_ACTIVE)
                    it = manualPortNames.erase(it);
                else ++it;
            }
        }
        const auto derived = derivedEvents();
        // A correlated stereo pair that disappeared stops its measurement.
        std::optional<CorrelationSelection> selection;
        { std::lock_guard<std::mutex> lock(correlationMutex); selection = correlationSelection; }
        if (selection) {
            const auto& pairs = derived[4].payload["stereoPairs"];
            if (std::none_of(pairs.begin(), pairs.end(), [&](const Json& item) { return item["id"] == selection->id; })) {
                controller.StopCorrelation();
                { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection.reset(); }
                broadcast("audio.correlation", correlationEvent(std::nullopt));
            }
        }
        // Each saved configuration revision (an apply from any client, connections destroyed with
        // their process) reaches every connection as routes.changed.
        const auto configurationRevision = std::to_string(controller.Snapshot().configurationRevision);
        std::optional<Json> routesChanged;
        // Each start and end of a dispute reaches every connection once as routes.contested.
        const auto contestedSequence = controller.ContestedSequence();
        std::lock_guard<std::mutex> lock(connectionsMutex);
        for (const auto& connection : connections) {
            const auto changes = controller.EventsSince(connection->revision);
            for (const auto& change : changes) {
                if (connection->Wants("engine.status")) connection->Send(statusEvent(change));
                connection->revision = change.revision;
            }
            if (connection->Wants("routes.changed") && connection->sent["routes.changed"] != configurationRevision) {
                connection->sent["routes.changed"] = configurationRevision;
                if (!routesChanged)
                    routesChanged = Json{{"event", "routes.changed"}, {"payload", {{"routes", stateJson()["routes"]}}}};
                connection->Send(*routesChanged);
            }
            if (connection->Wants("routes.contested") && connection->sent["routes.contested"] != std::to_string(contestedSequence)) {
                const auto& sent = connection->sent["routes.contested"];
                for (const auto& event : controller.ContestedSince(sent.empty() ? 0 : std::stoull(sent)))
                    if (event.sequence <= contestedSequence) {
                        auto payload = contestedJson(event.contested);
                        payload["state"] = event.started ? "started" : "ended";
                        connection->Send(Json{{"event", "routes.contested"}, {"payload", std::move(payload)}});
                    }
                connection->sent["routes.contested"] = std::to_string(contestedSequence);
            }
            for (const auto& event : derived) {
                if (!connection->Wants(event.name)) continue;
                auto& sent = connection->sent[event.name];
                if (sent == event.key) continue;
                sent = event.key;
                connection->Send(Json{{"event", event.name}, {"payload", event.payload}});
            }
        }
    }
    void sendPerformance() {
        if (!anyWants({"audio.performance"})) return;
        const auto performance = performanceJson();
        const auto key = performance.dump();
        std::lock_guard<std::mutex> lock(connectionsMutex);
        for (const auto& connection : connections) {
            if (!connection->Wants("audio.performance")) continue;
            auto& sent = connection->sent["audio.performance"];
            if (sent == key) continue;
            sent = key;
            connection->Send(Json{{"event", "audio.performance"}, {"payload", performance}});
        }
    }
    void sendMeasurements(bool meters, bool correlation) {
        if (meters) {
            Json messages = Json::array();
            for (const auto& meter : controller.ReadMeters()) messages.push_back(meterEvent(meter));
            Json activity = Json::array();
            const auto virtualDrivers = virtualDriversJson(false);
            if (!virtualDrivers.empty())
                for (const auto& client : virtualDrivers[0]["clients"])
                    activity.push_back({{"pid", client["pid"]}, {"processCpuPercent", client["processCpuPercent"]},
                        {"processCpuWindowMs", client["processCpuWindowMs"]}, {"activity", client["activity"]}});
            const Json clientsActivity{{"event", "clients.activity"}, {"payload", {{"clients", std::move(activity)}}}};
            const auto recording = recordingJson();
            std::lock_guard<std::mutex> lock(connectionsMutex);
            for (const auto& connection : connections) {
                if (connection->Wants("audio.meter")) for (const auto& message : messages) connection->Send(message);
                if (connection->Wants("clients.activity")) connection->Send(clientsActivity);
                // The recording overrun counter is a measurement too.
                auto& sent = connection->sent["audio.recording.changed"];
                if (recording.value("active", false) && connection->Wants("audio.recording.changed") &&
                        sent != recording.dump()) {
                    sent = recording.dump();
                    connection->Send(Json{{"event", "audio.recording.changed"}, {"payload", recording}});
                }
            }
        }
        if (correlation) {
            std::optional<CorrelationSelection> selection;
            { std::lock_guard<std::mutex> lock(correlationMutex); selection = correlationSelection; }
            if (selection) broadcast("audio.correlation", correlationEvent(selection));
        }
    }
    // The audio callback signalled new measurements.
    PTP_WAIT measurementWait = nullptr;
    static void CALLBACK measurementReady(PTP_CALLBACK_INSTANCE, void* context, PTP_WAIT wait, TP_WAIT_RESULT) {
        auto* self = static_cast<Impl*>(context);
        { std::lock_guard<std::mutex> lock(self->triggerMutex); self->measured = true; }
        self->triggerChanged.notify_one();
        SetThreadpoolWait(wait, self->controller.Measurements().event, nullptr);
    }
    void dispatch() {
        using Clock = std::chrono::steady_clock;
        bool metersEnabled = false;
        std::unique_lock<std::mutex> lock(triggerMutex);
        for (;;) {
            lock.unlock();
            // The audio callback copies blocks and signals only what a client receives.
            if (const bool wanted = anyWants({"audio.meter"}); wanted != metersEnabled) {
                controller.SetMetersEnabled(wanted);
                metersEnabled = wanted;
            }
            bool correlating = false;
            { std::lock_guard<std::mutex> selectionLock(correlationMutex); correlating = correlationSelection.has_value(); }
            controller.Measurements().wanted.store(
                (anyWants({"audio.meter", "clients.activity", "audio.performance"}) ? MeasurementSignal::Levels : 0u) |
                (correlating && anyWants({"audio.correlation"}) ? MeasurementSignal::Correlation : 0u));
            // One-shot deadline: the instant the next dispute ends if nothing changes before. Each
            // change triggers the loop, which computes it again.
            const auto contestedEnd = controller.NextContestedEnd();
            lock.lock();
            const auto woken = [this] { return triggered || measured || !loggedEntries.empty() || dispatcherStopping; };
            if (contestedEnd) triggerChanged.wait_until(lock, *contestedEnd, woken);
            else triggerChanged.wait(lock, woken);
            if (dispatcherStopping) return;
            bool changed = triggered;
            triggered = false;
            measured = false;
            const auto logged = std::exchange(loggedEntries, {});
            lock.unlock();
            try {
                for (const auto& entry : logged)
                    broadcast("diagnostics.entry", Json{{"event", "diagnostics.entry"}, {"payload",
                        {{"timestamp", entry.timestamp}, {"level", entry.level}, {"component", entry.component}, {"message", entry.message}}}});
                if (contestedEnd && Clock::now() >= *contestedEnd) {
                    controller.ExpireContested();
                    changed = true;
                }
                if (changed) sendChanges();
                const unsigned ready = controller.Measurements().Take();
                if (ready) sendMeasurements((ready & MeasurementSignal::Levels) != 0,
                    (ready & MeasurementSignal::Correlation) != 0);
                if (changed || (ready & MeasurementSignal::Levels)) sendPerformance();
            } catch (const std::exception& exception) {
                diagnostics.Write(EngineDiagnostics::Level::Error, "api", std::string("Event dispatch failed: ") + exception.what());
            }
            lock.lock();
        }
    }
#if defined(TIMOX_MIDI_COMPANION) || defined(TIMOX_ENGINE_MIDI)
    std::mutex midiWaitMutex;
    PTP_WAIT midiWait = nullptr;
    unsigned midiSubscription = 0;
#ifdef TIMOX_ENGINE_MIDI
    struct StreamWake {
        HANDLE changed = CreateEventW(nullptr, FALSE, FALSE, nullptr);
        std::atomic<bool> devicesChanged{false}, map{false};
        ~StreamWake() { if (changed) CloseHandle(changed); }
    };
    std::shared_ptr<StreamWake> midiWake = std::make_shared<StreamWake>();
#endif

    // Called with connectionsMutex held. A new subscription requests fresh
    // state, including after a reconnect.
    void updateMidiSubscription() {
        unsigned modes = 0;
        for (const auto& client : connections) modes |= client->midiStream;
        midiSubscription = ((midiSubscription & ~15u) + 16u) | modes;
#ifdef TIMOX_MIDI_COMPANION
        if (module) module->Subscribe(midiSubscription);
#else
        midiWake->map.store((modes & 1u) != 0);
        SetEvent(midiWake->changed);
#endif
    }

    void deliverMidiUpdate() {
        unsigned version;
#ifdef TIMOX_MIDI_COMPANION
        std::string data;
        bool progressChanged;
        const bool frame = module->TakeUpdate(version, data, progressChanged);
        if (progressChanged) Trigger();
        if (!frame) return;
        auto snapshot = Json::parse(data);
#else
        { std::lock_guard<std::mutex> guard(connectionsMutex); version = midiSubscription; }
        if (!(version & 15u)) { midiCursor = StreamCursor{}; return; }
        auto snapshot = streamSnapshot(midiCursor, version, midiWake->devicesChanged);
#endif
        std::lock_guard<std::mutex> guard(connectionsMutex);
        if (snapshot.contains("clockTrace") || !snapshot.contains("ports")) {
            for (auto& client : connections) {
                if (!client->subscribedAt(version, 2u)) continue;
                auto trace = snapshot;
                if (!(client->midiStream & 4u) && trace.contains("clockTrace") && trace["clockTrace"].is_object()) trace["clockTrace"].erase("input1");
                client->Send(Json{{"event", "midi.trace"}, {"payload", std::move(trace)}});
            }
            snapshot.erase("clockTrace");
        }
        const Json message{{"event", "midi.snapshot"}, {"payload", std::move(snapshot)}};
        for (auto& client : connections)
            if (client->subscribedAt(version, 1u)) client->Send(message);
    }

    // One callback per signal. Wake once at the startup deadline even if an SDK call stalls.
    void armMidiWait() {
        std::lock_guard<std::mutex> lock(midiWaitMutex);
        if (!midiWait) return;
#ifdef TIMOX_MIDI_COMPANION
        const DWORD delay = module->StartupWaitMs();
        LARGE_INTEGER relative;
        relative.QuadPart = -10000LL * delay;
        FILETIME due{relative.LowPart, static_cast<DWORD>(relative.HighPart)};
        SetThreadpoolWait(midiWait, module->Updates(), delay == INFINITE ? nullptr : &due);
#else
        FILETIME due{};
        const bool measuring = (midiCursor.version & 2u) != 0;
        if (measuring) {
            const auto now = GetTickCount64();
            LARGE_INTEGER relative;
            relative.QuadPart = midiCursor.nextTrace > now ?
                -10000LL * static_cast<LONGLONG>(midiCursor.nextTrace - now) : -1LL;
            due = {relative.LowPart, static_cast<DWORD>(relative.HighPart)};
        }
        SetThreadpoolWait(midiWait, midiWake->changed, measuring ? &due : nullptr);
#endif
    }

    static void CALLBACK midiReady(PTP_CALLBACK_INSTANCE, void* context, PTP_WAIT, TP_WAIT_RESULT result) {
        auto* self = static_cast<Impl*>(context);
#ifdef TIMOX_MIDI_COMPANION
        if (result == WAIT_TIMEOUT) self->Trigger();
#else
        (void)result;
#endif
        try { self->deliverMidiUpdate(); }
        catch (const std::exception& e) {
            self->diagnostics.Write(EngineDiagnostics::Level::Error, "midi", e.what());
        }
        self->armMidiWait();
    }
#endif

    void StartDispatcher() {
#if defined(TIMOX_MIDI_COMPANION) || defined(TIMOX_ENGINE_MIDI)
#ifdef TIMOX_MIDI_COMPANION
        if (module && module->Updates()) {
#else
        if (midi && midiWake->changed) {
            midi->SetActivityListener([wake = midiWake] {
                if (wake->map.load()) SetEvent(wake->changed);
            });
            try {
                midi->WatchDevices([wake = midiWake] {
                    if (!wake->devicesChanged.exchange(true)) SetEvent(wake->changed);
                });
            } catch (...) {
                diagnostics.Write(EngineDiagnostics::Level::Warning, "midi", "Device notifications unavailable");
            }
#endif
            midiWait = CreateThreadpoolWait(midiReady, this, nullptr);
            if (midiWait) armMidiWait();
            else diagnostics.Write(EngineDiagnostics::Level::Error, "midi", "Cannot register MIDI notifications");
        }
#endif
        dispatcher = std::thread([this] { dispatch(); });
        measurementWait = CreateThreadpoolWait(measurementReady, this, nullptr);
        if (measurementWait) SetThreadpoolWait(measurementWait, controller.Measurements().event, nullptr);
        else diagnostics.Write(EngineDiagnostics::Level::Error, "api", "Level measurements cannot be delivered");
        controller.SetStatusListener([this] { Trigger(); });
        clients.SetChangeListener([this] { Trigger(); });
        diagnostics.SetListener([this](const EngineDiagnostics::Entry& entry) {
            { std::lock_guard<std::mutex> lock(triggerMutex); loggedEntries.push_back(entry); }
            triggerChanged.notify_one();
        });
        pwarClient.SetChangeListener([this] { Trigger(); });
        pwarClient.SetLogger([this](bool error, const std::string& message) {
            diagnostics.Write(error ? EngineDiagnostics::Level::Error : EngineDiagnostics::Level::Info, "pwar-client", message);
        });
#ifdef TIMOX_STANDALONE_LINK
        linkAudio->SetChangeListener([this]{Trigger();});
        linkAudio->SetLogger([this](bool error,const std::string& message){
            diagnostics.Write(error?EngineDiagnostics::Level::Error:EngineDiagnostics::Level::Info,"link-audio",message);
        });
#endif
        virtualSoundCard.SetChangeListener([this] { Trigger(); });
        virtualSoundCard.SetLogger([this](bool error, const std::string& message) {
            diagnostics.Write(error ? EngineDiagnostics::Level::Error : EngineDiagnostics::Level::Info, "virtual-sound-card", message);
        });
    }
    void StopDispatcher() noexcept {
#if defined(TIMOX_MIDI_COMPANION) || defined(TIMOX_ENGINE_MIDI)
#ifdef TIMOX_ENGINE_MIDI
        if (midi) midi->SetActivityListener({});
#endif
        PTP_WAIT pending;
        {
            std::lock_guard<std::mutex> lock(midiWaitMutex);
            pending = midiWait;
            midiWait = nullptr;
        }
        if (pending) {
            SetThreadpoolWait(pending, nullptr, nullptr);
            WaitForThreadpoolWaitCallbacks(pending, TRUE);
            CloseThreadpoolWait(pending);
        }
#endif
        if (measurementWait) {
            // Twice: a callback already running may have armed the wait again.
            for (int pass = 0; pass < 2; ++pass) {
                SetThreadpoolWait(measurementWait, nullptr, nullptr);
                WaitForThreadpoolWaitCallbacks(measurementWait, TRUE);
            }
            CloseThreadpoolWait(measurementWait);
            measurementWait = nullptr;
        }
        diagnostics.SetListener({});
        controller.SetStatusListener({});
        clients.SetChangeListener({});
        pwarClient.SetChangeListener({});
        pwarClient.SetLogger({});
#ifdef TIMOX_STANDALONE_LINK
        if(linkAudio){linkAudio->SetChangeListener({});linkAudio->SetLogger({});}
#endif
        virtualSoundCard.SetChangeListener({});
        virtualSoundCard.SetLogger({});
        { std::lock_guard<std::mutex> lock(triggerMutex); dispatcherStopping = true; }
        triggerChanged.notify_one();
        if (dispatcher.joinable()) dispatcher.join();
    }

    Impl(VasioClientManager& manager, AudioController& audioController, EngineDiagnostics& engineDiagnostics,
         std::function<void()> requestStop)
        : clients(manager), controller(audioController), diagnostics(engineDiagnostics),
          stopRequest(std::move(requestStop)) {}
    ~Impl() { Stop(); }

    Json physicalDriversJson() const {
        Json result = Json::array();
        const auto state = controller.Snapshot();
        for (const auto& driver : controller.PhysicalDrivers()) {
            const auto id = utf8(driver.id);
            const bool selected = state.state != "error" && state.physicalDriverId &&
                *state.physicalDriverId == id && state.sampleRate && state.bufferFrames;
            Json inputs = Json::array();
            Json outputs = Json::array();
            Json rates = Json::array();
            Json bufferSizes = nullptr;
            if (selected) {
                for (long channel = 1; channel <= state.physicalCapabilities.inputChannels; ++channel) {
                    const auto index = static_cast<std::size_t>(channel - 1);
                    const auto channelName = index < state.physicalCapabilities.inputChannelNames.size()
                        ? utf8(state.physicalCapabilities.inputChannelNames[index]) : std::string{};
                    inputs.push_back(endpoint("physical:" + id + ":input:" + std::to_string(channel),
                        channelName.empty() ? driver.name + " In " + std::to_string(channel)
                            : driver.name + " · " + channelName, "input", channel));
                }
                for (long channel = 1; channel <= state.physicalCapabilities.outputChannels; ++channel) {
                    const auto index = static_cast<std::size_t>(channel - 1);
                    const auto channelName = index < state.physicalCapabilities.outputChannelNames.size()
                        ? utf8(state.physicalCapabilities.outputChannelNames[index]) : std::string{};
                    const auto& resolvedName = channelName;
                    outputs.push_back(endpoint("physical:" + id + ":output:" + std::to_string(channel),
                        resolvedName.empty() ? driver.name + " Out " + std::to_string(channel)
                            : driver.name + " · " + resolvedName, "output", channel));
                }
                for (const auto rate : state.physicalCapabilities.supportedSampleRates)
                    rates.push_back(static_cast<std::uint32_t>(rate));
                bufferSizes = {{"minimumFrames", state.physicalCapabilities.minBufferFrames},
                    {"maximumFrames", state.physicalCapabilities.maxBufferFrames},
                    {"preferredFrames", state.physicalCapabilities.preferredBufferFrames},
                    {"granularity", state.physicalCapabilities.bufferGranularity},
                    {"suggestedFrames", suggestedBuffers(state.physicalCapabilities.minBufferFrames,
                        state.physicalCapabilities.maxBufferFrames, state.physicalCapabilities.preferredBufferFrames,
                        state.physicalCapabilities.bufferGranularity)}};
            }
            result.push_back({{"id", id}, {"name", driver.name},
                {"inputEndpoints", std::move(inputs)}, {"outputEndpoints", std::move(outputs)},
                {"sampleRates", std::move(rates)}, {"bufferSizes", std::move(bufferSizes)},
                {"capabilitiesKnown", selected}});
        }
        return result;
    }

    // Derive the client flags and the published reports from the same registry snapshot.
    struct RoutingSnapshot {
        std::uint64_t revision;
        Json reports = Json::array(), errors = Json::array();
        std::vector<std::uint64_t> processStarts; // Also covers legacy reports without processStart.
    };
    RoutingSnapshot routingSnapshot() const {
        std::lock_guard<std::mutex> lock(clientRoutingMutex);
        RoutingSnapshot snapshot{};
        snapshot.revision = clientRoutingsRevision.load();
        for (const auto& entry : clientRoutings) {
            const auto& routing = entry.second;
            if (routing.watch && routing.watch->exited) continue;
            snapshot.reports.push_back(routing.payload);
            snapshot.processStarts.push_back(routing.processStart);
        }
        for (const auto& entry : clientRoutingErrors) snapshot.errors.push_back(entry.second);
        return snapshot;
    }
    Json virtualDriversJson(bool includePortMetadata = true, const RoutingSnapshot* snapshot = nullptr) const {
        const auto local = includePortMetadata && !snapshot ? routingSnapshot() : RoutingSnapshot{};
        const auto& registry = snapshot ? *snapshot : local;
        const auto attachedClients = clients.GetClientSnapshots();
        const auto state = controller.Snapshot();
        Json clientArray = Json::array();
        Json inputs = Json::array();
        Json outputs = Json::array();
        std::set<std::uint32_t> activePids;
        for (const auto& client : attachedClients) {
            if (client.info.driverId != kVasioId || !client.mapping) continue;
            AudioClientMapping::ChannelMask activeInputs{};
            AudioClientMapping::ChannelMask activeOutputs{};
            if (!client.mapping->GetActiveChannels(activeInputs, activeOutputs)) continue;
            activePids.insert(client.info.processId);
            const auto cpu = processCpu.Read(client.info.processId);
            Json inputChannels = Json::array();
            Json outputChannels = Json::array();
            const auto prefix = "virtual:TimoxVasio:" + std::to_string(client.info.processId) + ":";
            const auto processStart = std::to_string(client.mapping->ProcessCreationTime());
            const auto announced = client.mapping->AnnouncedChannels();
            Json inputPorts = Json::array(), outputPorts = Json::array();
            bool timoxAware = false;
            std::set<unsigned> requestedInputs, requestedOutputs;
            bool managedInputs = client.allocation == PortAllocation::Reserved;
            if (includePortMetadata) {
                std::lock_guard<std::mutex> lock(clientRoutingMutex);
                const auto identity = std::to_string(client.info.processId) + "@" + processStart;
                const auto manual = manualPortNames.find(identity);
                std::vector<const Json*> reports;
                for (std::size_t i = 0; i < registry.reports.size(); ++i) {
                    const auto& report = registry.reports[i];
                    if (report["processId"] == client.info.processId &&
                        registry.processStarts[i] == client.mapping->ProcessCreationTime()) reports.push_back(&report);
                }
                timoxAware = !reports.empty();
                for (const auto* report : reports) {
                    managedInputs |= report->value("manageInputs", false);
                    for (const auto& source : report->at("sources"))
                        for (const auto& ch : source.at("inputChannels")) requestedInputs.insert(ch.get<unsigned>());
                    for (const auto& output : report->at("outputs"))
                        for (const auto& ch : output.at("outputChannels")) requestedOutputs.insert(ch.get<unsigned>());
                }
                const auto ports = [&](bool input, long count, Json& result) {
                    const std::string direction = input ? "input" : "output";
                    for (long channel = 1; channel <= count && channel <= static_cast<long>(AudioClientMapping::kChannelCount); ++channel) {
                        std::set<std::string> publishedNames;
                        for (const auto* report : reports) {
                            for (const auto& port : (*report)[input ? "sources" : "outputs"])
                                for (const auto& number : port[input ? "inputChannels" : "outputChannels"])
                                    if (number == channel) publishedNames.insert(port["name"].get<std::string>());
                        }
                        std::string name, source = "driver";
                        for (const auto& published : publishedNames) {
                            if (!name.empty()) name += " / ";
                            name += published;
                            source = "client";
                        }
                        const auto key = direction + ":" + std::to_string(channel);
                        if (manual != manualPortNames.end()) {
                            const auto alias = manual->second.names.find(key);
                            if (alias != manual->second.names.end()) { name = alias->second; source = "manual"; }
                        }
                        if (name.empty()) name = "TimoxVasio " + std::string(input ? "In " : "Out ") + std::to_string(channel);
                        auto item = endpoint(prefix + direction + ":" + std::to_string(channel), name, direction.c_str(), channel);
                        item["processStart"] = processStart;
                        item["nameSource"] = source;
                        const auto index = static_cast<std::uint32_t>(channel - 1);
                        item["isOpen"] = ((input ? activeInputs : activeOutputs)[index / 64] & (std::uint64_t{1} << (index % 64))) != 0;
                        result.push_back(std::move(item));
                    }
                };
                ports(true, announced.first, inputPorts);
                ports(false, announced.second, outputPorts);
            }
            for (std::uint32_t channel = 0; channel < AudioClientMapping::kChannelCount; ++channel) {
                const auto apiChannel = static_cast<long>(channel + 1);
                const auto mask = std::uint64_t{1} << (channel % 64);
                if (activeInputs[channel / 64] & mask) {
                    inputChannels.push_back(apiChannel);
                    inputs.push_back(endpoint(prefix + "input:" + std::to_string(apiChannel),
                        "TimoxVasio " + utf8(client.info.processName) + " In " + std::to_string(apiChannel),
                        "input", apiChannel));
                    inputs.back()["processStart"] = processStart;
                    if (channel < inputPorts.size()) inputs.back() = inputPorts[channel];
                    inputs.back()["processId"] = client.info.processId;
                }
                if (activeOutputs[channel / 64] & mask) {
                    outputChannels.push_back(apiChannel);
                    outputs.push_back(endpoint(prefix + "output:" + std::to_string(apiChannel),
                        "TimoxVasio " + utf8(client.info.processName) + " Out " + std::to_string(apiChannel),
                        "output", apiChannel));
                    outputs.back()["processStart"] = processStart;
                    if (channel < outputPorts.size()) outputs.back() = outputPorts[channel];
                    outputs.back()["processId"] = client.info.processId;
                }
            }
            AudioClientMapping::StatusSnapshot clientStatus;
            const bool clientStatusMapped = AudioClientMapping::ReadStatusReadOnly(
                kVasioId, client.info.processId, clientStatus);
            const bool activityAvailable = clientStatusMapped && clientStatus.available;
            const bool activityStable = activityAvailable && clientStatus.stableExchange;
            Json lastCallbackAgeMs = nullptr;
            if (activityStable && clientStatus.callbackCount && clientStatus.qpcFrequency) {
                LARGE_INTEGER now{};
                if (QueryPerformanceCounter(&now) && now.QuadPart >=
                    static_cast<LONG64>(clientStatus.lastCallbackQpc)) {
                    lastCallbackAgeMs = static_cast<std::uint64_t>(
                        (static_cast<long double>(now.QuadPart -
                            static_cast<LONG64>(clientStatus.lastCallbackQpc)) * 1000.0L) /
                        clientStatus.qpcFrequency);
                }
            }
            Json activity{
                {"available", activityAvailable},
                {"stable", activityStable},
                {"state", activityAvailable ? Json(asioClientStateName(clientStatus.state)) : Json(nullptr)},
                {"callbackCount", activityStable ? Json(clientStatus.callbackCount) : Json(nullptr)},
                {"successfulExchangeCount", activityStable ? Json(clientStatus.successfulExchangeCount) : Json(nullptr)},
                {"exchangedFrames", activityStable ? Json(clientStatus.exchangedFrames) : Json(nullptr)},
                {"lastCallbackAgeMs", std::move(lastCallbackAgeMs)},
                {"requestedSampleRate", activityAvailable ? Json(clientStatus.requestedSampleRate) : Json(nullptr)},
                {"requestedBufferFrames", activityAvailable ? Json(clientStatus.requestedBufferFrames) : Json(nullptr)}
            };
            using Sync = AudioClientMapping::SyncResult;
            const auto& m = *client.mapping;
            if (m.AudioEpoch()) {
                activity["syncTurns"] = {
                    {"workerPriority", m.WorkerPriority()},
                    {"ready", m.SyncCount(Sync::Ready)},
                    {"noEntryObserved", m.SyncCount(Sync::BeforeCallback)},
                    {"enteredWithoutReturn", m.SyncCount(Sync::InCallback)},
                    {"observedLate", m.SyncCount(Sync::ObservedLate)},
                    {"invalidated", m.SyncCount(Sync::Invalidated)}};
                LARGE_INTEGER hz{};
                if (QueryPerformanceFrequency(&hz)) {
                    auto& turns = activity["syncTurns"];
                    turns["active"] = m.SynchronousTurnActive();
                    turns["epoch"] = m.AudioEpoch();
                    turns["missedInputs"] = m.ClientInputOverruns();
                    turns["missedOutputs"] = m.ClientOutputUnderruns();
                    turns["qpcHz"] = hz.QuadPart;
                    const auto& d = m.DeadlineMeasurements();
                    turns["deadlineTurns"] = d.turns.load();
                    turns["deadlineTicks"] = d.ticks.load();
                    turns["shortenedTurns"] = d.shortened.load();
                    turns["readyAfterReference"] = d.readyAfterReference.load();
                    for (unsigned i = 0; i < static_cast<unsigned>(AudioClientMapping::Phase::Count); ++i) {
                        const auto& phase = m.Timing(static_cast<AudioClientMapping::Phase>(i));
                        turns["phases"][AudioClientMapping::phaseNames[i]] = {
                            {"samples", phase.samples.load()}, {"ticks", phase.ticks.load()},
                            {"crossed", phase.crossed.load()}};
                    }
                }
            }
            clientArray.push_back({{"pid", client.info.processId},
                {"processName", utf8(client.info.processName)},
                {"processStart", std::to_string(client.mapping->ProcessCreationTime())},
                {"processCpuPercent", cpu.percent ? Json(*cpu.percent) : Json(nullptr)},
                {"processCpuWindowMs", cpu.windowMs ? Json(*cpu.windowMs) : Json(nullptr)},
                {"inputChannels", std::move(inputChannels)},
                {"outputChannels", std::move(outputChannels)},
                // What the engine announces to this process (its own counts or the default): what profiles compare.
                {"channelAllocation", client.allocation == PortAllocation::Reserved ? "reserved" :
                    client.allocation == PortAllocation::Explicit ? "explicit" : "default"},
                {"announcedInputChannels", announced.first},
                {"announcedOutputChannels", announced.second},
                {"timoxAware", timoxAware}, {"inputPorts", std::move(inputPorts)}, {"outputPorts", std::move(outputPorts)},
                {"activity", std::move(activity)}});
            if (includePortMetadata) {
                auto& row = clientArray.back();
                if (managedInputs) row["publishedInputs"] = requestedInputs;
                const auto missing = [](const std::set<unsigned>& wanted, const AudioClientMapping::ChannelMask& mask) {
                    Json closed = Json::array();
                    for (auto channel : wanted) {
                        const auto i = channel - 1;
                        if (!(mask[i / 64] & (std::uint64_t{1} << (i % 64)))) closed.push_back(channel);
                    }
                    return closed;
                };
                if (client.allocation == PortAllocation::Explicit && !managedInputs && !timoxAware) {
                    for (long i=1; i<=announced.first; ++i) requestedInputs.insert(i);
                    for (long i=1; i<=announced.second; ++i) requestedOutputs.insert(i);
                }
                const auto ins = missing(requestedInputs, activeInputs);
                const auto outs = missing(requestedOutputs, activeOutputs);
                // Capacity belongs to configuration. Only the host can open buffers and run callbacks.
                const bool configured = (requestedInputs.empty() || static_cast<long>(*requestedInputs.rbegin()) <= announced.first) &&
                    (requestedOutputs.empty() || static_cast<long>(*requestedOutputs.rbegin()) <= announced.second);
                row["routingConfiguration"] = !timoxAware ? "unpublished" : configured ? "configured" : "published";
                row["buffersReady"] = timoxAware && ins.empty() && outs.empty();
                row["missingInputs"] = ins;
                row["missingOutputs"] = outs;
                const auto key = std::make_pair(client.info.processId, client.mapping->ProcessCreationTime());
                const auto problem = ins.empty() && outs.empty() ? std::string{} :
                    "inputs " + ins.dump() + " outputs " + outs.dump();
                bool changed = false;
                {
                    std::lock_guard<std::mutex> lock(allocationLogMutex);
                    if (problem.empty()) changed = allocationIssues.erase(key) != 0;
                    else if (allocationIssues[key] != problem) {
                        allocationIssues[key] = problem;
                        changed = true;
                    }
                }
                if (changed) diagnostics.Write(problem.empty() ? EngineDiagnostics::Level::Info :
                    EngineDiagnostics::Level::Warning, "clients", utf8(client.info.processName) + " pid " + std::to_string(client.info.processId) +
                    (problem.empty() ? " ASIO allocation issue cleared" : " ASIO channels not open: " + problem));
            }
        }
        if (includePortMetadata) {
            std::lock_guard<std::mutex> lock(allocationLogMutex);
            for (auto it = allocationIssues.begin(); it != allocationIssues.end();) {
                if (!activePids.count(it->first.first)) it = allocationIssues.erase(it);
                else ++it;
            }
        }
        processCpu.Retain(activePids);
        Json rate = state.sampleRate ? Json(*state.sampleRate) : Json(nullptr);
        Json bufferFrames = state.bufferFrames ? Json(*state.bufferFrames) : Json(nullptr);
        return Json::array({{{"id", "TimoxVasio"}, {"channelsPerDirection", AudioClientMapping::kChannelCount},
            {"sampleRate", std::move(rate)}, {"bufferFrames", std::move(bufferFrames)},
            {"clients", std::move(clientArray)}, {"inputEndpoints", std::move(inputs)},
            {"outputEndpoints", std::move(outputs)}}});
    }

#if defined(TIMOX_MIDI_COMPANION)
    void describeMidi(Json& target) const {
        target["midiModule"] = module ? module->State() : "absent";
        target["midiDetail"] = module ? module->Detail() : "";
        target["midiStartedAt"] = module ? module->StartedAt() : 0;
    }
#endif

    Json driversJson() const {
        Json inventory{{"physicalDrivers", physicalDriversJson()}, {"virtualDrivers", virtualDriversJson()},
            {"stereoPairs", stereoPairsJson()}};
#if defined(TIMOX_MIDI_COMPANION)
        describeMidi(inventory);
#endif
        return inventory;
    }

    Json stereoPairsJson() const {
        Json result = Json::array();
        const auto virtualDrivers = virtualDriversJson(false);
        if (virtualDrivers.empty()) return result;
        std::set<std::string> routedSources;
        for (const auto& route : controller.Snapshot().routes) routedSources.insert(route.sourceEndpointId);
        for (const auto& client : virtualDrivers[0]["clients"]) {
            const auto pid = client["pid"].get<std::uint32_t>();
            const auto processName = client["processName"].get<std::string>();
            std::set<std::uint32_t> activeOutputs;
            for (const auto& channel : client["outputChannels"]) activeOutputs.insert(channel.get<std::uint32_t>());
            const auto prefix = "virtual:TimoxVasio:" + std::to_string(pid) + ":output:";
            for (std::uint32_t left = 1; left < AudioClientMapping::kChannelCount; left += 2) {
                const auto right = left + 1;
                if (!activeOutputs.count(left) || !activeOutputs.count(right)) continue;
                const auto leftId = prefix + std::to_string(left);
                const auto rightId = prefix + std::to_string(right);
                if (!routedSources.count(leftId) || !routedSources.count(rightId)) continue;
                result.push_back({{"id", "stereo:TimoxVasio:" + std::to_string(pid) + ":output:" +
                        std::to_string(left) + "-" + std::to_string(right)},
                    {"leftEndpointId", leftId}, {"rightEndpointId", rightId},
                    {"label", processName + " · Sorties " + std::to_string(left) + "–" + std::to_string(right)}});
            }
        }
        return result;
    }

    Json correlationEvent(const std::optional<CorrelationSelection>& selection) {
        if (!selection) return Json{{"event", "audio.correlation"}, {"payload", {
            {"stereoPairId", nullptr}, {"leftEndpointId", nullptr}, {"rightEndpointId", nullptr},
            {"correlation", nullptr}, {"state", "stopped"}}}};
        const auto sample = controller.ReadCorrelation();
        const bool hasSignal = sample.active && sample.hasSignal;
        return Json{{"event", "audio.correlation"}, {"payload", {
            {"stereoPairId", selection->id}, {"leftEndpointId", selection->leftEndpointId},
            {"rightEndpointId", selection->rightEndpointId},
            {"correlation", hasSignal ? Json(sample.correlation) : Json(nullptr)},
            {"state", hasSignal ? "measuring" : "no_signal"}}}};
    }

    Json testSignalStateJson() const {
        return Json{{"active", testSignalActive.load(std::memory_order_acquire)},
            {"frequencyHz", 1000}, {"levelDbfs", -30}};
    }

    std::unordered_map<std::uint64_t, Json> clientRoutingErrors;

    // bufferHealth and performanceMeasurements: measurement windows, closed on read. Shared by
    // the state and the audio.performance measurement stream.
    Json performanceJson() const {
        controller.RefreshMeasurementWindows();
        const auto state = controller.Snapshot();
        const auto bufferHealth = controller.ReadBufferHealth();
        const auto measurements = controller.ReadPerformanceMeasurements();
        const double clockBlockNs = state.sampleRate && *state.sampleRate && state.bufferFrames
            ? *state.bufferFrames * 1e9 / *state.sampleRate : 0;
        const double callbackBlockNs = bufferHealth.available && bufferHealth.assessment.blockPeriodNs
            ? static_cast<double>(bufferHealth.assessment.blockPeriodNs) : clockBlockNs;
        const auto durationJson = [](const std::optional<PerformanceDuration>& value) -> Json {
            if (!value) return nullptr;
            return Json{{"samples", value->samples}, {"meanNs", value->meanNs},
                {"worstNs", value->worstNs}};
        };
        Json measurementWindow = nullptr;
        if (measurements.window) {
            Json clientsJson = Json::array();
            for (const auto& client : measurements.window->clients)
                clientsJson.push_back({{"processId", client.processId}, {"driverId", client.driverId},
                    {"hostCallback", durationJson(client.hostCallback)},
                    {"ringWrite", durationJson(client.ringWrite)},
                    {"ringWait", durationJson(client.ringWait)},
                    {"ringWaitDiscardedBlocks", client.ringWaitDiscardedBlocks}});
            const auto& physical = measurements.window->physical;
            if (clockBlockNs > 0) {
                for (auto& client : clientsJson) {
                    if (!client["hostCallback"].is_null()) {
                        const auto worst = client["hostCallback"]["worstNs"].get<double>();
                        client["hostCallback"]["worstBlockFraction"] = worst / clockBlockNs;
                        client["hostCallback"]["worstObservedBlockFraction"] = worst / callbackBlockNs;
                    }
                }
            }
            measurementWindow = {{"durationMs", 5000}, {"clients", std::move(clientsJson)},
                {"physical", {{"clientRead", durationJson(physical.clientRead)},
                    {"routing", durationJson(physical.routing)},
                    {"outputCopy", durationJson(physical.outputCopy)}}}};
        }
        Json bufferHealthJson = nullptr;
        if (bufferHealth.available) {
            const char* healthState = bufferHealth.assessment.state == AsioBufferHealthState::Warning
                ? "warning" : bufferHealth.assessment.state == AsioBufferHealthState::Insufficient
                    ? "insufficient" : "healthy";
            bufferHealthJson = {{"state", healthState},
                {"windowEndMs", bufferHealth.windowEndMs},
                {"sampleRate", bufferHealth.window.sampleRate},
                {"bufferFrames", bufferHealth.window.bufferFrames},
                {"windowDurationMs", bufferHealth.window.durationMs},
                {"callbackCount", bufferHealth.window.callbacks},
                {"delayedStartCount", bufferHealth.window.delayedStarts},
                {"processingOverrunCount", bufferHealth.window.processingOverruns},
                {"blockPeriodNs", bufferHealth.assessment.blockPeriodNs},
                {"worstProcessingNs", bufferHealth.window.worstProcessingNs},
                {"worstMarginNs", bufferHealth.assessment.worstMarginNs}};
            const auto& tail = bufferHealth.syncTail;
            if (tail.samples || tail.dropped)
                bufferHealthJson["syncTail"] = {{"samples", tail.samples}, {"dropped", tail.dropped},
                    {"meanMixNs", tail.meanMix}, {"worstMixNs", tail.worstMix},
                    {"meanOutputNs", tail.meanOutput}, {"worstOutputNs", tail.worstOutput},
                    {"meanTailNs", tail.meanTail}, {"worstTailNs", tail.worstTail},
                    {"minFullWaitSlackNs", tail.minSlack}};
            if (bufferHealth.assessment.blockPeriodNs > 0)
                bufferHealthJson["worstBlockFraction"] = static_cast<double>(bufferHealth.window.worstProcessingNs) /
                    bufferHealth.assessment.blockPeriodNs;
        }
        return Json{{"bufferHealth", std::move(bufferHealthJson)},
            {"performanceMeasurements", {{"enabled", measurements.enabled},
                {"sampleEveryCallbacks", 16}, {"window", std::move(measurementWindow)}}}};
    }

    // Connection points and health of the configured graph. Reported only: nothing is destroyed here.
    void addGraphHealth(Json& state, const AudioControllerSnapshot& audio,
                        const std::vector<VasioClientSnapshot>& attachedClients) const {
        GraphHealth::Snapshot snapshot;
        snapshot.clients = attachedClients;
        snapshot.routes = audio.configuredRoutes;
        snapshot.present.insert("test-signal:source");
        const auto addEndpoints = [&snapshot](const Json& list) {
            for (const auto& item : list) snapshot.present.insert(item["id"].get<std::string>());
        };
        const auto inventory = driversJson();
        for (const auto& driver : inventory["physicalDrivers"]) {
            addEndpoints(driver["inputEndpoints"]);
            addEndpoints(driver["outputEndpoints"]);
        }
        for (const auto& bridge : wasapiBridgesJson(audio)) {
            addEndpoints(bridge["inputEndpoints"]);
            addEndpoints(bridge["outputEndpoints"]);
        }
        for (const auto& configured : audio.configuredWasapiBridges) {
            const auto effective = std::find_if(audio.wasapiBridges.begin(), audio.wasapiBridges.end(),
                [&](const auto& b) { return b.id == configured.id; });
            // Running = its graph is allocated, so its ports are listed above.
            const bool running = effective != audio.wasapiBridges.end() && effective->state == "running";
            snapshot.bridges[configured.id] = {running,
                effective != audio.wasapiBridges.end() ? std::string(effective->state) : std::string("not started")};
        }
        for (const auto& route : audio.routes) {
            snapshot.present.insert(route.sourceEndpointId);
            snapshot.present.insert(route.destinationEndpointId);
        }
        const auto pointJson = [](const GraphHealth::ConnectionPoint& point, Json owner) {
            Json result{{"owner", std::move(owner)}, {"endpointId", point.endpointId}, {"direction", point.direction},
                {"channel", point.channel}, {"state", GraphHealth::PointStateName(point.state)},
                {"routeIds", point.routeIds}};
            if (point.reason) result["reason"] = *point.reason;
            return result;
        };
        Json points = Json::array();
        std::set<std::pair<std::uint32_t, std::uint64_t>> processes;
        for (const auto& client : attachedClients) {
            const auto identity = IdentityOf(client);
            processes.emplace(identity.pid, identity.processStart);
        }
        for (const auto& route : audio.configuredRoutes)
            for (const auto& id : {route.sourceEndpointId, route.destinationEndpointId})
                if (const auto port = PersistentRoutes::Detail::parseVirtual(id); port && port->processStart)
                    processes.emplace(port->pid, *port->processStart);
        for (const auto& [pid, processStart] : processes)
            for (const auto& point : GraphHealth::ConnectionPointsFor({pid, processStart}, snapshot))
                points.push_back(pointJson(point, {{"pid", pid}, {"processStart", std::to_string(processStart)}}));
        for (const auto& point : GraphHealth::ConnectionPointsForDevices(snapshot)) {
            const auto owner = point.endpointId.substr(0, point.endpointId.rfind(':', point.endpointId.rfind(':') - 1));
            points.push_back(pointJson(point, owner.rfind("physical:", 0) == 0 ?
                Json{{"physicalDriverId", owner.substr(9)}} : Json{{"bridgeId", owner.substr(7)}}));
        }
        Json routeHealth = Json::array();
        for (const auto& report : GraphHealth::AssessRoutes(audio.configuredRoutes, snapshot))
            routeHealth.push_back({{"routeId", report.routeId}, {"state", GraphHealth::RouteHealthName(report.health)},
                {"reason", report.reason}});
        Json nodeHealth = Json::array();
        for (const auto& node : GraphHealth::AssessNodes(snapshot))
            nodeHealth.push_back({{"nodeId", node.nodeId}, {"state", node.alive ? "alive" : "dead"},
                {"reason", node.reason}});
        state["connectionPoints"] = std::move(points);
        state["routeHealth"] = std::move(routeHealth);
        state["nodeHealth"] = std::move(nodeHealth);
        // Circuits and contested connections: detected and reported only, no command is blocked.
        Json loops = Json::array();
        for (const auto& loop : GraphLoops::Find(audio.configuredRoutes))
            loops.push_back({{"nodeIds", loop.nodeIds}, {"routeIds", loop.routeIds}, {"hasExit", loop.hasExit}});
        state["graphLoops"] = std::move(loops);
        Json contested = Json::array();
        for (const auto& entry : controller.ContestedConnections()) contested.push_back(contestedJson(entry));
        state["contestedConnections"] = std::move(contested);
    }

    Json stateJson() const {
        auto performance = performanceJson();
        const auto state = controller.Snapshot();
        Json physicalId = state.physicalDriverId ? Json(*state.physicalDriverId) : Json(nullptr);
        Json sampleRate = state.sampleRate ? Json(*state.sampleRate) : Json(nullptr);
        Json bufferFrames = state.bufferFrames ? Json(*state.bufferFrames) : Json(nullptr);
        Json lastError = state.lastError.empty() ? Json(nullptr) :
            Json{{"code", "AUDIO_CONFIGURATION_FAILED"}, {"message", state.lastError}, {"operation", "apply"}};
        // Shown as it is while a blocked driver call has not returned.
        const bool driverNotResponding = controller.DriverNotResponding();
        if (driverNotResponding)
            lastError = {{"code", "ASIO_DRIVER_NOT_RESPONDING"},
                {"message", "The ASIO driver is not responding"}, {"operation", "apply"}};
        Json routes = Json::array();
        for (const auto& route : state.routes) routes.push_back(routeJson(route));
        Json configuredRoutes = Json::array();
        for (const auto& route : state.configuredRoutes)
            configuredRoutes.push_back(routeJson(route));
        Json routeEndpoints = Json::object();
        const auto routeClients = clients.GetClientSnapshots();
        const auto describeRoutePorts = [&routeEndpoints, &routeClients](const auto& routesToDescribe) {
            for (const auto& route : routesToDescribe) {
                for (const auto& id : {route.sourceEndpointId, route.destinationEndpointId}) {
                    if (routeEndpoints.contains(id)) continue;
                    auto metadata = endpointMetadata(id);
                    // An API ID carries only the pid: add the start of the process attached under it.
                    if (!metadata.is_null() && metadata.contains("processId") && !metadata.contains("processStart"))
                        if (const auto client = ResolveClient(routeClients, kVasioId,
                                metadata["processId"].get<std::uint32_t>(), std::nullopt))
                            metadata["processStart"] = std::to_string(IdentityOf(*client).processStart);
                    if (!metadata.is_null()) routeEndpoints[id] = std::move(metadata);
                }
            }
        };
        describeRoutePorts(state.configuredRoutes);
        describeRoutePorts(state.routes);
        Json capabilities{{"wasapiProcessLoopback", supportsWasapiProcessLoopback()}, {"routing", routingCapabilities()}};
#if defined(TIMOX_MIDI_COMPANION)
        describeMidi(capabilities);
        capabilities["midiPatchbay"] = capabilities["midiModule"] == "running";
#elif defined(TIMOX_ENGINE_MIDI)
        capabilities["midiPatchbay"] = midi != nullptr;
#endif
#ifdef TIMOX_STANDALONE_LINK
        capabilities["standaloneLink"] = true;
#endif
        auto registry = routingSnapshot();
        Json result{{"apiVersion", "2.0"}, {"configurationRevision", state.configurationRevision},
            {"capabilities", std::move(capabilities)},
            {"routeEndpoints", std::move(routeEndpoints)},
            {"engine", {{"state", driverNotResponding ? std::string("error") : state.state}, {"version", TIMOX_ENGINE_VERSION},
                         {"revision", TIMOX_ENGINE_REVISION}, {"clockSource", clockSourceJson(state)},
                         {"asioSyncRequested", AudioClientMapping::SyncRequested(AudioClientMapping::requestedMode.load())},
                         {"clockCapabilities", clockCapabilitiesJson(state)}, {"physicalDriverId", std::move(physicalId)},
                         {"sampleRate", std::move(sampleRate)}, {"bufferFrames", std::move(bufferFrames)},
                         {"lastError", std::move(lastError)}}},
            {"physicalDrivers", physicalDriversJson()}, {"virtualDrivers", virtualDriversJson(true, &registry)},
            {"wasapiDevices", wasapiDevicesJson(state)},
            {"wasapiInventoryError", state.wasapiInventoryError.empty() ? Json(nullptr) : Json(state.wasapiInventoryError)},
            {"configuredWasapiBridges", wasapiConfigurationsJson(state.configuredWasapiBridges)},
            {"wasapiBridges", wasapiBridgesJson(state)},
            {"nativeAudio", NativeAudioApiJson(state.nativeAudio)},
            {"defaultClientChannels", {{"inputs", state.configuredDefaultClientChannels.inputs},
                                       {"outputs", state.configuredDefaultClientChannels.outputs}}},
            {"bufferHealth", std::move(performance["bufferHealth"])},
            {"performanceMeasurements", std::move(performance["performanceMeasurements"])},
            {"routes", std::move(routes)}, {"configuredRoutes", std::move(configuredRoutes)},
            {"stereoPairs", stereoPairsJson()}, {"testSignal", testSignalStateJson()},
            {"recording", recordingJson()},
            {"clientRoutingsRevision", registry.revision},
            {"routingPublishNoReply", true},
            {"clientRoutingErrors", std::move(registry.errors)},
            {"clientRoutings", std::move(registry.reports)},
            {"pendingProfileApplications", pendingProfileApplicationsJson(state)}};
        addGraphHealth(result, state, routeClients);
        return result;
    }

    Json recordingJson() const {
        std::lock_guard<std::mutex> lock(recordingMutex);
        auto result = recordingState;
        const auto status = controller.ReadRecordingStatus();
        result["active"] = status.active;
        result["overrunCount"] = status.overrunCount;
        return result;
    }

    // The shared check of configuration.apply, declared cables and profile applications: every end of
    // every route is an endpoint that exists now (a virtual port only while its process has the channel
    // open), and the direction is supported. Returns the error envelope, or nothing.
    // virtualEndsAssumedOpen (accepted profile adaptation only): a virtual port counts as open; the
    // connection waits until its process really opens it.
    std::optional<Json> routeEndpointsError(const std::string& id, const std::vector<AudioRoute>& routes,
            const std::vector<WasapiBridgeConfiguration>& declaredBridges,
            const std::vector<VasioClientSnapshot>& attachedClients, bool virtualEndsAssumedOpen = false) {
        std::unordered_map<std::string, RoutingEndpointType> endpointTypes;
        endpointTypes.emplace("test-signal:source", RoutingEndpointType::VirtualOutput);
        const auto inventory = driversJson();
        for (const auto& driver : inventory["physicalDrivers"]) {
            for (const auto& item : driver["inputEndpoints"])
                endpointTypes.emplace(item["id"].get<std::string>(), RoutingEndpointType::PhysicalInput);
            for (const auto& item : driver["outputEndpoints"])
                endpointTypes.emplace(item["id"].get<std::string>(), RoutingEndpointType::PhysicalOutput);
        }
        for (const auto& driver : inventory["virtualDrivers"]) {
            for (const auto& item : driver["inputEndpoints"])
                endpointTypes.emplace(item["id"].get<std::string>(), RoutingEndpointType::VirtualInput);
            for (const auto& item : driver["outputEndpoints"])
                endpointTypes.emplace(item["id"].get<std::string>(), RoutingEndpointType::VirtualOutput);
        }
        // Saved WASAPI and hardware routes remain editable while their device is absent.
        const auto bridgeState = controller.Snapshot();
        const auto& savedRoutes = bridgeState.configuredRoutes;
        for (const auto& bridge : declaredBridges) {
            std::size_t channels = 0;
            const auto effective = std::find_if(bridgeState.wasapiBridges.begin(), bridgeState.wasapiBridges.end(),
                [&](const auto& b) { return b.id == bridge.id; });
            const auto saved = std::find_if(bridgeState.configuredWasapiBridges.begin(), bridgeState.configuredWasapiBridges.end(),
                [&](const auto& b) { return b.id == bridge.id; });
            if (saved != bridgeState.configuredWasapiBridges.end() && effective != bridgeState.wasapiBridges.end() &&
                effective->effectiveInfo && saved->open.kind == bridge.open.kind &&
                saved->open.endpointId == bridge.open.endpointId && saved->open.defaultRole == bridge.open.defaultRole)
                channels = effective->effectiveInfo->format.channels;
            if (!bridge.open.endpointId.empty()) {
                for (const auto& device : bridgeState.wasapiDevices)
                    if (device.id == bridge.open.endpointId && device.mixFormat &&
                        device.flow == (bridge.open.kind == WasapiStreamKind::Capture ? WasapiDataFlow::Capture : WasapiDataFlow::Render))
                        channels = device.mixFormat->channels;
            }
            if (channels == 0 && bridge.open.kind == WasapiStreamKind::ProcessLoopback) channels = 2;
            const bool render = bridge.open.kind == WasapiStreamKind::Render;
            for (std::size_t channel = 1; channel <= channels && channel <= 256; ++channel)
                endpointTypes.emplace("wasapi:" + bridge.id + (render ? ":output:" : ":input:") + std::to_string(channel),
                    render ? RoutingEndpointType::WasapiRender : RoutingEndpointType::WasapiCapture);
        }
        for (const auto& saved : savedRoutes) {
            for (const auto& endpoint : {saved.sourceEndpointId, saved.destinationEndpointId}) {
                for (const auto& bridge : declaredBridges) {
                    const bool render = bridge.open.kind == WasapiStreamKind::Render;
                    const auto prefix = "wasapi:" + bridge.id + (render ? ":output:" : ":input:");
                    if (endpoint.rfind(prefix, 0) == 0)
                        endpointTypes.emplace(endpoint, render ? RoutingEndpointType::WasapiRender : RoutingEndpointType::WasapiCapture);
                }
                // Previously validated hardware routes remain editable when the
                // device is absent or the graph uses the software clock.
                if (endpoint.rfind("physical:", 0) == 0) {
                    if (endpoint.find(":input:") != std::string::npos)
                        endpointTypes.emplace(endpoint, RoutingEndpointType::PhysicalInput);
                    else if (endpoint.find(":output:") != std::string::npos)
                        endpointTypes.emplace(endpoint, RoutingEndpointType::PhysicalOutput);
                    continue;
                }
            }
        }
        // A virtual port is valid only while its process has that channel open, in either ID form.
        for (const auto& route : routes) {
            for (const auto& endpoint : {route.sourceEndpointId, route.destinationEndpointId}) {
                if (endpointTypes.find(endpoint) != endpointTypes.end()) continue;
                // The Windows node (virtual sound card) has fixed ports; a connection stays dormant
                // until the card streams, like a hardware route whose device is absent.
                if (const auto native = PersistentRoutes::NativeEndpointType(endpoint)) {
                    endpointTypes.emplace(endpoint, *native);
                    continue;
                }
                auto type = PersistentRoutes::OpenVirtualEndpointType(endpoint, attachedClients);
                // A saved connection of a process that released the driver without exiting stays editable.
                if (!type) type = PersistentRoutes::SavedVirtualEndpointType(endpoint, savedRoutes);
                if (type) endpointTypes.emplace(endpoint, *type);
                else if (const auto port = PersistentRoutes::Detail::parseVirtual(endpoint); port && virtualEndsAssumedOpen)
                    endpointTypes.emplace(endpoint, port->direction == "output" ?
                        RoutingEndpointType::VirtualOutput : RoutingEndpointType::VirtualInput);
            }
            const auto source = endpointTypes.find(route.sourceEndpointId);
            const auto destination = endpointTypes.find(route.destinationEndpointId);
            if (source == endpointTypes.end() || destination == endpointTypes.end()) {
                const auto& missing = source == endpointTypes.end()
                    ? route.sourceEndpointId : route.destinationEndpointId;
                return errorEnvelope(id, "ENDPOINT_UNAVAILABLE",
                    PersistentRoutes::UnavailablePortError(route.id, missing) +
                    [&missing, &attachedClients]() -> std::string {
                        const auto port = PersistentRoutes::Detail::parseVirtual(missing);
                        if (!port) return " (the endpoint does not exist now)";
                        return ResolveClient(attachedClients, kVasioId, port->pid, port->processStart)
                            ? " (the channel is not open by its process)" : " (the process is not attached)";
                    }(),
                    "validate");
            }
            if (!RoutingGraph::SupportsLink(source->second, destination->second))
                return errorEnvelope(id, "INVALID_ROUTE_DIRECTION",
                    "The route direction is not supported", "validate");
        }
        return std::nullopt;
    }

    // Origin of a command, for contested-connection detection only: the connection, with the clientId
    // and pid of the client routing it published, if any.
    ConnectionChurn::Origin originOf(std::uint64_t websocketId) const {
        ConnectionChurn::Origin origin{"websocket", websocketId, std::nullopt, std::nullopt};
        std::lock_guard<std::mutex> lock(clientRoutingMutex);
        for (const auto& [clientId, routing] : clientRoutings)
            if (routing.connectionId == websocketId) {
                origin.clientId = clientId;
                if (routing.payload.contains("processId")) origin.pid = routing.payload["processId"].get<std::uint32_t>();
                break;
            }
        return origin;
    }

    static Json originJson(const ConnectionChurn::Origin& origin) {
        Json result{{"kind", origin.kind}};
        if (origin.connectionId) result["connectionId"] = *origin.connectionId;
        if (origin.clientId) result["clientId"] = *origin.clientId;
        if (origin.pid) result["pid"] = *origin.pid;
        return result;
    }

    static Json contestedJson(const ConnectionChurn::Contested& contested) {
        Json origins = Json::array();
        for (const auto& origin : contested.origins) origins.push_back(originJson(origin));
        return Json{{"sourceEndpointId", contested.sourceEndpointId},
            {"destinationEndpointId", contested.destinationEndpointId},
            {"alternations", contested.alternations}, {"windowMs", contested.windowMs}, {"origins", std::move(origins)}};
    }

    Json applyCommand(const Json& request, std::uint64_t websocketId) {
        std::string id;
        if (request.is_object() && request.contains("id") && request["id"].is_string())
            id = request["id"].get<std::string>();
        const bool notification = request.is_object() && !request.contains("id") &&
            request.contains("command") && request["command"] == "client.routing.publish";
        if ((!notification && id.empty()) || id.size() > 128 || !request.is_object() ||
            !request.contains("command") || !request["command"].is_string())
            return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid request envelope", "validate");
        diagnostics.Write(EngineDiagnostics::Level::Debug, "api", "Received command " + request["command"].get<std::string>());
        if (request["command"] == "client.port.rename") {
            if (request.size() != 3 || !request.contains("payload") || !request["payload"].is_object())
                return errorEnvelope(id, "INVALID_CLIENT_PORT", "Expected a port rename payload", "validate");
            const auto& payload = request["payload"];
            const auto unsignedField = [](const Json& value, const char* field) {
                return value.contains(field) && (value[field].is_number_unsigned() ||
                    (value[field].is_number_integer() && value[field].get<std::int64_t>() >= 0));
            };
            if (payload.size() != 5 || !unsignedField(payload, "processId") || !unsignedField(payload, "channel") ||
                !payload.contains("processStart") || !payload["processStart"].is_string() ||
                !payload.contains("direction") || (payload["direction"] != "input" && payload["direction"] != "output") ||
                !payload.contains("name") || !payload["name"].is_string() || payload["name"].get_ref<const std::string&>().size() > 128)
                return errorEnvelope(id, "INVALID_CLIENT_PORT", "Expected processId, processStart, direction, channel and name (0-128 bytes)", "validate");
            const auto pid = payload["processId"].get<std::uint64_t>();
            const auto channel = payload["channel"].get<std::uint64_t>();
            const auto start = payload["processStart"].get<std::string>();
            auto process = pid <= UINT32_MAX ? openRunningProcess(static_cast<std::uint32_t>(pid)) : std::nullopt;
            const auto snapshots = clients.GetClientSnapshots();
            if (!process || std::to_string(process->start) != start || !ResolveClient(snapshots, kVasioId, static_cast<std::uint32_t>(pid), process->start))
                return errorEnvelope(id, "CLIENT_NOT_ATTACHED", "The exact process must be attached", "validate");
            const auto* client = ResolveClient(snapshots, kVasioId, static_cast<std::uint32_t>(pid), process->start);
            const auto counts = client->mapping->AnnouncedChannels();
            const auto direction = payload["direction"].get<std::string>();
            if (!channel || channel > static_cast<std::uint64_t>(direction == "input" ? counts.first : counts.second))
                return errorEnvelope(id, "INVALID_CLIENT_PORT", "The channel is outside the configured I/O", "validate");
            std::lock_guard<std::mutex> publication(publishMutex);
            std::lock_guard<std::mutex> lock(clientRoutingMutex);
            auto& names = manualPortNames[std::to_string(pid) + "@" + start];
            if (!names.process.handle) names.process = std::move(*process);
            const auto key = direction + ":" + std::to_string(channel);
            const auto name = payload["name"].get<std::string>();
            if (name.empty()) names.names.erase(key); else names.names[key] = name;
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "client.routing.prepare") {
            const auto invalid = [&] { return errorEnvelope(id, "INVALID_CLIENT_ROUTING",
                "Expected a running sclang PID and input/output counts from 1 to 256", "validate"); };
            if (request.size() != 3 || !request.contains("payload")) return invalid();
            const auto& p = request["payload"];
            if (!p.is_object() || p.size() != 3) return invalid();
            for (const auto* key : {"sclangPid", "inputs", "outputs"})
                if (!p.contains(key) || !p[key].is_number_unsigned() || p[key] == 0 || p[key] > UINT32_MAX)
                    return invalid();
            const auto pid = p["sclangPid"].get<std::uint32_t>();
            const auto table = processTable();
            const auto lang = table.find(pid);
            if (lang == table.end() || _stricmp(lang->second.name.c_str(), "sclang.exe") != 0 ||
                !clients.PrepareScsynth(pid, {p["inputs"].get<std::uint32_t>(), p["outputs"].get<std::uint32_t>()}))
                return invalid();
            diagnostics.Write(EngineDiagnostics::Level::Info, "clients", "ASIO preparation sclang pid " +
                std::to_string(pid) + " inputs " + p["inputs"].dump() + " outputs " + p["outputs"].dump());
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true},
                {"inputs", p["inputs"]}, {"outputs", p["outputs"]}, {"manageInputs", true}}}};
        }
        if (request["command"] == "client.routing.publish") {
            if (!notification)
                return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Routing publication must not carry an id", "validate");
            if (request.size() != 2u || !request.contains("payload") || !request["payload"].is_object())
                return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Expected a complete routing payload", "validate");
            const auto& payload = request["payload"];
            const auto stringField = [](const Json& object, const char* key, std::size_t maximum) {
                return object.contains(key) && object[key].is_string() && !object[key].get_ref<const std::string&>().empty() &&
                    object[key].get_ref<const std::string&>().size() <= maximum;
            };
            const auto unsignedField = [](const Json& object, const char* key) {
                if (!object.contains(key) || !(object[key].is_number_integer() || object[key].is_number_unsigned())) return false;
                if (object[key].is_number_integer() && object[key].get<std::int64_t>() < 0) return false;
                return true;
            };
            // A plug-in insert attachment carries what only the client knows: kind, label and
            // transport. The plug-in process is the client's parent, or the ancestor that the
            // optional pluginProcess {processId, processStart} names. The host application is the
            // plug-in process's parent. The engine resolves both once, at publication.
            std::optional<std::pair<std::uint32_t, std::uint64_t>> declaredPlugin;
            if (payload.contains("attachment")) {
                const auto& a = payload["attachment"];
                static const std::set<std::string> allowed{"kind", "transport", "label", "pluginProcess",
                    "pluginFormat", "latency"};
                bool shape = a.is_object() && a.contains("kind") && a["kind"] == "pluginInsert" &&
                    a.contains("transport") && a["transport"] == "sharedMemory" && stringField(a, "label", 260);
                if (shape) for (const auto& item : a.items()) shape = shape && allowed.count(item.key());
                if (shape && a.contains("pluginProcess")) {
                    const auto& value = a["pluginProcess"];
                    shape = value.is_object() && value.size() == 2 && unsignedField(value, "processId") &&
                        value["processId"].get<std::uint64_t>() != 0 && value["processId"].get<std::uint64_t>() <= UINT32_MAX &&
                        stringField(value, "processStart", 32);
                    if (shape) {
                        const auto& text = value["processStart"].get_ref<const std::string&>();
                        std::uint64_t start = 0;
                        const auto parsed = std::from_chars(text.data(), text.data() + text.size(), start);
                        shape = parsed.ec == std::errc{} && parsed.ptr == text.data() + text.size() && start;
                        if (shape) declaredPlugin = std::make_pair(value["processId"].get<std::uint32_t>(), start);
                    }
                }
                if (shape && a.contains("pluginFormat"))
                    shape = a["pluginFormat"] == "vst3" || a["pluginFormat"] == "au" || a["pluginFormat"] == "clap";
                if (shape && a.contains("latency")) {
                    static const std::set<std::string> latencyFields{"reportedToHostSamples", "transportSamples",
                        "sampleRate", "hostBlockFrames"};
                    const auto& latency = a["latency"];
                    shape = latency.is_object();
                    if (shape) for (const auto& item : latency.items())
                        shape = shape && latencyFields.count(item.key()) && unsignedField(latency, item.key().c_str()) &&
                            item.value().get<std::uint64_t>() <= 1000000;
                }
                if (!shape)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid host attachment", "validate");
            }
            if (payload.size() != 7u + payload.contains("processStart") + payload.contains("attachment") + payload.contains("displayName") +
                    payload.contains("cables") + payload.contains("manageInputs") ||
                (payload.contains("manageInputs") && (!payload["manageInputs"].is_boolean() ||
                    !payload.contains("processStart") || payload.contains("attachment") || payload.contains("cables"))) ||
                (payload.contains("displayName") && !stringField(payload, "displayName", 260)) || !stringField(payload, "clientId", 128) ||
                !unsignedField(payload, "processId") || payload["processId"].get<std::uint64_t>() == 0 ||
                payload["processId"].get<std::uint64_t>() > UINT32_MAX || !stringField(payload, "processName", 260) || (payload.contains("processStart") && !stringField(payload, "processStart", 32)) ||
                !unsignedField(payload, "revision") || !payload.contains("sources") || !payload["sources"].is_array() ||
                (payload["sources"].empty() && !payload.value("manageInputs", false)) || payload["sources"].size() > 256 || !payload.contains("outputs") ||
                !payload["outputs"].is_array() || payload["outputs"].empty() || payload["outputs"].size() > 64 ||
                !payload.contains("routes") || !payload["routes"].is_array() || payload["routes"].size() > 4096)
                return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid client routing envelope", "validate");
            // Identity is the process ID and process start only; processName is display text.
            // An absent processStart means the client currently attached under that PID.
            const auto processId = payload["processId"].get<std::uint32_t>();
            std::optional<std::uint64_t> processStart;
            if (payload.contains("processStart")) {
                const auto& startText = payload["processStart"].get_ref<const std::string&>();
                std::uint64_t parsedStart = 0;
                const auto startParsed = std::from_chars(startText.data(), startText.data() + startText.size(), parsedStart);
                if (startParsed.ec != std::errc{} || startParsed.ptr != startText.data() + startText.size() || !parsedStart)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid client routing envelope", "validate");
                processStart = parsedStart;
            }
            const auto attached = clients.GetClientSnapshots();
            const auto* process = ResolveClient(attached, kVasioId, processId, processStart);
            if (!process)
                return errorEnvelope(id, "CLIENT_NOT_ATTACHED", "The published process must be an attached TimoxVasio client", "validate");
            const auto validChannels = [](const Json& channels) {
                if (!channels.is_array() || channels.empty() || channels.size() > AudioClientMapping::kChannelCount) return false;
                std::set<std::uint32_t> unique;
                for (const auto& channel : channels) {
                    if (!(channel.is_number_integer() || channel.is_number_unsigned()) ||
                        (channel.is_number_integer() && channel.get<std::int64_t>() < 1) ||
                        channel.get<std::uint64_t>() > AudioClientMapping::kChannelCount ||
                        !unique.insert(channel.get<std::uint32_t>()).second) return false;
                }
                return true;
            };
            const auto validGain = [](const Json& value) {
                return value.is_number() && std::isfinite(value.get<double>()) && value.get<double>() >= 0.0 && value.get<double>() <= 16.0;
            };
            std::set<std::string> sourceIds, outputIds;
            for (const auto& source : payload["sources"]) {
                if (!source.is_object() || source.size() != 5u + source.contains("active") + source.contains("hostSide") ||
                    (source.contains("active") && !source["active"].is_boolean()) ||
                    (source.contains("hostSide") && source["hostSide"] != "replacesTrackInput") || !stringField(source, "id", 128) ||
                    !stringField(source, "name", 128) || !source.contains("inputChannels") || !validChannels(source["inputChannels"]) ||
                    !source.contains("gain") || !validGain(source["gain"]) || !source.contains("mute") ||
                    !source["mute"].is_boolean() || !sourceIds.insert(source["id"].get<std::string>()).second)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid or duplicate source", "validate");
            }
            for (const auto& output : payload["outputs"]) {
                if (!output.is_object() || output.size() != 4u + output.contains("active") + output.contains("hostSide") ||
                    (output.contains("active") && !output["active"].is_boolean()) ||
                    (output.contains("hostSide") && output["hostSide"] != "replacesTrackOutput") || !stringField(output, "id", 128) ||
                    !stringField(output, "name", 128) || !output.contains("outputChannels") || !validChannels(output["outputChannels"]) ||
                    !output.contains("gain") || !validGain(output["gain"]) ||
                    !outputIds.insert(output["id"].get<std::string>()).second)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid or duplicate output", "validate");
            }
            std::set<std::pair<std::string, std::string>> routes;
            for (const auto& route : payload["routes"]) {
                if (!route.is_object() || route.size() != 3 || !stringField(route, "sourceId", 128) ||
                    !stringField(route, "outputId", 128) || !route.contains("gain") || !validGain(route["gain"]) ||
                    !sourceIds.count(route["sourceId"].get<std::string>()) || !outputIds.count(route["outputId"].get<std::string>()) ||
                    !routes.emplace(route["sourceId"].get<std::string>(), route["outputId"].get<std::string>()).second)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid or duplicate route", "validate");
            }
            // Optional cables become ordinary connections (no owner). They are validated here, before
            // anything is stored or attached: one unavailable end refuses the whole publication.
            std::vector<AudioRoute> declaredRoutes;
            if (payload.contains("cables")) {
                const auto& list = payload["cables"];
                std::vector<DeclaredCables::Cable> cables;
                bool shape = list.is_array() && list.size() <= DeclaredCables::kMaximum;
                if (shape) for (const auto& item : list) {
                    shape = shape && item.is_object() && item.size() == 4 && stringField(item, "sourceEndpointId", 256) &&
                        stringField(item, "destinationEndpointId", 256) && item.contains("gainDb") && item["gainDb"].is_number() &&
                        DeclaredCables::ValidGainDb(item["gainDb"].get<double>()) && item.contains("mute") && item["mute"].is_boolean();
                    if (!shape) break;
                    cables.push_back({item["sourceEndpointId"].get<std::string>(), item["destinationEndpointId"].get<std::string>(),
                        item["gainDb"].get<double>(), item["mute"].get<bool>()});
                }
                if (!shape)
                    return errorEnvelope(id, "INVALID_CLIENT_ROUTING", "Invalid cables", "validate");
                const auto state = controller.Snapshot();
                declaredRoutes = DeclaredCables::NewRoutes(state.configuredRoutes, cables, attached,
                    static_cast<std::uint64_t>(std::chrono::duration_cast<std::chrono::milliseconds>(
                        std::chrono::system_clock::now().time_since_epoch()).count()));
                if (!declaredRoutes.empty())
                    if (const auto error = routeEndpointsError(id, declaredRoutes, state.configuredWasapiBridges, attached))
                        return *error;
            }
            const auto clientId = payload["clientId"].get<std::string>();
            std::lock_guard<std::mutex> publication(publishMutex);
            {
                std::lock_guard<std::mutex> lock(clientRoutingMutex);
                const auto existing = clientRoutings.find(clientId);
                if (existing != clientRoutings.end() &&
                    DeclaredCables::RevisionIsStale(existing->second.connectionId == websocketId,
                        existing->second.payload.value("revision", std::uint64_t{0}), payload["revision"].get<std::uint64_t>()))
                    return errorEnvelope(id, "STALE_CLIENT_ROUTING", "Routing revision must increase", "validate");
            }
            Json stored = payload;
            std::unique_ptr<AttachmentWatch> watch;
            if (payload.contains("attachment")) {
                // Each parent must have been created no later than its child; otherwise its PID was
                // reused. Every process stays open from here on, so its PID cannot be reused again.
                const auto table = processTable();
                const auto openParent = [&table](const OpenedProcess& child) -> std::optional<OpenedProcess> {
                    const auto entry = table.find(child.processId);
                    if (entry == table.end()) return std::nullopt;
                    auto parent = openRunningProcess(entry->second.parentId);
                    if (!parent || parent->start > child.start) return std::nullopt;
                    return parent;
                };
                const auto notRunning = [&id](const char* message) {
                    return errorEnvelope(id, "ATTACHMENT_PROCESS_NOT_RUNNING", message, "validate");
                };
                auto relay = openRunningProcess(processId);
                if (!relay) return notRunning("The publishing client is not running");
                auto plugin = openParent(*relay);
                if (declaredPlugin) {
                    for (int depth = 0; plugin && depth < 16 &&
                            (plugin->processId != declaredPlugin->first || plugin->start != declaredPlugin->second); ++depth)
                        plugin = openParent(*plugin);
                    if (!plugin || plugin->processId != declaredPlugin->first || plugin->start != declaredPlugin->second)
                        return notRunning("The plug-in process is not running or is not an ancestor of the client");
                }
                if (!plugin) return notRunning("The client has no running parent process");
                auto host = openParent(*plugin);
                if (!host) return notRunning("The host application is not running or does not own the plug-in process");
                const auto described = [&table](const OpenedProcess& opened) {
                    const auto entry = table.find(opened.processId);
                    return Json{{"processId", opened.processId}, {"processStart", std::to_string(opened.start)},
                        {"processName", entry == table.end() ? std::string{} : entry->second.name}};
                };
                stored["attachment"]["pluginProcess"] = described(*plugin);
                stored["attachment"]["hostApplication"] = described(*host);
                // Windows reports the exit of each process. When it denies waiting for one of them,
                // the attachment is accepted unverified.
                watch = std::make_unique<AttachmentWatch>();
                watch->impl = this;
                bool verified = true;
                for (auto* opened : {&*relay, &*plugin, &*host}) {
                    HANDLE wait = nullptr;
                    if (!opened->synchronize || !RegisterWaitForSingleObject(&wait, opened->handle, onProcessExit,
                            watch.get(), INFINITE, WT_EXECUTEONLYONCE)) {
                        verified = false;
                        wait = nullptr;
                    }
                    watch->processes.emplace_back(opened->Release(), wait);
                }
                stored["attachment"]["verified"] = verified;
            }
            if (!declaredRoutes.empty()) {
                { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection.reset(); }
                controller.StopCorrelation();
                const auto added = controller.AddConnections(declaredRoutes,
                    {"websocket", websocketId, clientId, processId});
                if (!added.success)
                    return errorEnvelope(id, "AUDIO_CONFIGURATION_FAILED", added.error, "apply");
                controller.StopTestSignal();
                testSignalActive.store(false, std::memory_order_release);
            }
            const bool manage = payload.value("manageInputs", false) || process->allocation == PortAllocation::Reserved;
            if (manage) {
                std::set<unsigned> wanted;
                for (const auto& source : payload["sources"])
                    for (const auto& ch : source["inputChannels"]) wanted.insert(ch.get<unsigned>());
                const auto counts = process->mapping->AnnouncedChannels();
                long target = wanted.empty() ? 1L : static_cast<long>(*wanted.rbegin());
                // Only this publisher's previous report is replaced. Keep every other live input addressable.
                {
                    std::lock_guard<std::mutex> lock(clientRoutingMutex);
                    for (const auto& [otherId, other] : clientRoutings) {
                        if (otherId == clientId || (other.watch && other.watch->exited) ||
                            other.payload.at("processId") != processId ||
                            other.processStart != process->mapping->ProcessCreationTime()) continue;
                        for (const auto& source : other.payload.at("sources"))
                            for (const auto& ch : source.at("inputChannels"))
                                target = (std::max)(target, ch.get<long>());
                    }
                }
                const bool resize = target > counts.first ||
                    (target < counts.first && process->allocation != PortAllocation::Reserved);
                if (resize && !clients.SetClientChannels(processId, process->mapping->ProcessCreationTime(),
                        static_cast<unsigned>(target), static_cast<unsigned>(counts.second)))
                    return errorEnvelope(id, "CLIENT_NOT_ATTACHED", "ASIO input resize failed", "apply");
                bool changed = true;
                {
                    std::lock_guard<std::mutex> lock(clientRoutingMutex);
                    const auto previous = clientRoutings.find(clientId);
                    if (previous != clientRoutings.end() && previous->second.processStart == process->mapping->ProcessCreationTime()) {
                        std::set<unsigned> old;
                        for (const auto& source : previous->second.payload.at("sources"))
                            for (const auto& ch : source.at("inputChannels")) old.insert(ch.get<unsigned>());
                        changed = wanted != old;
                    }
                }
                if (changed || resize) diagnostics.Write(EngineDiagnostics::Level::Info, "clients",
                    "ASIO publish pid " + std::to_string(processId) + " inputs " + Json(wanted).dump() +
                    (resize ? " requested capacity " + std::to_string(target) : " capacity unchanged"));
            }
            {
                std::lock_guard<std::mutex> lock(clientRoutingMutex);
                manualPortNames.erase(std::to_string(processId) + "@" + std::to_string(process->mapping->ProcessCreationTime()));
                clientRoutingErrors.erase(websocketId);
                clientRoutings[clientId] = ClientRouting{websocketId, std::move(stored), std::move(watch), process->mapping->ProcessCreationTime()};
                ++clientRoutingsRevision;
            }
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "pwar.client.start") {
            PwarClientSupervisor::Network network;
            std::uint32_t maxQueueMs = 0;
            if (request.size() != 3 || !request.contains("payload") ||
                !ParsePwarStartPayload(request["payload"], network, maxQueueMs))
                return errorEnvelope(id, "INVALID_PWAR_CLIENT_CONFIGURATION",
                    "Expected payload.localAddress, localPort, peerAddress, peerPort, maxQueueMs and optional protocol (pwar or rtp)", "validate");
            // The client is itself a TimoxVasio ASIO client: its attachment starts an idle engine.
            // Only an explicit engine.stop keeps the engine (and so the client) from running.
            if (controller.Snapshot().state == "stopped") {
                diagnostics.Write(EngineDiagnostics::Level::Error, "pwar-client", "Start refused: the audio engine was stopped with engine.stop");
                return errorEnvelope(id, "AUDIO_ENGINE_NOT_RUNNING",
                    "The audio engine was stopped with engine.stop; send engine.start before starting the network client", "start");
            }
            std::string error;
            if (!pwarClient.Start(network, maxQueueMs, error))
                return errorEnvelope(id, "PWAR_CLIENT_START_FAILED", error, "start");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}, {"client", pwarClient.Snapshot()}}}};
        }
        if (request["command"] == "pwar.client.stop") {
            if (request.size() != 2)
                return errorEnvelope(id, "INVALID_PWAR_CLIENT_COMMAND", "pwar.client.stop accepts only id and command", "validate");
            std::string error;
            if (!pwarClient.Stop(error))
                return errorEnvelope(id, "PWAR_CLIENT_STOP_FAILED", error, "stop");
            diagnostics.Write(EngineDiagnostics::Level::Info, "pwar-client", "Supervised PWAR ASIO client stopped");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}, {"client", pwarClient.Snapshot()}}}};
        }
        if (request["command"] == "asio.sync.set") {
            if (request.size() != 3 || !request.contains("payload") || !request["payload"].is_object() ||
                request["payload"].size() != 1 || !request["payload"].contains("enabled") ||
                !request["payload"]["enabled"].is_boolean())
                return errorEnvelope(id, "INVALID_COMMAND", "Expected payload.enabled boolean", "validate");
            if (!clients.SelectSync(request["payload"]["enabled"].get<bool>()))
                return errorEnvelope(id, "ENGINE_CLIENTS_CONNECTED", "Close ASIO applications before changing mode.", "apply");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "performance.measurements.set") {
            if (request.size() != 3 || !request.contains("payload") ||
                !request["payload"].is_object() || request["payload"].size() != 1 ||
                !request["payload"].contains("enabled") ||
                !request["payload"]["enabled"].is_boolean())
                return errorEnvelope(id, "INVALID_COMMAND", "Expected payload.enabled boolean", "validate");
            const auto result = controller.SetPerformanceMeasurementsEnabled(
                request["payload"]["enabled"].get<bool>());
            if (!result.success)
                return errorEnvelope(id, "AUDIO_ENGINE_ERROR", result.error, "apply");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "engine.start" || request["command"] == "engine.stop" ||
            request["command"] == "engine.reset") {
            if (request.size() != 2)
                return errorEnvelope(id, "INVALID_ENGINE_COMMAND", "Engine lifecycle commands accept only id and command", "validate");
            if (request["command"] == "engine.stop" && !clients.GetClientSnapshots().empty())
                return errorEnvelope(id, "ENGINE_CLIENTS_CONNECTED", "Stop TimoxVasio clients before stopping audio", "stop");
            if (request["command"] == "engine.reset") clients.RequestScan();
            if (request["command"] == "engine.stop") {
                { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection.reset(); }
                controller.StopCorrelation();
            }
            const auto result = request["command"] == "engine.start" ? controller.StartAudio()
                : request["command"] == "engine.reset" ? controller.ResetAudio() : controller.StopAudio();
            if (!result.success)
                return errorEnvelope(id, request["command"] == "engine.reset" ? "AUDIO_ENGINE_RESET_FAILED" :
                    request["command"] == "engine.start" ? "AUDIO_ENGINE_START_FAILED" : "AUDIO_ENGINE_STOP_FAILED", result.error,
                    request["command"] == "engine.reset" ? "reset" :
                        request["command"] == "engine.start" ? "start" : "stop");
            if (request["command"] != "engine.start") {
                controller.StopTestSignal();
                testSignalActive.store(false, std::memory_order_release);
            }
            diagnostics.Write(EngineDiagnostics::Level::Info, "engine",
                request["command"] == "engine.reset" ? "Audio driver reset requested through the API" :
                    request["command"] == "engine.start" ? "Audio engine start requested through the API" :
                        "Audio engine stop requested through the API");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "wasapi.output.test") {
            if (request.size() != 3 || !request.contains("payload") || !request["payload"].is_object() ||
                request["payload"].size() != 1 || !request["payload"].contains("driverId") ||
                !request["payload"]["driverId"].is_string())
                return errorEnvelope(id, "INVALID_COMMAND", "Expected payload.driverId", "validate");
            const auto driverId = request["payload"]["driverId"].get<std::string>();
            const auto endpoint = WasapiMasterEndpoint(driverId);
            const auto inventory = controller.Snapshot();
            if (endpoint.empty() || std::none_of(inventory.wasapiDevices.begin(), inventory.wasapiDevices.end(),
                    [&](const auto& device) { return device.id == endpoint && IsUsableWasapiOutput(device); }))
                return errorEnvelope(id, "OUTPUT_UNAVAILABLE", "Output unavailable. Refresh Windows endpoints.", "validate");
            std::unique_lock<std::mutex> lock(auditionMutex, std::try_to_lock);
            if (!lock.owns_lock())
                return errorEnvelope(id, "OUTPUT_TEST_BUSY", "Another playback test is in progress.", "test");
            const auto error = WasapiAudition::TestOutput(endpoint);
            if (!error.empty()) return errorEnvelope(id, "OUTPUT_TEST_FAILED", error, "test");
            return Json{{"id", id}, {"success", true}, {"result", {{"driverId", driverId}}}};
        }
        if (request["command"] == "driver.diagnose") {
            // Optional payload.driverId: the configured physical driver when absent.
            const bool hasPayload = request.contains("payload");
            if (request.size() != (hasPayload ? 3u : 2u) || (hasPayload && (!request["payload"].is_object() ||
                    request["payload"].size() > 1 || (request["payload"].size() == 1 &&
                    (!request["payload"].contains("driverId") || !request["payload"]["driverId"].is_string())))))
                return errorEnvelope(id, "INVALID_COMMAND", "Expected an optional payload.driverId string", "validate");
            const auto driverId = hasPayload && request["payload"].contains("driverId")
                ? request["payload"]["driverId"].get<std::string>() : std::string();
            Json steps = Json::array();
            for (const auto& step : controller.DiagnoseDriver(driverId))
                steps.push_back({{"step", step.step}, {"ok", step.ok}, {"detail", step.detail}});
            diagnostics.Write(EngineDiagnostics::Level::Info, "engine", "Driver diagnosis requested through the API");
            return Json{{"id", id}, {"success", true}, {"result", {{"steps", std::move(steps)}}}};
        }
        if (request["command"] == "audio.correlation.start") {
            if (request.size() != 3 || !request.contains("payload") || !request["payload"].is_object() ||
                request["payload"].size() != 1 || !request["payload"].contains("stereoPairId") || !request["payload"]["stereoPairId"].is_string())
                return errorEnvelope(id, "INVALID_COMMAND", "Expected payload.stereoPairId", "validate");
            const auto pairId = request["payload"]["stereoPairId"].get<std::string>();
            const auto pairs = stereoPairsJson();
            const auto pair = std::find_if(pairs.begin(), pairs.end(), [&pairId](const Json& item) { return item["id"] == pairId; });
            if (pair == pairs.end()) return errorEnvelope(id, "UNKNOWN_STEREO_PAIR", "Stereo pair is not active and routed", "validate");
            CorrelationSelection selection{pairId, (*pair)["leftEndpointId"], (*pair)["rightEndpointId"]};
            const auto result = controller.StartCorrelation(selection.leftEndpointId, selection.rightEndpointId);
            if (!result.success) return errorEnvelope(id, "AUDIO_CORRELATION_START_FAILED", result.error, "start");
            { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection = std::move(selection); }
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "audio.correlation.stop") {
            if (request.size() != 2) return errorEnvelope(id, "INVALID_COMMAND", "audio.correlation.stop accepts only id and command", "validate");
            { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection.reset(); }
            controller.StopCorrelation();
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "audio.quality") {
            try {
                const auto& p = request.at("payload");
                const auto field = [&](const char* name, bool optional = false) {
                    const auto value = p.at(name).get<std::string>();
                    if ((!optional && value.empty()) || value.size() > 512)
                        throw std::invalid_argument("Invalid field");
                    return value;
                };
                QualityRequest q;
                q.action = field("action");
                q.session = field("session");
                if (request.size() != 3 || !p.is_object()) throw std::invalid_argument("Invalid envelope");
                if (q.action == "start" && p.size() == 6) {
                    q.source = field("source");
                    q.destination = field("destination");
                    q.input = field("input", true);
                    q.inject = p.at("inject").get<bool>();
                } else if (p.size() != 2 || (q.action != "read" && q.action != "stop")) {
                    throw std::invalid_argument("Invalid test action");
                }
                const auto capture = controller.Quality(q);
                Json result{{"accepted", true}};
                if (capture) {
                    // The runtime has handed off ownership. Analysis runs outside audio and controller threads.
                    const auto report = capture->Analyse();
                    Json data{{"sampleRate", capture->rate}, {"frames", capture->cursor},
                        {"sourceDb", report.sourceDb}, {"destinationDb", report.destinationDb},
                        {"clipped", report.clipped}, {"issue", report.issue}};
                    if (capture->missed) data["missed"] = *capture->missed;
                    if (capture->overruns) data["overruns"] = *capture->overruns;
                    if (report.delayMs) {
                        data["delayMs"] = *report.delayMs;
                        data["gainDb"] = *report.gainDb;
                        data["thdPercent"] = *report.thdPercent;
                        data["noiseDb"] = *report.noiseDb;
                    }
                    result["quality"] = std::move(data);
                }
                return Json{{"id", id}, {"success", true}, {"result", std::move(result)}};
            } catch (const Json::exception&) {
                return errorEnvelope(id, "INVALID_COMMAND", "Invalid signal test payload", "validate");
            } catch (const std::exception& e) {
                return errorEnvelope(id, "SIGNAL_QUALITY_FAILED", e.what(), "measure");
            }
        }
        if (request["command"] == "audio.recording.start") {
            if (request.size() != 3 || !request.contains("payload") || !request["payload"].is_object() ||
                request["payload"].size() != 3 || !request["payload"].contains("leftEndpointId") ||
                !request["payload"]["leftEndpointId"].is_string() || request["payload"]["leftEndpointId"].get<std::string>().empty() ||
                !request["payload"].contains("rightEndpointId") || !request["payload"]["rightEndpointId"].is_string() ||
                request["payload"]["rightEndpointId"].get<std::string>().empty() ||
                !request["payload"].contains("filePath") || !request["payload"]["filePath"].is_string() ||
                request["payload"]["filePath"].get<std::string>().empty() || request["payload"]["filePath"].get<std::string>().size() > 2048)
                return errorEnvelope(id, "INVALID_RECORDING", "Expected leftEndpointId, rightEndpointId and filePath", "validate");
            { std::lock_guard<std::mutex> lock(recordingMutex); if (recordingState.value("active", false)) return errorEnvelope(id, "RECORDING_ALREADY_ACTIVE", "Stop the current recording first", "validate"); }
            const auto left = request["payload"]["leftEndpointId"].get<std::string>();
            const auto right = request["payload"]["rightEndpointId"].get<std::string>();
            const auto path = request["payload"]["filePath"].get<std::string>();
            const auto result = controller.StartRecording(left, right, path);
            if (!result.success) return errorEnvelope(id, "RECORDING_START_FAILED", result.error, "start");
            const auto state = controller.Snapshot();
            { std::lock_guard<std::mutex> lock(recordingMutex); recordingState = {{"active", true}, {"leftEndpointId", left}, {"rightEndpointId", right}, {"filePath", path}, {"sampleRate", state.sampleRate.value_or(0)}, {"format", "wav-f32le-stereo"}, {"overrunCount", 0}}; }
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "audio.recording.stop") {
            if (request.size() != 2) return errorEnvelope(id, "INVALID_RECORDING", "audio.recording.stop accepts only id and command", "validate");
            const auto result = controller.StopRecording();
            const auto status = controller.ReadRecordingStatus();
            { std::lock_guard<std::mutex> lock(recordingMutex); recordingState["active"] = status.active; recordingState["overrunCount"] = status.overrunCount; }
            if (!result.success) return errorEnvelope(id, "RECORDING_STOP_FAILED", result.error, "stop");
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "audio.testSignal.start") {
            if (request.size() != 2)
                return errorEnvelope(id, "INVALID_TEST_SIGNAL", "audio.testSignal.start accepts only id and command", "validate");
            const auto result = controller.StartTestSignal();
            if (!result.success) return errorEnvelope(id, "TEST_SIGNAL_START_FAILED", result.error, "start");
            testSignalActive.store(true, std::memory_order_release);
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] == "audio.testSignal.stop") {
            if (request.size() != 2)
                return errorEnvelope(id, "INVALID_TEST_SIGNAL", "audio.testSignal.stop accepts only id and command", "validate");
            const auto result = controller.StopTestSignal();
            if (!result.success) return errorEnvelope(id, "TEST_SIGNAL_STOP_FAILED", result.error, "stop");
            testSignalActive.store(false, std::memory_order_release);
            return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
        }
        if (request["command"] != "configuration.apply")
            return errorEnvelope(id, "INVALID_CONFIGURATION", "Unsupported command", "validate");
        if (!request.contains("payload") || !request["payload"].is_object())
            return errorEnvelope(id, "INVALID_CONFIGURATION", "Payload must be an object", "validate");
        const auto& payload = request["payload"];
        if (!payload.contains("physicalDriverId") ||
            !(payload["physicalDriverId"].is_null() || payload["physicalDriverId"].is_string()) ||
            !payload.contains("sampleRate") || !(payload["sampleRate"].is_null() ||
                payload["sampleRate"].is_number_integer()) ||
            !payload.contains("bufferFrames") || !(payload["bufferFrames"].is_null() ||
                payload["bufferFrames"].is_number_integer()) ||
            !payload.contains("routes") || !payload["routes"].is_array())
            return errorEnvelope(id, "INVALID_CONFIGURATION",
                "Payload must contain the physical selection, sample rate, buffer size and routes", "validate");
        for (auto field = payload.begin(); field != payload.end(); ++field) {
            if (field.key() != "physicalDriverId" && field.key() != "sampleRate" &&
                field.key() != "bufferFrames" && field.key() != "routes" &&
                field.key() != "expectedConfigurationRevision" && field.key() != "clockSource" && field.key() != "wasapiBridges" &&
                field.key() != "defaultClientChannels")
                return errorEnvelope(id, "INVALID_CONFIGURATION", "Unexpected configuration field", "validate");
        }
        std::optional<std::uint64_t> expectedConfigurationRevision;
        if (payload.contains("expectedConfigurationRevision")) {
            if (!payload["expectedConfigurationRevision"].is_number_unsigned())
                return errorEnvelope(id, "INVALID_CONFIGURATION",
                    "expectedConfigurationRevision must be a nonnegative integer", "validate");
            expectedConfigurationRevision = payload["expectedConfigurationRevision"].get<std::uint64_t>();
        }
        AudioControllerConfiguration configuration;
        if (payload.contains("wasapiBridges") && !parseWasapiConfigurations(payload["wasapiBridges"], configuration.wasapiBridges))
            return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid WASAPI bridge configuration", "validate");
        if (payload.contains("defaultClientChannels")) {
            const auto& channels = payload["defaultClientChannels"];
            const auto valid = [](const Json& value) {
                return value.is_number_integer() && value.get<std::int64_t>() >= DefaultClientChannels::kMinimum &&
                    value.get<std::int64_t>() <= DefaultClientChannels::kMaximum;
            };
            if (!channels.is_object() || channels.size() != 2 || !channels.contains("inputs") ||
                !channels.contains("outputs") || !valid(channels["inputs"]) || !valid(channels["outputs"]))
                return errorEnvelope(id, "INVALID_CONFIGURATION",
                    "defaultClientChannels must hold inputs and outputs between 1 and 256", "validate");
            configuration.defaultClientChannels = {channels["inputs"].get<std::uint32_t>(),
                channels["outputs"].get<std::uint32_t>()};
        }
        if (payload.contains("clockSource")) {
            const auto& source = payload["clockSource"];
            if (!source.is_object() || source.size() != 1 || !source.contains("kind") ||
                !source["kind"].is_string() || !ParseClockSource(source["kind"].get<std::string>(), configuration.clockSource))
                return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid clockSource kind", "validate");
        }
        if (payload["physicalDriverId"].is_string())
            configuration.physicalDriverId = payload["physicalDriverId"].get<std::string>();
        if (!payload["sampleRate"].is_null()) {
            const auto rate = payload["sampleRate"].get<std::int64_t>();
            if (rate <= 0 || rate > 768000)
                return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid physical sample rate", "validate");
            configuration.sampleRate = static_cast<std::uint32_t>(rate);
        }
        if (!payload["bufferFrames"].is_null()) {
            const auto frames = payload["bufferFrames"].get<std::int64_t>();
            if (frames <= 0 || frames > 65536)
                return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid physical buffer size", "validate");
            configuration.bufferFrames = static_cast<std::uint32_t>(frames);
        }

        configuration.routes.reserve(payload["routes"].size());
        for (const auto& item : payload["routes"]) {
            if (!item.is_object() || item.size() != 5 || !item.contains("id") || !item["id"].is_string() ||
                !item.contains("sourceEndpointId") || !item["sourceEndpointId"].is_string() ||
                !item.contains("destinationEndpointId") || !item["destinationEndpointId"].is_string() ||
                !item.contains("gainDb") || !item["gainDb"].is_number() ||
                !item.contains("mute") || !item["mute"].is_boolean())
                return errorEnvelope(id, "INVALID_CONFIGURATION", "Invalid route entry", "validate");
            configuration.routes.push_back({item["id"].get<std::string>(),
                item["sourceEndpointId"].get<std::string>(),
                item["destinationEndpointId"].get<std::string>(),
                item["gainDb"].get<double>(), item["mute"].get<bool>()});
        }

        const auto attachedClients = clients.GetClientSnapshots();
        if (const auto duplicate = GraphHealth::FirstDuplicateCanonical(configuration.routes, attachedClients); duplicate >= 0)
            return errorEnvelope(id, "DUPLICATE_CONNECTION",
                "Connection " + configuration.routes[duplicate].id + " has the same source and destination as an earlier connection",
                "validate");

        if (const auto error = routeEndpointsError(id, configuration.routes,
                payload.contains("wasapiBridges") ? configuration.wasapiBridges : controller.Snapshot().configuredWasapiBridges,
                attachedClients))
            return *error;

        { std::lock_guard<std::mutex> lock(correlationMutex); correlationSelection.reset(); }
        controller.StopCorrelation();
        const auto applied = controller.ApplyConfiguration(configuration, expectedConfigurationRevision,
            !payload.contains("clockSource"), !payload.contains("wasapiBridges"),
            true, !payload.contains("defaultClientChannels"), originOf(websocketId));
        if (!applied.success) {
            diagnostics.Write(applied.conflict ? EngineDiagnostics::Level::Info :
                EngineDiagnostics::Level::Error, "audio", applied.error);
            return errorEnvelope(id, applied.conflict ? "CONFIGURATION_CONFLICT" :
                "AUDIO_CONFIGURATION_FAILED", applied.error, "apply");
        }
        controller.StopTestSignal();
        testSignalActive.store(false, std::memory_order_release);
        diagnostics.Write(EngineDiagnostics::Level::Info, "audio", "Audio configuration applied with " + std::to_string(configuration.routes.size()) + " routes");
        const auto confirmed = controller.Snapshot();
        if (confirmed.physicalDriverId && confirmed.sampleRate && confirmed.bufferFrames)
            diagnostics.Write(EngineDiagnostics::Level::Info, "audio",
                "Physical driver " + *confirmed.physicalDriverId + " configured at " +
                std::to_string(*confirmed.sampleRate) + " Hz, " +
                std::to_string(*confirmed.bufferFrames) + " frames");
        return Json{{"id", id}, {"success", true}, {"result", {{"accepted", true}}}};
    }

    void configureProfileRoutes() {
        const auto send = [](httplib::Response& response, int status, const Json& body) {
            response.status = status;
            response.set_content(body.dump(), "application/json; charset=utf-8");
        };
        server.Get("/api/v1/profiles", [this, send](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            const auto catalogue = controller.ListProfiles(request.get_param_value("query"));
            if (!catalogue.success) return send(response, 500, profileErrorJson("PROFILE_STORE_FAILED", catalogue.error));
            Json profiles = Json::array();
            for (const auto& profile : catalogue.profiles) profiles.push_back(ProfileGraphs::ToJson(profile));
            send(response, 200, Json{{"profiles", std::move(profiles)}});
        });
        server.Put("/api/v1/profiles/:id", [this, send](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            ProfileGraph profile;
            std::string error;
            try {
                const auto body = Json::parse(request.body);
                if (!ProfileGraphs::FromJson(body, profile, error) || !ProfileGraphs::Validate(profile, error))
                    return send(response, 400, profileErrorJson("INVALID_PROFILE", error));
            } catch (const Json::exception&) {
                return send(response, 400, profileErrorJson("INVALID_PROFILE", "Request body is not valid JSON"));
            }
            if (profile.id != request.path_params.at("id"))
                return send(response, 400, profileErrorJson("INVALID_PROFILE", "The profile id must equal the id in the path"));
            const auto saved = controller.PutProfile(profile);
            if (!saved.success) return send(response, 500, profileErrorJson("PROFILE_STORE_FAILED", saved.error));
            diagnostics.Write(EngineDiagnostics::Level::Info, "profiles", "Profile " + profile.id + " saved");
            send(response, 200, ProfileGraphs::ToJson(profile));
        });
        server.Delete("/api/v1/profiles/:id", [this, send](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            const auto& id = request.path_params.at("id");
            const auto removed = controller.DeleteProfile(id);
            if (!removed.success) return send(response, 500, profileErrorJson("PROFILE_STORE_FAILED", removed.error));
            if (!removed.found) return send(response, 404, profileErrorJson("PROFILE_NOT_FOUND", "No profile has the id " + id));
            diagnostics.Write(EngineDiagnostics::Level::Info, "profiles", "Profile " + id + " deleted");
            response.status = 204;
        });
        server.Post("/api/v1/profiles/:id/apply", [this, send](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            ProfileApplyRequest apply;
            apply.profileId = request.path_params.at("id");
            apply.origin = {"http", std::nullopt, std::nullopt, std::nullopt};
            const auto invalid = [&](const std::string& message) {
                send(response, 400, profileErrorJson("INVALID_PROFILE_APPLICATION", message));
            };
            try {
                const auto body = Json::parse(request.body);
                if (!body.is_object() || !body.contains("bindings") || !body["bindings"].is_array() ||
                    body["bindings"].size() > ProfileGraphs::kMaximumNodes ||
                    body.size() != 1u + body.contains("expectedConfigurationRevision") + body.contains("acceptProposalId") + body.contains("rememberChannels"))
                    return invalid("Expected bindings, and optionally expectedConfigurationRevision, acceptProposalId and rememberChannels");
                if (body.contains("rememberChannels")) {
                    if (!body["rememberChannels"].is_boolean()) return invalid("rememberChannels must be boolean");
                    apply.rememberChannels = body["rememberChannels"].get<bool>();
                }
                if (body.contains("expectedConfigurationRevision")) {
                    if (!body["expectedConfigurationRevision"].is_number_unsigned())
                        return invalid("expectedConfigurationRevision must be a non-negative integer");
                    apply.expectedConfigurationRevision = body["expectedConfigurationRevision"].get<std::uint64_t>();
                }
                if (body.contains("acceptProposalId")) {
                    if (!body["acceptProposalId"].is_string() || body["acceptProposalId"].get_ref<const std::string&>().empty())
                        return invalid("acceptProposalId must be a non-empty string");
                    apply.acceptProposalId = body["acceptProposalId"].get<std::string>();
                }
                for (const auto& item : body["bindings"]) {
                    ProfileBinding binding;
                    const bool process = item.is_object() && item.size() == 3 && item.contains("nodeId") &&
                        item.contains("pid") && item.contains("processStart");
                    const bool driver = item.is_object() && item.size() == 2 && item.contains("nodeId") &&
                        item.contains("physicalDriverId");
                    if ((!process && !driver) || !item["nodeId"].is_string())
                        return invalid("Each binding is { nodeId, pid, processStart } or { nodeId, physicalDriverId }");
                    binding.nodeId = item["nodeId"].get<std::string>();
                    if (process) {
                        std::uint64_t start = 0;
                        if (!item["pid"].is_number_unsigned() || item["pid"].get<std::uint64_t>() > UINT32_MAX ||
                            !item["processStart"].is_string() || !parseUnsigned(item["processStart"].get<std::string>(), start))
                            return invalid("pid is an integer and processStart a decimal string");
                        binding.process = ClientIdentity{item["pid"].get<std::uint32_t>(), start};
                    } else {
                        if (!item["physicalDriverId"].is_string() || item["physicalDriverId"].get_ref<const std::string&>().empty())
                            return invalid("physicalDriverId must be a non-empty string");
                        binding.physicalDriverId = item["physicalDriverId"].get<std::string>();
                    }
                    apply.bindings.push_back(std::move(binding));
                }
            } catch (const Json::exception&) {
                return invalid("Request body is not valid JSON");
            }
            const auto bridges = controller.Snapshot().configuredWasapiBridges;
            const ProfileRouteCheck check = [this, bridges](const AudioRoute& route,
                    const std::vector<VasioClientSnapshot>& attached, bool assumed) -> std::optional<std::string> {
                const auto error = routeEndpointsError({}, {route}, bridges, attached, assumed);
                if (!error) return std::nullopt;
                return (*error)["error"]["message"].get<std::string>();
            };
            const auto result = controller.ApplyProfile(apply, check);
            using Code = ProfileApplyResult::Code;
            Json nodes = Json::array();
            for (const auto& mismatch : result.mismatches)
                nodes.push_back({{"nodeId", mismatch.nodeId}, {"kind", mismatch.kind}, {"message", mismatch.message}});
            switch (result.code) {
            case Code::Applied:
            case Code::WaitingForClientReset:
                diagnostics.Write(EngineDiagnostics::Level::Info, "profiles", "Profile " + apply.profileId +
                    (result.code == Code::Applied ? " applied" : " applied, waiting for the client reset"));
                return send(response, 200, Json{{"waitingForClientReset", result.code == Code::WaitingForClientReset},
                    {"connectionCount", result.connections}});
            case Code::NotFound: return send(response, 404, profileErrorJson("PROFILE_NOT_FOUND", result.error));
            case Code::Conflict: return send(response, 409, profileErrorJson("CONFIGURATION_CONFLICT", result.error));
            case Code::ProposalStale: return send(response, 409, profileErrorJson("PROPOSAL_STALE", result.error));
            case Code::Mismatch:
            case Code::ProcessMismatch: {
                auto body = profileErrorJson(result.code == Code::Mismatch ? "PROFILE_MISMATCH" : "PROFILE_PROCESS_MISMATCH", result.error);
                body["nodes"] = std::move(nodes);
                return send(response, 409, body);
            }
            case Code::AdaptationRequired: {
                Json adaptations = Json::array();
                for (const auto& node : result.adaptations)
                    adaptations.push_back({{"nodeId", node.nodeId},
                        {"inputChannels", {{"process", node.processInputs}, {"imposed", node.imposedInputs}}},
                        {"outputChannels", {{"process", node.processOutputs}, {"imposed", node.imposedOutputs}}}});
                auto body = profileErrorJson("PROFILE_ADAPTATION_REQUIRED", result.error);
                body["proposalId"] = result.proposalId;
                body["nodes"] = std::move(adaptations);
                return send(response, 409, body);
            }
            case Code::Failed: break;
            }
            diagnostics.Write(EngineDiagnostics::Level::Error, "profiles", result.error);
            send(response, 500, profileErrorJson("AUDIO_CONFIGURATION_FAILED", result.error));
        });
    }

#ifdef TIMOX_STANDALONE_LINK
    std::mutex linkMutex;
    LinkControl localLink;
    std::unique_ptr<LinkAudioHost> linkAudio;

    int linkRequest(const std::string& body, std::string& reply) {
#ifdef TIMOX_MIDI_COMPANION
        if (module && module->HasLiveChild()) {
            if (std::string(module->State()) != "running") return 503;
            return module->Request(Json{{"path", "/api/v1/link"}, {"params", Json::array()}, {"body", body}}.dump(), reply);
        }
#elif defined(TIMOX_ENGINE_MIDI)
        if (midi) {
            const int status = midi->LinkRequest(body, reply);
            if (status == 200 && !body.empty()) notifyMidiMap();
            return status;
        }
#endif
#ifdef TIMOX_ISOLATED_API_TESTS
        return localLink.request(body, reply, {}, false, "", false);
#else
        return localLink.request(body, reply);
#endif
    }

    void configureLinkRoutes() {
        auto handle = [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            std::lock_guard<std::mutex> guard(linkMutex);
            std::string reply;
            const auto body = request.method == "GET" ? std::string{} :
                (request.body.empty() ? std::string("null") : request.body);
            response.status = linkRequest(body, reply);
            if (reply.empty()) reply = R"({"code":"LINK_UNAVAILABLE","message":"Link session unavailable during module transition"})";
            response.set_content(std::move(reply), "application/json");
        };
        server.Get("/api/v1/link", handle);
        server.Put("/api/v1/link", handle);
        auto audio=[this](const httplib::Request& request,httplib::Response& response){
            setCors(request,response);
            const auto fail=[&response](int status,const char* code,const char* message){
                response.status=status;response.set_content(Json{{"code",code},{"message",message}}.dump(),"application/json");
            };
            try {
                const auto command=request.method=="GET"?Json{{"op","status"}}:Json::parse(request.body);
                response.set_content(linkAudio->Request(command).dump(),"application/json");
            } catch(const Json::exception& e){fail(400,"INVALID_REQUEST",e.what());}
            catch(const std::invalid_argument& e){fail(400,"INVALID_REQUEST",e.what());}
            catch(const std::logic_error& e){fail(409,"LINK_AUDIO_CONFLICT",e.what());}
            catch(const std::exception& e){
                diagnostics.Write(EngineDiagnostics::Level::Error,"link-audio",e.what());
                fail(503,"LINK_AUDIO_UNAVAILABLE",e.what());
            }
        };
        server.Get("/api/v1/link/audio",audio);
        server.Put("/api/v1/link/audio",audio);
    }
#endif

#if defined(TIMOX_MIDI_COMPANION)
    void configureMidiRoutes() {
        auto forward = [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            Json params = Json::array();
            for (const auto& param : request.params) params.push_back(Json::array({param.first, param.second}));
            const Json command{{"path", request.path}, {"params", std::move(params)}, {"body", request.body}};
            std::string body;
            response.status = module ? module->Request(command.dump(), body) : 503;
            if (body.empty()) {
                const auto detail = module ? module->Detail() : std::string{};
                if (detail.find("unanswered") != std::string::npos)
                    diagnostics.Write(EngineDiagnostics::Level::Error, "midi", request.path + " · " + detail);
                body = Json{{"code", "MIDI_UNAVAILABLE"},
                    {"message", detail.empty() ? "MIDI module unavailable" : detail}}.dump();
            }
            response.set_content(std::move(body), "application/json; charset=utf-8");
        };
        server.Get("/api/v1/midi", forward);
        auto lifecycle = [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            const bool restart = request.path == "/api/v1/midi/module/restart";
            const auto action = restart ? "restart" : "stop";
            const auto body = Json::parse(request.body, nullptr, false);
            if (!body.is_object() || body.size() != 1 || !body.contains(action) || body[action] != true) {
                response.status = 400;
                response.set_content(R"({"code":"INVALID_REQUEST","message":"Explicit MIDI action required"})", "application/json");
                return;
            }
            std::string error = "MIDI module unavailable";
            std::string recovery;
            std::lock_guard<std::mutex> guard(linkMutex);
            LinkResume resume;
            std::string current;
            if (linkRequest({}, current) == 200) {
                const auto snapshot = Json::parse(current);
                if (snapshot.at("standalone") == true)
                    resume = {snapshot.at("bpm").get<double>(), snapshot.at("playing").get<bool>()};
            }
            // Release the engine participant before the new child can join.
            const bool movingToChild = restart && localLink.standalone && resume.bpm;
            if (movingToChild) localLink.standalone.reset();
            const bool ok = module && module->Restart(error, recovery, restart, resume);
            if (resume.bpm && !localLink.standalone && module && !module->HasLiveChild()) {
                try { localLink.resume(resume.bpm, resume.playing); }
                catch (const std::exception& e) {
                    response.status = 503;
                    response.set_content(Json{{"code", "LINK_UNAVAILABLE"}, {"message", e.what()}}.dump(), "application/json");
                    return;
                }
            }
            if (!recovery.empty()) diagnostics.Write(EngineDiagnostics::Level::Warning, "midi", recovery);
            diagnostics.Write(ok ? EngineDiagnostics::Level::Info : EngineDiagnostics::Level::Error,
                "midi", ok ? std::string("Manual MIDI ") + action + " requested" : error);
            response.status = ok ? (restart ? 202 : 200) : 503;
            response.set_content(ok ? (restart ? R"({"status":"starting"})" : R"({"status":"stopped"})") :
                Json{{"code", restart ? "MIDI_RESTART_FAILED" : "MIDI_STOP_FAILED"}, {"message", error}}.dump(), "application/json");
        };
        server.Put("/api/v1/midi/module/restart", lifecycle);
        server.Put("/api/v1/midi/module/stop", lifecycle);
        for (const auto* path : {"/api/v1/midi/configuration", "/api/v1/midi/clock", "/api/v1/midi/clock/learn"})
            server.Put(path, forward);
    }
#elif defined(TIMOX_ENGINE_MIDI)
#include "midi_control_api.inl"
    StreamCursor midiCursor;
#endif

    void configureRoutes() {
        if (configured) return;
        configured = true;
        server.set_payload_max_length(1024 * 1024);
        server.Get("/api/v1/pwar", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            PwarSettings settings; std::string error;
            if (!pwarConfiguration.Load(settings, error)) {
                response.status = 500;
                response.set_content(Json{{"code", "PWAR_CONFIGURATION_FAILED"}, {"message", error}}.dump(), "application/json; charset=utf-8");
                return;
            }
            response.set_content(Json{{"address", settings.address}, {"port", settings.port}, {"exists", settings.exists}}.dump(), "application/json; charset=utf-8");
        });
        server.Put("/api/v1/pwar", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            try {
                const auto body = Json::parse(request.body);
                if (!body.is_object() || body.size() != 2 || !body.contains("address") || !body["address"].is_string() ||
                    !body.contains("port") || !body["port"].is_number_integer()) throw std::invalid_argument("Invalid PWAR settings");
                const auto port = body["port"].get<std::int64_t>();
                if (port < 1 || port > 65535) throw std::invalid_argument("Invalid PWAR port");
                const PwarSettings settings{body["address"].get<std::string>(), static_cast<int>(port), true};
                if (!PwarConfigurationStore::Valid(settings)) throw std::invalid_argument("Invalid PWAR address");
                std::string error;
                if (!pwarConfiguration.Save(settings, error)) {
                    response.status = 500;
                    response.set_content(Json{{"code", "PWAR_CONFIGURATION_FAILED"}, {"message", error}}.dump(), "application/json; charset=utf-8");
                    return;
                }
                response.set_content(Json{{"address", settings.address}, {"port", settings.port}, {"exists", true}, {"reopenRequired", true}}.dump(), "application/json; charset=utf-8");
            } catch (const std::exception&) {
                response.status = 400;
                response.set_content(Json{{"code", "INVALID_PWAR_CONFIGURATION"}, {"message", "Expected an IPv4 address and an integer port from 1 to 65535"}}.dump(), "application/json; charset=utf-8");
            }
        });
        server.Get("/api/v1/virtual-sound-card", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_content(virtualSoundCard.Snapshot().dump(), "application/json; charset=utf-8");
        });
        server.Put("/api/v1/virtual-sound-card", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            bool enabled = false;
            try {
                const auto body = Json::parse(request.body);
                if (!body.is_object() || body.size() != 1 || !body.contains("enabled") || !body["enabled"].is_boolean())
                    throw std::invalid_argument("Invalid virtual sound card settings");
                enabled = body["enabled"].get<bool>();
            } catch (const std::exception&) {
                response.status = 400;
                response.set_content(Json{{"code", "INVALID_VIRTUAL_SOUND_CARD"}, {"message", "Expected {\"enabled\": true|false}"}}.dump(), "application/json; charset=utf-8");
                return;
            }
            std::string error; bool saved = false;
            std::unique_lock<std::mutex> cardLock(virtualSoundCardMutex);
            const bool attached = virtualSoundCard.SetEnabled(enabled, error, &saved);
            const std::string graphError = saved ? syncVirtualSoundCardNode(enabled) : std::string{};
            if (attached && !graphError.empty()) {
                // Carte attachée mais audio non relié au graphe : ne pas annoncer une activation réussie.
                response.status = 409;
                auto snapshot = virtualSoundCard.Snapshot();
                snapshot["error"] = graphError;
                response.set_content(snapshot.dump(), "application/json; charset=utf-8");
                return;
            }
            if (!attached) {
                if (!saved) {
                    response.status = 500;
                    response.set_content(Json{{"code", "VIRTUAL_SOUND_CARD_SETTING_FAILED"}, {"message", error}}.dump(), "application/json; charset=utf-8");
                    return;
                }
                response.status = 409;
            }
            response.set_content(virtualSoundCard.Snapshot().dump(), "application/json; charset=utf-8");
        });
        server.Get("/api/v1/pwar/client", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            // A read asks the running client for fresh counters; a stopped client keeps its last snapshot.
            std::string ignored;
            if (pwarClient.Snapshot().value("available", false)) pwarClient.RequestStatus(ignored);
            response.set_content(Json{{"client", pwarClient.Snapshot()}}.dump(), "application/json; charset=utf-8");
        });
        const auto recoveryResponse = [](httplib::Response& response, int status, const Json& value) {
            response.status = status;
            response.set_content(value.dump(), "application/json; charset=utf-8");
        };
        server.Get("/api/v1/connection-recovery", [this, recoveryResponse](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            try {
                recoveryResponse(response, 200, connectionRecovery.Read());
            } catch (const std::exception&) {
                recoveryResponse(response, 500, Json{{"code", "RECOVERY_STORE_FAILED"},
                    {"message", "The engine could not read connection recovery data."}});
            }
        });
        server.Put("/api/v1/connection-recovery", [this, recoveryResponse](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            try {
                if (request.body.size() > 2 * 1024 * 1024) throw std::invalid_argument("Recovery update is too large");
                const auto update = Json::parse(request.body, nullptr, false);
                Json result;
                const bool saved = connectionRecovery.Update(update, result);
                if (saved) ++connectionRecoveryRevision;  // announced by connection.recovery.changed
                recoveryResponse(response, saved ? 200 : 409, result);
            } catch (const std::invalid_argument&) {
                recoveryResponse(response, 400, Json{{"code", "INVALID_RECOVERY_UPDATE"},
                    {"message", "Expected a connection transfer plan or a journal update."}});
            } catch (const std::exception&) {
                recoveryResponse(response, 500, Json{{"code", "RECOVERY_STORE_FAILED"},
                    {"message", "The engine could not save connection recovery data."}});
            }
        });
        server.Get("/api/v1/state", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_content(stateJson().dump(), "application/json; charset=utf-8");
        });
        server.Get("/api/v1/drivers", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_content(driversJson().dump(), "application/json; charset=utf-8");
        });
        server.Get("/api/v1/wasapi-devices", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            controller.EnumerateWasapiDevices();
            const auto state = controller.Snapshot();
            response.set_content(Json{{"wasapiDevices", wasapiDevicesJson(state)},
                {"wasapiInventoryError", state.wasapiInventoryError.empty() ? Json(nullptr) : Json(state.wasapiInventoryError)}}.dump(),
                "application/json; charset=utf-8");
        });
        server.Put("/api/v1/windows-audio-applications/original-output", [](const httplib::Request& request, httplib::Response& response) {
            if (!validOrigin(request.get_header_value("Origin"))) { response.status = 403; return; }
            setCors(request, response);
            Json reply;
            try {
                reply = wasapi_original_output::update(Json::parse(request.body, nullptr, false));
            } catch (const std::invalid_argument& error) {
                response.status = 400;
                reply = {{"code", "INVALID_ORIGINAL_OUTPUT"}, {"message", error.what()}};
            } catch (const std::exception& error) {
                response.status = 409;
                reply = {{"code", "ORIGINAL_OUTPUT_FAILED"}, {"message", error.what()}};
            }
            response.set_content(reply.dump(), "application/json; charset=utf-8");
        });
        server.Get("/api/v1/windows-audio-applications", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            const bool discoverGroups = request.get_param_value("scope") == "groups";
            const auto state = controller.EnumerateWasapiProcesses(discoverGroups);
            response.set_content(Json{{"windowsAudioApplications", windowsAudioApplicationsJson(state, discoverGroups)},
                {"windowsAudioApplicationInventoryError", state.wasapiProcessInventoryError.empty() ? Json(nullptr) : Json(state.wasapiProcessInventoryError)}}.dump(),
                "application/json; charset=utf-8");
        });
        server.Get("/api/v1/openapi.json", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_content(openApiDocument, "application/json; charset=utf-8");
        });
        server.Get("/api/v1/schemas/api-v1.json", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_content(schemaDocument, "application/json; charset=utf-8");
        });
        server.Get("/api/v1/diagnostics", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            std::size_t limit = 200;
            if (request.has_param("limit")) {
                try {
                    const auto raw = request.get_param_value("limit");
                    std::size_t consumed = 0;
                    const auto parsed = std::stoul(raw, &consumed);
                    if (consumed != raw.size() || parsed < 1 || parsed > 500) throw std::invalid_argument("limit");
                    limit = parsed;
                } catch (...) {
                    response.status = 400;
                    response.set_content(Json{{"code", "INVALID_LIMIT"}, {"message", "limit must be between 1 and 500"}}.dump(), "application/json; charset=utf-8");
                    return;
                }
            }
            Json entries = Json::array();
            for (const auto& entry : diagnostics.ReadRecent(limit))
                entries.push_back({{"timestamp", entry.timestamp}, {"level", entry.level},
                    {"component", entry.component}, {"message", entry.message}});
            response.set_content(Json{{"level", EngineDiagnostics::LevelName(diagnostics.GetLevel())},
                {"entries", std::move(entries)}}.dump(), "application/json; charset=utf-8");
        });
        server.Put("/api/v1/diagnostics", [this](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            try {
                const auto body = Json::parse(request.body);
                EngineDiagnostics::Level level{};
                if (!body.is_object() || body.size() != 1 || !body.contains("level") ||
                    !body["level"].is_string() || !EngineDiagnostics::ParseLevel(body["level"].get<std::string>(), level)) {
                    response.status = 400;
                    response.set_content(Json{{"code", "INVALID_DIAGNOSTIC_LEVEL"}, {"message", "level must be info or debug"}}.dump(), "application/json; charset=utf-8");
                    return;
                }
                if (level != EngineDiagnostics::Level::Info && level != EngineDiagnostics::Level::Debug) {
                    response.status = 400;
                    response.set_content(Json{{"code", "INVALID_DIAGNOSTIC_LEVEL"}, {"message", "level must be info or debug"}}.dump(), "application/json; charset=utf-8");
                    return;
                }
                std::string error;
                if (!diagnostics.SetLevel(level, error)) {
                    response.status = 500;
                    response.set_content(Json{{"code", "DIAGNOSTICS_STORE_FAILED"}, {"message", error}}.dump(), "application/json; charset=utf-8");
                    return;
                }
                diagnostics.Write(EngineDiagnostics::Level::Info, "diagnostics", "Log level changed to " + std::string(EngineDiagnostics::LevelName(level)));
                response.set_content(Json{{"level", EngineDiagnostics::LevelName(level)}}.dump(), "application/json; charset=utf-8");
            } catch (const Json::exception&) {
                response.status = 400;
                response.set_content(Json{{"code", "INVALID_DIAGNOSTIC_LEVEL"}, {"message", "Request body is not valid JSON"}}.dump(), "application/json; charset=utf-8");
            }
        });
        configureProfileRoutes();
#if defined(TIMOX_ENGINE_MIDI) || defined(TIMOX_MIDI_COMPANION)
        configureMidiRoutes();
#endif
        const auto optionsHandler = [](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_header("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
            response.set_header("Access-Control-Allow-Headers", "Content-Type");
            response.status = 204;
        };
        server.Options("/api/v1/state", optionsHandler);
        server.Options("/api/v1/drivers", optionsHandler);
        server.Options("/api/v1/openapi.json", optionsHandler);
        server.Options("/api/v1/schemas/api-v1.json", optionsHandler);
        server.Options("/api/v1/profiles", optionsHandler);
        const auto profileOptions = [](const httplib::Request& request, httplib::Response& response) {
            setCors(request, response);
            response.set_header("Access-Control-Allow-Methods", "PUT, DELETE, POST, OPTIONS");
            response.set_header("Access-Control-Allow-Headers", "Content-Type");
            response.status = 204;
        };
        server.Options("/api/v1/profiles/:id", profileOptions);
        server.Options("/api/v1/profiles/:id/apply", profileOptions);
        server.Options("/api/v1/windows-audio-applications/original-output", optionsHandler);
        server.Options("/api/v1/connection-recovery", optionsHandler);
        server.Options("/api/v1/pwar", optionsHandler);
        server.Options("/api/v1/virtual-sound-card", optionsHandler);
        server.Options("/api/v1/diagnostics", optionsHandler);
#ifdef TIMOX_STANDALONE_LINK
        configureLinkRoutes();
        server.Options("/api/v1/link", optionsHandler);
        server.Options("/api/v1/link/audio", optionsHandler);
#endif
#if defined(TIMOX_ENGINE_MIDI) || defined(TIMOX_MIDI_COMPANION)
        for (const auto* route : {"/api/v1/midi", "/api/v1/midi/configuration", "/api/v1/midi/clock", "/api/v1/midi/clock/learn", "/api/v1/midi/module/restart", "/api/v1/midi/module/stop"})
            server.Options(route, optionsHandler);
#endif
        server.set_pre_request_handler([](const httplib::Request& request, httplib::Response& response) {
            const auto origin = request.get_header_value("Origin");
            if (!validOrigin(origin)) {
                response.status = 403;
                return httplib::Server::HandlerResponse::Handled;
            }
            if (request.matched_route == "/api/v1/ws" && !offersSubprotocol(request)) {
                response.status = 400;
                response.set_content("Missing WebSocket subprotocol vasio.api.v1", "text/plain; charset=utf-8");
                return httplib::Server::HandlerResponse::Handled;
            }
            return httplib::Server::HandlerResponse::Unhandled;
        });
        server.WebSocket("/api/v1/ws",
            [this](const httplib::Request& upgrade, httplib::ws::WebSocket& websocket) {
                auto connection = std::make_shared<Connection>();
                connection->id = nextWebSocketId.fetch_add(1, std::memory_order_relaxed);
                connection->socket = &websocket;
                // ?events=a,b subscribes to those events only; ?events= to none; absent to all.
                if (upgrade.has_param("events")) {
                    std::set<std::string> names;
                    std::stringstream list(upgrade.get_param_value("events"));
                    for (std::string name; std::getline(list, name, ',');) if (!name.empty()) names.insert(name);
                    connection->events = std::move(names);
                }
                const auto websocketId = connection->id;
                // Commands are awaited without a timer; liveness is the WebSocket ping/pong.
                websocket.set_read_timeout(0, 0);
                {
                    // Initial snapshot, then registration under the same lock: the dispatcher
                    // sends every later change, none can fall in between.
                    std::lock_guard<std::mutex> lock(connectionsMutex);
                    const auto state = controller.Snapshot();
                    connection->revision = state.revision;
                    connection->sent["routes.changed"] = std::to_string(state.configurationRevision);
                    connection->sent["routes.contested"] = std::to_string(controller.ContestedSequence());
                    if (connection->Wants("engine.status")) connection->Send(statusEvent(state));
                    for (const auto& event : derivedEvents()) {
                        if (!connection->Wants(event.name)) continue;
                        connection->sent[event.name] = event.key;
                        connection->Send(Json{{"event", event.name}, {"payload", event.payload}});
                    }
                    connections.push_back(connection);
                }
                Trigger(); // The dispatcher starts the measurements this connection subscribes to.
                while (websocket.is_open()) {
                    std::string message;
                    const auto result = websocket.read(message);
                    if (result == httplib::ws::Timeout) continue;
                    if (result != httplib::ws::Text) break;
                    Json request;
                    Json reply;
                    try {
                        request = Json::parse(message);
#if defined(TIMOX_MIDI_COMPANION) || defined(TIMOX_ENGINE_MIDI)
                        if (request.is_object() && request.value("command", "") == "midi.stream") {
                            const bool map = request.value("map", false);
                            const bool trace = request.value("trace", false);
                            const bool input = trace && request.value("input1", false);
                            const unsigned mask = (map && connection->Wants("midi.snapshot") ? 1u : 0u) |
                                (trace && connection->Wants("midi.trace") ? (2u | (input ? 4u : 0u) | (request.value("tempo", false) ? 8u : 0u)) : 0u);
                            std::lock_guard<std::mutex> guard(connectionsMutex);
                            if (connection->midiStream != mask) {
                                const unsigned previous = connection->midiStream;
                                connection->midiStream = mask;
                                updateMidiSubscription();
                                if ((mask & 1u) && !(previous & 1u)) connection->mapSince = midiSubscription & ~15u;
                                if ((mask & 2u) && (!(previous & 2u) || ((mask & 4u) && !(previous & 4u))))
                                    connection->traceSince = midiSubscription & ~15u;
                            }
                            continue;
                        }
#endif
                        // State changes made by the command reach every connection through the dispatcher.
                        reply = applyCommand(request, websocketId);
                    }
                    catch (const Json::exception&) {
                        reply = errorEnvelope("", "INVALID_CONFIGURATION", "Malformed JSON command", "parse");
                    }
                    const auto command = request.is_object() ? request.value("command", std::string{}) : std::string{};
                    // Every configuration command leaves a line: success and apply failures are written by applyCommand,
                    // rejections before apply are written here.
                    if (command == "configuration.apply" && reply.is_object() && !reply.value("success", false) &&
                        reply["error"].value("operation", std::string{}) != "apply")
                        diagnostics.Write(EngineDiagnostics::Level::Error, "audio", "Audio configuration rejected: " +
                            reply["error"].value("message", std::string{}));
                    if (command == "client.routing.publish" && !request.contains("id")) {
                        if (!reply.value("success", false)) {
                            diagnostics.Write(EngineDiagnostics::Level::Warning, "clients",
                                "Routing publication rejected: " + reply.at("error").dump());
                            const auto& p = request.contains("payload") ? request.at("payload") : request;
                            if (p.is_object() && p.contains("clientId") && p["clientId"].is_string() &&
                                p["clientId"].get_ref<const std::string&>().size() <= 128 &&
                                (!p.contains("processStart") || (p["processStart"].is_string() &&
                                    p["processStart"].get_ref<const std::string&>().size() <= 32)) &&
                                p.contains("processId") && p["processId"].is_number_unsigned() &&
                                p.contains("revision") && p["revision"].is_number_unsigned()) {
                                std::lock_guard<std::mutex> lock(clientRoutingMutex);
                                clientRoutingErrors[websocketId] = Json{{"clientId", p["clientId"]},
                                    {"processId", p["processId"]}, {"processStart", p.value("processStart", std::string{})},
                                    {"revision", p["revision"]}, {"error", reply.at("error")}};
                                ++clientRoutingsRevision;
                            }
                        }
                    } else if (!websocket.send(reply.dump())) break;
                    if (reply.is_object() && reply.value("success", false)) {
                        if (command == "configuration.apply") {
                            if (connection->Wants("routes.changed")) {
                                const auto revision = std::to_string(controller.Snapshot().configurationRevision);
                                { std::lock_guard<std::mutex> lock(connectionsMutex); connection->sent["routes.changed"] = revision; }
                                connection->Send(Json{{"event", "routes.changed"}, {"payload", {{"routes", stateJson()["routes"]}}}});
                            }
                            if (connection->Wants("audio.correlation")) connection->Send(correlationEvent(std::nullopt));
                        } else if (command == "audio.correlation.start" || command == "audio.correlation.stop" || command == "engine.stop") {
                            std::optional<CorrelationSelection> selection;
                            { std::lock_guard<std::mutex> lock(correlationMutex); selection = correlationSelection; }
                            if (connection->Wants("audio.correlation")) connection->Send(correlationEvent(selection));
                        }
                    } else if (controller.Snapshot().state == "error" && connection->Wants("engine.error")) {
                        connection->Send(Json{{"event", "engine.error"},
                            {"payload", {{"code", "AUDIO_CONFIGURATION_FAILED"},
                                {"message", controller.Snapshot().lastError}, {"operation", "apply"}}}});
                    }
                    Trigger();
                }
                {
                    std::lock_guard<std::mutex> lock(connectionsMutex);
                    connections.erase(std::remove(connections.begin(), connections.end(), connection), connections.end());
#if defined(TIMOX_MIDI_COMPANION) || defined(TIMOX_ENGINE_MIDI)
                    if (connection->midiStream) updateMidiSubscription();
#endif
                }
                {
                    std::lock_guard<std::mutex> lock(clientRoutingMutex);
                    if (clientRoutingErrors.erase(websocketId)) ++clientRoutingsRevision;
                    for (auto it = clientRoutings.begin(); it != clientRoutings.end();) {
                        if (it->second.connectionId != websocketId) { ++it; continue; }
                        it = clientRoutings.erase(it);
                        ++clientRoutingsRevision;
                    }
                }
                Trigger();
            },
            [](const std::vector<std::string>& protocols) {
                return std::find(protocols.begin(), protocols.end(), kSubprotocol) == protocols.end()
                    ? std::string{} : std::string{kSubprotocol};
            });
    }

    bool Start(std::uint16_t requestedPort, std::uint16_t& actualPort, std::string& error) {
        if (running.load()) { actualPort = port; return true; }
        wchar_t modulePath[MAX_PATH]{};
        const DWORD moduleLength = GetModuleFileNameW(nullptr, modulePath, MAX_PATH);
        if (moduleLength == 0 || moduleLength >= MAX_PATH) {
            error = "Unable to locate local OpenAPI resources";
            return false;
        }
        const auto moduleDirectory = std::filesystem::path(modulePath).parent_path();
        const auto readResource = [&error](const std::filesystem::path& path, std::string& content) {
            std::ifstream file(path, std::ios::binary);
            if (!file) { error = "Required API document is missing: " + path.string(); return false; }
            content.assign(std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>());
            return !content.empty();
        };
        if (!readResource(moduleDirectory / L"openapi-v1.json", openApiDocument) ||
            !readResource(moduleDirectory / L"schemas" / L"api-v1.json", schemaDocument)) return false;
#ifdef TIMOX_STANDALONE_LINK
        linkAudio=std::make_unique<LinkAudioHost>(moduleDirectory/L"TimoxLinkClient.exe",TIMOX_LINK_CLIENT_SHA256);
#endif
        configureRoutes();
        // A REST command may change state the controller does not publish (test signal,
        // recording, correlation, client routings): let the dispatcher compare once.
        server.set_post_routing_handler([this](const httplib::Request& request, httplib::Response&) {
            if (request.method != "GET") Trigger();
        });
        StartDispatcher();
#if defined(TIMOX_ENGINE_VIRTUAL_SOUND_CARD)
        // Seul le moteur relit le réglage de l'utilisateur : les tests d'API n'attachent aucune carte réelle.
        virtualSoundCard.Start();
        // Carte activée (par l'installeur ou avant un redémarrage) : son nœud « Windows » doit être dans le graphe.
        {
            std::lock_guard<std::mutex> cardLock(virtualSoundCardMutex);
            if (virtualSoundCard.Snapshot().value("enabled", false)) syncVirtualSoundCardNode(true);
        }
#endif
        try { controller.EnumerateWasapiDevices(); }
        catch (const std::exception& exception) { error = exception.what(); return false; }
        const int selectedPort = requestedPort == 0
            ? server.bind_to_any_port("127.0.0.1")
            : (server.bind_to_port("127.0.0.1", requestedPort) ? requestedPort : -1);
        if (selectedPort < 0) {
            error = "cpp-httplib could not bind the local API port " + std::to_string(requestedPort);
            return false;
        }
        port = static_cast<std::uint16_t>(selectedPort);
        running.store(true);
        try {
            listenerThread = std::thread([this] {
                if (!server.listen_after_bind()) running.store(false);
            });
        } catch (...) {
            running.store(false);
            server.stop();
            error = "Unable to start the cpp-httplib listener thread";
            return false;
        }
        actualPort = port;
        return true;
    }

    void Stop() noexcept {
        virtualSoundCard.Stop(); // retire la carte et refuse toute nouvelle attache avant l'arrêt de l'API
        server.stop();
        if (listenerThread.joinable() && listenerThread.get_id() != std::this_thread::get_id())listenerThread.join();
#ifdef TIMOX_STANDALONE_LINK
        if(linkAudio)linkAudio->Shutdown();
#endif
        StopDispatcher();
        // Exit callbacks reach this object: unregister them before it is destroyed.
        { std::lock_guard<std::mutex> lock(clientRoutingMutex); clientRoutings.clear(); clientRoutingErrors.clear(); }
        if (!running.exchange(false) && !listenerThread.joinable()) return;
        server.stop();
        if (listenerThread.joinable() && listenerThread.get_id() != std::this_thread::get_id())
            listenerThread.join();
        port = 0;
    }
};

ControlApiServer::ControlApiServer(VasioClientManager& clients, AudioController& controller, EngineDiagnostics& diagnostics,
    std::function<void()> stopRequest)
    : impl_(std::make_unique<Impl>(clients, controller, diagnostics, std::move(stopRequest))) {}
ControlApiServer::~ControlApiServer() = default;

#if defined(TIMOX_MIDI_COMPANION)
void ControlApiServer::AttachMidiModule(MidiModuleHost* module) noexcept {
    impl_->module = module;
}
#elif defined(TIMOX_ENGINE_MIDI)
void ControlApiServer::AttachMidiPatchbay(MidiPatchbay* patchbay) noexcept {
    impl_->midi = patchbay;
}
#endif

bool ControlApiServer::Start(std::uint16_t requestedPort, std::uint16_t& boundPort, std::string& error) {
    return impl_->Start(requestedPort, boundPort, error);
}

void ControlApiServer::Stop() noexcept {
    if (impl_) impl_->Stop();
}
