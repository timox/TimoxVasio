#include "vasio_client_manager.h"

#include <tlhelp32.h>

#include <algorithm>
#include <map>
#include <set>
#include <stdexcept>
#include <utility>
#include <vector>

namespace {
// "renoise.exe pid 1234" for the engine log.
std::string describeClient(const VasioClientInfo& info) {
    std::string name;
    const int size = WideCharToMultiByte(CP_UTF8, 0, info.processName.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (size > 1) {
        name.resize(static_cast<size_t>(size - 1));
        WideCharToMultiByte(CP_UTF8, 0, info.processName.c_str(), -1, name.data(), size, nullptr, nullptr);
    }
    return (name.empty() ? std::string("?") : name) + " pid " + std::to_string(info.processId);
}
}

namespace {
void CALLBACK wakeOnExit(PVOID changeEvent, BOOLEAN) { SetEvent(static_cast<HANDLE>(changeEvent)); }

void unwatch(HANDLE& process, HANDLE& exitWait) noexcept {
    if (exitWait) UnregisterWaitEx(exitWait, INVALID_HANDLE_VALUE);
    if (process) CloseHandle(process);
    exitWait = process = nullptr;
}

std::uint64_t processCreationTime(std::uint32_t pid) noexcept {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return 0;
    FILETIME created{}, exited{}, kernel{}, user{};
    const bool valid = GetProcessTimes(process, &created, &exited, &kernel, &user) != FALSE;
    CloseHandle(process);
    ULARGE_INTEGER time{};
    time.LowPart = created.dwLowDateTime;
    time.HighPart = created.dwHighDateTime;
    return valid ? time.QuadPart : 0;
}
}

bool VasioClientManager::ProcessEnded(const ClientIdentity& identity) noexcept {
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, identity.pid);
    if (!process) return GetLastError() == ERROR_INVALID_PARAMETER;   // no process has this pid
    FILETIME created{}, exited{}, kernel{}, user{};
    DWORD exitCode = 0;
    const bool timed = GetProcessTimes(process, &created, &exited, &kernel, &user) != FALSE;
    const bool coded = GetExitCodeProcess(process, &exitCode) != FALSE;
    CloseHandle(process);
    if (!timed) return false;
    ULARGE_INTEGER time{};
    time.LowPart = created.dwLowDateTime;
    time.HighPart = created.dwHighDateTime;
    return time.QuadPart != identity.processStart || (coded && exitCode != STILL_ACTIVE);
}

std::vector<EndedVasioClient> VasioClientManager::TakeEndedClients() {
    std::lock_guard<std::mutex> lock(mutex_);
    return std::exchange(ended_, {});
}

VasioClientManager::~VasioClientManager() {
    Stop();
    if (changedEvent_) CloseHandle(changedEvent_);
}

bool VasioClientManager::Start() {
    bool expected = false;
    if (!running_.compare_exchange_strong(expected, true)) return true;
    stopEvent_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    changeEvent_ = AudioClientMapping::CreateEngineChangeEvent();
    try {
        if (!stopEvent_ || !changeEvent_) throw std::runtime_error("events");
        thread_ = std::thread(&VasioClientManager::Run, this);
    } catch (...) {
        running_.store(false);
        if (stopEvent_) CloseHandle(stopEvent_);
        if (changeEvent_) CloseHandle(changeEvent_);
        stopEvent_ = changeEvent_ = nullptr;
        return false;
    }
    return true;
}

void VasioClientManager::Stop() {
    if (running_.exchange(false) && stopEvent_) SetEvent(stopEvent_);
    if (thread_.joinable()) thread_.join();
    std::lock_guard<std::mutex> lock(mutex_);
    for (auto& client : clients_) {
        client.control->SetEngineAttached(false);
        client.control->SignalClient();
        Release(client);
    }
    clients_.clear();
    for (auto& entry : released_) unwatch(entry.process, entry.exitWait);
    released_.clear();
    if (stopEvent_) CloseHandle(stopEvent_);
    if (changeEvent_) CloseHandle(changeEvent_);
    stopEvent_ = changeEvent_ = nullptr;
}

void VasioClientManager::WatchExit(Client& client) noexcept {
    client.process = OpenProcess(SYNCHRONIZE, FALSE, client.info.processId);
    if (client.process && !RegisterWaitForSingleObject(&client.exitWait, client.process, wakeOnExit,
            changeEvent_, INFINITE, WT_EXECUTEONLYONCE))
        client.exitWait = nullptr;
}

void VasioClientManager::Release(Client& client) noexcept {
    unwatch(client.process, client.exitWait);
}

std::vector<VasioClientSnapshot> VasioClientManager::GetClientSnapshots() const {
    std::lock_guard<std::mutex> lock(mutex_);
    std::vector<VasioClientSnapshot> result;
    result.reserve(clients_.size());
    for (const auto& client : clients_) {
        const auto key = std::make_pair(client.info.processId, client.control->ProcessCreationTime());
        result.push_back({client.info, client.mapping, reserved_.count(key) ? PortAllocation::Reserved :
            overrides_.count(key) ? PortAllocation::Explicit : PortAllocation::Default});
    }
    return result;
}

bool VasioClientManager::SelectSync(bool enabled) {
    // Serialize with attachment. Hosts retain their chosen ASIO buffers until closed.
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdownReserved_ || !clients_.empty()) return false;
    AudioClientMapping::requestedMode.store(enabled ? AudioClientMapping::Mode::Sync : AudioClientMapping::Mode::Async);
    return true;
}

bool VasioClientManager::TryReserveShutdown() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdownReserved_ || !clients_.empty()) return false;
    shutdownReserved_ = true;
    return true;
}

void VasioClientManager::SetAsioLatencies(long input, long output) {
    std::lock_guard<std::mutex> lock(mutex_);
    asioInput_ = input;
    asioOutput_ = output;
    for (auto& client : clients_)
        client.control->SetAsioLatencies(input, output);
}

void VasioClientManager::SetDriverConfiguration(
    std::uint32_t preferredBufferFrames, std::uint32_t sampleRate) {
    std::lock_guard<std::mutex> lock(mutex_);
    asioInput_ = asioOutput_ = -1;
    preferredBufferFrames_ = preferredBufferFrames;
    sampleRate_ = sampleRate;
    for (auto& client : clients_) {
        client.control->SetAsioLatencies(-1, -1);
        client.control->SetPreferredBufferFrames(preferredBufferFrames_);
        client.control->SetBlockFrames(preferredBufferFrames_);
        if (sampleRate_) client.control->SetSampleRate(sampleRate_);
        // The driver asks its host for a reset even if the physical device then fails to restart.
        client.control->SignalClient();
    }
}

std::pair<std::uint32_t, std::uint32_t> VasioClientManager::DefaultChannels() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return {defaultInputChannels_, defaultOutputChannels_};
}

// The reservation belongs to one live sclang instance, not to the executable profile.
bool VasioClientManager::PrepareScsynth(std::uint32_t launcher, Counts counts) {
    if (!launcher || !counts.first || !counts.second || counts.first > AudioClientMapping::kChannelCount ||
        counts.second > AudioClientMapping::kChannelCount) return false;
    const auto start = processCreationTime(launcher);
    if (!start) return false;
    std::lock_guard<std::mutex> lock(mutex_);
    for (auto it = prepared_.begin(); it != prepared_.end();) {
        if (ProcessEnded({it->first, it->second.start})) it = prepared_.erase(it);
        else ++it;
    }
    prepared_[launcher] = {start, counts};
    return true;
}

std::optional<VasioClientManager::Counts> VasioClientManager::TakePreparedLocked(
        std::uint32_t pid, std::uint64_t start, std::uint64_t childStart) {
    const auto it = prepared_.find(pid);
    if (it == prepared_.end() || it->second.start != start || start > childStart) return std::nullopt;
    const auto counts = it->second.counts;
    prepared_.erase(it);
    return counts;
}

void VasioClientManager::SetApplicationChannels(ApplicationChannels channels) {
    std::lock_guard<std::mutex> lock(mutex_);
    applicationChannels_.swap(channels);
}

VasioClientManager::Counts VasioClientManager::DefaultsForLocked(const std::wstring& name) const {
    const auto found = applicationChannels_.find(name);
    return found == applicationChannels_.end() ? Counts{defaultInputChannels_, defaultOutputChannels_} : found->second;
}

void VasioClientManager::SetDefaultChannels(std::uint32_t inputs, std::uint32_t outputs) {
    constexpr std::uint32_t limit = AudioClientMapping::kChannelCount;
    // An invalid value keeps the previous valid one.
    if (inputs < 1 || inputs > limit || outputs < 1 || outputs > limit) return;
    std::lock_guard<std::mutex> lock(mutex_);
    defaultInputChannels_ = inputs;
    defaultOutputChannels_ = outputs;
    for (auto& client : clients_) {
        if (overrides_.count({client.info.processId, client.control->ProcessCreationTime()})) continue;
        const std::pair<long, long> announced = DefaultsForLocked(client.info.processName);
        if (client.control->AnnouncedChannels() == announced) continue;
        // A running driver sees the change and asks its host for a reset.
        if (client.control->SetAnnouncedChannels(announced.first, announced.second))
            client.control->SignalClient();
    }
}

bool VasioClientManager::SetClientChannels(std::uint32_t pid, std::uint64_t processStart,
    std::uint32_t inputs, std::uint32_t outputs) {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto target = std::find_if(clients_.begin(), clients_.end(), [&](const Client& c) {
        return c.info.processId == pid && c.control->ProcessCreationTime() == processStart &&
            c.control->EngineAttached();
    });
    if (target == clients_.end() ||
        !target->control->SetAnnouncedChannels(static_cast<long>(inputs), static_cast<long>(outputs)))
        return false;
    overrides_[{pid, processStart}] = {inputs, outputs};
    target->control->SignalClient();
    return true;
}

std::optional<std::pair<std::uint32_t, std::uint32_t>> VasioClientManager::ClientChannels(
    const ClientIdentity& identity) const {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto found = overrides_.find({identity.pid, identity.processStart});
    if (found == overrides_.end()) return std::nullopt;
    return found->second;
}

void VasioClientManager::ClearClientChannels(const ClientIdentity& identity) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!overrides_.erase({identity.pid, identity.processStart})) return;
    for (auto& client : clients_)
        if (client.info.processId == identity.pid && client.control->ProcessCreationTime() == identity.processStart) {
            const auto counts = DefaultsForLocked(client.info.processName);
            if (client.control->SetAnnouncedChannels(static_cast<long>(counts.first), static_cast<long>(counts.second)))
                client.control->SignalClient();
        }
}

// Under mutex_: the process ended; its override goes with it.
void VasioClientManager::EndLocked(const EndedVasioClient& client) {
    reserved_.erase({client.identity.pid, client.identity.processStart});
    overrides_.erase({client.identity.pid, client.identity.processStart});
    ended_.push_back(client);
}

// Reads the clients once at start, then only when a client reports a change or one exits.
void VasioClientManager::Run() noexcept {
    const HANDLE waits[] = {stopEvent_, changeEvent_};
    do {
        try { Scan(); } catch (...) { /* Read again on the next change. */ }
    } while (WaitForMultipleObjects(2, waits, FALSE, INFINITE) == WAIT_OBJECT_0 + 1);
}

void VasioClientManager::Scan() {
    // Lines are written after every lock below is released: the sink may block on the log file.
    struct Events {
        const std::function<void(const std::string&)>& sink;
        std::vector<std::string> lines;
        ~Events() { if (sink) for (const auto& line : lines) sink(line); }
    } events{events_, {}};
    std::set<std::pair<std::uint32_t, std::uint32_t>> existingClients;
    {
        std::lock_guard<std::mutex> lock(mutex_);
        for (const auto& client : clients_)
            existingClients.emplace(client.info.driverId, client.info.processId);
    }
    std::vector<PROCESSENTRY32W> processes;
    HANDLE processSnapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (processSnapshot == INVALID_HANDLE_VALUE) return;

    PROCESSENTRY32W process{};
    process.dwSize = sizeof(process);
    if (Process32FirstW(processSnapshot, &process)) {
        do { processes.push_back(process); }
        while (Process32NextW(processSnapshot, &process));
    }
    CloseHandle(processSnapshot);

    // A recycled PID must not inherit the previous process's control attachment.
    // Query only known clients; discovery runs off the audio callback thread.
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (shutdownReserved_) return;
        clients_.erase(std::remove_if(clients_.begin(), clients_.end(), [&](Client& client) {
            const auto present = std::find_if(processes.begin(), processes.end(), [&](const auto& entry) {
                return entry.th32ProcessID == client.info.processId;
            });
            if (present == processes.end()) return false;
            const auto creation = processCreationTime(client.info.processId);
            if (!creation || creation == client.control->ProcessCreationTime()) return false;
            const auto key = std::make_pair(client.info.driverId, client.info.processId);
            existingClients.erase(key);
            events.lines.push_back("Client removed: " + describeClient(client.info) +
                " (PID reused: process creation time differs)");
            EndLocked({{client.info.processId, client.control->ProcessCreationTime()}, client.info.processName});
            client.control->SetEngineAttached(false);
            client.control->SignalClient();
            Release(client);
            return true;
        }), clients_.end());
    }

    // A client-created mapping is the authoritative sign of an initialized TimoxVasio instance.
    std::map<std::pair<std::uint32_t, std::uint32_t>, std::unique_ptr<AudioClientMapping>>
        fastMappings;
    for (const auto& entry : processes) {
        if (entry.th32ProcessID == GetCurrentProcessId()) continue;
        constexpr std::uint32_t driver = 1;
        const auto key = std::make_pair(driver, entry.th32ProcessID);
        if (existingClients.find(key) != existingClients.end()) continue;
        auto mapping = AudioClientMapping::OpenEngine(driver, entry.th32ProcessID, 0);
        if (!mapping) continue;
        fastMappings.emplace(key, std::move(mapping));
    }
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (shutdownReserved_) return;
        for (auto& entry : fastMappings) {
            const auto& key = entry.first;
            const auto existing = std::find_if(clients_.begin(), clients_.end(), [&](const Client& client) {
                return client.info.driverId == key.first && client.info.processId == key.second;
            });
            if (existing != clients_.end()) continue;
            auto& mapping = entry.second;
            mapping->SetPreferredBufferFrames(preferredBufferFrames_);
            mapping->SetBlockFrames(preferredBufferFrames_);
            if (sampleRate_) mapping->SetSampleRate(sampleRate_);
            std::wstring processName;
            const auto processEntry = std::find_if(processes.begin(), processes.end(), [&](const auto& item) {
                return item.th32ProcessID == key.second;
            });
            if (processEntry != processes.end()) processName = processEntry->szExeFile;
            // A process with an override (e.g. a host recreating the driver after a reset) keeps it.
            const auto childStart = mapping->ProcessCreationTime();
            if (!prepared_.empty() && _wcsicmp(processName.c_str(), L"scsynth.exe") == 0) {
                auto parent = processEntry->th32ParentProcessID;
                auto born = childStart;
                // sclang can launch scsynth directly or via cmd.exe.
                for (int level = 0; level < 2; ++level) {
                    const auto entry = std::find_if(processes.begin(), processes.end(),
                        [parent](const auto& p) { return p.th32ProcessID == parent; });
                    if (entry == processes.end()) break;
                    const auto start = processCreationTime(parent);
                    if (!start || start > born) break;
                    if (_wcsicmp(entry->szExeFile, L"sclang.exe") == 0) {
                        if (auto reserved = TakePreparedLocked(parent, start, born)) {
                            reserved_.insert({key.second, childStart});
                            overrides_[{key.second, childStart}] = *reserved;
                        }
                        break;
                    }
                    if (_wcsicmp(entry->szExeFile, L"cmd.exe") != 0) break;
                    parent = entry->th32ParentProcessID;
                    born = start;
                }
            }
            const auto own = overrides_.find({key.second, childStart});
            const auto counts = own != overrides_.end() ? own->second :
                DefaultsForLocked(processName);
            mapping->SetAnnouncedChannels(static_cast<long>(counts.first), static_cast<long>(counts.second));
            mapping->SetAsioLatencies(asioInput_, asioOutput_);
            mapping->SetEngineAttached(true);
            mapping->SignalClient();   // wakes the driver's init(), which waits for this attachment
            auto control = std::shared_ptr<AudioClientMapping>(std::move(mapping));
            clients_.push_back({{key.first, key.second, std::move(processName)},
                control, control});
            WatchExit(clients_.back());
            events.lines.push_back("Client added: " + describeClient(clients_.back().info) +
                (reserved_.count({key.second, childStart}) ? " ASIO reserved " : " ASIO announced ") +
                std::to_string(counts.first) + " in / " + std::to_string(counts.second) + " out");
        }
        // OpenEngine returns an independent view of the newly published immutable epoch.
        for (auto& client : clients_) {
            const auto present = std::find_if(processes.begin(), processes.end(), [&](const auto& entry) {
                return entry.th32ProcessID == client.info.processId;
            });
            if (present == processes.end()) continue;
            const auto published = client.control->PublishedAudioEpoch();
            if (published == client.mapping->AudioEpoch()) continue;
            auto next = AudioClientMapping::OpenEngine(
                client.info.driverId, client.info.processId, 0);
            if (!next || next->AudioEpoch() != published) continue;
            client.mapping = std::shared_ptr<AudioClientMapping>(std::move(next));
        }
        // Only this engine attaches its clients, and it detaches one only when removing it. A tracked,
        // running client found detached was cleared by another process (another engine instance):
        // attach it again, or its driver waits forever in init() and the host cannot reset it.
        for (auto& client : clients_) {
            if (client.control->EngineAttached() ||
                client.control->PublishedClientState() == AudioClientMapping::ClientState::Detached) continue;
            const bool running = std::any_of(processes.begin(), processes.end(), [&](const auto& entry) {
                return entry.th32ProcessID == client.info.processId;
            });
            if (!running) continue;
            client.control->SetEngineAttached(true);
            client.control->SignalClient();
            events.lines.push_back("Client re-attached: " + describeClient(client.info) +
                " (its attachment was cleared by another process)");
        }
    }

    // A client leaves when its process exits (Windows wakes this thread) or when the host
    // released the driver, which publishes Detached and signals the change.
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdownReserved_) return;
    for (auto& client : clients_) {
        const auto resets = client.control->ResetRequestCount();
        const auto epoch = client.mapping->AudioEpoch();
        if (resets != client.loggedResets) {
            client.loggedResets = resets;
            events.lines.push_back(describeClient(client.info) + " ASIO kAsioResetRequest dispatched, total " +
                std::to_string(resets));
        }
        if (epoch == client.loggedEpoch) continue;
        AudioClientMapping::ChannelMask inputs{}, outputs{};
        if (!client.mapping->GetActiveChannels(inputs, outputs)) continue;
        client.loggedEpoch = epoch;
        const auto counts = client.control->AnnouncedChannels();
        const auto opened = [](const AudioClientMapping::ChannelMask& mask) {
            unsigned n = 0;
            for (auto word : mask) for (; word; word &= word - 1) ++n;
            return std::to_string(n);
        };
        events.lines.push_back(describeClient(client.info) + " ASIO buffers open/announced: inputs " +
            opened(inputs) + "/" + std::to_string(counts.first) + ", outputs " + opened(outputs) + "/" +
            std::to_string(counts.second) + ", epoch " + std::to_string(epoch));
    }
    clients_.erase(std::remove_if(clients_.begin(), clients_.end(), [&](Client& client) {
        const bool running = std::any_of(processes.begin(), processes.end(), [&](const auto& entry) {
            return entry.th32ProcessID == client.info.processId;
        });
        const bool released = running &&
            client.control->PublishedClientState() == AudioClientMapping::ClientState::Detached;
        if (running && !released) return false;
        events.lines.push_back("Client removed: " + describeClient(client.info) +
            (running ? " (driver released)" : " (process exited)"));
        client.control->SetEngineAttached(false);
        client.control->SignalClient();
        const EndedVasioClient identity{{client.info.processId, client.control->ProcessCreationTime()},
            client.info.processName};
        if (!running) {
            EndLocked(identity);
            Release(client);
        } else if (client.process && client.exitWait) {
            // The process may open the driver again; only its exit ends it. Keep watching.
            released_.push_back({identity, std::exchange(client.process, nullptr),
                std::exchange(client.exitWait, nullptr)});
        } else {
            Release(client);
        }
        return true;
    }), clients_.end());
    released_.erase(std::remove_if(released_.begin(), released_.end(), [&](Released& entry) {
        if (WaitForSingleObject(entry.process, 0) != WAIT_OBJECT_0) return false;
        EndLocked(entry.client);
        unwatch(entry.process, entry.exitWait);
        return true;
    }), released_.end());
    ++revision_;
    if (changedEvent_) SetEvent(changedEvent_);
    std::lock_guard<std::mutex> listenerLock(listenerMutex_);
    if (changed_) changed_();
}
