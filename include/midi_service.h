#pragma once
#include <windows.h>
#include <winsvc.h>
#include <cwchar>

namespace midi_service {
// Query only. A stopped service may be demand-started by the Windows MIDI SDK.
struct Status {
    DWORD state = 0;
    DWORD pid = 0;
    DWORD error = ERROR_SUCCESS;
    bool canConnect() const { return state == SERVICE_RUNNING || state == SERVICE_STOPPED; }
    bool sameSession(DWORD original) const {
        return state == SERVICE_RUNNING && pid != 0 && pid == original;
    }
    const char* description() const {
        switch (state) {
        case SERVICE_STOP_PENDING: return "MidiSrv STOP_PENDING";
        case SERVICE_START_PENDING: return "MidiSrv START_PENDING";
        case SERVICE_STOPPED: return "MidiSrv STOPPED";
        case SERVICE_RUNNING: return "MidiSrv RUNNING";
        case SERVICE_PAUSED: return "MidiSrv PAUSED";
        case SERVICE_PAUSE_PENDING: return "MidiSrv PAUSE_PENDING";
        case SERVICE_CONTINUE_PENDING: return "MidiSrv CONTINUE_PENDING";
        default: return error == ERROR_SERVICE_DOES_NOT_EXIST ? "MidiSrv not installed" : "Cannot query MidiSrv";
        }
    }
};

inline Status query() {
    auto manager = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (!manager) return {0, 0, GetLastError()};
    auto service = OpenServiceW(manager, L"MidiSrv", SERVICE_QUERY_STATUS);
    Status result;
    if (!service) result.error = GetLastError();
    else {
        SERVICE_STATUS_PROCESS status{};
        DWORD bytes = 0;
        if (QueryServiceStatusEx(service, SC_STATUS_PROCESS_INFO, reinterpret_cast<LPBYTE>(&status), sizeof(status), &bytes))
            result = {status.dwCurrentState, status.dwProcessId};
        else result.error = GetLastError();
        CloseServiceHandle(service);
    }
    CloseServiceHandle(manager);
    return result;
}

// microsoft/MIDI #1047 and #1386. The November update is a prerequisite,
// not proof that the controlled rollout has reached an individual PC.
constexpr bool affectedBuild(DWORD build, DWORD revision) {
    return (build == 26100 || build == 26200 || build == 26300)
        && revision >= 8875 && revision < 10075;
}

inline bool allowVirtualDevice() {
    constexpr auto key = L"SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    wchar_t build[32]{};
    DWORD size = sizeof(build);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key, L"CurrentBuildNumber", RRF_RT_REG_SZ,
                     nullptr, build, &size) != ERROR_SUCCESS) return false;
    DWORD revision = 0;
    size = sizeof(revision);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, key, L"UBR", RRF_RT_REG_DWORD,
                     nullptr, &revision, &size) != ERROR_SUCCESS) return false;
    const auto number = std::wcstoul(build, nullptr, 10);
    return number && !affectedBuild(number, revision);
}
}
