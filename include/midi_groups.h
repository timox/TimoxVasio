#pragma once
#include "midi_backend.h"
#include <nlohmann/json.hpp>
#include <filesystem>
#include <fstream>
#include <set>

// Group 1 and its saved routes predate named ports. File entry 0 is group 2.
inline std::vector<Midi1PortInfo> timoxMidiGroups(const std::filesystem::path& path) {
    std::vector<Midi1PortInfo> ports{{0, "TimoxVasio", true, true}};
    if (!std::filesystem::exists(path)) return ports;
    if (std::filesystem::file_size(path) > 4096) throw std::invalid_argument("Invalid MIDI groups file");
    std::ifstream input(path);
    const auto names = nlohmann::json::parse(input);
    if (!names.is_array() || names.size() > 15) throw std::invalid_argument("Invalid MIDI group count");
    std::set<std::string> used;
    std::uint8_t group = 0;
    for (const auto& value : names) {
        ++group;
        if (value.is_null()) continue; // Removing a group must not redirect a saved route.
        const auto name = value.get<std::string>();
        if (name.empty() || name.find_first_of("\r\n\0", 0, 3) != std::string::npos ||
            !used.insert(name).second) throw std::invalid_argument("Invalid MIDI group name");
        ports.push_back({group, "TimoxVasio " + name, true, true});
    }
    return ports;
}
