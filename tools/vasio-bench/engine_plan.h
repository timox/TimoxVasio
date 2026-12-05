#pragma once

// Pure planning of the temporary loopback route used by vasio-bench. It reads
// the engine state and application profiles returned by the control API and
// produces the configuration to apply and the configuration to restore. No I/O.

#include "nlohmann/json.hpp"

#include <algorithm>
#include <cctype>
#include <cstdint>
#include <string>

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
