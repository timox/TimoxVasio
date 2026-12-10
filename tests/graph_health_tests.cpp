#include "graph_health.h"

#include <cstdio>

using namespace GraphHealth;

namespace {
int failures = 0;
void check(bool ok, const char* what) {
    if (!ok) { std::fprintf(stderr, "FAIL: %s\n", what); ++failures; }
}
const ConnectionPoint* find(const std::vector<ConnectionPoint>& points, const std::string& id) {
    for (const auto& point : points) if (point.endpointId == id) return &point;
    return nullptr;
}
}

int main() {
    const auto pid = GetCurrentProcessId();
    auto mapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!mapping) return 2;
    mapping->SetEngineAttached(true);
    VasioClientSnapshot client{{1, pid, L"Renoise.exe"}, std::shared_ptr<AudioClientMapping>(std::move(mapping))};
    AudioClientMapping::ChannelMask inputs{}, outputs{};
    inputs[0] = 0x3; // inputs 1 and 2 open
    outputs[0] = 0x1;
    if (!client.mapping->SetActiveChannels(inputs, outputs)) return 2;
    const auto identity = IdentityOf(client);
    const auto runtime = [&](const char* port) { return "virtual:TimoxVasio:" + std::to_string(pid) + ":" + port; };
    const auto stored = [&](const char* port) {
        return "virtual:TimoxVasio:" + std::to_string(pid) + "@" + std::to_string(identity.processStart) + ":" + port;
    };
    const std::string gone = "virtual:TimoxVasio:4242@777:output:1";
    const std::string device = "physical:{drv}:output:1";

    Snapshot snapshot;
    snapshot.clients = {client};
    snapshot.present = {device, "physical:{drv}:output:2"};
    snapshot.routes = {
        {"open", stored("output:1"), device, 0.0, false},
        {"again", stored("output:1"), "physical:{drv}:output:2", 0.0, false}, // same port, other destination
        {"closed", stored("input:9"), device, 0.0, false},
        {"dead", gone, device, 0.0, false},
        {"orphan", stored("output:1"), "physical:{drv}:output:77", 0.0, false},
        {"dup", stored("output:1"), device, 0.0, false},
    };

    // Open port: available, even when it carries connections; routeIds lists them.
    const auto points = ConnectionPointsFor(identity, snapshot);
    const auto out1 = find(points, runtime("output:1"));
    check(out1 && out1->state == PointState::Available && !out1->reason, "open port is available");
    check(out1 && out1->routeIds == std::vector<std::string>{"open", "again", "orphan", "dup"},
        "carried connections accumulate and are listed");
    const auto in2 = find(points, runtime("input:2"));
    check(in2 && in2->state == PointState::Available && in2->routeIds.empty(), "free open port is available");
    // Channel not open: unavailable with its reason; not offered when nothing names it.
    const auto in9 = find(points, runtime("input:9"));
    check(in9 && in9->state == PointState::Unavailable && in9->reason &&
        in9->reason->find("input 9") != std::string::npos && in9->routeIds == std::vector<std::string>{"closed"},
        "unopened named channel is unavailable with a reason");
    check(!find(points, runtime("input:3")) && !find(points, runtime("output:2")), "unopened free channel is not offered");
    check(ConnectionPointsFor({4242, 777}, snapshot).size() == 1 &&
        ConnectionPointsFor({4242, 777}, snapshot)[0].state == PointState::Unavailable, "dead process point is unavailable");

    // Devices.
    const auto devices = ConnectionPointsForDevices(snapshot);
    const auto dev = find(devices, device);
    check(dev && dev->state == PointState::Available && dev->routeIds.size() == 4 && dev->channel == 1, "device point");
    const auto missing = find(devices, "physical:{drv}:output:77");
    check(missing && missing->state == PointState::Unavailable && missing->reason, "absent device point is unavailable");

    // Route health.
    const auto health = AssessRoutes(snapshot.routes, snapshot);
    const auto of = [&](const char* id) -> const RouteHealthReport& {
        for (const auto& report : health) if (report.routeId == id) return report;
        static const RouteHealthReport none{"", RouteHealth::Orphan, ""};
        return none;
    };
    check(of("open").health == RouteHealth::Active, "open route is active");
    check(of("again").health == RouteHealth::Active, "same source, other destination is not a duplicate");
    check(of("closed").health == RouteHealth::Unusable && of("closed").reason.find("input:9") != std::string::npos,
        "route to an unopened channel is unusable and names the port");
    check(of("dead").health == RouteHealth::Dead, "route of an ended process is dead");
    check(of("orphan").health == RouteHealth::Orphan, "route with an absent end is orphan");
    check(of("dup").health == RouteHealth::Duplicate && of("dup").reason.find("open") != std::string::npos,
        "second route on the same pair is duplicate and names the first");
    check(FirstDuplicate(snapshot.routes) == 5, "FirstDuplicate finds the later route");
    check(FirstDuplicate({snapshot.routes[0], snapshot.routes[1]}) == -1, "no duplicate");
    const auto unparsable = AssessRoutes({{"bad", "virtual:TimoxVasio:app:x:input:1", device, 0.0, false}}, snapshot);
    check(unparsable[0].health == RouteHealth::Orphan, "unparsable virtual endpoint is orphan");

    // Node health.
    const auto nodes = AssessNodes(snapshot);
    const auto alive = [&](const std::string& id) -> int {
        for (const auto& node : nodes) if (node.nodeId == id) return node.alive ? 1 : 0;
        return -1;
    };
    check(alive(NodeIdOf(identity)) == 1, "attached process node is alive");
    check(alive("process:4242@777") == 0, "ended process node is dead");
    check(alive("physical:{drv}") == 1, "present physical driver is alive");

    // Runtime and stored forms of one port are one connection.
    check(FirstDuplicateCanonical({{"a", runtime("output:1"), device, 0.0, false},
        {"b", stored("output:1"), device, 0.0, false}}, {client}) == 1, "mixed runtime/stored forms are a duplicate");
    check(FirstDuplicateCanonical({{"a", runtime("output:1"), device, 0.0, false},
        {"b", stored("output:1"), "physical:{drv}:output:2", 0.0, false}}, {client}) == -1, "distinct pairs are not duplicates");

    // A configured bridge that is not running waits: unusable, never orphan; its node follows its status.
    Snapshot waiting;
    waiting.bridges["b1"] = {false, "deviceLost"};
    waiting.routes = {{"w", "wasapi:b1:input:1", device, 0.0, false}, {"x", "wasapi:other:input:1", device, 0.0, false},
        {"n", "native:windows:input:1", device, 0.0, false}};
    waiting.present = {device};
    const auto waitHealth = AssessRoutes(waiting.routes, waiting);
    check(waitHealth[0].health == RouteHealth::Unusable && waitHealth[0].reason.find("deviceLost") != std::string::npos,
        "route to a stopped configured bridge is unusable with its status");
    check(waitHealth[1].health == RouteHealth::Orphan, "route to an unconfigured bridge is orphan");
    check(waitHealth[2].health == RouteHealth::Unusable, "route to a known native port that is not running is unusable");
    const auto waitPoints = ConnectionPointsForDevices(waiting);
    check(find(waitPoints, "wasapi:b1:input:1") && find(waitPoints, "wasapi:b1:input:1")->reason->find("deviceLost") != std::string::npos,
        "stopped bridge point is unavailable with the bridge status");
    bool bridgeDead = false;
    for (const auto& node : AssessNodes(waiting)) bridgeDead = bridgeDead || (node.nodeId == "bridge:b1" && !node.alive);
    check(bridgeDead, "stopped configured bridge node is dead");

    if (failures) return 1;
    std::puts("GraphHealthTests passed");
    return 0;
}
