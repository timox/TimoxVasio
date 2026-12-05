#pragma once

// Hardware and system description recorded in each vasio-bench report, so that
// measurements collected on different machines can be compared. It contains no
// computer name, user name or serial number.

#include <windows.h>
#include <powrprof.h>

#include "driver_registry.h"
#include "nlohmann/json.hpp"

#include <string>

namespace system_info {

inline std::wstring registryString(const wchar_t* key, const wchar_t* name) {
    DWORD bytes = 0;
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_SZ, nullptr, nullptr, &bytes) != ERROR_SUCCESS ||
        bytes < sizeof(wchar_t) || bytes > 4096) return {};
    std::wstring value(bytes / sizeof(wchar_t), L'\0');
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_SZ, nullptr, value.data(), &bytes) != ERROR_SUCCESS)
        return {};
    value.resize(wcsnlen(value.c_str(), value.size()));
    const auto first = value.find_first_not_of(L' ');
    const auto last = value.find_last_not_of(L' ');
    return first == std::wstring::npos ? std::wstring() : value.substr(first, last - first + 1);
}

inline bool registryDword(const wchar_t* key, const wchar_t* name, DWORD& value) {
    DWORD bytes = sizeof(value);
    return RegGetValueW(HKEY_LOCAL_MACHINE, key, name, RRF_RT_REG_DWORD, nullptr, &value, &bytes) == ERROR_SUCCESS;
}

inline nlohmann::json stringOrNull(const std::wstring& value) {
    return value.empty() ? nlohmann::json() : nlohmann::json(utf8FromWide(value));
}

inline nlohmann::json collect() {
    using Json = nlohmann::json;
    Json result = Json::object();

    const wchar_t* versionKey = L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    std::wstring product = registryString(versionKey, L"ProductName");
    const std::wstring buildText = registryString(versionKey, L"CurrentBuildNumber");
    const unsigned long build = buildText.empty() ? 0ul : std::wcstoul(buildText.c_str(), nullptr, 10);
    // Windows 11 still reports "Windows 10" in ProductName.
    if (build >= 22000 && product.rfind(L"Windows 10", 0) == 0) product.replace(0, 10, L"Windows 11");
    DWORD ubr = 0;
    Json os = {{"productName", stringOrNull(product)},
        {"displayVersion", stringOrNull(registryString(versionKey, L"DisplayVersion"))},
        {"build", build ? Json(build) : Json()}};
    if (registryDword(versionKey, L"UBR", ubr)) os["revision"] = ubr;
    result["os"] = std::move(os);

    const wchar_t* cpuKey = L"HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0";
    result["cpu"] = stringOrNull(registryString(cpuKey, L"ProcessorNameString"));
    DWORD mhz = 0;
    if (registryDword(cpuKey, L"~MHz", mhz)) result["cpuNominalMHz"] = mhz;
    result["logicalProcessors"] = GetActiveProcessorCount(ALL_PROCESSOR_GROUPS);

    MEMORYSTATUSEX memory{};
    memory.dwLength = sizeof(memory);
    if (GlobalMemoryStatusEx(&memory))
        result["memoryGiB"] = static_cast<double>(memory.ullTotalPhys) / (1024.0 * 1024.0 * 1024.0);

    const wchar_t* biosKey = L"HARDWARE\\DESCRIPTION\\System\\BIOS";
    result["manufacturer"] = stringOrNull(registryString(biosKey, L"SystemManufacturer"));
    result["model"] = stringOrNull(registryString(biosKey, L"SystemProductName"));

    Json power = Json::object();
    SYSTEM_POWER_STATUS status{};
    if (GetSystemPowerStatus(&status)) {
        power["onBattery"] = status.ACLineStatus == 0;
        power["batteryPresent"] = (status.BatteryFlag & 128) == 0;
    }
    GUID* scheme = nullptr;
    if (PowerGetActiveScheme(nullptr, &scheme) == ERROR_SUCCESS && scheme) {
        DWORD bytes = 0;
        if (PowerReadFriendlyName(nullptr, scheme, nullptr, nullptr, nullptr, &bytes) == ERROR_SUCCESS &&
            bytes >= sizeof(wchar_t) && bytes <= 1024) {
            std::wstring name(bytes / sizeof(wchar_t), L'\0');
            if (PowerReadFriendlyName(nullptr, scheme, nullptr, nullptr,
                reinterpret_cast<UCHAR*>(name.data()), &bytes) == ERROR_SUCCESS) {
                name.resize(wcsnlen(name.c_str(), name.size()));
                power["plan"] = stringOrNull(name);
            }
        }
        wchar_t guid[40]{};
        if (StringFromGUID2(*scheme, guid, 40)) power["planGuid"] = utf8FromWide(guid);
        LocalFree(scheme);
    }
    result["power"] = std::move(power);
    return result;
}

} // namespace system_info
