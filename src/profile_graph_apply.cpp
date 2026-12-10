// SPDX-License-Identifier: GPL-3.0-only
// Concordance check of a profile graph against the user's explicit bindings. Nothing is ever looked
// up by name: a binding names a process (pid + processStart) or a driver; the executable name only
// verifies the user's choice.
#include "profile_graph.h"
#include "profile_graph_json.h"
#include "persistent_routes.h"

#include <windows.h>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <map>

namespace {
std::string lower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(),
        [](char c) { return static_cast<char>(std::tolower(static_cast<unsigned char>(c))); });
    return value;
}

std::string utf8(const std::wstring& value) {
    if (value.empty()) return {};
    const int bytes = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    if (bytes <= 0) return {};
    std::string result(static_cast<std::size_t>(bytes), '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), bytes, nullptr, nullptr);
    return result;
}

bool isBridge(const std::string& type) { return type.rfind("wasapi-", 0) == 0; }

std::string virtualId(const ClientIdentity& identity, const char* direction, std::uint32_t channel) {
    return std::string(PersistentRoutes::Detail::kPrefix) + std::to_string(identity.pid) + "@" +
        std::to_string(identity.processStart) + ":" + direction + ":" + std::to_string(channel);
}

std::string fnv1a(const std::string& text) {
    std::uint64_t hash = 14695981039346656037ull;
    for (const unsigned char c : text) { hash ^= c; hash *= 1099511628211ull; }
    char buffer[17]{};
    std::snprintf(buffer, sizeof(buffer), "%016llx", static_cast<unsigned long long>(hash));
    return buffer;
}

const ProfileProcessView* viewOf(const std::vector<ProfileProcessView>& processes, const ClientIdentity& identity) {
    for (const auto& view : processes) if (view.identity == identity) return &view;
    return nullptr;
}
}

bool ProfileApplyPlan::adaptationNeeded() const {
    return std::any_of(channels.begin(), channels.end(), [](const ProfileNodeAdaptation& node) {
        return node.processInputs != node.imposedInputs || node.processOutputs != node.imposedOutputs;
    });
}

namespace ProfileGraphs {

std::string Basename(const std::string& path) {
    const auto separator = path.find_last_of("\\/");
    return separator == std::string::npos ? path : path.substr(separator + 1);
}

ProfileApplyPlan Plan(const ProfileGraph& profile, const std::vector<ProfileBinding>& bindings,
        const std::vector<ProfileProcessView>& processes, bool acceptAdaptation) {
    ProfileApplyPlan plan;
    const auto mismatch = [&plan](const std::string& node, const char* kind, std::string message) {
        plan.mismatches.push_back({node, kind, std::move(message)});
    };
    std::map<std::string, const ProfileBinding*> byNode;
    for (const auto& binding : bindings) {
        const bool known = std::any_of(profile.nodes.begin(), profile.nodes.end(),
            [&](const ProfileNode& node) { return node.id == binding.nodeId; });
        if (!known) mismatch(binding.nodeId, "unknown-node", "The profile has no node " + binding.nodeId);
        else if (!byNode.emplace(binding.nodeId, &binding).second)
            mismatch(binding.nodeId, "bound-twice", "Node " + binding.nodeId + " is bound twice");
    }
    std::vector<ProfileNodeMismatch> names;
    std::vector<std::pair<const ProfileNode*, ClientIdentity>> clients;
    std::map<std::string, std::string> drivers;
    std::vector<std::pair<std::uint32_t, std::uint64_t>> usedProcesses;
    for (const auto& node : profile.nodes) {
        const auto found = byNode.find(node.id);
        const auto* binding = found == byNode.end() ? nullptr : found->second;
        if (isBridge(node.type)) {
            mismatch(node.id, "type-not-bindable", "Node type " + node.type + " is not bindable yet");
            continue;
        }
        if (node.type == "test-signal") {
            if (binding) mismatch(node.id, "node-type", "The test signal is the engine's own and takes no binding");
            continue;
        }
        if (!binding) {
            mismatch(node.id, "not-bound", "Node " + node.id + " is not bound to anything");
            continue;
        }
        if (node.type == "asio-client") {
            if (!binding->process || binding->physicalDriverId) {
                mismatch(node.id, "node-type", "An asio-client node is bound to a process (pid and processStart)");
                continue;
            }
            const auto identity = *binding->process;
            const std::pair<std::uint32_t, std::uint64_t> key{identity.pid, identity.processStart};
            if (std::find(usedProcesses.begin(), usedProcesses.end(), key) != usedProcesses.end()) {
                mismatch(node.id, "bound-twice", "Process " + std::to_string(identity.pid) + " already carries another node");
                continue;
            }
            usedProcesses.push_back(key);
            const auto* view = viewOf(processes, identity);
            if (!view) {
                mismatch(node.id, "process-absent", "Process " + std::to_string(identity.pid) + " (started " +
                    std::to_string(identity.processStart) + ") is not attached to TimoxVasio");
                continue;
            }
            if (lower(Basename(view->executableName)) != lower(Basename(node.targetApplication)))
                names.push_back({node.id, "process-name", "Process " + std::to_string(identity.pid) + " is " +
                    view->executableName + ", the node targets " + node.targetApplication});
            clients.emplace_back(&node, identity);
        } else {
            if (!binding->physicalDriverId || binding->physicalDriverId->empty() || binding->process) {
                mismatch(node.id, "node-type", "A " + node.type + " node is bound to a physical driver (physicalDriverId)");
                continue;
            }
            drivers[node.id] = *binding->physicalDriverId;
        }
    }
    if (!plan.mismatches.empty()) {
        plan.mismatches.insert(plan.mismatches.end(), names.begin(), names.end());
        plan.outcome = ProfileApplyPlan::Outcome::Mismatch;
        return plan;
    }
    if (!names.empty()) {
        plan.mismatches = std::move(names);
        plan.outcome = ProfileApplyPlan::Outcome::ProcessMismatch;
        return plan;
    }

    // Channel counts: the process's current ones against the node's.
    std::string canonical = ToJson(profile).dump();
    auto sorted = bindings;
    std::sort(sorted.begin(), sorted.end(), [](const auto& a, const auto& b) { return a.nodeId < b.nodeId; });
    for (const auto& binding : sorted)
        canonical += "|" + binding.nodeId + "=" + (binding.process ? std::to_string(binding.process->pid) + "@" +
            std::to_string(binding.process->processStart) : "driver:" + binding.physicalDriverId.value_or(""));
    for (const auto& [node, identity] : clients) {
        const auto* view = viewOf(processes, identity);
        plan.channels.push_back({node->id, identity, view->inputChannels, node->inputChannels,
            view->outputChannels, node->outputChannels});
        canonical += "|" + node->id + ":" + std::to_string(view->inputChannels) + "/" + std::to_string(view->outputChannels);
    }
    plan.proposalId = profile.id + "-" + fnv1a(canonical);
    if (plan.adaptationNeeded() && !acceptAdaptation) {
        plan.outcome = ProfileApplyPlan::Outcome::AdaptationRequired;
        return plan;
    }

    const auto identityOf = [&](const std::string& nodeId) -> const ClientIdentity* {
        for (const auto& entry : clients) if (entry.first->id == nodeId) return &entry.second;
        return nullptr;
    };
    const auto nodeOf = [&](const std::string& id) -> const ProfileNode* {
        for (const auto& node : profile.nodes) if (node.id == id) return &node;
        return nullptr;
    };
    const auto endpoint = [&](const ProfileNode& node, bool source, std::uint32_t channel) -> std::string {
        if (node.type == "asio-client") return virtualId(*identityOf(node.id), source ? "output" : "input", channel);
        if (node.type == "test-signal") return "test-signal:source";
        return "physical:" + drivers[node.id] + (node.type == "physical-input" ? ":input:" : ":output:") + std::to_string(channel);
    };
    const auto open = [&](const ProfileNode& node, bool source, std::uint32_t channel) {
        if (node.type != "asio-client") return true;
        const auto* view = viewOf(processes, *identityOf(node.id));
        const auto& channels = source ? view->openOutputs : view->openInputs;
        return channels.count(channel) != 0;
    };
    for (const auto& connection : profile.connections) {
        const auto& source = *nodeOf(connection.sourceNodeId);
        const auto& destination = *nodeOf(connection.destinationNodeId);
        if (!acceptAdaptation) {
            if (!open(source, true, connection.sourceChannel))
                mismatch(source.id, "endpoint-unavailable", "Output " + std::to_string(connection.sourceChannel) +
                    " of node " + source.id + " is not open by its process");
            if (!open(destination, false, connection.destinationChannel))
                mismatch(destination.id, "endpoint-unavailable", "Input " + std::to_string(connection.destinationChannel) +
                    " of node " + destination.id + " is not open by its process");
        }
        plan.routes.push_back({{"", endpoint(source, true, connection.sourceChannel),
            endpoint(destination, false, connection.destinationChannel), connection.gainDb, connection.mute},
            source.id, destination.id});
    }
    if (!plan.mismatches.empty()) {
        plan.routes.clear();
        plan.outcome = ProfileApplyPlan::Outcome::Mismatch;
        return plan;
    }
    plan.outcome = ProfileApplyPlan::Outcome::Ready;
    return plan;
}

std::vector<ProfileProcessView> ProcessViews(const std::vector<VasioClientSnapshot>& clients) {
    std::vector<ProfileProcessView> views;
    for (const auto& client : clients) {
        if (!client.mapping || !client.mapping->EngineAttached()) continue;
        ProfileProcessView view;
        view.identity = IdentityOf(client);
        view.executableName = utf8(client.info.processName);
        const auto announced = client.mapping->AnnouncedChannels();
        view.inputChannels = static_cast<std::uint32_t>(std::max(0L, announced.first));
        view.outputChannels = static_cast<std::uint32_t>(std::max(0L, announced.second));
        AudioClientMapping::ChannelMask inputs{}, outputs{};
        if (client.mapping->GetActiveChannels(inputs, outputs))
            for (std::uint32_t channel = 0; channel < AudioClientMapping::kChannelCount; ++channel) {
                const auto bit = std::uint64_t{1} << (channel % 64);
                if (inputs[channel / 64] & bit) view.openInputs.insert(channel + 1);
                if (outputs[channel / 64] & bit) view.openOutputs.insert(channel + 1);
            }
        views.push_back(std::move(view));
    }
    return views;
}

bool PendingReady(const PendingProfileApplication& pending, const std::vector<ProfileProcessView>& processes) {
    for (const auto& node : pending.nodes) {
        const auto* view = viewOf(processes, node.identity);
        if (!view || view->inputChannels != node.inputChannels || view->outputChannels != node.outputChannels) return false;
        // A channel open beyond the imposed count: the host has not reopened yet.
        if ((!view->openInputs.empty() && *view->openInputs.rbegin() > node.inputChannels) ||
            (!view->openOutputs.empty() && *view->openOutputs.rbegin() > node.outputChannels)) return false;
        for (const auto& route : pending.routes)
            for (const auto* id : {&route.sourceEndpointId, &route.destinationEndpointId}) {
                const auto port = PersistentRoutes::Detail::parseVirtual(*id);
                if (!port || port->pid != node.identity.pid || port->processStart != node.identity.processStart) continue;
                const auto& open = port->direction == "input" ? view->openInputs : view->openOutputs;
                if (!open.count(port->channel)) return false;
            }
    }
    return true;
}
}
