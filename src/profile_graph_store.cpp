// SPDX-License-Identifier: GPL-3.0-only
#include "profile_graph.h"
#include "profile_graph_json.h"

#include <windows.h>

#include <algorithm>
#include <cctype>
#include <cmath>
#include <set>
#include <tuple>
#include <utility>

namespace {
using Json = nlohmann::json;
constexpr std::uint32_t kStoreVersion = 1;
constexpr std::size_t kMaximumBytes = 8 * 1024 * 1024;
constexpr std::uint32_t kMaximumChannels = 256;

bool validId(const std::string& id) {
    if (id.empty() || id.size() > 128) return false;
    return std::all_of(id.begin(), id.end(), [](char c) {
        return std::isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '_' || c == '.';
    });
}

std::string lower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(),
        [](char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); });
    return value;
}

bool exactKeys(const Json& value, std::initializer_list<const char*> keys) {
    if (!value.is_object() || value.size() != keys.size()) return false;
    for (const auto* key : keys) if (!value.contains(key)) return false;
    return true;
}

bool channelField(const Json& value, const char* key, std::uint32_t& result) {
    if (!value[key].is_number_unsigned() || value[key].get<std::uint64_t>() > kMaximumChannels) return false;
    result = value[key].get<std::uint32_t>();
    return true;
}

bool readFile(const std::wstring& path, std::string& contents, bool& missing, std::string& error) {
    missing = false;
    HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        const auto code = GetLastError();
        missing = code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND;
        if (!missing) error = "Unable to open the TimoxVasio profile graphs file";
        return false;
    }
    LARGE_INTEGER size{};
    bool ok = GetFileSizeEx(file, &size) && size.QuadPart >= 0 && static_cast<std::uint64_t>(size.QuadPart) <= kMaximumBytes;
    if (ok) {
        contents.resize(static_cast<std::size_t>(size.QuadPart));
        DWORD read = 0;
        ok = contents.empty() || (ReadFile(file, contents.data(), static_cast<DWORD>(contents.size()), &read, nullptr) &&
            read == contents.size());
    }
    CloseHandle(file);
    if (!ok) error = "Unable to read the TimoxVasio profile graphs file";
    return ok;
}

bool ensureParentDirectory(const std::wstring& path, std::string& error) {
    const auto separator = path.find_last_of(L"\\/");
    if (separator == std::wstring::npos) return true;
    const auto directory = path.substr(0, separator);
    const DWORD attributes = GetFileAttributesW(directory.c_str());
    if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_DIRECTORY)) return true;
    if (CreateDirectoryW(directory.c_str(), nullptr) || GetLastError() == ERROR_ALREADY_EXISTS) return true;
    error = "Unable to create the TimoxVasio profile directory";
    return false;
}
}

namespace ProfileGraphs {

bool KnownNodeType(const std::string& type) {
    static const std::set<std::string> types{"asio-client", "physical-input", "physical-output", "test-signal",
        "wasapi-capture", "wasapi-render", "wasapi-endpoint-loopback", "wasapi-process-loopback"};
    return types.count(type) != 0;
}

std::uint32_t SourceChannels(const ProfileNode& node) {
    if (node.type == "asio-client") return node.outputChannels;
    if (node.type == "test-signal") return 1;
    if (node.type == "physical-input" || node.type == "wasapi-capture" || node.type == "wasapi-endpoint-loopback" ||
        node.type == "wasapi-process-loopback") return node.inputChannels;
    return 0;
}

std::uint32_t DestinationChannels(const ProfileNode& node) {
    if (node.type == "asio-client") return node.inputChannels;
    if (node.type == "physical-output" || node.type == "wasapi-render") return node.outputChannels;
    return 0;
}

bool Validate(const ProfileGraph& graph, std::string& error) {
    if (!validId(graph.id)) { error = "Profile id must be 1 to 128 letters, digits, '-', '_' or '.'"; return false; }
    if (graph.name.empty() || graph.name.size() > 256) { error = "Profile name must be 1 to 256 bytes"; return false; }
    if (graph.nodes.empty() || graph.nodes.size() > kMaximumNodes) { error = "A profile holds 1 to 256 nodes"; return false; }
    if (graph.connections.size() > kMaximumConnections) { error = "A profile holds at most 4096 connections"; return false; }
    std::set<std::string> ids;
    for (const auto& node : graph.nodes) {
        if (!validId(node.id) || !ids.insert(node.id).second) { error = "Node ids must be valid and unique: " + node.id; return false; }
        if (!KnownNodeType(node.type)) { error = "Unknown node type: " + node.type; return false; }
        if (node.targetApplication.size() > 260) { error = "targetApplication is limited to 260 bytes"; return false; }
        if (node.inputChannels > kMaximumChannels || node.outputChannels > kMaximumChannels) {
            error = "Node channel counts are limited to 256"; return false;
        }
        if (node.type == "asio-client" && (node.inputChannels < 1 || node.outputChannels < 1 || node.targetApplication.empty())) {
            error = "An asio-client node needs a targeted application and 1 to 256 inputs and outputs: " + node.id;
            return false;
        }
    }
    const auto find = [&](const std::string& id) -> const ProfileNode* {
        for (const auto& node : graph.nodes) if (node.id == id) return &node;
        return nullptr;
    };
    std::set<std::tuple<std::string, std::uint32_t, std::string, std::uint32_t>> seen;
    for (const auto& connection : graph.connections) {
        const auto* source = find(connection.sourceNodeId);
        const auto* destination = find(connection.destinationNodeId);
        if (!source || !destination) { error = "A connection names an absent node"; return false; }
        if (connection.sourceChannel < 1 || connection.sourceChannel > SourceChannels(*source)) {
            error = "Source channel " + std::to_string(connection.sourceChannel) + " is not offered by node " + source->id;
            return false;
        }
        if (connection.destinationChannel < 1 || connection.destinationChannel > DestinationChannels(*destination)) {
            error = "Destination channel " + std::to_string(connection.destinationChannel) + " is not offered by node " +
                destination->id;
            return false;
        }
        if (!std::isfinite(connection.gainDb) || connection.gainDb < -120.0 || connection.gainDb > 24.0) {
            error = "Connection gain must be between -120 and +24 dB"; return false;
        }
        if (!seen.emplace(connection.sourceNodeId, connection.sourceChannel, connection.destinationNodeId,
                connection.destinationChannel).second) {
            error = "A connection is repeated"; return false;
        }
    }
    return true;
}

std::vector<ProfileGraph> Find(const std::vector<ProfileGraph>& profiles, const std::string& query) {
    const auto needle = lower(query);
    std::vector<ProfileGraph> result;
    for (const auto& profile : profiles) {
        bool match = needle.empty() || lower(profile.name).find(needle) != std::string::npos;
        for (const auto& node : profile.nodes)
            match = match || (!node.targetApplication.empty() && lower(node.targetApplication).find(needle) != std::string::npos);
        if (match) result.push_back(profile);
    }
    return result;
}

Json ToJson(const ProfileGraph& graph) {
    Json nodes = Json::array(), connections = Json::array();
    for (const auto& node : graph.nodes)
        nodes.push_back({{"id", node.id}, {"type", node.type}, {"targetApplication", node.targetApplication},
            {"inputChannels", node.inputChannels}, {"outputChannels", node.outputChannels}});
    for (const auto& connection : graph.connections)
        connections.push_back({{"sourceNodeId", connection.sourceNodeId}, {"sourceChannel", connection.sourceChannel},
            {"destinationNodeId", connection.destinationNodeId}, {"destinationChannel", connection.destinationChannel},
            {"gainDb", connection.gainDb}, {"mute", connection.mute}});
    return {{"id", graph.id}, {"name", graph.name}, {"nodes", std::move(nodes)}, {"connections", std::move(connections)}};
}

bool FromJson(const Json& value, ProfileGraph& graph, std::string& error) {
    error = "A profile holds exactly id, name, nodes and connections";
    if (!exactKeys(value, {"id", "name", "nodes", "connections"}) || !value["id"].is_string() ||
        !value["name"].is_string() || !value["nodes"].is_array() || !value["connections"].is_array()) return false;
    ProfileGraph result;
    result.id = value["id"].get<std::string>();
    result.name = value["name"].get<std::string>();
    error = "Each node holds exactly id, type, targetApplication, inputChannels and outputChannels (0 to 256)";
    if (value["nodes"].size() > kMaximumNodes) return false;
    for (const auto& item : value["nodes"]) {
        ProfileNode node;
        if (!exactKeys(item, {"id", "type", "targetApplication", "inputChannels", "outputChannels"}) ||
            !item["id"].is_string() || !item["type"].is_string() || !item["targetApplication"].is_string() ||
            !channelField(item, "inputChannels", node.inputChannels) ||
            !channelField(item, "outputChannels", node.outputChannels)) return false;
        node.id = item["id"].get<std::string>();
        node.type = item["type"].get<std::string>();
        node.targetApplication = item["targetApplication"].get<std::string>();
        result.nodes.push_back(std::move(node));
    }
    error = "Each connection holds exactly sourceNodeId, sourceChannel, destinationNodeId, destinationChannel, gainDb and mute";
    if (value["connections"].size() > kMaximumConnections) return false;
    for (const auto& item : value["connections"]) {
        ProfileConnection connection;
        if (!exactKeys(item, {"sourceNodeId", "sourceChannel", "destinationNodeId", "destinationChannel", "gainDb", "mute"}) ||
            !item["sourceNodeId"].is_string() || !item["destinationNodeId"].is_string() ||
            !channelField(item, "sourceChannel", connection.sourceChannel) ||
            !channelField(item, "destinationChannel", connection.destinationChannel) ||
            !item["gainDb"].is_number() || !item["mute"].is_boolean()) return false;
        connection.sourceNodeId = item["sourceNodeId"].get<std::string>();
        connection.destinationNodeId = item["destinationNodeId"].get<std::string>();
        connection.gainDb = item["gainDb"].get<double>();
        connection.mute = item["mute"].get<bool>();
        result.connections.push_back(std::move(connection));
    }
    error.clear();
    graph = std::move(result);
    return true;
}
}

std::wstring ProfileGraphStore::DefaultPath() {
    const DWORD required = GetEnvironmentVariableW(L"LOCALAPPDATA", nullptr, 0);
    if (!required) return {};
    std::wstring localAppData(required, L'\0');
    const DWORD written = GetEnvironmentVariableW(L"LOCALAPPDATA", localAppData.data(), required);
    if (!written || written >= required) return {};
    localAppData.resize(written);
    return localAppData + L"\\TimoxVasio\\profile-graphs.json";
}

bool ProfileGraphStore::Load(std::vector<ProfileGraph>& profiles, std::string& error) const {
    error.clear();
    if (path_.empty()) { error = "LOCALAPPDATA is unavailable; cannot locate the TimoxVasio profile graphs"; return false; }
    std::string contents;
    bool missing = false;
    if (!readFile(path_, contents, missing, error)) {
        if (!missing) return false;
        profiles.clear();
        return true;
    }
    try {
        const auto document = Json::parse(contents);
        if (!exactKeys(document, {"version", "profiles"}) || !document["version"].is_number_unsigned() ||
            document["version"].get<std::uint64_t>() != kStoreVersion || !document["profiles"].is_array() ||
            document["profiles"].size() > ProfileGraphs::kMaximumProfiles) {
            error = "The TimoxVasio profile graphs file has an unsupported format";
            return false;
        }
        std::vector<ProfileGraph> loaded;
        std::set<std::string> ids;
        for (const auto& item : document["profiles"]) {
            ProfileGraph graph;
            std::string reason;
            if (!ProfileGraphs::FromJson(item, graph, reason) || !ProfileGraphs::Validate(graph, reason) ||
                !ids.insert(graph.id).second) {
                error = "The TimoxVasio profile graphs file holds an invalid profile: " + (reason.empty() ? graph.id : reason);
                return false;
            }
            loaded.push_back(std::move(graph));
        }
        profiles = std::move(loaded);
        return true;
    } catch (const Json::exception&) {
        error = "The TimoxVasio profile graphs file is not valid JSON";
        return false;
    }
}

bool ProfileGraphStore::Save(const std::vector<ProfileGraph>& profiles, std::string& error) const {
    error.clear();
    if (path_.empty()) { error = "LOCALAPPDATA is unavailable; cannot save the TimoxVasio profile graphs"; return false; }
    if (profiles.size() > ProfileGraphs::kMaximumProfiles) { error = "At most 1024 profiles are kept"; return false; }
    Json items = Json::array();
    for (const auto& profile : profiles) {
        if (!ProfileGraphs::Validate(profile, error)) return false;
        items.push_back(ProfileGraphs::ToJson(profile));
    }
    std::string contents;
    try {
        contents = Json{{"version", kStoreVersion}, {"profiles", std::move(items)}}.dump(2);
    } catch (const Json::exception&) {
        error = "The TimoxVasio profile graphs cannot be serialized (invalid UTF-8)";
        return false;
    }
    if (contents.size() > kMaximumBytes) { error = "The TimoxVasio profile graphs exceed the supported size"; return false; }
    if (!ensureParentDirectory(path_, error)) return false;
    const std::wstring temporary = path_ + L".tmp";
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) { error = "Unable to create a temporary profile graphs file"; return false; }
    DWORD written = 0;
    const bool flushed = WriteFile(file, contents.data(), static_cast<DWORD>(contents.size()), &written, nullptr) &&
        written == contents.size() && FlushFileBuffers(file);
    CloseHandle(file);
    if (!flushed) { DeleteFileW(temporary.c_str()); error = "Unable to write the complete profile graphs file"; return false; }
    // The previous version stays beside the file.
    if (GetFileAttributesW(path_.c_str()) != INVALID_FILE_ATTRIBUTES &&
        !CopyFileW(path_.c_str(), (path_ + L".previous").c_str(), FALSE)) {
        DeleteFileW(temporary.c_str());
        error = "Unable to keep the previous profile graphs file";
        return false;
    }
    if (!MoveFileExW(temporary.c_str(), path_.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(temporary.c_str());
        error = "Unable to atomically replace the profile graphs file";
        return false;
    }
    return true;
}

bool ProfileGraphStore::Put(const ProfileGraph& profile, std::string& error) const {
    if (!ProfileGraphs::Validate(profile, error)) return false;
    std::vector<ProfileGraph> profiles;
    if (!Load(profiles, error)) return false;
    const auto existing = std::find_if(profiles.begin(), profiles.end(), [&](const auto& p) { return p.id == profile.id; });
    if (existing != profiles.end()) *existing = profile;
    else profiles.push_back(profile);
    return Save(profiles, error);
}

bool ProfileGraphStore::Remove(const std::string& id, bool& removed, std::string& error) const {
    removed = false;
    std::vector<ProfileGraph> profiles;
    if (!Load(profiles, error)) return false;
    const auto end = std::remove_if(profiles.begin(), profiles.end(), [&](const auto& p) { return p.id == id; });
    if (end == profiles.end()) return true;
    profiles.erase(end, profiles.end());
    removed = true;
    return Save(profiles, error);
}
