#pragma once
// Tests that start a real VasioClientManager adopt the TimoxVasio clients of the running session and,
// on exit, detach them in shared memory: the live engine then refuses to restart and hosts cannot reset
// the driver. Such tests must not run next to a live engine.
#include <windows.h>
#include <tlhelp32.h>
#include <cwchar>

inline bool LiveTimoxEngineRunning() {
    const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE_VALUE) return true; // unknown: refuse rather than risk the session
    PROCESSENTRY32W entry{}; entry.dwSize = sizeof(entry);
    bool found = false;
    if (Process32FirstW(snapshot, &entry)) {
        do { found = _wcsicmp(entry.szExeFile, L"TimoxVirtualAsioEngine.exe") == 0; }
        while (!found && Process32NextW(snapshot, &entry));
    }
    CloseHandle(snapshot);
    return found;
}

constexpr int kSkipLiveEngine = 77; // CTest SKIP_RETURN_CODE
