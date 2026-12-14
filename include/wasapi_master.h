#pragma once
#include "wasapi_device_enumerator.h"
#include <string>
#include <string_view>

// Physical route IDs use ':' as a separator. Preserve opaque UTF-16 endpoint
// IDs exactly, including punctuation, with one stable ID for both share modes.
inline std::string WasapiMasterId(std::wstring_view endpoint) {
    std::string result = "wasapi-";
    for (wchar_t c : endpoint)
        for (int shift : {12, 8, 4, 0})
            result += "0123456789abcdef"[(static_cast<unsigned>(c) >> shift) & 15];
    return result;
}

inline std::wstring WasapiMasterEndpoint(std::string_view id) {
    if (id.substr(0, 7) != "wasapi-" || id.size() > 16391 || (id.size() - 7) % 4) return {};
    std::wstring result;
    for (std::size_t i = 7; i < id.size(); i += 4) {
        unsigned value = 0;
        for (unsigned j = 0; j < 4; ++j) {
            const char c = id[i+j];
            if (c >= '0' && c <= '9') value = value * 16 + c - '0';
            else if (c >= 'a' && c <= 'f') value = value * 16 + c - 'a' + 10;
            else return {};
        }
        if (!value) return {};
        result += static_cast<wchar_t>(value);
    }
    return result;
}

// Discovery cannot establish audibility or exclusive access. Opening the
// selected stream remains the final check before committing configuration.
inline bool IsUsableWasapiOutput(const WasapiDeviceInfo& device) {
    constexpr std::uint32_t active = 1; // Windows DEVICE_STATE_ACTIVE
    return device.flow == WasapiDataFlow::Render && device.state == active &&
        !device.id.empty() && device.id.size() <= 4096 && device.formatError.empty() &&
        device.mixFormat && device.mixFormat->channels && device.mixFormat->sampleRate;
}
