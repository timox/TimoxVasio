#pragma once

#include "persistent_routes.h"

#include <cmath>
#include <cstdint>
#include <set>
#include <string>
#include <utility>
#include <vector>

// Cables a client declares in client.routing.publish. They become ordinary connections: no owner is
// recorded, and publishing again without a cable never removes it.
namespace DeclaredCables {

constexpr std::size_t kMaximum = 64;

struct Cable {
    std::string sourceEndpointId;
    std::string destinationEndpointId;
    double gainDb = 0.0;
    bool mute = false;
};

// The gain bounds of every connection (RoutingGraph::Create).
inline bool ValidGainDb(double gainDb) { return std::isfinite(gainDb) && gainDb >= -120.0 && gainDb <= 24.0; }

// A publication is stale when the same connection already published this revision or a later one.
// Decided before any cable is added: a refused publication adds nothing.
inline bool RevisionIsStale(bool sameConnection, std::uint64_t storedRevision, std::uint64_t revision) {
    return sameConnection && storedRevision >= revision;
}

using Pair = std::pair<std::string, std::string>;

// Stored form of a connection's ends, so a runtime <pid> ID and the stored <pid>@<processStart> ID
// of one port are one cable. Without a live process for a bare pid the raw IDs are compared.
inline Pair Canonical(const std::string& source, const std::string& destination,
        const std::vector<VasioClientSnapshot>& clients) {
    std::string error;
    const auto durable = PersistentRoutes::ToDurable({{"", source, destination, 0.0, false}}, clients, error);
    if (!error.empty() || durable.size() != 1) return {source, destination};
    return {durable[0].sourceEndpointId, durable[0].destinationEndpointId};
}

// The cables absent from existing (compared canonically), without repeats, as new connections with
// generated IDs "route-<milliseconds>-<index>", the form the interface generates.
inline std::vector<AudioRoute> NewRoutes(const std::vector<AudioRoute>& existing, const std::vector<Cable>& cables,
        const std::vector<VasioClientSnapshot>& clients, std::uint64_t milliseconds) {
    std::set<Pair> present;
    std::set<std::string> ids;
    for (const auto& route : existing) {
        present.insert(Canonical(route.sourceEndpointId, route.destinationEndpointId, clients));
        ids.insert(route.id);
    }
    std::vector<AudioRoute> added;
    for (const auto& cable : cables) {
        if (!present.insert(Canonical(cable.sourceEndpointId, cable.destinationEndpointId, clients)).second) continue;
        auto index = existing.size() + added.size();
        std::string id;
        do id = "route-" + std::to_string(milliseconds) + "-" + std::to_string(index++); while (ids.count(id));
        ids.insert(id);
        added.push_back({std::move(id), cable.sourceEndpointId, cable.destinationEndpointId, cable.gainDb, cable.mute});
    }
    return added;
}

}
