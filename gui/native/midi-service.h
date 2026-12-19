#pragma once
#include <winsvc.h>
#include <shellapi.h>

namespace midi_service {
struct Service {
    SC_HANDLE h;
    ~Service() { if (h) CloseServiceHandle(h); }
};

static DWORD elevate() {
    wchar_t exe[32768];
    const auto length = GetModuleFileNameW(nullptr, exe, ARRAYSIZE(exe));
    if (!length || length >= ARRAYSIZE(exe)) return ERROR_BAD_PATHNAME;
    SHELLEXECUTEINFOW run{};
    run.cbSize = sizeof(run);
    run.fMask = SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC;
    run.lpVerb = L"runas";
    run.lpFile = exe;
    run.lpParameters = L"restart-midisrv-admin";
    run.nShow = SW_HIDE;
    if (!ShellExecuteExW(&run)) return GetLastError();
    Handle child(run.hProcess);
    DWORD code;
    // The operator may need time to answer the separate force prompt.
    if (WaitForSingleObject(child.h, INFINITE) != WAIT_OBJECT_0 ||
        !GetExitCodeProcess(child.h, &code)) return GetLastError();
    return code;
}

struct Controller {
    SC_HANDLE service;
    SERVICE_STATUS_PROCESS state{};

    DWORD query() {
        DWORD bytes;
        if (!(QueryServiceStatusEx)(service, SC_STATUS_PROCESS_INFO,
            reinterpret_cast<BYTE*>(&state), sizeof(state), &bytes)) return GetLastError();
        return ERROR_SUCCESS;
    }

    DWORD waitWhile(DWORD pending) {
        const auto limit = GetTickCount64() + 10000;
        for (;;) {
            if (auto error = query()) return error;
            if (state.dwCurrentState != pending) return ERROR_SUCCESS;
            if (GetTickCount64() >= limit) return ERROR_TIMEOUT;
            Sleep(150);
        }
    }

    bool matches(HANDLE process) const {
        if (state.dwServiceType != SERVICE_WIN32_OWN_PROCESS || !state.dwProcessId ||
            state.dwProcessId != GetProcessId(process) || WaitForSingleObject(process, 0) != WAIT_TIMEOUT)
            return false;
        DWORD session;
        if (!ProcessIdToSessionId(state.dwProcessId, &session) || session != 0) return false;
        const auto image = imagePath(process).wstring();
        wchar_t system[MAX_PATH];
        const auto size = GetSystemDirectoryW(system, ARRAYSIZE(system));
        if (size && size < ARRAYSIZE(system) &&
            same(image, (fs::path(system) / L"MidiSrv.exe").wstring())) return true;
        // Microsoft also distributes a separate Windows MIDI Services preview.
        PWSTR folder = nullptr;
        if (FAILED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &folder))) return false;
        const fs::path preview = fs::path(folder) / L"Windows MIDI Services" / L"Service" / L"MidiSrv.exe";
        CoTaskMemFree(folder);
        return same(image, preview.wstring());
    }

    DWORD stalled(HANDLE process) {
        if (!process || !matches(process)) return ERROR_INVALID_HANDLE;
        const auto answer = (MessageBoxW)(nullptr,
            L"Windows MIDI Services is still stopping. Force MidiSrv.exe to exit?\n\n"
            L"This interrupts MIDI in all applications. Unsaved MIDI data may be lost. "
            L"You may need to reopen your music applications.",
            L"TimoxVasio · Force MIDI service shutdown", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2 | MB_SETFOREGROUND);
        if (auto error = query()) return error;
        if (state.dwCurrentState != SERVICE_STOP_PENDING) return ERROR_SUCCESS;
        if (answer != IDYES) return ERROR_OPERATION_ABORTED;
        if (!matches(process)) return ERROR_INVALID_HANDLE;
        // A delayed approval must never target another MidiSrv instance.
        const auto result = runTaskkill(L"taskkill.exe /F /IM MidiSrv.exe /FI \"PID eq " +
                                        std::to_wstring(state.dwProcessId) + L"\" /FI \"SESSION eq 0\"");
        if (result) {
            if (auto error = query()) return error;
            if (state.dwCurrentState == SERVICE_STOP_PENDING) return result;
            return ERROR_SUCCESS; // Windows finished the stop while taskkill was starting.
        }
        return waitWhile(SERVICE_STOP_PENDING);
    }

    DWORD restart() {
        if (auto error = query()) return error;
        if (state.dwCurrentState == SERVICE_START_PENDING) return waitRunning();
        if (state.dwCurrentState == SERVICE_RUNNING || state.dwCurrentState == SERVICE_STOP_PENDING) {
            // Pin the original process. A PID reported during STOP_PENDING alone is unreliable.
            Handle process(state.dwProcessId
                ? OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, state.dwProcessId) : nullptr);
            if (state.dwCurrentState == SERVICE_RUNNING) {
                SERVICE_STATUS status{};
                if (!(ControlService)(service, SERVICE_CONTROL_STOP, &status)) {
                    const auto error = GetLastError();
                    if (error != ERROR_SERVICE_NOT_ACTIVE && error != ERROR_SERVICE_CANNOT_ACCEPT_CTRL &&
                        error != ERROR_SERVICE_REQUEST_TIMEOUT) return error;
                }
            }
            auto error = waitWhile(SERVICE_STOP_PENDING);
            if (error == ERROR_TIMEOUT && state.dwCurrentState == SERVICE_STOP_PENDING) error = stalled(process.h);
            if (error) return error;
            if (state.dwCurrentState == SERVICE_RUNNING) {
                if (!process.h || GetProcessId(process.h) == state.dwProcessId) return ERROR_SERVICE_REQUEST_TIMEOUT;
                return ERROR_SUCCESS; // SCM recovery already started a replacement.
            }
            if (state.dwCurrentState == SERVICE_START_PENDING) return waitRunning();
        }
        if (state.dwCurrentState != SERVICE_STOPPED) return ERROR_SERVICE_CANNOT_ACCEPT_CTRL;
        if (!(StartServiceW)(service, 0, nullptr)) {
            const auto error = GetLastError();
            if (error != ERROR_SERVICE_ALREADY_RUNNING) return error;
        }
        return waitRunning();
    }

    DWORD waitRunning() {
        if (auto error = waitWhile(SERVICE_START_PENDING)) return error;
        return state.dwCurrentState == SERVICE_RUNNING ? ERROR_SUCCESS : ERROR_SERVICE_NOT_ACTIVE;
    }
};

static DWORD restart() {
    Service scm{OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT)};
    if (!scm.h) return GetLastError();
    Service service{OpenServiceW(scm.h, L"MidiSrv", SERVICE_QUERY_STATUS | SERVICE_STOP | SERVICE_START)};
    if (!service.h) return GetLastError();
    return Controller{service.h}.restart();
}
}
