#pragma once
#include "audio_timebase.h"
#include <windows.h>
#include <atomic>
#include <mutex>
#include <string>

// Anonymous, inherited by exactly one child of the same revision. Only the
// engine writes clock anchors. Control traffic never runs on the audio thread.
struct MidiChannel {
    static constexpr unsigned version = 1;
    unsigned protocol = version;
    char revision[41] = TIMOX_ENGINE_REVISION;
    AudioTimebase clock;
    std::atomic<bool> ready{false};
    std::atomic<bool> stopping{false};
    unsigned bytes = 0;
    int status = 0;
    char data[16 * 1024 * 1024];
};
static_assert(std::atomic<double>::is_always_lock_free && std::atomic<std::uint64_t>::is_always_lock_free);

class MidiModuleHost {
public:
    MidiModuleHost() = default;
    ~MidiModuleHost();
    void Start();
    const char* State() const;
    int Request(const std::string& command, std::string& body);
private:
    HANDLE mapping_ = nullptr, request_ = nullptr, response_ = nullptr, process_ = nullptr;
    MidiChannel* channel_ = nullptr;
    const char* initial_ = "absent";
    std::mutex mutex_;
};
