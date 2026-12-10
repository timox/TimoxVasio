#include "vasio_client_manager.h"

#include <tlhelp32.h>

#include <algorithm>
#include <map>
#include <set>
#include <stdexcept>
#include <utility>
#include <vector>

namespace {
// "renoise.exe pid 1234 instance 2" for the engine log.
std::string describeClient(const VasioClientInfo& info) {
    std::string name;
    const int size = WideCharToMultiByte(CP_UTF8, 0, info.processName.c_str(), -1, nullptr, 0, nullptr, nullptr);
    if (size > 1) {
        name.resize(static_cast<size_t>(size - 1));
        WideCharToMultiByte(CP_UTF8, 0, info.processName.c_str(), -1, name.data(), size, nullptr, nullptr);
    }
    return (name.empty() ? std::string("?") : name) + " pid " + std::to_string(info.processId) +
        " instance " + std::to_string(info.instanceIndex);
}
}

namespace {
void CALLBACK wakeOnExit(PVOID changeEvent, BOOLEAN) { SetEvent(static_cast<HANDLE>(changeEvent)); }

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
    if (client.exitWait) UnregisterWaitEx(client.exitWait, INVALID_HANDLE_VALUE);
    if (client.process) CloseHandle(client.process);
    client.exitWait = client.process = nullptr;
}

std::vector<VasioClientSnapshot> VasioClientManager::GetClientSnapshots() const {
    std::lock_guard<std::mutex> lock(mutex_);
    std::vector<VasioClientSnapshot> result;
    result.reserve(clients_.size());
    for (const auto& client : clients_) result.push_back({client.info, client.mapping});
    return result;
}

bool VasioClientManager::TryReserveShutdown() {
    std::lock_guard<std::mutex> lock(mutex_);
    if (shutdownReserved_ || !clients_.empty()) return false;
    shutdownReserved_ = true;
    return true;
}

void VasioClientManager::SetDriverConfiguration(
    std::uint32_t preferredBufferFrames, std::uint32_t sampleRate) {
    std::lock_guard<std::mutex> lock(mutex_);
    preferredBufferFrames_ = preferredBufferFrames;
    sampleRate_ = sampleRate;
    for (auto& client : clients_) {
        client.control->SetPreferredBufferFrames(preferredBufferFrames_);
        client.control->SetBlockFrames(preferredBufferFrames_);
        if (sampleRate_) client.control->SetSampleRate(sampleRate_);
    }
}

std::pair<std::uint32_t, std::uint32_t> VasioClientManager::DefaultChannels() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return {defaultInputChannels_, defaultOutputChannels_};
}

void VasioClientManager::SetDefaultChannels(std::uint32_t inputs, std::uint32_t outputs) {
    constexpr std::uint32_t limit = AudioClientMapping::kChannelCount;
    // An invalid value keeps the previous valid one.
    if (inputs < 1 || inputs > limit || outputs < 1 || outputs > limit) return;
    std::lock_guard<std::mutex> lock(mutex_);
    defaultInputChannels_ = inputs;
    defaultOutputChannels_ = outputs;
    const std::pair<long, long> announced{static_cast<long>(inputs), static_cast<long>(outputs)};
    for (auto& client : clients_) {
        if (client.ownChannels) continue;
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
    target->ownChannels = true;
    target->control->SignalClient();
    return true;
}

// Reads the clients once at start, then only when a client reports a change or one exits.
void VasioClientManager::Run() noexcept {
    const HANDLE waits[] = {stopEvent_, changeEvent_};
    do {
        try { Scan(); } catch (...) { /* Read again on the next change. */ }
    } while (WaitForMultipleObjects(2, waits, FALSE, INFINITE) == WAIT_OBJECT_0 + 1);
}

unsigned VasioClientManager::NextIndex(const std::wstring& name) const {
    unsigned index = 1;
    while (std::any_of(clients_.begin(), clients_.end(), [&](const Client& c) {
        return !c.info.claimed && c.info.instanceIndex == index &&
            _wcsicmp(c.info.processName.c_str(), name.c_str()) == 0;
    })) ++index;
    return index;
}

bool VasioClientManager::ClaimInstance(std::uint32_t pid, const std::string& creationTime, unsigned index) {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto target = std::find_if(clients_.begin(), clients_.end(), [&](const Client& c) {
        return c.info.processId == pid && std::to_string(c.control->ProcessCreationTime()) == creationTime;
    });
    if (target == clients_.end() || !index || index > 65535) return false;
    if (target->info.claimed) return target->info.instanceIndex == index;
    for (const auto& c : clients_) {
        if (c.info.claimed && c.info.instanceIndex == index &&
            _wcsicmp(c.info.processName.c_str(), target->info.processName.c_str()) == 0) return false;
    }
    target->info.instanceIndex = index;
    target->info.claimed = true;
    return true;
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
            mapping->SetAnnouncedChannels(static_cast<long>(defaultInputChannels_),
                static_cast<long>(defaultOutputChannels_));
            mapping->SetEngineAttached(true);
            mapping->SignalClient();   // wakes the driver's init(), which waits for this attachment
            std::wstring processName;
            const auto processEntry = std::find_if(processes.begin(), processes.end(), [&](const auto& item) {
                return item.th32ProcessID == key.second;
            });
            if (processEntry != processes.end()) processName = processEntry->szExeFile;
            auto control = std::shared_ptr<AudioClientMapping>(std::move(mapping));
            const auto index = NextIndex(processName);
            clients_.push_back({{key.first, key.second, std::move(processName), index},
                control, control});
            WatchExit(clients_.back());
            events.lines.push_back("Client added: " + describeClient(clients_.back().info) + " (client mapping found)");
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
        Release(client);
        return true;
    }), clients_.end());
    ++revision_;
    if (changedEvent_) SetEvent(changedEvent_);
    std::lock_guard<std::mutex> listenerLock(listenerMutex_);
    if (changed_) changed_();
}
