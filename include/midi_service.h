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
}
