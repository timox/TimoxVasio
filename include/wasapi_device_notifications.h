#pragma once
#include <Windows.h>
#include <mmdeviceapi.h>
#include <atomic>
#include <memory>

// Returns one owning COM reference. Callbacks only set an atomic flag and, when
// given, signal a copy of the event; they do not enumerate, allocate or wait.
IMMNotificationClient* CreateWasapiDeviceChangeSink(std::shared_ptr<std::atomic_bool>, HANDLE event = nullptr) noexcept;

// Start/ConsumeChange/Stop/destruction belong to the same COM-initialized worker.
// Keep that apartment alive until Stop. No audio callback uses this object.
class WasapiDeviceNotifications {
public:
    WasapiDeviceNotifications()=default;
    ~WasapiDeviceNotifications(){Stop();}
    WasapiDeviceNotifications(const WasapiDeviceNotifications&)=delete;
    WasapiDeviceNotifications& operator=(const WasapiDeviceNotifications&)=delete;
    HRESULT Start() noexcept;
    HRESULT Stop() noexcept;
    bool ConsumeChange() noexcept;
    // Signalled on each device change; wait on it instead of checking periodically.
    HANDLE Event() const noexcept { return event_; }
private:
    IMMDeviceEnumerator* enumerator_=nullptr;
    IMMNotificationClient* sink_=nullptr;
    std::shared_ptr<std::atomic_bool> changed_;
    HANDLE event_=nullptr;
    bool registered_=false;
};
