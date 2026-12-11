#include "persistent_routes.h"
#include "audio_transport.h"

#include <cstdio>

int main() {
    const std::vector<AudioRoute> nativeRoutes{
        {"native", "native:windows:input:1", "native:windows:output:2", 0.0, false}};
    if (!PersistentRoutes::ResolveForClock(nativeRoutes, {}, std::nullopt).empty()) {
        std::fputs("FAIL: unavailable native route was activated\n", stderr);
        return 1;
    }
    const auto generation = [](std::uint64_t epoch) {
        return std::make_shared<NativeAudioGeneration>(NativeAudioGeneration{epoch, 7,
            std::make_shared<WasapiBridgeIo>(WasapiBridgeFormat{WasapiBridgeDirection::Capture, 2, 48000, 256, epoch, 1024}),
            std::make_shared<WasapiBridgeIo>(WasapiBridgeFormat{WasapiBridgeDirection::Render, 2, 48000, 256, epoch, 1024})});
    };
    std::string nativeError;
    const auto storedNative = PersistentRoutes::ToDurable(nativeRoutes, {}, nativeError);
    for (const auto epoch : {1u, 2u}) {
        const auto restored = PersistentRoutes::ResolveForClock(storedNative, {}, std::nullopt, {}, {{"windows", generation(epoch)}});
        if (!nativeError.empty() || restored.size() != 1 || restored[0].sourceEndpointId != nativeRoutes[0].sourceEndpointId ||
            restored[0].destinationEndpointId != nativeRoutes[0].destinationEndpointId) {
            std::fputs("FAIL: native route did not survive a new epoch with the same wire generation\n", stderr);
            return 1;
        }
    }
    for (const auto* invalid : {"native:windows:input:0", "native:windows:input:3", "native:windows:output:01",
            "native:other:input:1", "native:windows:input:1:2", "native:windows:side:1"}) {
        auto malformed = nativeRoutes;
        malformed[0].sourceEndpointId = invalid;
        if (PersistentRoutes::NativeEndpointType(invalid) ||
            !PersistentRoutes::ResolveForClock(malformed, {}, std::nullopt, {}, {{"windows", generation(1)}}).empty()) {
            std::fputs("FAIL: malformed native endpoint accepted\n", stderr);
            return 1;
        }
    }
    if (!PersistentRoutes::ResolveForClock(storedNative, {}, std::nullopt, {}, {{"windows", nullptr}}).empty() ||
        !PersistentRoutes::ResolveForClock(storedNative, {}, std::nullopt).empty() || storedNative.size() != 1) {
        std::fputs("FAIL: removing a native binding lost desired routes or retained active routes\n", stderr);
        return 1;
    }
    const auto pid = GetCurrentProcessId();
    auto mapping = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!mapping) return 2;
    mapping->SetEngineAttached(true);
    VasioClientSnapshot client{{1, pid, L"Renoise.exe"}, std::shared_ptr<AudioClientMapping>(std::move(mapping))};
    const auto start = client.mapping->ProcessCreationTime();
    const auto runtimeId = [](std::uint32_t owner, const char* port) {
        return "virtual:TimoxVasio:" + std::to_string(owner) + ":" + port;
    };
    const auto durableId = [](std::uint32_t owner, std::uint64_t created, const char* port) {
        return "virtual:TimoxVasio:" + std::to_string(owner) + "@" + std::to_string(created) + ":" + port;
    };
    AudioClientMapping::ChannelMask inputs{};
    AudioClientMapping::ChannelMask outputs{};
    inputs[0] = 0xff; // eight inputs open, no profile anywhere
    outputs[0] = 1;
    if (!start || !client.mapping->SetActiveChannels(inputs, outputs)) return 2;

    // (a) 2026-12-09: a live client that opened 8 inputs accepts a connection to input 8.
    if (PersistentRoutes::OpenVirtualEndpointType(runtimeId(pid, "input:8"), {client}) !=
            RoutingEndpointType::VirtualInput ||
        PersistentRoutes::OpenVirtualEndpointType(durableId(pid, start, "input:8"), {client}) !=
            RoutingEndpointType::VirtualInput ||
        PersistentRoutes::OpenVirtualEndpointType(runtimeId(pid, "output:1"), {client}) !=
            RoutingEndpointType::VirtualOutput) {
        std::fputs("FAIL: open channel 8 of a live client was refused\n", stderr);
        return 1;
    }
    // (b) A channel the client has not opened is refused, and the error names that port.
    if (PersistentRoutes::OpenVirtualEndpointType(runtimeId(pid, "input:9"), {client}) ||
        PersistentRoutes::OpenVirtualEndpointType(runtimeId(pid, "output:2"), {client}) ||
        PersistentRoutes::OpenVirtualEndpointType(durableId(pid, start + 1, "input:1"), {client}) ||
        PersistentRoutes::OpenVirtualEndpointType("virtual:TimoxVasio:app:renoise.exe:input:1", {client}) ||
        PersistentRoutes::UnavailablePortError("r9", runtimeId(pid, "input:9")) !=
            "Connection r9 references an unavailable port: " + runtimeId(pid, "input:9")) {
        std::fputs("FAIL: unopened channel accepted or error does not name the port\n", stderr);
        return 1;
    }

    // A route is stored with its process identity, and resolves back to the runtime ID.
    const AudioRoute route{"route-1", runtimeId(pid, "output:1"), "physical:{driver}:output:1", 0.0, false};
    std::string error;
    const auto saved = PersistentRoutes::ToDurable({route}, {client}, error);
    if (saved.size() != 1 || saved[0].sourceEndpointId != durableId(pid, start, "output:1") ||
        saved[0].destinationEndpointId != route.destinationEndpointId) {
        std::fprintf(stderr, "FAIL: route was not stored by pid@processStart: %s\n", error.c_str());
        return 1;
    }
    if (!PersistentRoutes::ToDurable({route}, {}, error).empty() || error.empty()) {
        std::fputs("FAIL: a route of an absent process was stored\n", stderr);
        return 1;
    }
    const auto resolved = PersistentRoutes::ResolveForClock(saved, {client}, std::string("{driver}"));
    if (resolved.size() != 1 || resolved[0].sourceEndpointId != route.sourceEndpointId) {
        std::fputs("FAIL: stored route did not resolve to the live process\n", stderr);
        return 1;
    }

    // (b2) 2026-12-11: Renoise released the driver without exiting; its saved connection stays editable.
    // Only the stored form of a port that a saved connection uses counts; a new or pid-only port does not.
    if (PersistentRoutes::SavedVirtualEndpointType(durableId(pid, start, "output:1"), saved) !=
            RoutingEndpointType::VirtualOutput ||
        PersistentRoutes::SavedVirtualEndpointType(durableId(pid, start, "output:2"), saved) ||
        PersistentRoutes::SavedVirtualEndpointType(runtimeId(pid, "output:1"), saved) ||
        PersistentRoutes::SavedVirtualEndpointType(durableId(pid, start, "output:1"), {})) {
        std::fputs("FAIL: saved connection of a released process is not editable, or a new port was accepted\n", stderr);
        return 1;
    }

    // (c) A second process of the same name receives no connection of the first.
    auto other = AudioClientMapping::CreateClient(1, pid, 48000, 256);
    if (!other) return 2;
    other->SetEngineAttached(true);
    other->SetActiveChannels(inputs, outputs);
    VasioClientSnapshot sameName{{1, pid + 1, L"Renoise.exe"}, std::shared_ptr<AudioClientMapping>(std::move(other))};
    if (!PersistentRoutes::ResolveForClock(saved, {sameName}, std::string("{driver}")).empty()) {
        std::fputs("FAIL: a route followed another process of the same name\n", stderr);
        return 1;
    }
    const auto both = PersistentRoutes::ResolveForClock(saved, {client, sameName}, std::string("{driver}"));
    if (both.size() != 1 || both[0].sourceEndpointId != route.sourceEndpointId) {
        std::fputs("FAIL: a route moved to another process of the same name\n", stderr);
        return 1;
    }

    // (d) Engine restart: the same pid@processStart is restored, a reused pid is ignored.
    const auto reused = durableId(pid, start + 1, "output:1");
    const auto restarted = PersistentRoutes::ResolveForClock(
        {saved[0], {"reused", reused, "physical:{driver}:output:2", 0.0, false}},
        {client}, std::string("{driver}"));
    if (restarted.size() != 1 || restarted[0].id != "route-1" ||
        restarted[0].sourceEndpointId != route.sourceEndpointId) {
        std::fputs("FAIL: restart did not restore the same process or followed a reused pid\n", stderr);
        return 1;
    }

    // Saved executable-name routes are not applied and not converted: they are dropped and counted.
    std::vector<AudioRoute> legacy{saved[0],
        {"old", "virtual:TimoxVasio:app:renoise.exe:output:1", "physical:{driver}:output:1", 0.0, false},
        {"old2", "physical:{driver}:input:1", "virtual:TimoxVasio:app:renoise.exe:slot2:input:1", 0.0, false},
        // A stored pid without its process start would bind to whatever process reuses that pid.
        {"pid-only", runtimeId(pid, "output:1"), "physical:{driver}:output:1", 0.0, false}};
    if (PersistentRoutes::DropLegacyVirtualRoutes(legacy) != 3 || legacy.size() != 1 || legacy[0].id != "route-1") {
        std::fputs("FAIL: legacy executable-name routes were not dropped\n", stderr);
        return 1;
    }
    // Identity resolution for client.routing.publish: processName is never consulted.
    {
        const std::vector<VasioClientSnapshot> attached{client};
        const auto present = ResolveClient(attached, 1, pid, start);
        const auto mismatch = ResolveClient(attached, 1, pid, start + 1);
        const auto absent = ResolveClient(attached, 1, pid, std::nullopt);
        const auto otherPid = ResolveClient(attached, 1, pid + 7, std::nullopt);
        if (present != &attached[0] || mismatch || absent != &attached[0] || otherPid) {
            std::fputs("FAIL: client identity resolution\n", stderr);
            return 1;
        }
    }
    return 0;
}
