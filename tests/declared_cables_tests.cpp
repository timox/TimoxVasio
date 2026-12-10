#include "declared_cables.h"

#include <cstdio>

using namespace DeclaredCables;

namespace {
int failures = 0;
void check(bool ok, const char* what) {
    if (!ok) { std::fprintf(stderr, "FAIL: %s\n", what); ++failures; }
}
}

int main() {
    const auto pid = GetCurrentProcessId();
    auto mapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!mapping) return 2;
    mapping->SetEngineAttached(true);
    VasioClientSnapshot client{{1, pid, L"Renoise.exe"}, std::shared_ptr<AudioClientMapping>(std::move(mapping))};
    const auto start = IdentityOf(client).processStart;
    const std::vector<VasioClientSnapshot> clients{client};
    const auto runtime = "virtual:TimoxVasio:" + std::to_string(pid) + ":output:1";
    const auto stored = "virtual:TimoxVasio:" + std::to_string(pid) + "@" + std::to_string(start) + ":output:1";
    const std::string device = "physical:{drv}:output:1";

    // Nothing declared: nothing added.
    check(NewRoutes({}, {}, clients, 5).empty(), "no cable, no new connection");

    // Absent cable: added with a generated id and its own gain and mute.
    auto added = NewRoutes({}, {{runtime, device, -6.0, true}}, clients, 1000);
    check(added.size() == 1 && added[0].id == "route-1000-0" && added[0].sourceEndpointId == runtime &&
        added[0].destinationEndpointId == device && added[0].gainDb == -6.0 && added[0].mute, "absent cable is added");

    // Already present, in either ID form: silently not added.
    const std::vector<AudioRoute> existing{{"a", stored, device, 0.0, false}};
    check(NewRoutes(existing, {{runtime, device, 0.0, false}}, clients, 1).empty(), "runtime form of a stored cable is present");
    check(NewRoutes(existing, {{stored, device, 3.0, true}}, clients, 1).empty(), "stored form is present, gain ignored");
    const std::vector<AudioRoute> runtimeExisting{{"b", runtime, device, 0.0, false}};
    check(NewRoutes(runtimeExisting, {{stored, device, 0.0, false}}, clients, 1).empty(), "stored cable vs runtime route");

    // Repeats in the declaration collapse; present and new mix; ids never collide.
    const auto mixed = NewRoutes({{"route-7-1", "physical:x:input:1", device, 0.0, false}},
        {{runtime, device, 0.0, false}, {stored, device, 0.0, false}, {"physical:x:input:1", device, 0.0, false},
         {runtime, "physical:{drv}:output:2", 0.0, false}}, clients, 7);
    check(mixed.size() == 2 && mixed[0].destinationEndpointId == device &&
        mixed[1].destinationEndpointId == "physical:{drv}:output:2", "only absent, distinct cables are added");
    check(mixed.size() == 2 && mixed[0].id != mixed[1].id && mixed[0].id != "route-7-1" && mixed[1].id != "route-7-1",
        "generated ids are unique");

    // Gain bounds are those of every connection.
    check(ValidGainDb(-120.0) && ValidGainDb(24.0) && !ValidGainDb(24.5) && !ValidGainDb(-121.0) &&
        !ValidGainDb(std::nan("")), "gain bounds");

    // A stale publication is refused before any cable is added.
    check(RevisionIsStale(true, 5, 5) && RevisionIsStale(true, 5, 4), "same or older revision of one connection is stale");
    check(!RevisionIsStale(true, 5, 6) && !RevisionIsStale(false, 9, 1), "newer revision or another connection is not stale");

    if (failures) return 1;
    std::puts("PASS: declared cables");
    return 0;
}
