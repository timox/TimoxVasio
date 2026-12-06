#pragma once

#include "wasapi_bridge_configuration.h"
#include <audioclient.h>
#include <mmdeviceapi.h>
#include <roapi.h>
#include <wrl/client.h>
#include <wrl/wrappers/corewrappers.h>
#include <nlohmann/json.hpp>
#include <array>
#include <charconv>
#include <stdexcept>
#pragma comment(lib, "runtimeobject.lib")
#pragma comment(lib, "advapi32.lib")

namespace wasapi_original_output {
using Json = nlohmann::json;
using Microsoft::WRL::Wrappers::HString;
using Microsoft::WRL::Wrappers::HStringReference;

// Windows.Media.Internal.AudioPolicyConfig, the per-app output preference used by
// the Windows mixer. Both known IIDs have 19 methods preceding the endpoint methods.
struct Policy : IInspectable {
#define RESERVED(n) virtual HRESULT STDMETHODCALLTYPE Reserved##n() = 0;
    RESERVED(1) RESERVED(2) RESERVED(3) RESERVED(4) RESERVED(5) RESERVED(6)
    RESERVED(7) RESERVED(8) RESERVED(9) RESERVED(10) RESERVED(11) RESERVED(12)
    RESERVED(13) RESERVED(14) RESERVED(15) RESERVED(16) RESERVED(17) RESERVED(18) RESERVED(19)
#undef RESERVED
    virtual HRESULT STDMETHODCALLTYPE Set(UINT32, EDataFlow, ERole, HSTRING) = 0;
    virtual HRESULT STDMETHODCALLTYPE Get(UINT32, EDataFlow, ERole, HSTRING*) = 0;
};

inline void check(HRESULT hr, const char* operation) {
    if (FAILED(hr)) throw std::runtime_error(std::string(operation) + " (HRESULT " + std::to_string(hr) + ")");
}

inline std::wstring preference(Policy& policy, DWORD pid, ERole role) {
    HString value;
    const auto hr = policy.Get(pid, eRender, role, value.GetAddressOf());
    if (hr == HRESULT_FROM_WIN32(ERROR_NOT_FOUND)) return {};
    check(hr, "Read application output preference");
    UINT32 length = 0;
    const auto data = WindowsGetStringRawBuffer(value.Get(), &length);
    return length ? std::wstring(data, length) : std::wstring{};
}

struct Handle {
    HANDLE value;
    ~Handle() { if (value) CloseHandle(value); }
};

inline Json update(const Json& request) {
    if (!request.is_object() || request.size() != 3 || !request.contains("processId") ||
        !request["processId"].is_number_unsigned() || request["processId"] == 0 ||
        request["processId"].get<uint64_t>() > UINT32_MAX || !request.contains("creationTime") ||
        !request["creationTime"].is_string() || !request.contains("silentEndpointId"))
        throw std::invalid_argument("Expected processId, creationTime and silentEndpointId (null to restore)");
    const auto pid = request["processId"].get<DWORD>();
    const auto& birth = request["creationTime"].get_ref<const std::string&>();
    uint64_t ticks = 0;
    const auto parsed = std::from_chars(birth.data(), birth.data() + birth.size(), ticks);
    if (!ticks || parsed.ec != std::errc{} || parsed.ptr != birth.data() + birth.size())
        throw std::invalid_argument("Invalid process creationTime");
    const bool redirect = !request["silentEndpointId"].is_null();
    std::wstring endpoint;
    if (redirect && (!request["silentEndpointId"].is_string() ||
        !WasapiEndpointFromUtf8(request["silentEndpointId"].get<std::string>(), endpoint) || endpoint.empty()))
        throw std::invalid_argument("Invalid silentEndpointId");

    Handle lock{CreateMutexW(nullptr, FALSE, L"Local\\TimoxVasio.OriginalOutput")};
    const auto wait = lock.value ? WaitForSingleObject(lock.value, 5000) : WAIT_FAILED;
    if (wait != WAIT_OBJECT_0 && wait != WAIT_ABANDONED) throw std::runtime_error("Application output settings are busy");
    struct Unlock { HANDLE lock; ~Unlock() { ReleaseMutex(lock); } } unlock{lock.value};
    Handle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid)};
    FILETIME created{}, exited{}, kernel{}, user{};
    if (!process.value || WaitForSingleObject(process.value, 0) != WAIT_TIMEOUT ||
        !GetProcessTimes(process.value, &created, &exited, &kernel, &user) ||
        ((uint64_t(created.dwHighDateTime) << 32) | created.dwLowDateTime) != ticks)
        throw std::runtime_error("Process exited or identity changed");
    std::wstring image(32768, L'\0');
    DWORD length = static_cast<DWORD>(image.size());
    if (!QueryFullProcessImageNameW(process.value, 0, image.data(), &length))
        throw std::runtime_error("Cannot identify application");
    image.resize(length);

    const auto initialized = RoInitialize(RO_INIT_MULTITHREADED);
    check(initialized, "Initialize Windows audio policy");
    struct Apartment { ~Apartment() { RoUninitialize(); } } apartment;
    Microsoft::WRL::ComPtr<Policy> policy;
    HStringReference name(L"Windows.Media.Internal.AudioPolicyConfig");
    IID iid;
    IIDFromString(L"{ab3d4648-e242-459f-b02f-541c70306324}", &iid);
    auto hr = RoGetActivationFactory(name.Get(), iid, reinterpret_cast<void**>(policy.GetAddressOf()));
    if (hr == E_NOINTERFACE) {
        IIDFromString(L"{2a59116d-6c4f-45e0-a74f-707e3fef9258}", &iid);
        hr = RoGetActivationFactory(name.Get(), iid, reinterpret_cast<void**>(policy.GetAddressOf()));
    }
    check(hr, "Open Windows application output policy");
    std::wstring target;
    if (redirect) {
        std::wstring resolved;
        std::string error;
        if (!WasapiDeviceEnumerator{}.resolve(WasapiDataFlow::Render, endpoint, {}, resolved, error))
            throw std::runtime_error(error);
        target = LR"(\\?\SWD#MMDEVAPI#)" + resolved + L"#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
    }

    // One atomic registry value per executable survives engine and application restarts.
    struct Key { HKEY value{}; ~Key() { if (value) RegCloseKey(value); } } key;
    check(HRESULT_FROM_WIN32(RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\TimoxVasio\\OriginalOutput",
        0, nullptr, 0, KEY_QUERY_VALUE | KEY_SET_VALUE, nullptr, &key.value, nullptr)), "Open output backup");
    DWORD bytes = 0;
    auto status = RegGetValueW(key.value, nullptr, image.c_str(), RRF_RT_REG_BINARY, nullptr, nullptr, &bytes);
    const bool saved = status != ERROR_FILE_NOT_FOUND;
    if (saved) check(HRESULT_FROM_WIN32(status), "Read output backup");
    std::array<std::wstring, 4> settings; // target, then original preference for each ERole
    if (saved) {
        if (!bytes || bytes % sizeof(wchar_t) || bytes > 1024*1024) throw std::runtime_error("Invalid output backup");
        std::wstring data(bytes / sizeof(wchar_t), L'\0');
        check(HRESULT_FROM_WIN32(RegGetValueW(key.value, nullptr, image.c_str(), RRF_RT_REG_BINARY,
            nullptr, data.data(), &bytes)), "Read output backup");
        size_t pos = 0;
        for (auto& field : settings) {
            const auto end = data.find(L'\0', pos);
            if (end == data.npos) throw std::runtime_error("Invalid output backup");
            field = data.substr(pos, end - pos);
            pos = end + 1;
        }
        if (pos != data.size() || settings[0].empty()) throw std::runtime_error("Invalid output backup");
        if (redirect && _wcsicmp(settings[0].c_str(), target.c_str()))
            throw std::runtime_error("Restore the existing redirection before selecting another output");
    } else if (redirect) {
        settings[0] = target;
        for (int role = 0; role < 3; ++role) settings[role+1] = preference(*policy.Get(), pid, ERole(role));
        std::wstring data;
        for (const auto& field : settings) { data += field; data.push_back(L'\0'); }
        check(HRESULT_FROM_WIN32(RegSetValueExW(key.value, image.c_str(), 0, REG_BINARY,
            reinterpret_cast<const BYTE*>(data.data()), static_cast<DWORD>(data.size()*sizeof(wchar_t)))), "Save original outputs");
    }
    if (saved || redirect) {
        for (int i = 0; i < 3; ++i) {
            const auto role = ERole(i);
            const auto current = preference(*policy.Get(), pid, role);
            const auto& desired = redirect ? settings[0] : settings[i+1];
            if (!_wcsicmp(current.c_str(), desired.c_str())) continue;
            if (_wcsicmp(current.c_str(), (redirect ? settings[i+1] : settings[0]).c_str())) {
                if (redirect) throw std::runtime_error("Application output was changed externally");
                continue; // Preserve a newer manual choice on restore.
            }
            HString value;
            if (!desired.empty()) check(value.Set(desired.c_str()), "Encode output preference");
            check(policy->Set(pid, eRender, role, value.Get()), "Change application output");
            if (_wcsicmp(preference(*policy.Get(), pid, role).c_str(), desired.c_str()))
                throw std::runtime_error("Windows did not confirm the requested output preference");
        }
        if (!redirect) check(HRESULT_FROM_WIN32(RegDeleteValueW(key.value, image.c_str())), "Remove restored backup");
    }
    Json observed = nullptr;
    std::vector<WasapiProcessInfo> active;
    std::string inventoryError;
    if (WasapiDeviceEnumerator{}.enumerateActiveRenderProcesses(active, inventoryError)) {
        observed = Json::array();
        for (const auto& app : active) {
            if (app.processId != pid || app.creationTime != ticks) continue;
            for (const auto& id : app.renderEndpointIds) {
                std::string encoded;
                if (WasapiEndpointToUtf8(id, encoded)) observed.push_back(encoded);
            }
        }
    }
    return {{"processId", pid}, {"silentEndpointId", request["silentEndpointId"]},
        {"observedRenderEndpointIds", std::move(observed)}};
}
}
