#include "audio_controller.h"
#include "audio_configuration_store.h"
#include "vasio_client_manager.h"

#include <windows.h>

#include <cstdio>
#include <fstream>
#include <iterator>
#include <mutex>
#include <string>
#include <vector>

// Legacy name-based files are kept aside as backups at load, never applied (temp directory only).
namespace {
bool require(bool condition, const char* message) {
    if (!condition) std::fprintf(stderr, "FAIL: %s\n", message);
    return condition;
}

std::wstring testDirectory() {
    wchar_t directory[MAX_PATH]{};
    if (!GetTempPathW(MAX_PATH, directory)) return {};
    return std::wstring(directory) + L"TimoxVasio-legacy-backups-" + std::to_wstring(GetCurrentProcessId());
}

bool exists(const std::wstring& path) { return GetFileAttributesW(path.c_str()) != INVALID_FILE_ATTRIBUTES; }

std::string read(const std::wstring& path) {
    std::ifstream file(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()};
}

bool write(const std::wstring& path, const std::string& text) {
    std::ofstream file(path, std::ios::binary | std::ios::trunc);
    file << text;
    return static_cast<bool>(file);
}

std::uint64_t creationTime(HANDLE process) {
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!GetProcessTimes(process, &created, &exited, &kernel, &user)) return 0;
    return (static_cast<std::uint64_t>(created.dwHighDateTime) << 32) | created.dwLowDateTime;
}

AudioControllerConfiguration legacyConfiguration(const std::string& kept) {
    AudioControllerConfiguration configuration;
    configuration.clockSource = AudioClockSource::Software;
    configuration.sampleRate = 48000;
    configuration.bufferFrames = 256;
    configuration.routes = {
        {"kept", "physical:absent:input:1", kept, 0.0, false},
        {"old-1", "virtual:TimoxVasio:app:renoise.exe:output:1", "physical:absent:output:1", 0.0, false}};
    return configuration;
}

const char* kProfiles =
    R"({"profiles":[{"processName":"renoise.exe","inputs":24,"outputs":24,)"
    R"("routes":[{"source":"physical:absent:input:1","destination":"virtual:TimoxVasio:app:renoise.exe:input:1"}]}]})";

struct Started {
    std::vector<std::string> lines;
    std::mutex mutex;
    std::size_t count(const char* needle) {
        std::lock_guard<std::mutex> lock(mutex);
        std::size_t n = 0;
        for (const auto& line : lines) n += line.find(needle) != std::string::npos;
        return n;
    }
};
}

int wmain() {
    const auto directory = testDirectory();
    if (directory.empty() || !CreateDirectoryW(directory.c_str(), nullptr)) return 2;
    const auto configuration = directory + L"\\configuration.json";
    const auto configurationBackup = configuration + L".pre-profile-graphs.bak";
    const auto profiles = directory + L"\\application-profiles.json";
    const auto profilesBackup = profiles + L".pre-profile-graphs.bak";
    const auto graphs = directory + L"\\profile-graphs.json";
    const ClientIdentity self{GetCurrentProcessId(), creationTime(GetCurrentProcess())};
    const auto keptPort = "virtual:TimoxVasio:" + std::to_string(self.pid) + "@" +
        std::to_string(self.processStart) + ":input:1";
    bool passed = true;
    std::string error;

    passed = require(AudioConfigurationStore(configuration).Save(legacyConfiguration(keptPort), error) &&
        write(profiles, kProfiles), "legacy fixtures are written") && passed;
    const auto originalConfiguration = read(configuration);

    {
        // First start: both legacy files are set aside, nothing from them is applied.
        VasioClientManager clients;
        AudioController controller(clients, configuration, graphs);
        Started log;
        controller.SetEventSink([&log](bool, const std::string& line) {
            std::lock_guard<std::mutex> lock(log.mutex);
            log.lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts with legacy files") && passed;
        const auto snapshot = controller.Snapshot();
        passed = require(snapshot.configuredRoutes.size() == 1 && snapshot.configuredRoutes[0].id == "kept",
            "no route comes from the legacy files") && passed;
        passed = require(clients.DefaultChannels() == std::make_pair(8u, 8u),
            "no channel count comes from application-profiles.json") && passed;
        passed = require(!exists(profiles) && read(profilesBackup) == kProfiles,
            "application-profiles.json is renamed to its .bak") && passed;
        passed = require(read(configurationBackup) == originalConfiguration &&
            originalConfiguration.find("virtual:TimoxVasio:app:") != std::string::npos,
            "configuration.json is copied to its .bak with its app: routes intact") && passed;
        passed = require(log.count("application-profiles.json.pre-profile-graphs.bak") == 1,
            "one log line names the renamed profiles file") && passed;
        passed = require(log.count("without process identity") == 1 &&
            log.count("configuration.json.pre-profile-graphs.bak") == 1,
            "the skipped-routes line names the configuration copy") && passed;

        // The first save rewrites configuration.json without the legacy routes; the copy keeps them.
        auto clean = controller.Snapshot();
        AudioControllerConfiguration next;
        next.clockSource = AudioClockSource::Software;
        next.sampleRate = 48000;
        next.bufferFrames = 256;
        next.routes = clean.configuredRoutes;
        passed = require(controller.ApplyConfiguration(next).success, "a later apply saves") && passed;
        passed = require(read(configuration).find("virtual:TimoxVasio:app:") == std::string::npos &&
            read(configurationBackup) == originalConfiguration,
            "the save drops the legacy routes, the copy still holds them") && passed;
        controller.Stop();
    }

    {
        // Second start: nothing legacy left, no new backup, no new line.
        VasioClientManager clients;
        AudioController controller(clients, configuration, graphs);
        Started log;
        controller.SetEventSink([&log](bool, const std::string& line) {
            std::lock_guard<std::mutex> lock(log.mutex);
            log.lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts again") && passed;
        passed = require(log.count("pre-profile-graphs") == 0 && log.count("without process identity") == 0,
            "second start logs nothing about legacy files") && passed;
        passed = require(read(configurationBackup) == originalConfiguration && read(profilesBackup) == kProfiles &&
            !exists(profiles), "second start creates no new backup") && passed;
        controller.Stop();
    }

    {
        // Backups already present: the first copies are kept, never overwritten; the case is logged.
        auto later = legacyConfiguration(keptPort);
        later.routes[1].id = "old-later";
        passed = require(AudioConfigurationStore(configuration).Save(later, error) &&
            write(profiles, "{\"later\":true}"), "later legacy fixtures are written") && passed;
        VasioClientManager clients;
        AudioController controller(clients, configuration, graphs);
        Started log;
        controller.SetEventSink([&log](bool, const std::string& line) {
            std::lock_guard<std::mutex> lock(log.mutex);
            log.lines.push_back(line);
        });
        passed = require(controller.Start(), "controller starts with existing backups") && passed;
        passed = require(controller.Snapshot().configuredRoutes.size() == 1, "legacy routes are still skipped") && passed;
        passed = require(read(configurationBackup) == originalConfiguration && read(profilesBackup) == kProfiles,
            "existing backups are not overwritten") && passed;
        passed = require(log.count("application-profiles.json.pre-profile-graphs.bak") == 1 &&
            log.count("configuration.json.pre-profile-graphs.bak") == 1, "existing backups are logged") && passed;
        controller.Stop();
    }

    for (const auto& path : {configuration, configurationBackup, profiles, profilesBackup, graphs})
        DeleteFileW(path.c_str());
    RemoveDirectoryW(directory.c_str());
    if (!passed) return 1;
    std::puts("PASS: legacy name-based files are kept aside as backups, never applied.");
    return 0;
}
