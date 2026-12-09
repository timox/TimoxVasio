#pragma once
// Validation of the pwar.client.start payload and the client command arguments.
#include "pwar_client_supervisor.h"
#include <nlohmann/json.hpp>
#include <cstdint>
#include <string>

inline bool ParsePwarStartPayload(const nlohmann::json& payload, PwarClientSupervisor::Network& network,
                                  std::uint32_t& maxQueueMs) {
    const auto number = [&](const char* name, std::uint64_t minimum, std::uint64_t maximum) {
        return payload.contains(name) && payload[name].is_number_unsigned() &&
            payload[name].get<std::uint64_t>() >= minimum && payload[name].get<std::uint64_t>() <= maximum;
    };
    if (!payload.is_object()) return false;
    const bool hasProtocol = payload.contains("protocol");
    if (payload.size() != (hasProtocol ? 6u : 5u) ||
        !payload.contains("localAddress") || !payload["localAddress"].is_string() ||
        !payload.contains("peerAddress") || !payload["peerAddress"].is_string() ||
        !number("localPort", 1, 65535) || !number("peerPort", 1, 65535) || !number("maxQueueMs", 1, 2000))
        return false;
    std::string protocol = "pwar";
    if (hasProtocol) {
        if (!payload["protocol"].is_string()) return false;
        protocol = payload["protocol"].get<std::string>();
        if (protocol != "pwar" && protocol != "rtp") return false;
    }
    network = {payload["localAddress"].get<std::string>(), payload["localPort"].get<std::uint16_t>(),
        payload["peerAddress"].get<std::string>(), payload["peerPort"].get<std::uint16_t>(), protocol};
    maxQueueMs = payload["maxQueueMs"].get<std::uint32_t>();
    return true;
}

// Arguments after the executable path. Addresses are validated IPv4 strings.
inline std::wstring PwarClientArguments(const PwarClientSupervisor::Network& network, std::uint32_t maxQueueMs) {
    const auto wide = [](const std::string& text) { return std::wstring(text.begin(), text.end()); };
    return L" --driver-clsid {A4D39126-78CB-4D89-9E0A-54494D4F5856} --peer " + wide(network.peerAddress) +
        L" --peer-port " + std::to_wstring(network.peerPort) +
        L" --local-address " + wide(network.localAddress) +
        L" --local-port " + std::to_wstring(network.localPort) +
        L" --max-queue-ms " + std::to_wstring(maxQueueMs) +
        L" --protocol " + wide(network.protocol) + L" --stdio";
}
