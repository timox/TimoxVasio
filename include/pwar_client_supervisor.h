#pragma once

#include <nlohmann/json.hpp>

#include <Windows.h>
#include <condition_variable>
#include <cstdint>
#include <functional>
#include <map>
#include <mutex>
#include <string>
#include <thread>

class PwarClientSupervisor final {
public:
    PwarClientSupervisor() = default;
    ~PwarClientSupervisor();
    PwarClientSupervisor(const PwarClientSupervisor&) = delete;
    PwarClientSupervisor& operator=(const PwarClientSupervisor&) = delete;

    struct Network { std::string localAddress = "0.0.0.0"; std::uint16_t localPort = 8321;
        std::string peerAddress; std::uint16_t peerPort = 8321; std::string protocol = "pwar"; };
    bool Start(const Network& network, std::uint32_t maxQueueMs, std::string& error);
    bool Stop(std::string& error) noexcept;
    bool RequestStatus(std::string& error);
    nlohmann::json Snapshot() const;
    std::uint64_t Revision() const noexcept;
    // Called after each revision, under the state lock: must only enqueue. May be set or cleared at any time.
    void SetChangeListener(std::function<void()> listener) {
        std::lock_guard<std::mutex> lock(stateMutex_);
        changed_ = std::move(listener);
    }
    // Receives each launch, client message, event and exit; called without the state lock.
    void SetLogger(std::function<void(bool error, const std::string& message)> logger) {
        std::lock_guard<std::mutex> lock(stateMutex_);
        logger_ = std::move(logger);
    }

private:
    void Changed() noexcept { ++revision_; if (changed_) changed_(); }
    std::function<void()> changed_;
    std::function<void(bool, const std::string&)> logger_;
    void log(bool error, const std::string& message) noexcept;
    bool startLocked(const Network& network, std::uint32_t maxQueueMs, std::string& error);
    bool stopLocked(std::string& error) noexcept;
    bool sendCommandLocked(const std::string& command, std::string& error);
    void readOutput(HANDLE pipe, bool standardError) noexcept;
    void processLine(std::string line, bool standardError) noexcept;
    void waitForExit() noexcept;
    void closeChild() noexcept;

    mutable std::mutex stateMutex_;
    std::mutex operationMutex_;
    std::condition_variable stateChanged_;
    HANDLE process_ = nullptr;
    HANDLE stdinWrite_ = nullptr;
    HANDLE stdoutRead_ = nullptr;
    HANDLE stderrRead_ = nullptr;
    DWORD processId_ = 0;
    DWORD exitCode_ = STILL_ACTIVE;
    bool processExited_ = true;
    bool startAccepted_ = false;
    bool stopRequested_ = false;
    Network network_;
    std::uint32_t maxQueueMs_ = 100;
    std::string state_ = "stopped";
    std::string error_;
    std::string stderrTail_;
    nlohmann::json clientStatus_ = nlohmann::json::object();
    std::map<std::string, nlohmann::json> responses_;
    std::uint64_t requestSequence_ = 0;
    std::uint64_t revision_ = 0;
    std::thread stdoutThread_;
    std::thread stderrThread_;
    std::thread waitThread_;
};
