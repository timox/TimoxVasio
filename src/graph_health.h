#pragma once

#include "persistent_routes.h"

#include <cstdint>
#include <functional>
#include <optional>
#include <map>
#include <set>
#include <string>
#include <vector>

// Pure assessment of the routing graph, reported by the API and never acted on:
// which connection points can take a connection, and which configured connections
// are dead, orphan, duplicate or unusable.
namespace GraphHealth {

enum class PointState { Available, Unavailable };
enum class RouteHealth { Active, Dead, Orphan, Duplicate, Unusable };

// What the engine knows now. `present` holds the non-virtual endpoint ids that exist now
// (physical device, bridges, native, test signal); virtual ports come from `clients`.
// A configured WASAPI bridge: `running` when its graph is allocated; `status` is its state text.
struct BridgeStatus { bool running = false; std::string status; };

struct Snapshot {
    std::vector<VasioClientSnapshot> clients;
    std::map<std::string, BridgeStatus> bridges; // configured bridges by id
    std::set<std::string> present;
    std::vector<AudioRoute> routes; // configured routes
};

struct ConnectionPoint {
    std::string endpointId;
    std::string direction;
    std::uint32_t channel = 0;
    PointState state = PointState::Available;
    std::optional<std::string> reason;
    std::vector<std::string> routeIds;
};

struct RouteHealthReport {
    std::string routeId;
    RouteHealth health = RouteHealth::Active;
    std::string reason;
};

// nodeId carries its kind so ids never collide: process:<pid>@<processStart> (process:<pid> when a
// route names a process without its start), physical:<driverId>, bridge:<bridgeId>.
struct NodeHealthReport {
    std::string nodeId;
    bool alive = false;
    std::string reason;
};

inline const char* PointStateName(PointState state) {
    return state == PointState::Available ? "available" : "unavailable";
}

inline const char* RouteHealthName(RouteHealth health) {
    switch (health) {
    case RouteHealth::Active: return "active";
    case RouteHealth::Dead: return "dead";
    case RouteHealth::Orphan: return "orphan";
    case RouteHealth::Duplicate: return "duplicate";
    case RouteHealth::Unusable: return "unusable";
    }
    return "orphan";
}

inline std::string NodeIdOf(const ClientIdentity& identity) {
    return "process:" + std::to_string(identity.pid) + "@" + std::to_string(identity.processStart);
}

namespace Detail {
using PersistentRoutes::Detail::parseVirtual;
using PersistentRoutes::Detail::VirtualPort;

inline bool isVirtual(const std::string& id) {
    return id.rfind(PersistentRoutes::Detail::kPrefix, 0) == 0;
}

inline bool belongsTo(const VirtualPort& port, const ClientIdentity& identity) {
    return port.pid == identity.pid && (!port.processStart || *port.processStart == identity.processStart);
}

inline std::string runtimeId(std::uint32_t pid, const std::string& direction, std::uint32_t channel) {
    return std::string(PersistentRoutes::Detail::kPrefix) + std::to_string(pid) + ":" + direction +
        ":" + std::to_string(channel);
}

// "<owner>:<input|output>:<channel>" split for non-virtual ids; owner is physical:<id> or wasapi:<id>.
struct Split { std::string owner, direction; std::uint32_t channel = 0; };
inline std::optional<Split> split(const std::string& id) {
    const auto last = id.rfind(':');
    if (last == std::string::npos || last == 0) return {};
    const auto middle = id.rfind(':', last - 1);
    if (middle == std::string::npos || middle == 0) return {};
    Split result{id.substr(0, middle), id.substr(middle + 1, last - middle - 1), 0};
    if ((result.direction != "input" && result.direction != "output") ||
        !PersistentRoutes::Detail::parseChannel(id.substr(last + 1), result.channel)) return {};
    return result;
}

// Bridge id of a wasapi: endpoint, or empty.
inline std::string bridgeOf(const std::string& id) {
    const auto parts = split(id);
    return parts && parts->owner.rfind("wasapi:", 0) == 0 ? parts->owner.substr(7) : std::string();
}

inline std::vector<std::string> routeIdsOn(const Snapshot& snapshot,
        const std::function<bool(const std::string&)>& matches) {
    std::vector<std::string> ids;
    for (const auto& route : snapshot.routes)
        if (matches(route.sourceEndpointId) || matches(route.destinationEndpointId)) ids.push_back(route.id);
    return ids;
}

inline const VasioClientSnapshot* attached(const Snapshot& snapshot, const ClientIdentity& identity) {
    return ResolveClient(snapshot.clients, 1, identity.pid, identity.processStart);
}
}

// Points of one process: every channel it has open now is available (connections accumulate,
// there is no occupied state); a channel that configured routes name but the process does not
// have open is unavailable, with the reason.
inline std::vector<ConnectionPoint> ConnectionPointsFor(const ClientIdentity& identity, const Snapshot& snapshot) {
    std::vector<ConnectionPoint> points;
    const auto client = Detail::attached(snapshot, identity);
    const auto routesOn = [&](const std::string& direction, std::uint32_t channel) {
        return Detail::routeIdsOn(snapshot, [&](const std::string& id) {
            const auto port = Detail::parseVirtual(id);
            return port && Detail::belongsTo(*port, identity) && port->direction == direction && port->channel == channel;
        });
    };
    std::set<std::pair<std::string, std::uint32_t>> seen;
    if (client)
        for (const auto* direction : {"input", "output"})
            for (std::uint32_t channel = 1; channel <= AudioClientMapping::kChannelCount; ++channel)
                if (PersistentRoutes::Detail::active(*client, direction, channel)) {
                    seen.emplace(direction, channel);
                    points.push_back({Detail::runtimeId(identity.pid, direction, channel), direction, channel,
                        PointState::Available, std::nullopt, routesOn(direction, channel)});
                }
    for (const auto& route : snapshot.routes)
        for (const auto& id : {route.sourceEndpointId, route.destinationEndpointId}) {
            const auto port = Detail::parseVirtual(id);
            if (!port || !Detail::belongsTo(*port, identity) || !seen.emplace(port->direction, port->channel).second) continue;
            const auto name = port->direction + " " + std::to_string(port->channel);
            points.push_back({Detail::runtimeId(identity.pid, port->direction, port->channel), port->direction,
                port->channel, PointState::Unavailable,
                client ? "Channel " + name + " is not open by process " + std::to_string(identity.pid)
                       : "Process " + std::to_string(identity.pid) + " is no longer attached",
                routesOn(port->direction, port->channel)});
        }
    return points;
}

// Points of physical drivers and bridges: available while present, unavailable when only a
// configured route names them.
inline std::vector<ConnectionPoint> ConnectionPointsForDevices(const Snapshot& snapshot) {
    std::vector<ConnectionPoint> points;
    std::set<std::string> seen;
    const auto add = [&](const std::string& id) {
        if (Detail::isVirtual(id) || !seen.insert(id).second) return;
        const auto parts = Detail::split(id);
        if (!parts || (parts->owner.rfind("physical:", 0) != 0 && parts->owner.rfind("wasapi:", 0) != 0)) return;
        const bool present = snapshot.present.count(id) != 0;
        points.push_back({id, parts->direction, parts->channel,
            present ? PointState::Available : PointState::Unavailable,
            present ? std::optional<std::string>{} : std::optional<std::string>{[&] {
                const auto bridge = snapshot.bridges.find(Detail::bridgeOf(id));
                return bridge != snapshot.bridges.end()
                    ? "Bridge " + bridge->first + " is " + bridge->second.status
                    : "Endpoint " + id + " is absent";
            }()},
            Detail::routeIdsOn(snapshot, [&](const std::string& other) { return other == id; })});
    };
    for (const auto& id : snapshot.present) add(id);
    for (const auto& route : snapshot.routes) { add(route.sourceEndpointId); add(route.destinationEndpointId); }
    return points;
}

// Index of the first route whose (source, destination) pair equals an earlier route's, or -1.
inline int FirstDuplicate(const std::vector<AudioRoute>& routes) {
    for (std::size_t later = 1; later < routes.size(); ++later)
        for (std::size_t earlier = 0; earlier < later; ++earlier)
            if (routes[earlier].sourceEndpointId == routes[later].sourceEndpointId &&
                routes[earlier].destinationEndpointId == routes[later].destinationEndpointId)
                return static_cast<int>(later);
    return -1;
}

// FirstDuplicate on the stored form of the routes, so a runtime <pid> ID and the stored
// <pid>@<processStart> ID of the same port are the same connection. Without a live process for a
// bare pid the raw IDs are compared.
inline int FirstDuplicateCanonical(const std::vector<AudioRoute>& routes,
        const std::vector<VasioClientSnapshot>& clients) {
    std::string error;
    const auto durable = PersistentRoutes::ToDurable(routes, clients, error);
    return FirstDuplicate(error.empty() ? durable : routes);
}

inline std::vector<RouteHealthReport> AssessRoutes(const std::vector<AudioRoute>& routes, const Snapshot& snapshot) {
    std::vector<RouteHealthReport> reports;
    reports.reserve(routes.size());
    for (std::size_t index = 0; index < routes.size(); ++index) {
        const auto& route = routes[index];
        RouteHealthReport report{route.id, RouteHealth::Active, "Both ends are available"};
        std::optional<std::string> first;
        for (std::size_t earlier = 0; earlier < index && !first; ++earlier)
            if (routes[earlier].sourceEndpointId == route.sourceEndpointId &&
                routes[earlier].destinationEndpointId == route.destinationEndpointId)
                first = routes[earlier].id;
        if (first) {
            report = {route.id, RouteHealth::Duplicate, "Same source and destination as connection " + *first};
        } else {
            const std::vector<std::string> ends{route.sourceEndpointId, route.destinationEndpointId};
            const auto fail = [&](RouteHealth health, std::string reason) {
                if (report.health == RouteHealth::Active) report = {route.id, health, std::move(reason)};
            };
            for (const auto& end : ends)
                if (Detail::isVirtual(end)) {
                    const auto port = Detail::parseVirtual(end);
                    if (port && !ResolveClient(snapshot.clients, 1, port->pid, port->processStart))
                        fail(RouteHealth::Dead, "Process " + std::to_string(port->pid) + " is no longer attached");
                }
            // A port of a configured bridge or of the fixed native device is known while it is
            // not running: the route waits (unusable), it is not orphan.
            const auto known = [&](const std::string& end) {
                return snapshot.bridges.count(Detail::bridgeOf(end)) != 0 || PersistentRoutes::NativeEndpointType(end);
            };
            for (const auto& end : ends)
                if (Detail::isVirtual(end) ? !Detail::parseVirtual(end)
                        : snapshot.present.count(end) == 0 && !known(end))
                    fail(RouteHealth::Orphan, "Endpoint " + end + " does not exist");
            for (const auto& end : ends)
                if (!Detail::isVirtual(end) && snapshot.present.count(end) == 0 && known(end)) {
                    const auto bridge = snapshot.bridges.find(Detail::bridgeOf(end));
                    fail(RouteHealth::Unusable, bridge != snapshot.bridges.end()
                        ? "Port " + end + " is unavailable: bridge " + bridge->first + " is " + bridge->second.status
                        : "Port " + end + " is unavailable: native audio is not running");
                }
            for (const auto& end : ends)
                if (const auto port = Detail::parseVirtual(end);
                        port && !PersistentRoutes::Detail::openBy(*port, snapshot.clients))
                    fail(RouteHealth::Unusable, "Port " + end + " is not open by its process");
        }
        reports.push_back(std::move(report));
    }
    return reports;
}

// One entry per process attached or named by a route, per physical driver and per bridge.
inline std::vector<NodeHealthReport> AssessNodes(const Snapshot& snapshot) {
    std::vector<NodeHealthReport> nodes;
    std::set<std::string> seen;
    const auto add = [&](std::string id, bool alive, std::string reason) {
        if (seen.insert(id).second) nodes.push_back({std::move(id), alive, std::move(reason)});
    };
    for (const auto& client : snapshot.clients) add(NodeIdOf(IdentityOf(client)), true, "Attached");
    const auto device = [&](const std::string& id) {
        if (Detail::isVirtual(id)) {
            const auto port = Detail::parseVirtual(id);
            if (!port) return;
            const auto client = ResolveClient(snapshot.clients, 1, port->pid, port->processStart);
            const auto nodeId = client ? NodeIdOf(IdentityOf(*client)) : "process:" + std::to_string(port->pid) +
                (port->processStart ? "@" + std::to_string(*port->processStart) : "");
            add(nodeId, client != nullptr, client ? "Attached" : "Process is no longer attached");
            return;
        }
        const auto parts = Detail::split(id);
        if (!parts) return;
        const bool physical = parts->owner.rfind("physical:", 0) == 0;
        if (!physical && parts->owner.rfind("wasapi:", 0) != 0) return;
        const auto nodeId = (physical ? "physical:" : "bridge:") + parts->owner.substr(physical ? 9 : 7);
        const auto bridge = snapshot.bridges.find(parts->owner.substr(7));
        if (!physical && bridge != snapshot.bridges.end()) {
            add(nodeId, bridge->second.running, "Bridge is " + bridge->second.status);
            return;
        }
        bool alive = false;
        for (const auto& present : snapshot.present) alive = alive || present.rfind(parts->owner + ":", 0) == 0;
        add(nodeId, alive, alive ? "Present" : (physical ? "Physical driver is absent" : "Bridge is absent"));
    };
    for (const auto& [id, bridge] : snapshot.bridges) add("bridge:" + id, bridge.running, "Bridge is " + bridge.status);
    for (const auto& id : snapshot.present) device(id);
    for (const auto& route : snapshot.routes) { device(route.sourceEndpointId); device(route.destinationEndpointId); }
    return nodes;
}

}
