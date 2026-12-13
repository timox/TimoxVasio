#pragma once

#include "routing_graph.h"
#include "vasio_client_manager.h"
#include "audio_routing_runtime.h"
#include "native_audio_backend.h"

#include <windows.h>

#include <algorithm>
#include <charconv>
#include <optional>
#include <string>
#include <vector>

// A virtual endpoint belongs to one process, never to an executable name.
// API IDs carry the pid: virtual:TimoxVasio:<pid>:<input|output>:<channel>.
// Stored IDs add its creation time: virtual:TimoxVasio:<pid>@<processStart>:<input|output>:<channel>,
// so a reused pid never receives the connections of the process that ended.
namespace PersistentRoutes {
namespace Detail {
constexpr char kPrefix[] = "virtual:TimoxVasio:";

inline bool parseChannel(const std::string& value, std::uint32_t& channel) {
    if (value.empty()) return false;
    const auto result = std::from_chars(value.data(), value.data() + value.size(), channel);
    return result.ec == std::errc{} && result.ptr == value.data() + value.size() &&
        channel >= 1 && channel <= AudioClientMapping::kChannelCount;
}

template <typename Integer>
bool parseInteger(const std::string& value, Integer& number) {
    if (value.empty() || value[0] == '0') return false;
    const auto result = std::from_chars(value.data(), value.data() + value.size(), number);
    return result.ec == std::errc{} && result.ptr == value.data() + value.size();
}

struct VirtualPort {
    std::uint32_t pid = 0;
    std::optional<std::uint64_t> processStart;
    std::string direction;
    std::uint32_t channel = 0;
};

// Accepts only <pid> or <pid>@<processStart> as owner; anything else is not a port.
inline std::optional<VirtualPort> parseVirtual(const std::string& id) {
    if (id.rfind(kPrefix, 0) != 0) return {};
    const auto ownerStart = sizeof(kPrefix) - 1;
    const auto ownerEnd = id.find(':', ownerStart);
    if (ownerEnd == std::string::npos) return {};
    const auto directionEnd = id.find(':', ownerEnd + 1);
    if (directionEnd == std::string::npos) return {};
    VirtualPort port;
    const auto owner = id.substr(ownerStart, ownerEnd - ownerStart);
    const auto at = owner.find('@');
    if (!parseInteger(owner.substr(0, at), port.pid)) return {};
    if (at != std::string::npos) {
        std::uint64_t start = 0;
        if (!parseInteger(owner.substr(at + 1), start)) return {};
        port.processStart = start;
    }
    port.direction = id.substr(ownerEnd + 1, directionEnd - ownerEnd - 1);
    if ((port.direction != "input" && port.direction != "output") ||
        !parseChannel(id.substr(directionEnd + 1), port.channel)) return {};
    return port;
}

inline bool active(const VasioClientSnapshot& client, const std::string& direction,
                   std::uint32_t channel) {
    if (!client.mapping || !client.mapping->EngineAttached()) return false;
    AudioClientMapping::ChannelMask inputs{}, outputs{};
    if (!client.mapping->GetActiveChannels(inputs, outputs)) return false;
    const auto& mask = direction == "input" ? inputs : outputs;
    const auto zeroBased = channel - 1;
    return (mask[zeroBased / 64] & (std::uint64_t{1} << (zeroBased % 64))) != 0;
}

// The process that has this channel open now, or nothing.
inline const VasioClientSnapshot* openBy(const VirtualPort& port,
        const std::vector<VasioClientSnapshot>& clients) {
    const auto client = ResolveClient(clients, 1, port.pid, port.processStart);
    return client && active(*client, port.direction, port.channel) ? client : nullptr;
}

inline std::string portSuffix(const VirtualPort& port) {
    return ":" + port.direction + ":" + std::to_string(port.channel);
}
}

// Only for an unconfigured PC. These routes live in memory until the user
// saves a graph. Never recreate a connection removed from a saved graph.
inline std::vector<AudioRoute> DefaultPlayback(const std::vector<VasioClientSnapshot>& clients,
        const std::string& outputId, long outputChannels) {
    std::vector<AudioRoute> routes;
    for (const auto& client : clients) {
        const auto identity = IdentityOf(client);
        if (client.info.driverId != 1 || !identity.processStart) continue;
        const auto owner = std::to_string(identity.pid) + "@" + std::to_string(identity.processStart);
        for (long channel = 1; channel <= 2 && channel <= outputChannels; ++channel) {
            if (!Detail::active(client, "output", channel)) continue;
            const auto suffix = ":output:" + std::to_string(channel);
            routes.push_back({"playback-" + std::to_string(identity.pid) + "-" + std::to_string(channel),
                std::string(Detail::kPrefix) + owner + suffix, "physical:" + outputId + suffix, 0.0, false});
        }
    }
    return routes;
}

// The type of a virtual port open now by its process (either ID form), or nothing.
inline std::optional<RoutingEndpointType> OpenVirtualEndpointType(const std::string& id,
        const std::vector<VasioClientSnapshot>& clients) {
    const auto port = Detail::parseVirtual(id);
    if (!port || !Detail::openBy(*port, clients)) return {};
    return port->direction == "input" ? RoutingEndpointType::VirtualInput : RoutingEndpointType::VirtualOutput;
}

// The type of a virtual port that a saved connection already uses, in its stored form <pid>@<processStart>.
// The engine keeps that connection while its process lives, even after the process released the driver,
// and removes it when the process exits: a graph that still holds it stays editable.
inline std::optional<RoutingEndpointType> SavedVirtualEndpointType(const std::string& id,
        const std::vector<AudioRoute>& savedRoutes) {
    const auto port = Detail::parseVirtual(id);
    if (!port || !port->processStart) return {};
    if (std::none_of(savedRoutes.begin(), savedRoutes.end(), [&id](const AudioRoute& route) {
            return route.sourceEndpointId == id || route.destinationEndpointId == id; }))
        return {};
    return port->direction == "input" ? RoutingEndpointType::VirtualInput : RoutingEndpointType::VirtualOutput;
}

inline std::string UnavailablePortError(const std::string& routeId, const std::string& port) {
    return "Connection " + routeId + " references an unavailable port: " + port;
}

// Stored form of routes: a pid ID gains the creation time of the process attached under it.
inline std::vector<AudioRoute> ToDurable(const std::vector<AudioRoute>& routes,
        const std::vector<VasioClientSnapshot>& clients, std::string& error) {
    error.clear();
    const auto durable = [&clients, &error](std::string& id) {
        if (id.rfind(Detail::kPrefix, 0) != 0) return true;
        const auto port = Detail::parseVirtual(id);
        if (!port) { error = "Invalid virtual endpoint ID: " + id; return false; }
        if (port->processStart) return true;
        const auto client = ResolveClient(clients, 1, port->pid, std::nullopt);
        const auto start = client ? IdentityOf(*client).processStart : 0;
        if (!start) { error = "Cannot save a virtual route without its live process: " + id; return false; }
        id = std::string(Detail::kPrefix) + std::to_string(port->pid) + "@" + std::to_string(start) +
            Detail::portSuffix(*port);
        return true;
    };
    std::vector<AudioRoute> result;
    result.reserve(routes.size());
    for (auto route : routes) {
        if (!durable(route.sourceEndpointId) || !durable(route.destinationEndpointId)) return {};
        result.push_back(std::move(route));
    }
    return result;
}

// Removes stored routes whose virtual endpoint lacks a process identity <pid>@<processStart>
// (executable-name IDs of earlier versions, or a bare pid that a reused pid would capture).
// They are neither applied nor converted. A bare pid is valid only as configuration.apply input.
// Returns how many were removed.
inline std::size_t DropLegacyVirtualRoutes(std::vector<AudioRoute>& routes) {
    const auto legacy = [](const std::string& id) {
        if (id.rfind(Detail::kPrefix, 0) != 0) return false;
        const auto port = Detail::parseVirtual(id);
        return !port || !port->processStart;
    };
    const auto before = routes.size();
    routes.erase(std::remove_if(routes.begin(), routes.end(), [&](const AudioRoute& route) {
        return legacy(route.sourceEndpointId) || legacy(route.destinationEndpointId);
    }), routes.end());
    return before - routes.size();
}

// The initial native device has two fixed stereo endpoints in each direction.
// Persistent IDs identify ports, never a worker epoch or a device generation.
inline std::optional<RoutingEndpointType> NativeEndpointType(const std::string& id) {
    if (id == "native:windows:input:1" || id == "native:windows:input:2")
        return RoutingEndpointType::NativeSource;
    if (id == "native:windows:output:1" || id == "native:windows:output:2")
        return RoutingEndpointType::NativeDestination;
    return {};
}

inline std::vector<AudioRoute> ResolveForClock(const std::vector<AudioRoute>& routes,
        const std::vector<VasioClientSnapshot>& clients,
        const std::optional<std::string>& physicalDriverId,
        const std::vector<WasapiRoutingBinding>& wasapiBindings = {},
        const std::vector<NativeRoutingBinding>& nativeBindings = {}) {
    // Virtual ports resolve to the API ID of the process that has them open now.
    const auto runtime = [&clients](std::string& id) {
        if (id.rfind(Detail::kPrefix, 0) != 0) return true;
        const auto port = Detail::parseVirtual(id);
        if (!port || !Detail::openBy(*port, clients)) return false;
        id = std::string(Detail::kPrefix) + std::to_string(port->pid) + Detail::portSuffix(*port);
        return true;
    };
    std::vector<AudioRoute> active;
    active.reserve(routes.size());
    for (auto route : routes)
        if (runtime(route.sourceEndpointId) && runtime(route.destinationEndpointId))
            active.push_back(std::move(route));
    const auto available = [&physicalDriverId,&wasapiBindings,&nativeBindings](const std::string& endpoint) {
        if (endpoint.rfind("native:", 0) == 0) {
            const auto type = NativeEndpointType(endpoint);
            if (!type) return false;
            for (const auto& binding : nativeBindings) {
                const auto& generation = binding.generation;
                if (binding.id != "windows" || !generation || !generation->epoch || !generation->wireGeneration)
                    continue;
                const bool source = *type == RoutingEndpointType::NativeSource;
                const auto& io = source ? generation->windowsRenderSource : generation->windowsCaptureDestination;
                if (io && io->Format().generationId == generation->epoch && io->Format().channels == 2 &&
                    io->Format().direction == (source ? WasapiBridgeDirection::Capture : WasapiBridgeDirection::Render))
                    return true;
            }
            return false;
        }
        if (endpoint.rfind("physical:", 0) == 0)
            return physicalDriverId && endpoint.rfind("physical:" + *physicalDriverId + ":", 0) == 0;
        if (endpoint.rfind("wasapi:",0)!=0)return true;
        const auto separator=endpoint.find(':',7);
        if(separator==std::string::npos)return false;
        const auto id=endpoint.substr(7,separator-7);
        const auto channelSeparator=endpoint.find(':',separator+1);
        if(channelSeparator==std::string::npos)return false;
        const auto direction=endpoint.substr(separator+1,channelSeparator-separator-1);
        std::uint32_t channel=0;
        if(!Detail::parseChannel(endpoint.substr(channelSeparator+1),channel))return false;
        for(const auto& binding:wasapiBindings)if(binding.bridgeId==id && binding.io) {
            const auto& format=binding.io->Format();
            const auto logicalChannels=binding.logicalChannels?binding.logicalChannels:format.channels;
            return channel<=logicalChannels && direction==(format.direction==WasapiBridgeDirection::Capture?"input":"output");
        }
        return false;
    };
    active.erase(std::remove_if(active.begin(), active.end(), [&](const AudioRoute& route) {
        return !available(route.sourceEndpointId) || !available(route.destinationEndpointId);
    }), active.end());
    return active;
}

}
