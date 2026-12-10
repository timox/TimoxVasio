// Applying a profile graph: explicit bindings only, verified against the bound processes, adaptation
// proposed and never imposed silently, connections created only on channels actually open.
// No engine process is started: the controller runs in this process with a temporary configuration,
// and the ASIO client is this process's own mapping.
#include "audio_controller.h"
#include "audio_configuration_store.h"
#include "profile_graph.h"
#include "vasio_client_manager.h"

#include <windows.h>

#include <algorithm>
#include <cstdio>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

// Plays the host side of an ASIO client inside this process: the manager tracks it as attached.
struct IsolatedAsioClients {
    // The host's side (the driver's mapping); the engine's side is returned.
    static inline std::unique_ptr<AudioClientMapping> host;
    static std::shared_ptr<AudioClientMapping> attach(VasioClientManager& clients, const std::wstring& name) {
        host = AudioClientMapping::CreateClient(1, GetCurrentProcessId(), 48000, 256);
        if (!host) return {};
        std::shared_ptr<AudioClientMapping> control(AudioClientMapping::OpenEngine(1, GetCurrentProcessId(), 0));
        if (!control) return {};
        control->SetAnnouncedChannels(8, 8);
        control->SetEngineAttached(true);
        std::lock_guard<std::mutex> lock(clients.mutex_);
        clients.clients_.push_back({{1, GetCurrentProcessId(), name}, control, control});
        return control;
    }
    static void changed(VasioClientManager& clients) {
        { std::lock_guard<std::mutex> lock(clients.mutex_); }
        SetEvent(clients.changedEvent_);
    }
    static void end(VasioClientManager& clients, ClientIdentity identity) {
        {
            std::lock_guard<std::mutex> lock(clients.mutex_);
            clients.clients_.clear();
            clients.ended_.push_back({identity, L"Renoise.exe"});
        }
        SetEvent(clients.changedEvent_);
    }
};

namespace {
bool require(bool condition, const char* message) {
    if (!condition) std::fprintf(stderr, "FAIL: %s\n", message);
    return condition;
}

template <typename Condition>
bool waitFor(Condition condition) {
    const auto deadline = GetTickCount64() + 5000;
    while (!condition()) {
        if (GetTickCount64() > deadline) return false;
        Sleep(10);
    }
    return true;
}

std::wstring temporaryPath(const wchar_t* suffix) {
    wchar_t directory[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory)) return {};
    return std::wstring(directory) + L"TimoxVasio-profile-apply-" + std::to_wstring(GetCurrentProcessId()) + suffix;
}

AudioClientMapping::ChannelMask mask(std::initializer_list<std::uint32_t> channels) {
    AudioClientMapping::ChannelMask result{};
    for (const auto channel : channels) result[(channel - 1) / 64] |= std::uint64_t{1} << ((channel - 1) % 64);
    return result;
}

// daw (Renoise, 2 in / 4 out) plays into the speakers; the test signal feeds the DAW's input 1.
ProfileGraph liveProfile() {
    ProfileGraph graph;
    graph.id = "live";
    graph.name = "Live";
    graph.nodes = {{"daw", "asio-client", "Renoise.exe", 2, 4}, {"out", "physical-output", "", 0, 8},
        {"tone", "test-signal", "", 0, 0}};
    graph.connections = {{"daw", 1, "out", 1, -3.0, false}, {"daw", 2, "out", 2, 0.0, false},
        {"tone", 1, "daw", 1, 0.0, true}};
    return graph;
}

const ClientIdentity kRenoise{4242, 1000};

ProfileProcessView renoise(std::uint32_t inputs, std::uint32_t outputs) {
    ProfileProcessView view;
    view.identity = kRenoise;
    view.executableName = "Renoise.exe";
    view.inputChannels = inputs;
    view.outputChannels = outputs;
    for (std::uint32_t channel = 1; channel <= inputs; ++channel) view.openInputs.insert(channel);
    for (std::uint32_t channel = 1; channel <= outputs; ++channel) view.openOutputs.insert(channel);
    return view;
}

std::vector<ProfileBinding> bindAll() {
    return {{"daw", kRenoise, std::nullopt}, {"out", std::nullopt, std::string("speakers")}};
}

bool hasMismatch(const ProfileApplyPlan& plan, const std::string& node, const std::string& kind) {
    return std::any_of(plan.mismatches.begin(), plan.mismatches.end(),
        [&](const ProfileNodeMismatch& item) { return item.nodeId == node && item.kind == kind; });
}

std::string virtualPort(ClientIdentity identity, const char* direction, int channel) {
    return "virtual:TimoxVasio:" + std::to_string(identity.pid) + "@" + std::to_string(identity.processStart) + ":" +
        direction + ":" + std::to_string(channel);
}

bool planTests() {
    bool passed = true;
    const auto profile = liveProfile();
    using Outcome = ProfileApplyPlan::Outcome;

    // Nothing is ever bound without explicit bindings, even when a process with that name runs.
    const auto unbound = ProfileGraphs::Plan(profile, {}, {renoise(2, 4)});
    passed = require(unbound.outcome == Outcome::Mismatch && hasMismatch(unbound, "daw", "not-bound") &&
        hasMismatch(unbound, "out", "not-bound") && unbound.routes.empty() && unbound.channels.empty(),
        "without bindings no node is bound and nothing is planned") && passed;

    // Matching process: the same channel numbers, connections between the bound PIDs, no question.
    auto view = renoise(2, 4);
    view.executableName = "renoise.EXE";
    const auto ready = ProfileGraphs::Plan(profile, bindAll(), {view});
    passed = require(ready.outcome == Outcome::Ready && ready.mismatches.empty(), "a matching process applies without question") && passed;
    passed = require(ready.routes.size() == 3 &&
        ready.routes[0].route.sourceEndpointId == virtualPort(kRenoise, "output", 1) &&
        ready.routes[0].route.destinationEndpointId == "physical:speakers:output:1" && ready.routes[0].route.gainDb == -3.0 &&
        ready.routes[1].route.sourceEndpointId == virtualPort(kRenoise, "output", 2) &&
        ready.routes[2].route.sourceEndpointId == "test-signal:source" &&
        ready.routes[2].route.destinationEndpointId == virtualPort(kRenoise, "input", 1) && ready.routes[2].route.mute,
        "connections are placed on the bound PID and driver, same channel numbers") && passed;
    passed = require(ready.channels.size() == 1 && ready.channels[0].imposedInputs == 2 && ready.channels[0].imposedOutputs == 4,
        "the bound client keeps the node's channels") && passed;

    // Process name differs: an error about the user's binding, never a search.
    auto other = renoise(2, 4);
    other.executableName = "Reaper.exe";
    const auto wrongName = ProfileGraphs::Plan(profile, bindAll(), {other});
    passed = require(wrongName.outcome == Outcome::ProcessMismatch && hasMismatch(wrongName, "daw", "process-name"),
        "a different executable name is PROFILE_PROCESS_MISMATCH") && passed;

    // Absent process (also: the same PID with another start time is another process).
    const auto absent = ProfileGraphs::Plan(profile, bindAll(), {});
    passed = require(absent.outcome == Outcome::Mismatch && hasMismatch(absent, "daw", "process-absent"),
        "an absent process is refused") && passed;
    auto reused = renoise(2, 4);
    reused.identity.processStart += 1;
    passed = require(hasMismatch(ProfileGraphs::Plan(profile, bindAll(), {reused}), "daw", "process-absent"),
        "a reused PID is not the bound process") && passed;

    // Binding errors.
    auto wrongKind = bindAll();
    wrongKind[0] = {"daw", std::nullopt, std::string("speakers")};
    passed = require(hasMismatch(ProfileGraphs::Plan(profile, wrongKind, {renoise(2, 4)}), "daw", "node-type"),
        "a driver bound to an ASIO client node is a node-type mismatch") && passed;
    auto unknown = bindAll();
    unknown.push_back({"ghost", kRenoise, std::nullopt});
    passed = require(hasMismatch(ProfileGraphs::Plan(profile, unknown, {renoise(2, 4)}), "ghost", "unknown-node"),
        "a binding for an absent node is refused") && passed;
    auto twoNodes = profile;
    twoNodes.nodes.push_back({"daw2", "asio-client", "Renoise.exe", 2, 4});
    auto twice = bindAll();
    twice.push_back({"daw2", kRenoise, std::nullopt});
    passed = require(hasMismatch(ProfileGraphs::Plan(twoNodes, twice, {renoise(2, 4)}), "daw2", "bound-twice"),
        "one process cannot carry two nodes") && passed;
    auto withBridge = profile;
    withBridge.nodes.push_back({"cap", "wasapi-capture", "", 2, 0});
    auto bridgeBound = bindAll();
    bridgeBound.push_back({"cap", std::nullopt, std::string("x")});
    const auto bridge = ProfileGraphs::Plan(withBridge, bridgeBound, {renoise(2, 4)});
    passed = require(bridge.outcome == Outcome::Mismatch && hasMismatch(bridge, "cap", "type-not-bindable"),
        "WASAPI nodes are not bindable yet") && passed;

    // Another number of ports: nothing planned to run, a proposal per node with current and imposed ports.
    const auto adapt = ProfileGraphs::Plan(profile, bindAll(), {renoise(8, 8)});
    passed = require(adapt.outcome == Outcome::AdaptationRequired && !adapt.proposalId.empty() &&
        adapt.channels.size() == 1 && adapt.channels[0].nodeId == "daw" && adapt.channels[0].processInputs == 8 &&
        adapt.channels[0].imposedInputs == 2 && adapt.channels[0].processOutputs == 8 && adapt.channels[0].imposedOutputs == 4,
        "other port counts are PROFILE_ADAPTATION_REQUIRED with current and imposed ports") && passed;
    passed = require(ProfileGraphs::Plan(profile, bindAll(), {renoise(8, 8)}).proposalId == adapt.proposalId,
        "the proposal of an unchanged state is the same") && passed;
    passed = require(ProfileGraphs::Plan(profile, bindAll(), {renoise(6, 8)}).proposalId != adapt.proposalId,
        "another channel count is another proposal") && passed;
    auto louder = profile;
    louder.connections[0].gainDb = 0.0;
    passed = require(ProfileGraphs::Plan(louder, bindAll(), {renoise(8, 8)}).proposalId != adapt.proposalId,
        "another profile content is another proposal") && passed;
    auto otherDriver = bindAll();
    otherDriver[1].physicalDriverId = "headphones";
    passed = require(ProfileGraphs::Plan(profile, otherDriver, {renoise(8, 8)}).proposalId != adapt.proposalId,
        "other bindings are another proposal") && passed;

    // Accepted adaptation: exactly the proposal, open channels not required yet.
    const auto accepted = ProfileGraphs::Plan(profile, bindAll(), {renoise(8, 8)}, true);
    passed = require(accepted.outcome == Outcome::Ready && accepted.proposalId == adapt.proposalId &&
        accepted.channels.size() == 1 && accepted.channels[0].imposedInputs == 2 && accepted.channels[0].imposedOutputs == 4 &&
        accepted.routes.size() == 3, "an accepted adaptation plans exactly the proposal") && passed;

    // Same port counts but a used channel not open: point unavailable.
    auto partly = renoise(2, 4);
    partly.openOutputs = {1};
    const auto closed = ProfileGraphs::Plan(profile, bindAll(), {partly});
    passed = require(closed.outcome == Outcome::Mismatch && hasMismatch(closed, "daw", "endpoint-unavailable"),
        "a connection end on a channel not open is refused") && passed;

    // Pending application: complete only once the imposed channels are really open.
    PendingProfileApplication pending;
    pending.profileId = "live";
    pending.nodes = {{"daw", kRenoise, 2, 4}};
    for (const auto& planned : accepted.routes) pending.routes.push_back(planned.route);
    passed = require(!ProfileGraphs::PendingReady(pending, {renoise(8, 8)}), "old announced channels: not ready") && passed;
    auto announcedOnly = renoise(8, 8);
    announcedOnly.inputChannels = 2;
    announcedOnly.outputChannels = 4;
    passed = require(!ProfileGraphs::PendingReady(pending, {announcedOnly}),
        "announced but the host still has its old channels open: not ready") && passed;
    auto reopened = renoise(2, 4);
    reopened.openInputs = {1};
    reopened.openOutputs = {1, 2};
    passed = require(ProfileGraphs::PendingReady(pending, {reopened}), "reopened with the used channels: ready") && passed;
    reopened.openOutputs = {1};
    passed = require(!ProfileGraphs::PendingReady(pending, {reopened}), "a used channel still closed: not ready") && passed;
    passed = require(!ProfileGraphs::PendingReady(pending, {}), "a detached client: not ready") && passed;
    return passed;
}

bool controllerTests() {
    bool passed = true;
    const auto configuration = temporaryPath(L"-configuration.json");
    const auto profiles = temporaryPath(L"-profile-graphs.json");
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    AudioControllerConfiguration stored;
    stored.clockSource = AudioClockSource::Software;
    stored.sampleRate = 48000;
    stored.bufferFrames = 256;
    std::string error;
    if (!AudioConfigurationStore(configuration).Save(stored, error)) return require(false, "configuration fixture");

    VasioClientManager clients;
    AudioController controller(clients, configuration, profiles);
    std::mutex linesMutex;
    std::vector<std::string> lines;
    controller.SetEventSink([&](bool, const std::string& line) {
        std::lock_guard<std::mutex> lock(linesMutex);
        lines.push_back(line);
    });
    passed = require(controller.Start(), "controller starts") && passed;
    const auto acceptAll = [](const AudioRoute&, const std::vector<VasioClientSnapshot>&, bool) -> std::optional<std::string> {
        return std::nullopt;
    };
    const auto request = [](std::vector<ProfileBinding> bindings) {
        ProfileApplyRequest result;
        result.profileId = "live";
        result.bindings = std::move(bindings);
        return result;
    };
    using Code = ProfileApplyResult::Code;

    passed = require(controller.ApplyProfile(request({}), acceptAll).code == Code::NotFound, "an unknown profile is not found") && passed;
    passed = require(controller.PutProfile(liveProfile()).success, "the profile is saved through the controller") && passed;
    const auto catalogue = controller.ListProfiles("renoise");
    passed = require(catalogue.success && catalogue.profiles.size() == 1, "the catalogue finds it by application") && passed;

    const auto revision = controller.Snapshot().configurationRevision;
    const auto nothing = controller.ApplyProfile(request({}), acceptAll);
    passed = require(nothing.code == Code::Mismatch && controller.Snapshot().configurationRevision == revision &&
        controller.Snapshot().configuredRoutes.empty(), "no bindings: refused, nothing applied") && passed;

    const auto attached = IsolatedAsioClients::attach(clients, L"Renoise.exe");
    passed = require(attached != nullptr, "an in-process ASIO client is attached") && passed;
    if (!attached) { controller.Stop(); return passed; }
    const ClientIdentity self{GetCurrentProcessId(), attached->ProcessCreationTime()};
    const std::vector<ProfileBinding> bindings{{"daw", self, std::nullopt}, {"out", std::nullopt, std::string("speakers")}};

    // A process that is gone (here: another start time) is refused without any partial state.
    const auto gone = controller.ApplyProfile(request({{"daw", ClientIdentity{self.pid, self.processStart + 1}, std::nullopt},
        {"out", std::nullopt, std::string("speakers")}}), acceptAll);
    passed = require(gone.code == Code::Mismatch && attached->AnnouncedChannels() == std::make_pair(8L, 8L) &&
        controller.Snapshot().configurationRevision == revision, "a vanished process: refused, nothing changed") && passed;

    // Wrong process name: refused, nothing applied.
    {
        auto renamed = liveProfile();
        renamed.id = "reaper";
        renamed.nodes[0].targetApplication = "Reaper.exe";
        controller.PutProfile(renamed);
        auto wrong = request(bindings);
        wrong.profileId = "reaper";
        const auto result = controller.ApplyProfile(wrong, acceptAll);
        passed = require(result.code == Code::ProcessMismatch && result.mismatches.size() == 1 &&
            attached->AnnouncedChannels() == std::make_pair(8L, 8L) && controller.Snapshot().configurationRevision == revision,
            "PROFILE_PROCESS_MISMATCH applies nothing") && passed;
    }

    // 8/8 announced, the node wants 2/4: a proposal, nothing applied.
    const auto proposal = controller.ApplyProfile(request(bindings), acceptAll);
    passed = require(proposal.code == Code::AdaptationRequired && !proposal.proposalId.empty() &&
        proposal.adaptations.size() == 1 && proposal.adaptations[0].processInputs == 8 && proposal.adaptations[0].imposedOutputs == 4 &&
        attached->AnnouncedChannels() == std::make_pair(8L, 8L) && controller.Snapshot().configurationRevision == revision,
        "PROFILE_ADAPTATION_REQUIRED applies nothing") && passed;

    // A token never issued, or a state changed since, is PROPOSAL_STALE.
    auto forged = request(bindings);
    forged.acceptProposalId = "0000";
    passed = require(controller.ApplyProfile(forged, acceptAll).code == Code::ProposalStale, "a forged proposal is stale") && passed;
    attached->SetAnnouncedChannels(6, 8);
    auto stale = request(bindings);
    stale.acceptProposalId = proposal.proposalId;
    passed = require(controller.ApplyProfile(stale, acceptAll).code == Code::ProposalStale &&
        attached->AnnouncedChannels() == std::make_pair(6L, 8L), "a changed state makes the proposal stale, nothing applied") && passed;
    attached->SetAnnouncedChannels(8, 8);

    // Accepted: the channels are imposed, the connections wait for the host to reopen.
    auto accept = request(bindings);
    accept.acceptProposalId = proposal.proposalId;
    const auto waiting = controller.ApplyProfile(accept, acceptAll);
    passed = require(waiting.code == Code::WaitingForClientReset, "accepted: waiting for the client reset") && passed;
    passed = require(attached->AnnouncedChannels() == std::make_pair(2L, 4L), "the imposed channels are announced") && passed;
    const auto pendingState = controller.Snapshot();
    passed = require(pendingState.configuredRoutes.empty() && pendingState.configurationRevision == revision &&
        pendingState.pendingProfileApplications.size() == 1 && pendingState.pendingProfileApplications[0].profileId == "live",
        "no connection before the channels are open; the wait is visible in state") && passed;

    // The host still has its old 8 channels open: still waiting.
    IsolatedAsioClients::host->SetActiveChannels(mask({1, 2, 3, 4, 5, 6, 7, 8}), mask({1, 2, 3, 4, 5, 6, 7, 8}));
    IsolatedAsioClients::changed(clients);
    controller.EnumeratePhysicalDrivers();   // a queued command: the client change was handled before it
    passed = require(controller.Snapshot().configuredRoutes.empty() &&
        controller.Snapshot().pendingProfileApplications.size() == 1, "old channels open: still no connection") && passed;

    // The host reopened with the imposed channels: the connections are created in one revision.
    IsolatedAsioClients::host->SetActiveChannels(mask({1, 2}), mask({1, 2, 3, 4}));
    IsolatedAsioClients::changed(clients);
    passed = require(waitFor([&] { return controller.Snapshot().configuredRoutes.size() == 3; }),
        "the connections are created once the channels are really open") && passed;
    const auto applied = controller.Snapshot();
    passed = require(applied.configurationRevision == revision + 1 && applied.pendingProfileApplications.empty(),
        "one revision, and the wait is over") && passed;
    if (applied.configuredRoutes.size() == 3)
        passed = require(applied.configuredRoutes[0].sourceEndpointId == virtualPort(self, "output", 1) &&
            applied.configuredRoutes[0].destinationEndpointId == "physical:speakers:output:1",
            "connections run between the bound PID and the bound driver") && passed;

    // Matching application now (2/4 announced, channels open): applied at once, nothing new to add.
    const auto again = controller.ApplyProfile(request(bindings), acceptAll);
    passed = require(again.code == Code::Applied && controller.Snapshot().configurationRevision == revision + 1,
        "a matching application with every connection present makes no new revision") && passed;

    // The route check of the server refuses an end: endpoint-unavailable, nothing applied.
    const auto refuseDriver = [](const AudioRoute& route, const std::vector<VasioClientSnapshot>&, bool) -> std::optional<std::string> {
        if (route.destinationEndpointId.rfind("physical:", 0) == 0) return std::string("Endpoint unavailable");
        return std::nullopt;
    };
    auto other = liveProfile();
    other.id = "other";
    other.connections[0].destinationChannel = 3;
    controller.PutProfile(other);
    auto unavailable = request(bindings);
    unavailable.profileId = "other";
    const auto refused = controller.ApplyProfile(unavailable, refuseDriver);
    passed = require(refused.code == Code::Mismatch && std::any_of(refused.mismatches.begin(), refused.mismatches.end(),
        [](const ProfileNodeMismatch& item) { return item.nodeId == "out" && item.kind == "endpoint-unavailable"; }) &&
        controller.Snapshot().configurationRevision == revision + 1, "an unavailable physical point is refused") && passed;

    // A stale expected revision is a conflict.
    auto conflict = request(bindings);
    conflict.expectedConfigurationRevision = revision;
    passed = require(controller.ApplyProfile(conflict, acceptAll).code == Code::Conflict, "a stale revision is a conflict") && passed;

    // A pending application is dropped when its process ends.
    attached->SetAnnouncedChannels(8, 8);
    IsolatedAsioClients::host->SetActiveChannels(mask({1, 2, 3, 4, 5, 6, 7, 8}), mask({1, 2, 3, 4, 5, 6, 7, 8}));
    auto otherProposal = controller.ApplyProfile(unavailable, acceptAll);
    passed = require(otherProposal.code == Code::AdaptationRequired, "a second proposal") && passed;
    unavailable.acceptProposalId = otherProposal.proposalId;
    passed = require(controller.ApplyProfile(unavailable, acceptAll).code == Code::WaitingForClientReset &&
        controller.Snapshot().pendingProfileApplications.size() == 1, "a second wait") && passed;
    IsolatedAsioClients::end(clients, self);
    passed = require(waitFor([&] { return controller.Snapshot().pendingProfileApplications.empty(); }),
        "the wait of an ended process is dropped") && passed;
    {
        std::lock_guard<std::mutex> lock(linesMutex);
        passed = require(std::any_of(lines.begin(), lines.end(), [](const std::string& line) {
            return line.find("Profile other") != std::string::npos && line.find("abandoned") != std::string::npos;
        }), "the drop is logged") && passed;
    }
    controller.Stop();
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    return passed;
}
}

int wmain() {
    bool passed = planTests();
    passed = controllerTests() && passed;
    if (passed) std::puts("PASS: profiles apply only with explicit bindings, verified, adapted on acceptance, connected on open channels");
    return passed ? 0 : 1;
}
