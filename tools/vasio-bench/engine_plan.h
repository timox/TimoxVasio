#pragma once

// Pure planning of the temporary loopback route used by vasio-bench. It reads
// the engine state returned by the control API and produces the configuration
// to apply and the configuration to restore. No I/O.

#include "nlohmann/json.hpp"

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <string>
#include <vector>

struct LoopbackRoutePlan {
    bool ok = false;
    std::string error;
    nlohmann::json originalConfiguration;
    nlohmann::json temporaryConfiguration;
    nlohmann::json route;
};

// Before ASIO is opened. `state` is GET /api/v1/state. The configuration to restore afterwards; the
// temporary one starts equal and receives the route once ASIO is open (addLoopbackRoute).
inline LoopbackRoutePlan planLoopbackConfiguration(const nlohmann::json& state) {
    using Json = nlohmann::json;
    LoopbackRoutePlan plan{};
    if (!state.is_object() || !state.contains("engine") || !state["engine"].is_object()) {
        plan.error = "réponse /api/v1/state inattendue";
        return plan;
    }
    const auto& engine = state["engine"];
    const auto rate = engine.value("sampleRate", Json());
    const auto frames = engine.value("bufferFrames", Json());
    if (!rate.is_number_integer() || !frames.is_number_integer()) {
        plan.error = "le moteur n'a pas de fréquence ni de taille de buffer configurées : "
            "choisissez une horloge (pilote physique ou logicielle) dans Timox VASIO Control";
        return plan;
    }
    // Only the fields accepted by configuration.apply are sent; omitting
    // clockSource and wasapiBridges preserves them inside the engine.
    plan.originalConfiguration = {{"physicalDriverId", engine.value("physicalDriverId", Json())},
        {"sampleRate", rate}, {"bufferFrames", frames},
        {"routes", state.value("configuredRoutes", Json::array())}};
    plan.temporaryConfiguration = plan.originalConfiguration;
    plan.ok = true;
    return plan;
}

// After ASIO is opened. `state` is GET /api/v1/state read once this process is attached; the route
// goes from this process's output `channel` to its input `channel` (one-based), named by the pid the
// engine reports, on channels the process has open. No executable name, no profile.
inline bool addLoopbackRoute(LoopbackRoutePlan& plan, const nlohmann::json& state, std::uint32_t processId,
    std::uint32_t channel, const std::string& routeId) {
    using Json = nlohmann::json;
    const auto opened = [channel](const Json& channels) {
        return channels.is_array() && std::any_of(channels.begin(), channels.end(),
            [channel](const Json& value) { return value.is_number_integer() && value.get<std::int64_t>() == channel; });
    };
    bool attached = false;
    for (const auto& driver : state.value("virtualDrivers", Json::array()))
        for (const auto& client : driver.value("clients", Json::array()))
            if (client.value("pid", 0u) == processId)
                attached = opened(client.value("inputChannels", Json())) && opened(client.value("outputChannels", Json()));
    if (!attached) {
        plan.error = "le moteur ne voit pas encore le canal " + std::to_string(channel) +
            " ouvert par ce processus (pid " + std::to_string(processId) + ")";
        return false;
    }
    for (const auto& existing : plan.originalConfiguration.value("routes", Json::array()))
        if (existing.value("id", std::string()) == routeId) {
            plan.error = "une route porte déjà l'identifiant " + routeId;
            return false;
        }
    const auto prefix = "virtual:TimoxVasio:" + std::to_string(processId) + ":";
    plan.route = {{"id", routeId},
        {"sourceEndpointId", prefix + "output:" + std::to_string(channel)},
        {"destinationEndpointId", prefix + "input:" + std::to_string(channel)},
        {"gainDb", 0.0}, {"mute", false}};
    plan.temporaryConfiguration = plan.originalConfiguration;
    plan.temporaryConfiguration["routes"].push_back(plan.route);
    return true;
}

// Finds this process in the engine's performance window (or null).
inline nlohmann::json findPerformanceClient(const nlohmann::json& state, std::uint32_t processId) {
    const auto measurements = state.value("performanceMeasurements", nlohmann::json());
    if (!measurements.is_object() || !measurements.contains("window") ||
        !measurements["window"].is_object()) return nullptr;
    for (const auto& client : measurements["window"].value("clients", nlohmann::json::array()))
        if (client.value("processId", 0u) == processId) return client;
    return nullptr;
}

// Finds this process among the TimoxVasio clients (or null).
inline nlohmann::json findVirtualClient(const nlohmann::json& state, std::uint32_t processId) {
    for (const auto& driver : state.value("virtualDrivers", nlohmann::json::array()))
        for (const auto& client : driver.value("clients", nlohmann::json::array()))
            if (client.value("pid", 0u) == processId) return client;
    return nullptr;
}

// ---------------------------------------------------------------------------
// Description of the audio setup, recorded in every report so that runs made on
// different machines and interfaces can be compared.

inline nlohmann::json describeAudioSetup(const nlohmann::json& state, std::uint32_t processId) {
    using Json = nlohmann::json;
    const auto engine = state.value("engine", Json::object());
    const auto physicalId = engine.value("physicalDriverId", Json());
    Json physical = nullptr;
    for (const auto& driver : state.value("physicalDrivers", Json::array())) {
        if (!physicalId.is_string() || driver.value("id", std::string()) != physicalId.get<std::string>())
            continue;
        physical = {{"id", driver.value("id", Json())}, {"name", driver.value("name", Json())},
            {"inputChannels", driver.value("inputEndpoints", Json::array()).size()},
            {"outputChannels", driver.value("outputEndpoints", Json::array()).size()},
            {"sampleRates", driver.value("sampleRates", Json::array())},
            {"bufferSizes", driver.value("bufferSizes", Json())}};
    }
    std::size_t otherClients = 0;
    for (const auto& driver : state.value("virtualDrivers", Json::array()))
        for (const auto& client : driver.value("clients", Json::array()))
            if (client.value("pid", 0u) != processId) ++otherClients;
    const auto clock = engine.value("clockSource", Json());
    return {{"engineVersion", engine.value("version", Json())},
        {"engineRevision", engine.value("revision", Json())},
        {"engineState", engine.value("state", Json())},
        {"clockSource", clock.is_object() ? clock.value("kind", Json()) :
            (physicalId.is_string() ? Json("asio") : Json())},
        {"clockCapabilities", engine.value("clockCapabilities", Json())},
        {"physicalInterface", physical},
        {"sampleRate", engine.value("sampleRate", Json())},
        {"bufferFrames", engine.value("bufferFrames", Json())},
        {"otherAsioClients", otherClients},
        {"configuredRoutes", state.value("configuredRoutes", Json::array()).size()},
        {"wasapiBridges", state.value("configuredWasapiBridges", Json::array()).size()}};
}

// ---------------------------------------------------------------------------
// Formats of a sweep. A spec is empty (current value only), "auto" (values the
// active clock declares) or a comma-separated list of integers.

struct BenchFormat {
    std::uint32_t sampleRate = 0;
    std::uint32_t bufferFrames = 0;
};

struct FormatPlan {
    bool ok = false;
    std::string error;
    std::vector<BenchFormat> formats;
};

inline bool parseIntegerList(const std::string& text, std::vector<std::uint32_t>& values) {
    values.clear();
    std::size_t start = 0;
    while (start <= text.size()) {
        const auto comma = text.find(',', start);
        const auto item = text.substr(start, comma == std::string::npos ? std::string::npos : comma - start);
        if (item.empty() || item.size() > 7 ||
            !std::all_of(item.begin(), item.end(), [](char c) { return c >= '0' && c <= '9'; }))
            return false;
        const auto value = static_cast<std::uint32_t>(std::stoul(item));
        if (value == 0) return false;
        if (std::find(values.begin(), values.end(), value) == values.end()) values.push_back(value);
        if (comma == std::string::npos) break;
        start = comma + 1;
    }
    return !values.empty();
}

// Buffer sizes worth measuring among what the clock declares: its suggested
// sizes when published, otherwise the powers of two from 16 to 2048 it accepts.
inline std::vector<std::uint32_t> automaticBufferSizes(const nlohmann::json& capabilities) {
    std::vector<std::uint32_t> sizes;
    if (!capabilities.is_object()) return sizes;
    for (const auto& value : capabilities.value("suggestedFrames", nlohmann::json::array()))
        if (value.is_number_unsigned()) sizes.push_back(value.get<std::uint32_t>());
    if (!sizes.empty()) return sizes;
    const auto minimum = capabilities.value("minimumFrames", 0);
    const auto maximum = capabilities.value("maximumFrames", 0);
    const auto preferred = capabilities.value("preferredFrames", 0);
    const auto granularity = capabilities.value("granularity", 0);
    if (minimum <= 0 || maximum < minimum) return sizes;
    if (granularity == 0 || minimum == maximum) {
        sizes.push_back(static_cast<std::uint32_t>(preferred > 0 ? preferred : minimum));
        return sizes;
    }
    for (int size = 16; size <= 2048; size *= 2) {
        if (size < minimum || size > maximum) continue;
        if (granularity > 0 && (size - minimum) % granularity != 0) continue;
        sizes.push_back(static_cast<std::uint32_t>(size));
    }
    if (sizes.empty() && preferred > 0) sizes.push_back(static_cast<std::uint32_t>(preferred));
    return sizes;
}

inline FormatPlan planFormats(const nlohmann::json& state, const std::string& rateSpec,
    const std::string& bufferSpec) {
    using Json = nlohmann::json;
    FormatPlan plan{};
    const auto engine = state.value("engine", Json::object());
    const auto currentRate = engine.value("sampleRate", Json());
    const auto currentBuffer = engine.value("bufferFrames", Json());
    if (!currentRate.is_number_integer() || !currentBuffer.is_number_integer()) {
        plan.error = "le moteur n'a pas de format configuré";
        return plan;
    }
    const auto capabilities = engine.value("clockCapabilities", Json());
    std::vector<std::uint32_t> rates, buffers;
    if (rateSpec.empty()) {
        rates.push_back(currentRate.get<std::uint32_t>());
    } else if (rateSpec == "auto") {
        const auto declared = capabilities.is_object() ? capabilities.value("sampleRates", Json::array()) : Json::array();
        for (const std::uint32_t rate : {44100u, 48000u, 88200u, 96000u})
            for (const auto& value : declared)
                if (value.is_number() && static_cast<std::uint32_t>(value.get<double>()) == rate)
                    rates.push_back(rate);
        if (rates.empty()) {
            plan.error = "l'horloge active ne déclare aucune fréquence parmi 44100, 48000, 88200 et 96000 Hz";
            return plan;
        }
    } else if (!parseIntegerList(rateSpec, rates)) {
        plan.error = "--rates attend auto ou une liste comme 44100,48000";
        return plan;
    }
    if (bufferSpec.empty()) {
        buffers.push_back(currentBuffer.get<std::uint32_t>());
    } else if (bufferSpec == "auto") {
        buffers = automaticBufferSizes(capabilities.is_object() ? capabilities.value("bufferSizes", Json()) : Json());
        if (buffers.empty()) {
            plan.error = "l'horloge active ne publie pas ses tailles de buffer : donnez une liste à --buffers";
            return plan;
        }
    } else if (!parseIntegerList(bufferSpec, buffers)) {
        plan.error = "--buffers attend auto ou une liste comme 64,128,256";
        return plan;
    }
    for (const auto rate : rates)
        for (const auto buffer : buffers) plan.formats.push_back({rate, buffer});
    plan.ok = true;
    return plan;
}

inline nlohmann::json configurationWithFormat(nlohmann::json configuration, const BenchFormat& format) {
    configuration["sampleRate"] = format.sampleRate;
    configuration["bufferFrames"] = format.bufferFrames;
    return configuration;
}
