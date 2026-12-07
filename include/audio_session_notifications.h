#pragma once
#include <Windows.h>
#include <atomic>
#include <thread>

// Signals `wake` whenever an application creates an audio session on an active
// render endpoint (IAudioSessionNotification::OnSessionCreated). Windows delivers
// these only to registrations made from an MTA thread, so registration lives on a
// dedicated thread. Refresh() re-registers after a Windows device change.
class AudioSessionNotifications final {
public:
    explicit AudioSessionNotifications(HANDLE wake) noexcept : wake_(wake) {}
    ~AudioSessionNotifications() { Stop(); }
    AudioSessionNotifications(const AudioSessionNotifications&) = delete;
    AudioSessionNotifications& operator=(const AudioSessionNotifications&) = delete;
    // Returns the registration result; a failure means no session notification.
    HRESULT Start() noexcept;
    void Refresh() noexcept { if (refresh_) SetEvent(refresh_); }
    void Stop() noexcept;
private:
    void Run() noexcept;
    HANDLE wake_;
    HANDLE stop_ = nullptr, refresh_ = nullptr, ready_ = nullptr;
    std::atomic<HRESULT> result_{E_FAIL};
    std::thread thread_;
};
