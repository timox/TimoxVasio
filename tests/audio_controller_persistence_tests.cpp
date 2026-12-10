#include "audio_controller.h"
#include "audio_configuration_store.h"
#include "vasio_client_manager.h"

#include <windows.h>

#include <algorithm>
#include <atomic>
#include <optional>
#include <cstdio>
#include <mutex>
#include <utility>
#include <string>
#include <vector>

// Reports a process end exactly as the client manager does, without real ASIO clients.
struct IsolatedAsioClients {
    static void end(VasioClientManager& clients, ClientIdentity identity, const std::wstring& name) {
        {
            std::lock_guard<std::mutex> lock(clients.mutex_);
            clients.ended_.push_back({identity, name});
        }
        SetEvent(clients.changedEvent_);
    }
};

namespace {
bool require(bool condition, const char* message) {
    if (!condition) std::fprintf(stderr, "FAIL: %s\n", message);
    return condition;
}

std::wstring configurationPath() {
    wchar_t directory[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory)) return {};
    return std::wstring(directory) + L"TimoxVasio-controller-persistence-" +
        std::to_wstring(GetCurrentProcessId()) + L".json";
}

std::uint64_t creationTime(HANDLE process) {
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!GetProcessTimes(process, &created, &exited, &kernel, &user)) return 0;
    return (static_cast<std::uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
}

std::string port(ClientIdentity identity, const char* direction, int channel) {
    return "virtual:TimoxVasio:" + std::to_string(identity.pid) + "@" +
        std::to_string(identity.processStart) + ":" + direction + ":" + std::to_string(channel);
}

// Starts cmd.exe; with wait, returns once it has exited. The handle is closed: its pid is free.
std::optional<ClientIdentity> runCmd(const wchar_t* arguments, bool wait, HANDLE* kept = nullptr) {
    wchar_t system[MAX_PATH]{};
    if (!GetSystemDirectoryW(system, MAX_PATH)) return {};
    std::wstring line = L"\"" + std::wstring(system) + L"\\cmd.exe\" " + arguments;
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(nullptr, line.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW, nullptr, nullptr,
            &startup, &process)) return {};
    if (wait) WaitForSingleObject(process.hProcess, 10000);
    const ClientIdentity identity{process.dwProcessId, creationTime(process.hProcess)};
    CloseHandle(process.hThread);
    if (kept) *kept = process.hProcess; else CloseHandle(process.hProcess);
    return identity;
}

bool hasPid(const std::vector<AudioRoute>& routes, std::uint32_t pid) {
    const auto needle = "virtual:TimoxVasio:" + std::to_string(pid) + "@";
    return std::any_of(routes.begin(), routes.end(), [&](const AudioRoute& route) {
        return route.sourceEndpointId.rfind(needle, 0) == 0 || route.destinationEndpointId.rfind(needle, 0) == 0;
    });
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

bool writeMalformedConfiguration(const std::wstring& path) {
    HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS,
        FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) return false;
    constexpr char malformed[] = "{";
    DWORD written = 0;
    const bool success = WriteFile(file, malformed, sizeof(malformed) - 1, &written, nullptr) &&
        written == sizeof(malformed) - 1;
    CloseHandle(file);
    return success;
}
}

int wmain() {
    const auto path = configurationPath();
    if (path.empty()) return 2;
    DeleteFileW(path.c_str());
    bool passed = true;
    // This test process is alive for the whole run: its connections must be restored.
    const ClientIdentity self{GetCurrentProcessId(), creationTime(GetCurrentProcess())};

    {
        VasioClientManager clients;
        AudioController controller(clients, path);
        passed = require(controller.Start(), "controller starts with no saved configuration") && passed;
        const auto initial = controller.Snapshot();
        passed = require(initial.state == "idle" && initial.lastError.empty() &&
            initial.revision == 0, "missing configuration leaves a clean idle state") && passed;
        const auto measurementsOff = controller.ReadPerformanceMeasurements();
        passed = require(!measurementsOff.enabled && !measurementsOff.window,
            "stage measurements default off without a window") && passed;
        passed = require(controller.SetPerformanceMeasurementsEnabled(true).success,
            "stage measurements enable") && passed;
        passed = require(controller.SetPerformanceMeasurementsEnabled(true).success,
            "repeated enable is accepted") && passed;
        const auto measurementsEnabled = controller.ReadPerformanceMeasurements();
        passed = require(measurementsEnabled.enabled && !measurementsEnabled.window,
            "enabled measurement has no invented stopped-driver window") && passed;
        passed = require(controller.SetPerformanceMeasurementsEnabled(false).success,
            "stage measurements disable") && passed;
        const auto measurementsDisabled = controller.ReadPerformanceMeasurements();
        passed = require(!measurementsDisabled.enabled && !measurementsDisabled.window,
            "disable clears measurement state") && passed;

        const AudioControllerConfiguration emptyConfiguration;
        const auto applied = controller.ApplyConfiguration(emptyConfiguration, 0);
        passed = require(applied.success, "an empty stopped configuration applies") && passed;
        const auto savedRevision = controller.Snapshot().configurationRevision;
        passed = require(savedRevision == 1, "saved configuration revision advances") && passed;
        const auto conflict = controller.ApplyConfiguration(emptyConfiguration, 0);
        passed = require(!conflict.success && conflict.conflict &&
            controller.Snapshot().configurationRevision == savedRevision,
            "stale configuration revision cannot overwrite another apply") && passed;
        passed = require(GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES,
            "successful configuration.apply writes the persistence file") && passed;

        auto nativeConfiguration = emptyConfiguration;
        nativeConfiguration.nativeAudio.enabled = true;
        passed = require(controller.ApplyConfiguration(nativeConfiguration, std::nullopt, false, false, false).success &&
            controller.Snapshot().configuredNativeAudio.enabled && controller.Snapshot().state == "idle",
            "explicit native desire persists without activating any audio backend") && passed;
        passed = require(controller.ApplyConfiguration(emptyConfiguration).success &&
            controller.Snapshot().configuredNativeAudio.enabled,
            "legacy callers preserve the native desired configuration") && passed;
        const auto nativeRevision = controller.Snapshot().configurationRevision;
        const auto nativeConflict = controller.ApplyConfiguration(emptyConfiguration, 0, false, false, false);
        passed = require(nativeConflict.conflict && controller.Snapshot().configurationRevision == nativeRevision &&
            controller.Snapshot().configuredNativeAudio.enabled,
            "revision conflict cannot replace native desire") && passed;
        const auto temporaryPath = path + L".tmp";
        HANDLE heldTemporary = CreateFileW(temporaryPath.c_str(), GENERIC_WRITE, 0, nullptr,
            CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
        passed = require(heldTemporary != INVALID_HANDLE_VALUE, "save failure fixture locks temporary file") && passed;
        if (heldTemporary != INVALID_HANDLE_VALUE) {
            const auto rejected = controller.ApplyConfiguration(emptyConfiguration, std::nullopt, false, false, false);
            passed = require(!rejected.success && controller.Snapshot().configuredNativeAudio.enabled &&
                controller.Snapshot().configurationRevision == nativeRevision,
                "failed save preserves native desire and revision") && passed;
            CloseHandle(heldTemporary);
            DeleteFileW(temporaryPath.c_str());
        }
        passed = require(controller.ApplyConfiguration(emptyConfiguration, std::nullopt, false, false, false).success &&
            !controller.Snapshot().configuredNativeAudio.enabled,
            "explicit replacement clears native desire") && passed;
        passed = require(controller.ApplyConfiguration(nativeConfiguration, std::nullopt, false, false, false).success,
            "native restore fixture saved") && passed;
        passed = require(clients.DefaultChannels() == std::make_pair(8u, 8u),
            "idle controller without a stored default announces 8 in / 8 out") && passed;
        auto channelsConfiguration = emptyConfiguration;
        channelsConfiguration.defaultClientChannels = {3, 5};
        passed = require(controller.ApplyConfiguration(channelsConfiguration, std::nullopt, false, false, true, false).success &&
            controller.Snapshot().state == "idle" &&
            controller.Snapshot().configuredDefaultClientChannels.inputs == 3 &&
            controller.Snapshot().configuredDefaultClientChannels.outputs == 5,
            "explicit default channel count is saved and reported") && passed;
        passed = require(clients.DefaultChannels() == std::make_pair(3u, 5u),
            "default channel count reaches the client manager with no physical driver selected") && passed;
        passed = require(controller.ApplyConfiguration(emptyConfiguration).success &&
            controller.Snapshot().configuredDefaultClientChannels.inputs == 3 &&
            clients.DefaultChannels() == std::make_pair(3u, 5u),
            "omitting the default channel count keeps the stored value") && passed;
        controller.Stop();
    }

    {
        VasioClientManager clients;
        AudioController controller(clients, path);
        passed = require(controller.Start(), "controller starts after restart with a saved configuration") && passed;
        const auto restored = controller.Snapshot();
        passed = require(restored.state == "idle" && restored.lastError.empty() &&
            restored.revision >= 2 && restored.configuredNativeAudio.enabled,
            "startup replays the saved configuration before Start returns") && passed;
        passed = require(clients.DefaultChannels() == std::make_pair(3u, 5u) &&
            restored.configuredDefaultClientChannels.inputs == 3,
            "startup pushes the saved default channel count to clients") && passed;
        controller.Stop();
    }

    {
        // Saved routes without pid@processStart are neither applied nor converted: one log line counts them.
        AudioControllerConfiguration legacy;
        legacy.clockSource = AudioClockSource::Software;
        legacy.sampleRate = 48000;
        legacy.bufferFrames = 256;
        legacy.routes = {
            {"kept", "physical:absent:input:1", port(self, "input", 1), 0.0, false},
            {"old-1", "virtual:TimoxVasio:app:renoise.exe:output:1", "physical:absent:output:1", 0.0, false},
            {"old-2", "physical:absent:input:2", "virtual:TimoxVasio:app:reaper.exe:input:2", 0.0, false},
            {"old-3", "physical:absent:input:3", "virtual:TimoxVasio:4242:input:3", 0.0, false}};
        std::string error;
        passed = require(AudioConfigurationStore(path).Save(legacy, error), "legacy route fixture is written") && passed;
        VasioClientManager clients;
        AudioController controller(clients, path);
        std::vector<std::string> lines;
        controller.SetEventSink([&lines](bool, const std::string& line) {
            if (line.find("without process identity") != std::string::npos) lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts with legacy routes") && passed;
        const auto restored = controller.Snapshot();
        passed = require(restored.configuredRoutes.size() == 1 && restored.configuredRoutes[0].id == "kept",
            "saved routes without process identity are skipped, the process route is kept") && passed;
        passed = require(lines.size() == 1 && lines[0].find("3 stored") != std::string::npos,
            "one log line names how many saved routes were skipped") && passed;
        controller.Stop();
    }

    {
        // At load, a stored connection is destroyed only when the OS confirms its process is gone.
        const auto gone = runCmd(L"/c exit 0", true);
        HANDLE sameName = nullptr;
        // Another process of the same name starts: it inherits nothing.
        const auto successor = runCmd(L"/c ping -n 30 127.0.0.1 >nul", false, &sameName);
        passed = require(gone && gone->processStart && successor && successor->processStart,
            "cmd.exe fixtures start") && passed;
        AudioControllerConfiguration stored;
        stored.clockSource = AudioClockSource::Software;
        stored.sampleRate = 48000;
        stored.bufferFrames = 256;
        const ClientIdentity reused{self.pid, self.processStart + 1};
        stored.routes = {
            {"alive", "physical:absent:input:1", port(self, "input", 1), 0.0, false},
            {"orphan", port(self, "output", 1), "physical:absent:output:1", 0.0, false},
            {"ended", port(*gone, "output", 1), "physical:absent:output:2", 0.0, false},
            {"reused", "physical:absent:input:2", port(reused, "input", 2), 0.0, false}};
        std::string error;
        passed = require(AudioConfigurationStore(path).Save(stored, error), "ended-process fixture is written") && passed;
        VasioClientManager clients;
        AudioController controller(clients, path);
        std::vector<std::string> lines;
        controller.SetEventSink([&lines](bool, const std::string& line) {
            if (line.rfind("Connexion d\xC3\xA9truite", 0) == 0) lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts with connections of ended processes") && passed;
        const auto restored = controller.Snapshot();
        std::vector<std::string> ids;
        for (const auto& route : restored.configuredRoutes) ids.push_back(route.id);
        passed = require(ids == std::vector<std::string>{"alive", "orphan"},
            "connections of a gone pid or a pid with another creation time are destroyed at load; "
            "a live process and an absent physical driver keep theirs") && passed;
        passed = require(!hasPid(restored.configuredRoutes, successor ? successor->pid : 0),
            "a new process of the same name inherits no connection") && passed;
        passed = require(lines.size() == 2 &&
            lines[0] == "Connexion d\xC3\xA9truite : ended (processus ? pid " + std::to_string(gone->pid) + " termin\xC3\xA9)" &&
            lines[1] == "Connexion d\xC3\xA9truite : reused (processus ? pid " + std::to_string(self.pid) + " termin\xC3\xA9)",
            "one log line per destroyed connection") && passed;
        AudioControllerConfiguration saved;
        passed = require(AudioConfigurationStore(path).Load(saved, error) == ConfigurationLoadStatus::Loaded &&
            saved.routes.size() == 2, "the destruction is saved to the configuration file") && passed;
        controller.Stop();
        if (sameName) { TerminateProcess(sameName, 0); CloseHandle(sameName); }
    }

    {
        // While running: the client manager reports a process end; its connections are destroyed.
        AudioControllerConfiguration stored;
        stored.clockSource = AudioClockSource::Software;
        stored.sampleRate = 48000;
        stored.bufferFrames = 256;
        stored.routes = {
            {"out", port(self, "output", 1), "physical:absent:output:1", 0.0, false},
            {"in", "physical:absent:input:1", port(self, "input", 1), 0.0, false},
            {"physical", "physical:absent:input:2", "physical:absent:output:2", 0.0, false}};
        std::string error;
        passed = require(AudioConfigurationStore(path).Save(stored, error), "running fixture is written") && passed;
        VasioClientManager clients;
        AudioController controller(clients, path);
        std::mutex linesMutex;
        std::vector<std::string> lines;
        controller.SetEventSink([&](bool, const std::string& line) {
            std::lock_guard<std::mutex> lock(linesMutex);
            if (line.rfind("Connexion d\xC3\xA9truite", 0) == 0) lines.push_back(line);
        });
        std::atomic<int> notifications{0};
        controller.SetStatusListener([&notifications] { ++notifications; });
        passed = require(controller.Start(), "controller starts with live connections") && passed;
        const auto before = controller.Snapshot();
        passed = require(before.configuredRoutes.size() == 3, "live connections are restored") && passed;

        // A process that owns nothing ends: no new revision.
        IsolatedAsioClients::end(clients, {self.pid, self.processStart + 1}, L"scsynth.exe");
        IsolatedAsioClients::end(clients, self, L"scsynth.exe");
        passed = require(waitFor([&] { return controller.Snapshot().configuredRoutes.size() == 1; }),
            "connections of the ended process leave configuredRoutes") && passed;
        const auto after = controller.Snapshot();
        passed = require(after.configuredRoutes.size() == 1 && after.configuredRoutes[0].id == "physical",
            "a connection without an end on that process is kept") && passed;
        passed = require(after.configurationRevision == before.configurationRevision + 1,
            "the destruction is one new configuration revision") && passed;
        passed = require(notifications.load() > 0 && controller.EventsSince(before.revision).size() >= 1 &&
            controller.EventsSince(before.revision).back().configurationRevision == after.configurationRevision,
            "the new revision is published (routes.changed)") && passed;
        AudioControllerConfiguration saved;
        passed = require(AudioConfigurationStore(path).Load(saved, error) == ConfigurationLoadStatus::Loaded &&
            saved.routes.size() == 1 && saved.routes[0].id == "physical",
            "the destruction is saved to the configuration file") && passed;
        {
            std::lock_guard<std::mutex> lock(linesMutex);
            const auto pid = std::to_string(self.pid);
            passed = require(lines.size() == 2 &&
                lines[0] == "Connexion d\xC3\xA9truite : out (processus scsynth.exe pid " + pid + " termin\xC3\xA9)" &&
                lines[1] == "Connexion d\xC3\xA9truite : in (processus scsynth.exe pid " + pid + " termin\xC3\xA9)",
                "one log line per destroyed connection, with the process name and pid") && passed;
        }
        // The same identity ending again changes nothing.
        IsolatedAsioClients::end(clients, self, L"scsynth.exe");
        controller.EnumeratePhysicalDrivers();   // a queued command: the end report was handled before it
        passed = require(controller.Snapshot().configurationRevision == after.configurationRevision,
            "an end that destroys nothing is no new revision") && passed;
        controller.Stop();
    }

    {
        // Declared cables: the absent ones are added in one revision, saved, with no owner.
        AudioControllerConfiguration stored;
        stored.clockSource = AudioClockSource::Software;
        stored.sampleRate = 48000;
        stored.bufferFrames = 256;
        stored.routes = {{"old", "physical:absent:input:1", "physical:absent:output:1", 0.0, false}};
        std::string error;
        passed = require(AudioConfigurationStore(path).Save(stored, error), "declared-cables fixture is written") && passed;
        VasioClientManager clients;
        AudioController controller(clients, path);
        passed = require(controller.Start(), "controller starts for declared cables") && passed;
        const auto before = controller.Snapshot();
        const auto result = controller.AddConnections({
            {"old", "physical:absent:input:2", "physical:absent:output:2", -3.0, true},
            {"dup", "physical:absent:input:1", "physical:absent:output:1", 0.0, false},
            {"new2", "physical:absent:input:3", "physical:absent:output:3", 0.0, false}});
        passed = require(result.success, "adding connections succeeds") && passed;
        const auto after = controller.Snapshot();
        std::vector<std::string> ids;
        for (const auto& route : after.configuredRoutes) ids.push_back(route.id);
        passed = require(ids.size() == 3 && ids[0] == "old" && ids[1] != "old" && ids[2] != "old" && ids[1] != ids[2],
            "only the absent connections are appended") && passed;
        passed = require(after.configurationRevision == before.configurationRevision + 1,
            "all added connections are one revision") && passed;
        AudioControllerConfiguration saved;
        passed = require(AudioConfigurationStore(path).Load(saved, error) == ConfigurationLoadStatus::Loaded &&
            saved.routes.size() == 3 && saved.routes[1].gainDb == -3.0 && saved.routes[1].mute,
            "added connections are saved with their gain and mute") && passed;
        const auto again = controller.AddConnections({{"x", "physical:absent:input:2", "physical:absent:output:2", 0.0, false}});
        passed = require(again.success && controller.Snapshot().configurationRevision == after.configurationRevision,
            "connections already present make no new revision") && passed;
        controller.Stop();
    }

    {
        // Two API connections create and destroy the same connection: reported as contested, never blocked.
        AudioControllerConfiguration without;
        without.clockSource = AudioClockSource::Software;
        without.sampleRate = 48000;
        without.bufferFrames = 256;
        std::string error;
        passed = require(AudioConfigurationStore(path).Save(without, error), "contested fixture is written") && passed;
        auto with = without;
        with.routes = {{"r", "physical:absent:input:1", "physical:absent:output:1", 0.0, false}};
        VasioClientManager clients;
        AudioController controller(clients, path);
        std::mutex linesMutex;
        std::vector<std::string> lines;
        controller.SetEventSink([&](bool, const std::string& line) {
            std::lock_guard<std::mutex> lock(linesMutex);
            lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts for contested connections") && passed;
        const ConnectionChurn::Origin first{"websocket", 1, std::nullopt, std::nullopt};
        const ConnectionChurn::Origin second{"websocket", 2, std::string("relay"), 77u};
        bool allApplied = true;
        for (int index = 0; index < 5; ++index)
            allApplied = controller.ApplyConfiguration(index % 2 ? without : with, std::nullopt, false, false, true, true,
                index % 2 ? second : first).success && allApplied;
        passed = require(allApplied, "the detection blocks no command") && passed;
        const auto contested = controller.ContestedConnections();
        passed = require(contested.size() == 1 && contested[0].sourceEndpointId == "physical:absent:input:1" &&
            contested[0].alternations == 4 && contested[0].origins.size() == 2,
            "the connection is listed in contestedConnections") && passed;
        const auto events = controller.ContestedSince(0);
        passed = require(events.size() == 1 && events[0].sequence == controller.ContestedSequence() && events[0].started,
            "one routes.contested event when it becomes contested") && passed;
        std::size_t journal = 0;
        {
            std::lock_guard<std::mutex> lock(linesMutex);
            for (const auto& line : lines) journal += line.rfind("Connexion disput\xC3\xA9" "e : ", 0) == 0;
        }
        passed = require(journal == 1, "one journal line when it becomes contested") && passed;
        controller.Stop();
    }

    passed = require(writeMalformedConfiguration(path), "malformed startup fixture is written") && passed;
    {
        VasioClientManager clients;
        AudioController controller(clients, path);
        passed = require(controller.Start(), "controller remains available after a restore error") && passed;
        const auto failedRestore = controller.Snapshot();
        passed = require(failedRestore.state == "error" && !failedRestore.lastError.empty(),
            "invalid saved configuration leaves the engine in error with an API-visible message") && passed;
        controller.Stop();
    }

    DeleteFileW(path.c_str());
    DeleteFileW((path + L".pre-profile-graphs.bak").c_str());
    if (!passed) return 1;
    std::puts("PASS: successful configuration.apply survives controller restart; restore errors stay stopped and visible.");
    return 0;
}
