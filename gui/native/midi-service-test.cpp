// Exercise the real recovery sequence against a simulated SCM, without touching MIDI.
#include <windows.h>
#include <winsvc.h>
#include <shellapi.h>
#include <shlobj.h>
#include <filesystem>
#include <string>
namespace fs = std::filesystem;
struct Handle { HANDLE h; explicit Handle(HANDLE value) : h(value) {} };
static bool same(const std::wstring& a, const std::wstring& b) { return a == b; }

namespace midi_service {
struct Scenario {
    DWORD state = SERVICE_RUNNING;
    DWORD pid = 123, session = 0;
    bool hung = false, accept = false, replace = false, shared = false;
    int prompts = 0, kills = 0, starts = 0;
    ULONGLONG time = 0;
} sim;
static HANDLE OpenProcess(DWORD, BOOL, DWORD pid) { return reinterpret_cast<HANDLE>(static_cast<ULONG_PTR>(pid)); }
static BOOL ProcessIdToSessionId(DWORD, DWORD* session) { *session = sim.session; return TRUE; }
static DWORD GetProcessId(HANDLE h) { return static_cast<DWORD>(reinterpret_cast<ULONG_PTR>(h)); }
static DWORD WaitForSingleObject(HANDLE, DWORD) { return WAIT_TIMEOUT; }
static fs::path imagePath(HANDLE) {
    wchar_t path[MAX_PATH];
    GetSystemDirectoryW(path, MAX_PATH);
    return fs::path(path) / L"MidiSrv.exe";
}
static BOOL QueryServiceStatusEx(SC_HANDLE, SC_STATUS_TYPE, BYTE* bytes, DWORD, DWORD*) {
    auto& s = *reinterpret_cast<SERVICE_STATUS_PROCESS*>(bytes);
    s.dwCurrentState = sim.state;
    s.dwProcessId = sim.pid;
    s.dwServiceType = sim.shared ? SERVICE_WIN32_SHARE_PROCESS : SERVICE_WIN32_OWN_PROCESS;
    return TRUE;
}
static ULONGLONG GetTickCount64() { return sim.time; }
static void Sleep(DWORD ms) { sim.time += ms; }
static BOOL ControlService(SC_HANDLE, DWORD, SERVICE_STATUS*) {
    sim.state = sim.hung ? SERVICE_STOP_PENDING : SERVICE_STOPPED;
    return TRUE;
}
static int MessageBoxW(HWND, LPCWSTR, LPCWSTR, UINT flags) {
    ++sim.prompts;
    if (sim.replace) ++sim.pid;
    return sim.accept && (flags & MB_DEFBUTTON2) ? IDYES : IDNO;
}
static DWORD runTaskkill(const std::wstring& command) {
    if (command != L"taskkill.exe /F /IM MidiSrv.exe /FI \"PID eq 123\" /FI \"SESSION eq 0\"")
        return ERROR_INVALID_PARAMETER;
    ++sim.kills;
    sim.state = SERVICE_STOPPED;
    return ERROR_SUCCESS;
}
static BOOL StartServiceW(SC_HANDLE, DWORD, LPCWSTR*) {
    ++sim.starts;
    sim.state = SERVICE_RUNNING;
    return TRUE;
}
}
#include "midi-service.h"

int main() {
    using namespace midi_service;
    auto run = [] { return Controller{nullptr}.restart(); };
    if (run() || sim.kills || sim.prompts || sim.starts != 1) return 1;
    sim = {}; sim.hung = true;
    if (run() != ERROR_OPERATION_ABORTED || sim.kills || sim.prompts != 1 || sim.starts) return 2;
    sim = {}; sim.hung = sim.accept = true;
    if (run() || sim.time < 10000 || sim.prompts != 1 || sim.kills != 1 || sim.starts != 1) return 3;
    sim = {}; sim.hung = sim.accept = sim.replace = true;
    if (!run() || sim.kills || sim.starts) return 4;
    sim = {}; sim.hung = sim.accept = sim.shared = true;
    if (!run() || sim.prompts || sim.kills || sim.starts) return 5;
    sim = {}; sim.state = SERVICE_STOP_PENDING;
    if (run() != ERROR_OPERATION_ABORTED || sim.prompts != 1 || sim.kills || sim.starts) return 6;
    sim = {}; sim.state = SERVICE_STOP_PENDING; sim.accept = true;
    if (run() || sim.prompts != 1 || sim.kills != 1 || sim.starts != 1) return 7;
    sim = {}; sim.state = SERVICE_STOP_PENDING; sim.accept = true; sim.session = 1;
    if (!run() || sim.prompts || sim.kills || sim.starts) return 8;
    sim = {}; sim.state = SERVICE_STOP_PENDING; sim.accept = true; sim.pid = 0;
    if (!run() || sim.prompts || sim.kills || sim.starts) return 9;
    return 0;
}
