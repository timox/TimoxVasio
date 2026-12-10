#pragma once

#include "graph_health.h"

#include <algorithm>
#include <functional>
#include <map>
#include <string>
#include <vector>

// Pure detection of circuits in the configured graph, reported by the API and never acted on.
// Nodes are owners. A TimoxVasio process transmits its inputs to its outputs. A physical driver, a
// WASAPI bridge and native Windows audio are each two nodes, a source side and a sink side, and the
// sink side does not feed the source side (a device with input and output is no circuit). Exit
// nodes are those sink sides: physical output, render bridge, Windows output.
namespace GraphLoops {

struct Loop {
    std::vector<std::string> nodeIds;  // GraphHealth node ids, sorted
    std::vector<std::string> routeIds; // routes with both ends in the circuit, in route order
    bool hasExit = false;              // some node of the circuit reaches an exit node
};

namespace Detail {
struct Node { std::string id; bool exit = false; };

// The node of one route end. A non-process owner gets a side suffix that never leaves this header.
inline Node NodeOf(const std::string& endpoint, bool source) {
    if (GraphHealth::Detail::isVirtual(endpoint)) {
        const auto port = PersistentRoutes::Detail::parseVirtual(endpoint);
        if (!port) return {endpoint};
        return {port->processStart ? GraphHealth::NodeIdOf({port->pid, *port->processStart})
                                   : "process:" + std::to_string(port->pid)};
    }
    const auto parts = GraphHealth::Detail::split(endpoint);
    if (!parts) return {endpoint};
    std::string owner;
    if (parts->owner.rfind("physical:", 0) == 0) owner = parts->owner;
    else if (parts->owner.rfind("wasapi:", 0) == 0) owner = "bridge:" + parts->owner.substr(7);
    else if (parts->owner.rfind("native:", 0) == 0) owner = parts->owner;
    else return {parts->owner};
    return {owner + (source ? "#source" : "#sink"), !source};
}
}

inline std::vector<Loop> Find(const std::vector<AudioRoute>& routes) {
    std::map<std::string, int> index;
    std::vector<Detail::Node> nodes;
    const auto add = [&](Detail::Node node) {
        const auto found = index.find(node.id);
        if (found != index.end()) return found->second;
        index.emplace(node.id, static_cast<int>(nodes.size()));
        nodes.push_back(std::move(node));
        return static_cast<int>(nodes.size()) - 1;
    };
    std::vector<std::pair<int, int>> ends;
    for (const auto& route : routes)
        ends.emplace_back(add(Detail::NodeOf(route.sourceEndpointId, true)),
            add(Detail::NodeOf(route.destinationEndpointId, false)));
    std::vector<std::vector<int>> edges(nodes.size());
    std::vector<bool> selfEdge(nodes.size());
    for (const auto& [from, to] : ends) {
        edges[from].push_back(to);
        if (from == to) selfEdge[from] = true;
    }

    // Tarjan: strongly connected components.
    const int count = static_cast<int>(nodes.size());
    std::vector<int> order(count, -1), low(count, 0), component(count, -1), stack;
    std::vector<bool> onStack(count);
    int next = 0, components = 0;
    std::function<void(int)> visit = [&](int node) {
        order[node] = low[node] = next++;
        stack.push_back(node);
        onStack[node] = true;
        for (const int to : edges[node]) {
            if (order[to] < 0) { visit(to); low[node] = (std::min)(low[node], low[to]); }
            else if (onStack[to]) low[node] = (std::min)(low[node], order[to]);
        }
        if (low[node] != order[node]) return;
        for (;;) {
            const int member = stack.back();
            stack.pop_back();
            onStack[member] = false;
            component[member] = components;
            if (member == node) break;
        }
        ++components;
    };
    for (int node = 0; node < count; ++node) if (order[node] < 0) visit(node);

    std::vector<std::vector<int>> members(components);
    for (int node = 0; node < count; ++node) members[component[node]].push_back(node);
    std::vector<Loop> loops;
    for (const auto& group : members) {
        if (group.size() < 2 && !(group.size() == 1 && selfEdge[group[0]])) continue;
        Loop loop;
        for (const int node : group) loop.nodeIds.push_back(nodes[node].id);
        std::sort(loop.nodeIds.begin(), loop.nodeIds.end());
        const int id = component[group[0]];
        for (std::size_t route = 0; route < routes.size(); ++route)
            if (component[ends[route].first] == id && component[ends[route].second] == id)
                loop.routeIds.push_back(routes[route].id);
        std::vector<bool> seen(count);
        std::vector<int> pending(group.begin(), group.end());
        for (const int node : group) seen[node] = true;
        while (!pending.empty() && !loop.hasExit) {
            const int node = pending.back();
            pending.pop_back();
            loop.hasExit = nodes[node].exit;
            for (const int to : edges[node]) if (!seen[to]) { seen[to] = true; pending.push_back(to); }
        }
        loops.push_back(std::move(loop));
    }
    std::sort(loops.begin(), loops.end(), [](const Loop& a, const Loop& b) { return a.nodeIds < b.nodeIds; });
    return loops;
}

}
