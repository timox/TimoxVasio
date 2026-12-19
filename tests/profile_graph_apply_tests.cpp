// Applying a profile graph: explicit bindings only, verified against the bound processes, adaptation
// proposed and never imposed silently, connections created only on channels actually open.
// No engine process is started: the controller runs in this process with a temporary configuration,
// and the ASIO client is this process's own mapping. Like the SDK harness, inject the ASIO catalog
// so software-clock tests do not require a registered driver on the Windows runner.
#include "audio_controller.h"
#include "audio_configuration_store.h"
#include "profile_graph.h"
#include "physical_asio_host.h"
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
    static auto defaults(VasioClientManager& clients, const std::wstring& name) {
        std::lock_guard<std::mutex> lock(clients.mutex_);
        return clients.DefaultsForLocked(name);
    }
    // The host's side (the driver's mapping); the engine's side is returned.
    static inline std::unique_ptr<AudioClientMapping> host;
    static std::shared_ptr<AudioClientMapping> attach(VasioClientManager& clients, const std::wstring& name) {
        host.reset();   // a fresh mapping, not the previous test's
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
    // Another client, of another process (the PID of a running process), kept alive in `others`.
    static inline std::vector<std::unique_ptr<AudioClientMapping>> others;
    static std::shared_ptr<AudioClientMapping> attachProcess(VasioClientManager& clients, std::uint32_t pid,
        const std::wstring& name) {
        auto other = AudioClientMapping::CreateClient(1, pid, 48000, 256);
        if (!other) return {};
        std::shared_ptr<AudioClientMapping> control(AudioClientMapping::OpenEngine(1, pid, 0));
        if (!control) return {};
        control->SetAnnouncedChannels(8, 8);
        control->SetEngineAttached(true);
        others.push_back(std::move(other));
        std::lock_guard<std::mutex> lock(clients.mutex_);
        clients.clients_.push_back({{1, pid, name}, control, control});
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
    AudioController controller(clients, configuration, profiles, [] { return std::make_unique<PhysicalAsioHost>(); });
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

ProfileGraph dawProfile(const char* id, std::uint32_t inputs, std::uint32_t outputs) {
    auto graph = liveProfile();
    graph.id = id;
    graph.nodes[0].inputChannels = inputs;
    graph.nodes[0].outputChannels = outputs;
    return graph;
}

// Refusals and failures after planning leave nothing behind; waits are replaced and dropped.
bool lifecycleTests() {
    bool passed = true;
    const auto configuration = temporaryPath(L"-lifecycle-configuration.json");
    const auto profiles = temporaryPath(L"-lifecycle-profile-graphs.json");
    const auto heldPath = configuration + L".tmp";
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    AudioControllerConfiguration stored;
    stored.clockSource = AudioClockSource::Software;
    stored.sampleRate = 48000;
    stored.bufferFrames = 256;
    std::string error;
    if (!AudioConfigurationStore(configuration).Save(stored, error)) return require(false, "lifecycle configuration fixture");

    VasioClientManager clients;
    AudioController controller(clients, configuration, profiles, [] { return std::make_unique<PhysicalAsioHost>(); });
    std::mutex linesMutex;
    std::vector<std::string> lines;
    controller.SetEventSink([&](bool, const std::string& line) {
        std::lock_guard<std::mutex> lock(linesMutex);
        lines.push_back(line);
    });
    const auto logged = [&](const char* first, const char* second) {
        std::lock_guard<std::mutex> lock(linesMutex);
        return std::any_of(lines.begin(), lines.end(), [&](const std::string& line) {
            return line.find(first) != std::string::npos && line.find(second) != std::string::npos;
        });
    };
    passed = require(controller.Start(), "lifecycle controller starts") && passed;
    const auto acceptAll = [](const AudioRoute&, const std::vector<VasioClientSnapshot>&, bool) -> std::optional<std::string> {
        return std::nullopt;
    };
    using Code = ProfileApplyResult::Code;
    const auto attached = IsolatedAsioClients::attach(clients, L"Renoise.exe");
    passed = require(attached != nullptr, "lifecycle: an in-process ASIO client is attached") && passed;
    if (!attached) { controller.Stop(); return passed; }
    const ClientIdentity self{GetCurrentProcessId(), attached->ProcessCreationTime()};
    const std::vector<ProfileBinding> bindings{{"daw", self, std::nullopt}, {"out", std::nullopt, std::string("speakers")}};
    const auto request = [&](const char* id) {
        ProfileApplyRequest result;
        result.profileId = id;
        result.bindings = bindings;
        return result;
    };
    const auto holdSave = [&] {
        return CreateFileW(heldPath.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    };
    const auto releaseSave = [&](HANDLE held) {
        if (held != INVALID_HANDLE_VALUE) CloseHandle(held);
        DeleteFileW(heldPath.c_str());
    };
    passed = require(controller.PutProfile(liveProfile()).success, "lifecycle: profile saved") && passed;
    const auto revision = controller.Snapshot().configurationRevision;
    IsolatedAsioClients::host->SetActiveChannels(mask({1, 2}), mask({1, 2, 3, 4}));

    // (a) Matching counts (the default announced to a process without counts of its own), then the
    // connections cannot be saved: no override is left on the process.
    clients.SetDefaultChannels(2, 4);
    {
        const auto held = holdSave();
        passed = require(held != INVALID_HANDLE_VALUE, "lifecycle: save failure fixture") && passed;
        const auto failed = controller.ApplyProfile(request("live"), acceptAll);
        releaseSave(held);
        passed = require(failed.code == Code::Failed, "a failed connection save is Failed") && passed;
        passed = require(!clients.ClientChannels(self).has_value() && attached->AnnouncedChannels() == std::make_pair(2L, 4L),
            "a failed application leaves no imposed channels on a matching process") && passed;
        passed = require(controller.Snapshot().configurationRevision == revision && controller.Snapshot().configuredRoutes.empty(),
            "a failed application changes no revision") && passed;
    }

    // (a) Accepted adaptation, ready at once, then the save fails: previous counts back, proposal kept.
    clients.ClearClientChannels(self);
    clients.SetDefaultChannels(8, 8);
    const auto proposal = controller.ApplyProfile(request("live"), acceptAll);
    passed = require(proposal.code == Code::AdaptationRequired, "lifecycle: a proposal") && passed;
    auto accept = request("live");
    accept.acceptProposalId = proposal.proposalId;
    {
        const auto held = holdSave();
        const auto failed = controller.ApplyProfile(accept, acceptAll);
        releaseSave(held);
        passed = require(failed.code == Code::Failed, "an accepted application whose save fails is Failed") && passed;
        passed = require(!clients.ClientChannels(self).has_value() && attached->AnnouncedChannels() == std::make_pair(8L, 8L),
            "the imposed channels are withdrawn: previous counts back") && passed;
        passed = require(controller.Snapshot().configurationRevision == revision && controller.Snapshot().configuredRoutes.empty() &&
            controller.Snapshot().pendingProfileApplications.empty(), "nothing saved and no wait after the failure") && passed;
    }
    const auto retried = controller.ApplyProfile(accept, acceptAll);
    passed = require(retried.code == Code::Applied && controller.Snapshot().configuredRoutes.size() == 3 &&
        controller.Snapshot().configurationRevision == revision + 1, "the proposal is still acceptable after the failure") && passed;

    // (e) A proposal is single-use after success.
    passed = require(controller.ApplyProfile(accept, acceptAll).code == Code::ProposalStale,
        "an accepted proposal cannot be used twice") && passed;

    // (d) A newer application on the same process replaces its wait.
    controller.PutProfile(dawProfile("wide", 4, 6));
    controller.PutProfile(dawProfile("narrow", 3, 5));
    IsolatedAsioClients::host->SetActiveChannels(mask({1, 2, 3, 4, 5, 6, 7, 8}), mask({1, 2, 3, 4, 5, 6, 7, 8}));
    for (const char* id : {"wide", "narrow"}) {
        const auto asked = controller.ApplyProfile(request(id), acceptAll);
        auto accepted = request(id);
        accepted.acceptProposalId = asked.proposalId;
        passed = require(asked.code == Code::AdaptationRequired &&
            controller.ApplyProfile(accepted, acceptAll).code == Code::WaitingForClientReset, "lifecycle: a wait") && passed;
    }
    const auto replaced = controller.Snapshot().pendingProfileApplications;
    passed = require(replaced.size() == 1 && replaced[0].profileId == "narrow" &&
        logged("Profile wide", "replaced by profile narrow"), "a newer application replaces the wait of the same process") && passed;

    // (c) A configuration change drops the wait at once, with no client event: the state read after it
    // no longer lists the wait.
    passed = require(controller.ApplyConfiguration(stored).success, "lifecycle: configuration changed") && passed;
    passed = require(controller.Snapshot().pendingProfileApplications.empty() &&
        logged("Profile narrow", "the configuration changed"), "a configuration change drops the wait immediately") && passed;

    // (b) Two bound clients, the second gone after planning: the first gets its previous counts back.
    PROCESS_INFORMATION child{};
    STARTUPINFOW startup{sizeof(startup)};
    wchar_t self_path[MAX_PATH]{};
    GetModuleFileNameW(nullptr, self_path, MAX_PATH);
    std::wstring commandLine = L"\"" + std::wstring(self_path) + L"\" --idle";
    if (!require(CreateProcessW(nullptr, commandLine.data(), nullptr, nullptr, FALSE, CREATE_SUSPENDED, nullptr, nullptr,
            &startup, &child) != FALSE, "lifecycle: a second process")) { controller.Stop(); return false; }
    const auto second = IsolatedAsioClients::attachProcess(clients, child.dwProcessId, L"Bitwig.exe");
    passed = require(second != nullptr, "lifecycle: a second client is attached") && passed;
    if (second) {
        const ClientIdentity bitwig{child.dwProcessId, second->ProcessCreationTime()};
        auto duo = dawProfile("duo", 2, 4);
        duo.nodes.push_back({"bit", "asio-client", "Bitwig.exe", 2, 4});
        duo.connections = {{"daw", 1, "out", 1, 0.0, false}, {"bit", 1, "out", 2, 0.0, false}};
        controller.PutProfile(duo);
        auto both = request("duo");
        both.bindings.push_back({"bit", bitwig, std::nullopt});
        const auto before = controller.Snapshot().configurationRevision;
        const auto previous = clients.ClientChannels(self);
        const auto announcedBefore = attached->AnnouncedChannels();
        const auto asked = controller.ApplyProfile(both, acceptAll);
        passed = require(asked.code == Code::AdaptationRequired, "lifecycle: a proposal for two processes") && passed;
        both.acceptProposalId = asked.proposalId;
        const auto vanish = [&](const AudioRoute&, const std::vector<VasioClientSnapshot>&, bool) -> std::optional<std::string> {
            second->SetEngineAttached(false);
            return std::nullopt;
        };
        const auto gone = controller.ApplyProfile(both, vanish);
        passed = require(gone.code == Code::Mismatch && std::any_of(gone.mismatches.begin(), gone.mismatches.end(),
            [](const ProfileNodeMismatch& item) { return item.nodeId == "bit" && item.kind == "process-absent"; }),
            "the second process gone after planning is refused") && passed;
        passed = require(clients.ClientChannels(self) == previous && attached->AnnouncedChannels() == announcedBefore &&
            !clients.ClientChannels(bitwig).has_value() && second->AnnouncedChannels() == std::make_pair(8L, 8L),
            "mid-apply rollback: the first process has its previous counts back") && passed;
        passed = require(controller.Snapshot().configurationRevision == before &&
            controller.Snapshot().pendingProfileApplications.empty(), "mid-apply rollback: no revision and no wait") && passed;
        second->SetEngineAttached(true);
        passed = require(controller.ApplyProfile(both, acceptAll).code == Code::WaitingForClientReset,
            "the proposal survives a mid-apply refusal") && passed;
    }
    controller.Stop();
    TerminateProcess(child.hProcess, 0);
    CloseHandle(child.hThread);
    CloseHandle(child.hProcess);
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    return passed;
}
// The state reports each client's announced counts (AnnouncedChannels); a profile saved with them,
// even for an output-only host, applies to the same unchanged process without any adaptation.
bool announcedCountsTests() {
    bool passed = true;
    const auto configuration = temporaryPath(L"-announced-configuration.json");
    const auto profiles = temporaryPath(L"-announced-profile-graphs.json");
    DeleteFileW((profiles + L".channels.json").c_str());
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    AudioControllerConfiguration stored;
    stored.clockSource = AudioClockSource::Software;
    stored.sampleRate = 48000;
    stored.bufferFrames = 256;
    std::string error;
    if (!AudioConfigurationStore(configuration).Save(stored, error)) return require(false, "announced configuration fixture");
    VasioClientManager clients;
    AudioController controller(clients, configuration, profiles, [] { return std::make_unique<PhysicalAsioHost>(); });
    passed = require(controller.Start(), "announced: controller starts") && passed;
    const auto attached = IsolatedAsioClients::attach(clients, L"Renoise.exe");
    passed = require(attached != nullptr, "announced: an in-process ASIO client is attached") && passed;
    if (!attached) { controller.Stop(); return passed; }
    clients.SetDefaultChannels(2, 4);
    IsolatedAsioClients::host->SetActiveChannels(mask({}), mask({1, 2}));   // an output-only host
    const auto announced = attached->AnnouncedChannels();
    passed = require(announced == std::make_pair(2L, 4L), "announced: the default is announced to the client") && passed;
    const auto views = ProfileGraphs::ProcessViews(clients.GetClientSnapshots());
    passed = require(views.size() == 1 && views[0].inputChannels == 2 && views[0].outputChannels == 4 && views[0].openInputs.empty(),
        "announced: profile application compares the announced counts, not the open channels") && passed;

    ProfileGraph graph;
    graph.id = "announced";
    graph.name = "Announced";
    graph.nodes = {{"daw", "asio-client", "Renoise.exe", static_cast<std::uint32_t>(announced.first),
        static_cast<std::uint32_t>(announced.second)}, {"out", "physical-output", "", 0, 8}};
    graph.connections = {{"daw", 1, "out", 1, 0.0, false}};
    passed = require(controller.PutProfile(graph).success, "announced: an output-only host saves with non-zero counts") && passed;
    ProfileApplyRequest request;
    request.profileId = "announced";
    request.bindings = {{"daw", ClientIdentity{GetCurrentProcessId(), attached->ProcessCreationTime()}, std::nullopt},
        {"out", std::nullopt, std::string("speakers")}};
    const auto result = controller.ApplyProfile(request,
        [](const AudioRoute&, const std::vector<VasioClientSnapshot>&, bool) -> std::optional<std::string> { return std::nullopt; });
    passed = require(result.code == ProfileApplyResult::Code::Applied && attached->AnnouncedChannels() == announced,
        "announced: saved then applied to the same process, no adaptation") && passed;
    request.rememberChannels = true;
    const auto channelPath = profiles + L".channels.json";
    passed = require(controller.ApplyProfile(request, {}).code == ProfileApplyResult::Code::Failed,
        "remember: reject graphs with cables") && passed;
    graph.nodes.resize(1);
    graph.nodes[0].inputChannels = 16;
    graph.nodes[0].outputChannels = 8;
    graph.connections.clear();
    request.bindings.resize(1);
    passed = require(controller.PutProfile(graph).success, "remember: channel-only graph") && passed;
    const auto proposal = controller.ApplyProfile(request, {});
    passed = require(proposal.code == ProfileApplyResult::Code::AdaptationRequired &&
        GetFileAttributesW(channelPath.c_str()) == INVALID_FILE_ATTRIBUTES, "remember: proposal saves nothing") && passed;
    request.acceptProposalId = proposal.proposalId;
    const auto applied = controller.ApplyProfile(request, {});
    passed = require((applied.code == ProfileApplyResult::Code::WaitingForClientReset ||
        applied.code == ProfileApplyResult::Code::Applied) && attached->AnnouncedChannels() == std::make_pair(16L, 8L),
        "remember: validated counts applied") && passed;
    controller.Stop();
    {
        VasioClientManager fresh;
        AudioController reopened(fresh, configuration, profiles);
        fresh.SetDefaultChannels(3, 5);
        passed = require(IsolatedAsioClients::defaults(fresh, L"RENOISE.EXE") == VasioClientManager::Counts{16, 8} &&
            IsolatedAsioClients::defaults(fresh, L"Other.exe") == VasioClientManager::Counts{3, 5},
            "remember: independent of PID, case, and global defaults after restart") && passed;
    }
    DeleteFileW(channelPath.c_str());
    DeleteFileW((channelPath + L".previous").c_str());
    DeleteFileW(configuration.c_str());
    DeleteFileW(profiles.c_str());
    DeleteFileW((profiles + L".previous").c_str());
    return passed;
}
}

int wmain() {
    bool passed = planTests();
    passed = controllerTests() && passed;
    passed = lifecycleTests() && passed;
    passed = announcedCountsTests() && passed;
    if (passed) std::puts("PASS: profiles apply only with explicit bindings, verified, adapted on acceptance, connected on open channels");
    return passed ? 0 : 1;
}
