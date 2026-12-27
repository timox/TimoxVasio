#pragma once
#include "midi_startup.h"
#include "audio_timebase.h"
#include <windows.h>
#include <atomic>
#include <mutex>
#include <shared_mutex>
#include <string>

// Anonymous, inherited by exactly one child of the same revision. Only the
// engine writes clock anchors. Control traffic never runs on the audio thread.
struct LinkResume {
    double bpm = 0;
    bool playing = false;
};

struct MidiChannel {
    LinkResume linkResume;
    static constexpr unsigned version = 6;
    unsigned protocol = version;
    char revision[41] = TIMOX_ENGINE_REVISION;
    AudioTimebase clock;
    std::atomic<bool> ready{false};
    std::atomic<bool> stopping{false};
    std::atomic<MidiStage> stage{MidiStage::Launch};
    // Progress and a stream frame may share one auto-reset event wakeup.
    std::atomic<bool> progressChanged{false};
    void NotifyProgress(HANDLE updates) noexcept {
        progressChanged.store(true);
        SetEvent(updates);
    }
    std::atomic<DWORD> lostService{MAXDWORD};
    char startupError[1024]{};
    unsigned bytes = 0;
    int status = 0;
    char data[16 * 1024 * 1024];
    // Single-producer mailbox, independent of synchronous control requests.
    // Low bits: 0 off, 1 map, 2 clock trace, 4 ASIO input 1, 8 tempo test.
    std::atomic<unsigned> subscription{0};
    std::atomic<bool> full{false}, delayed{false};
    unsigned streamBytes = 0, streamVersion = 0;
    char stream[16 * 1024 * 1024];
};
static_assert(std::atomic<double>::is_always_lock_free && std::atomic<std::uint64_t>::is_always_lock_free);

class MidiModuleHost {
public:
    MidiModuleHost() = default;
    ~MidiModuleHost();
    void Start();
    HANDLE Updates() const { return updates_; }
    void Subscribe(unsigned subscription);
    bool TakeUpdate(unsigned& version, std::string& data, bool& progressChanged);
    DWORD StartupWaitMs() const;
    bool Restart(std::string& error, std::string& recovery, bool relaunch = true, LinkResume link = {});
    // A failed launch and an unresponsive child can both report unavailable.
    bool HasLiveChild() const;
    const char* State() const;
    std::string Detail() const;
    unsigned long long StartedAt() const { return startedAt_.load(); }
    int Request(const std::string& command, std::string& body);
private:
    friend struct MidiModuleHostTest;
    void launch(DWORD flags, LinkResume link = {});
    bool restartChild(std::string& error, std::string& recovery, bool relaunch = true, LinkResume link = {});
    // Slow device enumeration can exceed a minute. Do not kill a Windows
    // session on timeout or retry it in parallel. Late readiness is accepted.
    static constexpr DWORD startupLimitMs = 90000;
    bool startupOverdue() const { return GetTickCount64() - launchTick_ >= startupLimitMs; }
    ULONGLONG launchTick_ = 0;
    std::atomic<unsigned long long> startedAt_{0};
    mutable std::shared_mutex lifecycle_;
    mutable std::atomic<bool> pending_{false};
    std::string diagnostic() const;
    HANDLE childJob_ = nullptr;
    HANDLE mapping_ = nullptr, request_ = nullptr, response_ = nullptr, process_ = nullptr;
    HANDLE updates_ = nullptr, changed_ = nullptr;
    PTP_WAIT processExit_ = nullptr;
    void closeProcess();
    MidiChannel* channel_ = nullptr;
    const char* initial_ = "absent";
    mutable std::mutex mutex_;
    bool recoverResponse() const;
};
