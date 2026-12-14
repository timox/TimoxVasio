#pragma once

#include "wasapi_audition_tone.h"
#include "wasapi_backend.h"
#include "wasapi_sample_conversion.h"
#include <audioclient.h>
#include <vector>

namespace WasapiAudition {
// Runs on the requesting WebSocket worker. No graph, master clock, volume or
// saved route is touched. Keep the stream and all packets on this thread.
inline std::string Play(IWasapiBackend& backend, const std::wstring& endpoint) {
    if (endpoint.empty()) return "Select a specific playback device.";
    WasapiOpenConfig config;
    config.kind = WasapiStreamKind::Render;
    config.endpointId = endpoint;
    struct CloseStream {
        IWasapiBackend& stream;
        ~CloseStream() { stream.Stop(); stream.Close(); }
    } close{backend};
    const auto opened = backend.Open(config);
    if (opened == AUDCLNT_E_DEVICE_IN_USE)
        return "Output busy. Close applications using exclusive playback and try again.";
    if (FAILED(opened))
        return std::string("Cannot open this output. Reconnect it and refresh Windows endpoints. ") + backend.OpenErrorDetail();
    const auto* info = backend.Info();
    if (!info || info->endpointId != endpoint || info->kind != WasapiStreamKind::Render ||
        FAILED(ValidateWasapiStreamFormat(info->format, info->bufferFrames)))
        return "Windows returned a different output or an unsupported audio format.";
    const auto& format = info->format;
    const auto total = Frames(format.sampleRate);
    const auto capacity = (std::min)(info->bufferFrames, 2048u);
    std::vector<float> samples(static_cast<std::size_t>(capacity) * format.channels);
    std::uint32_t sent = 0;
    bool started = false;
    const auto deadline = GetTickCount64() + 3000;
    while (GetTickCount64() < deadline) {
        std::uint32_t free = 0;
        if (FAILED(backend.RenderWritableFrames(free)) || free > info->bufferFrames)
            return "Output disconnected. Refresh Windows endpoints.";
        // Wait for the last submitted frames to leave the shared buffer.
        if (sent == total && free == info->bufferFrames) return {};
        while (free && sent < total) {
            const auto count = (std::min)({free, capacity, total - sent});
            Fill(samples.data(), sent, count, format.sampleRate, format.channels);
            std::uint8_t* bytes = nullptr;
            if (FAILED(backend.AcquireRender(count, bytes))) return "Windows could not supply a playback buffer.";
            if (!WasapiFloatToNative(format, samples.data(), samples.size(), bytes,
                    static_cast<std::size_t>(count) * format.blockAlign, count)) {
                backend.ReleaseRender(0, true);
                return "Unsupported output format. Check the device format in Windows Sound settings.";
            }
            if (FAILED(backend.ReleaseRender(count, false))) return "Playback failed. Check the device connection.";
            sent += count;
            free -= count;
        }
        if (!started) {
            if (FAILED(backend.Start())) return "Playback could not start. Check whether another app has exclusive access.";
            started = true;
        }
        if (backend.Wait(nullptr, 100).kind == WasapiWaitKind::Failed)
            return "Playback interrupted. Check the device connection and retry.";
    }
    return "Playback timed out. Check the device in Windows Sound settings and retry.";
}

inline std::string TestOutput(const std::wstring& endpoint) {
    const auto hr = CoInitializeEx(nullptr, COINIT_MULTITHREADED);
    if (FAILED(hr) && hr != RPC_E_CHANGED_MODE) return "Cannot initialize Windows audio.";
    struct Apartment { HRESULT hr; ~Apartment() { if (SUCCEEDED(hr)) CoUninitialize(); } } apartment{hr};
    try {
        auto backend = CreateWasapiBackend();
        return Play(*backend, endpoint);
    } catch (...) { return "Cannot prepare the playback test."; }
}
}
