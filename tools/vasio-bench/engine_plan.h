#pragma once

// Pure planning of the temporary loopback route used by vasio-bench. It reads
// the engine state and application profiles returned by the control API and
// produces the configuration to apply and the configuration to restore. No I/O.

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
    nlohmann::json originalProfiles = nlohmann::json::array();
    nlohmann::json temporaryProfiles = nlohmann::json::array();
    bool profilesChanged = false;
    nlohmann::json route;
};

inline bool equalsIgnoreCase(const std::string& left, const std::string& right) {
    return left.size() == right.size() && std::equal(left.begin(), left.end(), right.begin(),
        [](char a, char b) {
            return std::tolower(static_cast<unsigned char>(a)) ==
                std::tolower(static_cast<unsigned char>(b));
        });
}

inline std::string virtualEndpointId(const std::string& processName,
    const char* direction, std::uint32_t oneBasedChannel) {
    return "virtual:TimoxVasio:app:" + processName + ":" + direction + ":" +
        std::to_string(oneBasedChannel);
}

// `state` is GET /api/v1/state, `profilesDocument` is GET
// /api/v1/application-profiles, `channel` is one-based, `routeId` must be unique.
inline LoopbackRoutePlan planLoopbackRoute(const nlohmann::json& state,
    const nlohmann::json& profilesDocument, const std::string& processName,
    std::uint32_t channel, const std::string& routeId) {
    using Json = nlohmann::json;
    LoopbackRoutePlan plan{};
    if (channel < 1 || channel > 256) {
        plan.error = "le canal doit être compris entre 1 et 256";
        return plan;
    }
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
    for (const auto& driver : state.value("virtualDrivers", Json::array())) {
        for (const auto& client : driver.value("clients", Json::array())) {
            if (equalsIgnoreCase(client.value("processName", std::string()), processName)) {
                plan.error = processName + " est déjà connecté au pilote (pid " +
                    std::to_string(client.value("pid", 0)) + ")";
                return plan;
            }
        }
    }

    plan.route = {{"id", routeId},
        {"sourceEndpointId", virtualEndpointId(processName, "output", channel)},
        {"destinationEndpointId", virtualEndpointId(processName, "input", channel)},
        {"gainDb", 0.0}, {"mute", false}};
    const auto routes = state.value("configuredRoutes", Json::array());
    for (const auto& existing : routes) {
        if (existing.value("sourceEndpointId", std::string()) == plan.route["sourceEndpointId"] ||
            existing.value("destinationEndpointId", std::string()) == plan.route["destinationEndpointId"] ||
            existing.value("id", std::string()) == routeId) {
            plan.error = "le canal " + std::to_string(channel) + " de " + processName +
                " est déjà routé ; supprimez cette route ou choisissez un autre canal";
            return plan;
        }
    }

    // Only the fields accepted by configuration.apply are sent; omitting
    // clockSource and wasapiBridges preserves them inside the engine.
    plan.originalConfiguration = {{"physicalDriverId", engine.value("physicalDriverId", Json())},
        {"sampleRate", rate}, {"bufferFrames", frames}, {"routes", routes}};
    plan.temporaryConfiguration = plan.originalConfiguration;
    plan.temporaryConfiguration["routes"].push_back(plan.route);

    plan.originalProfiles = profilesDocument.value("profiles", Json::array());
    plan.temporaryProfiles = plan.originalProfiles;
    bool found = false;
    for (auto& profile : plan.temporaryProfiles) {
        if (!equalsIgnoreCase(profile.value("processName", std::string()), processName)) continue;
        if (found) {
            plan.error = "plusieurs profils d'application existent pour " + processName;
            return plan;
        }
        found = true;
        const auto inputs = profile.value("inputChannels", 0u);
        const auto outputs = profile.value("outputChannels", 0u);
        if (inputs < channel || outputs < channel) {
            profile["inputChannels"] = (std::max)(inputs, channel);
            profile["outputChannels"] = (std::max)(outputs, channel);
            plan.profilesChanged = true;
        }
    }
    if (!found) {
        plan.temporaryProfiles.push_back({{"processName", processName},
            {"inputChannels", channel}, {"outputChannels", channel}});
        plan.profilesChanged = true;
    }
    plan.ok = true;
    return plan;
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
