#pragma once

#include "audio_transport.h"

#include <atomic>
#include <cstdint>
#include <mutex>
#include <optional>
#include <utility>
#include <string>
#include <thread>
#include <functional>
#include <map>
#include <set>
#include <vector>

struct VasioClientInfo {
    std::uint32_t driverId;
    std::uint32_t processId;
    std::wstring processName;   // display text only, never an identity
};

// A client is identified by its process and that process's creation time, nothing else.
struct ClientIdentity {
    std::uint32_t pid;
    std::uint64_t processStart;
    bool operator==(const ClientIdentity& other) const noexcept {
        return pid == other.pid && processStart == other.processStart;
    }
};

// A client whose process ended (exit, or its pid now names another process). A host that only
// released the driver is not an ended client: its process can open the driver again.
struct EndedVasioClient {
    ClientIdentity identity;
    std::wstring processName;   // display text only
};

enum class PortAllocation { Default, Explicit, Reserved };

struct VasioClientSnapshot {
    VasioClientInfo info;
    std::shared_ptr<AudioClientMapping> mapping;
    PortAllocation allocation = PortAllocation::Default;
};

inline ClientIdentity IdentityOf(const VasioClientSnapshot& client) {
    return {client.info.processId, client.mapping ? client.mapping->ProcessCreationTime() : 0};
}

// The attached client of this driver with this pid. With processStart it must also match that
// creation time (a mismatch finds nothing); without it, the client attached under the pid is used.
// processName is never consulted.
inline const VasioClientSnapshot* ResolveClient(const std::vector<VasioClientSnapshot>& clients,
    std::uint32_t driverId, std::uint32_t pid, std::optional<std::uint64_t> processStart) {
    for (const auto& client : clients) {
        if (client.info.driverId != driverId || client.info.processId != pid) continue;
        if (processStart && !(IdentityOf(client) == ClientIdentity{pid, *processStart})) continue;
        return &client;
    }
    return nullptr;
}

// Discovers processes with a matching versioned shared-memory mapping (driver ID 1).
// Loading TimoxVasio.dll is not required for SDK clients. Does not launch those processes.
class VasioClientManager final {
public:
    VasioClientManager() = default;
    ~VasioClientManager();
    VasioClientManager(const VasioClientManager&) = delete;
    VasioClientManager& operator=(const VasioClientManager&) = delete;

    bool Start();
    // Re-reads clients now (also re-attaches clients detached by another process).
    void RequestScan() noexcept { if (changeEvent_) SetEvent(changeEvent_); }
    void Stop();
    // Pins the mapping lifetime while a controller builds or publishes an audio snapshot.
    std::vector<VasioClientSnapshot> GetClientSnapshots() const;
    bool TryReserveShutdown();
    bool SelectSync(bool enabled);
    void SetAsioLatencies(long input, long output);
    void SetDriverConfiguration(std::uint32_t preferredBufferFrames, std::uint32_t sampleRate);
    // Channel counts announced to clients without counts of their own (kChannelCount until set).
    using Counts = std::pair<std::uint32_t, std::uint32_t>;
    struct ApplicationLess {
        bool operator()(const std::wstring& a, const std::wstring& b) const {
            return CompareStringOrdinal(a.c_str(), -1, b.c_str(), -1, TRUE) == CSTR_LESS_THAN;
        }
    };
    using ApplicationChannels = std::map<std::wstring, Counts, ApplicationLess>;
    bool PrepareScsynth(std::uint32_t launcher, Counts counts);
    void SetApplicationChannels(ApplicationChannels channels);
    void SetDefaultChannels(std::uint32_t inputs, std::uint32_t outputs);
    std::pair<std::uint32_t, std::uint32_t> DefaultChannels() const;
    // Counts for the attached client with this PID and process creation time; false if none matches.
    // The override lives as long as that process: it is announced again each time the process opens
    // the driver (e.g. a host answering the reset by recreating the driver), replaced by the next
    // call, and forgotten when the process ends.
    bool SetClientChannels(std::uint32_t pid, std::uint64_t processStart,
        std::uint32_t inputs, std::uint32_t outputs);
    // The override of this process, if any.
    std::optional<std::pair<std::uint32_t, std::uint32_t>> ClientChannels(const ClientIdentity& identity) const;
    // Forgets the override; the process is announced the default counts again.
    void ClearClientChannels(const ClientIdentity& identity);
    // Receives one line per client added or removed, with the reason. Set it before Start().
    void SetEventSink(std::function<void(const std::string&)> sink) { events_ = std::move(sink); }
    // Clients whose process ended since the last call; ChangedEvent() is signalled after each.
    std::vector<EndedVasioClient> TakeEndedClients();
    // True only when the OS confirms the process is gone: the pid does not run, or it runs with
    // another creation time, or it has exited. An unanswered query (access denied) is not an end.
    static bool ProcessEnded(const ClientIdentity& identity) noexcept;
    // Incremented each time clients report a change or one exits.
    std::uint64_t Revision() const noexcept { return revision_.load(); }
    // Auto-reset event signalled after each revision; the audio controller waits on it.
    HANDLE ChangedEvent() const noexcept { return changedEvent_; }
    // Called after each revision (must only enqueue). May be set or cleared at any time.
    void SetChangeListener(std::function<void()> listener) {
        std::lock_guard<std::mutex> lock(listenerMutex_);
        changed_ = std::move(listener);
    }

private:
    friend struct IsolatedAsioClients;
    struct Client {
        VasioClientInfo info;
        // Owns the stable control attachment across audio epoch replacements.
        std::shared_ptr<AudioClientMapping> control;
        std::shared_ptr<AudioClientMapping> mapping;
        // Windows signals the client's exit through these; no periodic check.
        HANDLE process = nullptr;
        HANDLE exitWait = nullptr;
        std::uint64_t loggedResets = 0;
        std::int64_t loggedEpoch = -1;
    };

    // A client whose host released the driver: its process exit is still watched.
    struct Released {
        EndedVasioClient client;
        HANDLE process = nullptr;
        HANDLE exitWait = nullptr;
    };

    void Run() noexcept;
    void Scan();
    void WatchExit(Client& client) noexcept;
    static void Release(Client& client) noexcept;

    std::atomic<bool> running_{false};
    std::atomic<std::uint64_t> revision_{0};
    HANDLE stopEvent_ = nullptr;
    HANDLE changeEvent_ = nullptr;   // set by clients on ASIO state changes and by process exits
    HANDLE changedEvent_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    std::thread thread_;
    mutable std::mutex mutex_;
    std::vector<Client> clients_;
    std::vector<Released> released_;
    std::vector<EndedVasioClient> ended_;
    // Per-process channel counts set by SetClientChannels, by (pid, processStart). Under mutex_.
    std::map<std::pair<std::uint32_t, std::uint64_t>, std::pair<std::uint32_t, std::uint32_t>> overrides_;
    struct Reservation { std::uint64_t start; Counts counts; };
    std::map<std::uint32_t, Reservation> prepared_;
    std::optional<Counts> TakePreparedLocked(std::uint32_t pid, std::uint64_t start, std::uint64_t childStart);
    std::set<std::pair<std::uint32_t, std::uint64_t>> reserved_;
    ApplicationChannels applicationChannels_;
    Counts DefaultsForLocked(const std::wstring& name) const;
    void EndLocked(const EndedVasioClient& client);
    std::function<void(const std::string&)> events_;
    std::mutex listenerMutex_;
    std::function<void()> changed_;
    long asioInput_ = -1, asioOutput_ = -1;
    std::uint32_t preferredBufferFrames_{256};
    std::uint32_t sampleRate_{};
    std::uint32_t defaultInputChannels_{AudioClientMapping::kChannelCount};
    std::uint32_t defaultOutputChannels_{AudioClientMapping::kChannelCount};
    bool shutdownReserved_ = false;
};
