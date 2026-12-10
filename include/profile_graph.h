// SPDX-License-Identifier: GPL-3.0-only
#pragma once

#include "routing_graph.h"
#include "vasio_client_manager.h"

#include <cstdint>
#include <optional>
#include <set>
#include <string>
#include <vector>

// A profile is a graph saved and loaded by hand: nodes (type, targeted application, channel counts)
// and the connections between them. It is never created, matched or applied automatically.
struct ProfileNode {
    std::string id;
    // "asio-client" | "physical-input" | "physical-output" | "test-signal" | "wasapi-capture" |
    // "wasapi-render" | "wasapi-endpoint-loopback" | "wasapi-process-loopback"
    std::string type;
    std::string targetApplication;
    std::uint32_t inputChannels = 0;
    std::uint32_t outputChannels = 0;
};

struct ProfileConnection {
    std::string sourceNodeId;
    std::uint32_t sourceChannel = 0;
    std::string destinationNodeId;
    std::uint32_t destinationChannel = 0;
    double gainDb = 0.0;
    bool mute = false;
};

struct ProfileGraph {
    std::string id;
    std::string name;
    std::vector<ProfileNode> nodes;
    std::vector<ProfileConnection> connections;
};

namespace ProfileGraphs {
constexpr std::size_t kMaximumProfiles = 1024, kMaximumNodes = 256, kMaximumConnections = 4096;

bool KnownNodeType(const std::string& type);
// Channels a node offers as a connection source / destination (0: it cannot be one).
std::uint32_t SourceChannels(const ProfileNode& node);
std::uint32_t DestinationChannels(const ProfileNode& node);
// Shape of a graph: ids, types, channel counts, connections between existing nodes within their channels.
bool Validate(const ProfileGraph& graph, std::string& error);
// Case-insensitive text search on the name and the targeted applications, in stored order. An empty
// query lists everything. No ranking, no suggestion.
std::vector<ProfileGraph> Find(const std::vector<ProfileGraph>& profiles, const std::string& query);
}

// %LOCALAPPDATA%\TimoxVasio\profile-graphs.json. Each save writes a temporary file, copies the
// previous version to profile-graphs.json.previous, then atomically replaces the file.
class ProfileGraphStore final {
public:
    explicit ProfileGraphStore(std::wstring path) : path_(std::move(path)) {}
    static std::wstring DefaultPath();
    // A missing file is an empty catalogue.
    bool Load(std::vector<ProfileGraph>& profiles, std::string& error) const;
    bool Save(const std::vector<ProfileGraph>& profiles, std::string& error) const;
    // Creates or replaces the profile with this id (validated), keeping the catalogue order.
    bool Put(const ProfileGraph& profile, std::string& error) const;
    // removed is false when no profile has this id (nothing written).
    bool Remove(const std::string& id, bool& removed, std::string& error) const;
    const std::wstring& Path() const noexcept { return path_; }

private:
    std::wstring path_;
};

// ----- Application (src/profile_graph_apply.cpp) -----

// The user's explicit choice of what carries a node: a process (pid + processStart) for an
// asio-client node, a physical driver for physical-input/physical-output nodes.
struct ProfileBinding {
    std::string nodeId;
    std::optional<ClientIdentity> process;
    std::optional<std::string> physicalDriverId;
};

// What the engine sees now of one attached ASIO client.
struct ProfileProcessView {
    ClientIdentity identity{};
    std::string executableName;            // UTF-8 basename, only to verify a binding
    std::uint32_t inputChannels = 0;       // announced by the driver now
    std::uint32_t outputChannels = 0;
    std::set<std::uint32_t> openInputs;    // channels the host has actually opened (1-based)
    std::set<std::uint32_t> openOutputs;
};

struct ProfileNodeMismatch {
    std::string nodeId;
    // "not-bound" | "node-type" | "type-not-bindable" | "unknown-node" | "bound-twice" |
    // "process-absent" | "process-name" | "endpoint-unavailable"
    std::string kind;
    std::string message;
};

struct ProfileNodeAdaptation {
    std::string nodeId;
    ClientIdentity identity{};
    std::uint32_t processInputs = 0, imposedInputs = 0;
    std::uint32_t processOutputs = 0, imposedOutputs = 0;
};

// A profile connection placed on the bound objects, with the nodes it came from.
struct ProfilePlannedRoute {
    AudioRoute route;
    std::string sourceNodeId, destinationNodeId;
};

struct ProfileApplyPlan {
    enum class Outcome { Mismatch, ProcessMismatch, AdaptationRequired, Ready };
    Outcome outcome = Outcome::Mismatch;
    std::vector<ProfileNodeMismatch> mismatches;
    // Every bound asio-client node with the channels the profile imposes (adaptation or not).
    std::vector<ProfileNodeAdaptation> channels;
    std::vector<ProfilePlannedRoute> routes;
    // Over profile id + content + bindings + the current channel counts of each bound process.
    std::string proposalId;
    bool adaptationNeeded() const;
};

namespace ProfileGraphs {
// Checks the bindings against the processes and their channels; never looks anything up by name.
// Order: binding errors and absent processes (Mismatch), then executable names (ProcessMismatch when
// they are the only differences), then channel counts (AdaptationRequired), then open channels of
// each connection end (Mismatch, endpoint-unavailable). With acceptAdaptation, differing channel
// counts are accepted (the caller has checked the proposal) and open channels are not required.
ProfileApplyPlan Plan(const ProfileGraph& profile, const std::vector<ProfileBinding>& bindings,
    const std::vector<ProfileProcessView>& processes, bool acceptAdaptation = false);
// The views of the attached clients now.
std::vector<ProfileProcessView> ProcessViews(const std::vector<VasioClientSnapshot>& clients);
std::string Basename(const std::string& path);
}

// Waiting for bound clients to reopen with the imposed channels (in memory only).
struct PendingProfileNode {
    std::string nodeId;
    ClientIdentity identity{};
    std::uint32_t inputChannels = 0, outputChannels = 0;
};
struct PendingProfileApplication {
    std::string profileId;
    std::vector<PendingProfileNode> nodes;
    std::vector<AudioRoute> routes;          // durable ids
    std::uint64_t configurationRevision = 0; // stale once the configuration changes
};

namespace ProfileGraphs {
// True when every bound client announces the imposed channels, opens no channel beyond them, and
// has opened every channel the pending connections use.
bool PendingReady(const PendingProfileApplication& pending, const std::vector<ProfileProcessView>& processes);
}
