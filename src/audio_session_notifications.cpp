#include "audio_session_notifications.h"
#include <audiopolicy.h>
#include <mmdeviceapi.h>
#include <new>
#include <vector>

namespace {
class SessionCreatedSink final : public IAudioSessionNotification {
public:
    explicit SessionCreatedSink(HANDLE wake) noexcept : wake_(wake) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID iid, void** output) override {
        if (!output) return E_POINTER;
        *output = nullptr;
        if (iid != __uuidof(IUnknown) && iid != __uuidof(IAudioSessionNotification)) return E_NOINTERFACE;
        *output = static_cast<IAudioSessionNotification*>(this); AddRef(); return S_OK;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return references_.fetch_add(1) + 1; }
    ULONG STDMETHODCALLTYPE Release() override {
        const auto remaining = references_.fetch_sub(1) - 1;
        if (!remaining) delete this;
        return remaining;
    }
    HRESULT STDMETHODCALLTYPE OnSessionCreated(IAudioSessionControl*) override { SetEvent(wake_); return S_OK; }
private:
    std::atomic<ULONG> references_{1};
    const HANDLE wake_;  // Owned by the controller, which outlives this thread.
};

// Registers the sink on every active render endpoint. Returns the first failure.
HRESULT RegisterAll(IAudioSessionNotification* sink, std::vector<IAudioSessionManager2*>& managers) {
    IMMDeviceEnumerator* enumerator = nullptr;
    auto hr = CoCreateInstance(__uuidof(MMDeviceEnumerator), nullptr, CLSCTX_INPROC_SERVER,
        __uuidof(IMMDeviceEnumerator), reinterpret_cast<void**>(&enumerator));
    if (FAILED(hr)) return hr;
    IMMDeviceCollection* devices = nullptr;
    hr = enumerator->EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE, &devices);
    UINT count = 0;
    if (SUCCEEDED(hr)) hr = devices->GetCount(&count);
    HRESULT firstFailure = hr;
    for (UINT index = 0; index < count; ++index) {
        IMMDevice* device = nullptr;
        IAudioSessionManager2* manager = nullptr;
        IAudioSessionEnumerator* sessions = nullptr;
        hr = devices->Item(index, &device);
        if (SUCCEEDED(hr)) hr = device->Activate(__uuidof(IAudioSessionManager2), CLSCTX_ALL, nullptr,
            reinterpret_cast<void**>(&manager));
        if (SUCCEEDED(hr)) hr = manager->RegisterSessionNotification(sink);
        if (SUCCEEDED(hr)) {
            // Windows discards new-session notifications until GetCount.
            int sessionCount = 0;
            hr = manager->GetSessionEnumerator(&sessions);
            if (SUCCEEDED(hr)) hr = sessions->GetCount(&sessionCount);
            if (SUCCEEDED(hr)) { managers.push_back(manager); manager = nullptr; }
            else manager->UnregisterSessionNotification(sink);
        }
        if (FAILED(hr) && SUCCEEDED(firstFailure)) firstFailure = hr;
        if (sessions) sessions->Release();
        if (manager) manager->Release();
        if (device) device->Release();
    }
    if (devices) devices->Release();
    enumerator->Release();
    return firstFailure;
}

void UnregisterAll(IAudioSessionNotification* sink, std::vector<IAudioSessionManager2*>& managers) noexcept {
    for (auto* manager : managers) { manager->UnregisterSessionNotification(sink); manager->Release(); }
    managers.clear();
}
}

HRESULT AudioSessionNotifications::Start() noexcept {
    if (thread_.joinable()) return result_.load();
    stop_ = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    refresh_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    ready_ = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    if (!wake_ || !stop_ || !refresh_ || !ready_) { Stop(); return E_HANDLE; }
    try { thread_ = std::thread(&AudioSessionNotifications::Run, this); }
    catch (...) { Stop(); return E_OUTOFMEMORY; }
    WaitForSingleObject(ready_, INFINITE);
    return result_.load();
}

void AudioSessionNotifications::Stop() noexcept {
    if (stop_) SetEvent(stop_);
    if (thread_.joinable()) thread_.join();
    for (auto* handle : {&stop_, &refresh_, &ready_}) if (*handle) { CloseHandle(*handle); *handle = nullptr; }
}

void AudioSessionNotifications::Run() noexcept {
    const auto apartment = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    auto* sink = SUCCEEDED(apartment) ? new (std::nothrow) SessionCreatedSink(wake_) : nullptr;
    if (!sink) {
        result_ = FAILED(apartment) ? apartment : E_OUTOFMEMORY;
        SetEvent(ready_);
        if (SUCCEEDED(apartment)) CoUninitialize();
        return;
    }
    std::vector<IAudioSessionManager2*> managers;
    result_ = RegisterAll(sink, managers);
    SetEvent(ready_);
    const HANDLE events[] = {stop_, refresh_};
    while (WaitForMultipleObjects(2, events, FALSE, INFINITE) == WAIT_OBJECT_0 + 1) {
        UnregisterAll(sink, managers);
        result_ = RegisterAll(sink, managers);
    }
    UnregisterAll(sink, managers);
    sink->Release();
    CoUninitialize();
}
