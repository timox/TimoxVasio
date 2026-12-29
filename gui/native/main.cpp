#include "module_hash.h"
#include "wasapi_device_enumerator.h"
#include <functional>
#include <sstream>
#include <tlhelp32.h>
#include <wincrypt.h>
#include <wintrust.h>
#include <softpub.h>
#include <shlobj.h>
#include <iostream>
#include <set>
#include <nlohmann/json.hpp>

namespace fs = std::filesystem;
using Json = nlohmann::json;

struct Handle {
    HANDLE h;
    explicit Handle(HANDLE value) : h(value) {}
    Handle(const Handle&) = delete;
    ~Handle() { if (h && h != INVALID_HANDLE_VALUE) CloseHandle(h); }
};

static bool same(const std::wstring& a, const std::wstring& b) {
    return CompareStringOrdinal(a.c_str(), -1, b.c_str(), -1, TRUE) == CSTR_EQUAL;
}

template<class Visit>
static void enumerate(Visit visit) {
    Handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
    PROCESSENTRY32W entry{};
    entry.dwSize = sizeof(entry);
    if (!Process32FirstW(snapshot.h, &entry)) throw std::runtime_error("Cannot list Windows processes.");
    do { visit(entry.th32ProcessID, entry.szExeFile); }
    while (Process32NextW(snapshot.h, &entry));
    if (GetLastError() != ERROR_NO_MORE_FILES) throw std::runtime_error("Incomplete Windows process list.");
}

static fs::path imagePath(HANDLE process) {
    std::wstring path(32768, 0);
    DWORD length = static_cast<DWORD>(path.size());
    if (!QueryFullProcessImageNameW(process, 0, path.data(), &length)) return {};
    path.resize(length);
    return path;
}

static void stopTarget(HANDLE process, DWORD timeout) {
    if (WaitForSingleObject(process, 0) == WAIT_OBJECT_0) return;
    if (!TerminateProcess(process, 1) && WaitForSingleObject(process, 0) != WAIT_OBJECT_0)
        throw std::runtime_error("Cannot stop process.");
    if (WaitForSingleObject(process, timeout) != WAIT_OBJECT_0)
        throw std::runtime_error("Process did not exit in time.");
}

constexpr DWORD stopAccess = PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE | PROCESS_TERMINATE;

static BOOL CALLBACK closeWindow(HWND window, LPARAM pid) {
    DWORD owner = 0;
    GetWindowThreadProcessId(window, &owner);
    if (owner == pid && IsWindowVisible(window) && PostMessageW(window, WM_CLOSE, 0, 0)) return FALSE;
    return TRUE;
}

static void stopInstalled(const fs::path& root) {
    if (!root.is_absolute() || !fs::is_regular_file(root / L"TimoxVasio.exe"))
        throw std::runtime_error("Invalid installation directory.");
    const fs::path targets[] = {
        L"TimoxVasio.exe", L"bin\\TimoxConsole.exe", L"resources\\backend\\TimoxVirtualAsioEngine.exe",
        L"resources\\backend\\midi\\TimoxMidiModule.exe", L"resources\\backend\\PwarAsioClient.exe", L"resources\\backend\\TimoxLinkClient.exe",
        L"resources\\ssl12\\TimoxSsl12Module.exe"
    };
    // Let Electron run before-quit and release its children first. A snapshot
    // taken before that shutdown may already contain dead renderer PIDs.
    enumerate([&](DWORD pid, const wchar_t* name) {
        if (!same(name, L"TimoxVasio.exe")) return;
        Handle app(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, pid));
        if (app.h && same(imagePath(app.h).native(), (root / targets[0]).lexically_normal().native())
            && !EnumWindows(closeWindow, pid))
            WaitForSingleObject(app.h, 3000);
    });

    // Re-enumerate after stopping survivors. Never use a stale PID to kill
    // a process or abort the whole pass when a sibling is already exiting.
    for (int pass = 0; pass < 5; ++pass) {
        std::string pending;
        enumerate([&](DWORD pid, const wchar_t* name) {
            for (const auto& target : targets) {
                if (!same(target.filename().native(), name)) continue;
                Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
                if (!process.h && GetLastError() == ERROR_INVALID_PARAMETER) return;
                const auto actual = imagePath(process.h);
                if (actual.empty()) {
                    pending = "Cannot identify " + target.filename().string() + " (PID " + std::to_string(pid) + ").";
                    return;
                }
                if (!same(actual.native(), (root / target).lexically_normal().native())) return;
                pending = "Cannot stop " + target.filename().string() + " (PID " + std::to_string(pid) + ").";
                if (pass == 4) return; // final check only
                Handle survivor(OpenProcess(stopAccess, FALSE, pid));
                if (survivor.h && same(imagePath(survivor.h).native(), actual.native())) {
                    if (TerminateProcess(survivor.h, 1)) WaitForSingleObject(survivor.h, 1500);
                }
                return;
            }
        });
        if (pending.empty()) return;
        if (pass == 4) throw std::runtime_error(pending);
        Sleep(150);
    }
}

static bool signedBySsl(const fs::path& file, HANDLE handle) {
    if (handle == INVALID_HANDLE_VALUE) return false;
    WINTRUST_FILE_INFO info{};
    info.cbStruct = sizeof(info);
    info.pcwszFilePath = file.c_str();
    info.hFile = handle;
    WINTRUST_DATA data{};
    data.cbStruct = sizeof(data);
    data.dwUIChoice = WTD_UI_NONE;
    data.dwUnionChoice = WTD_CHOICE_FILE;
    data.pFile = &info;
    data.dwStateAction = WTD_STATEACTION_VERIFY;
    data.dwProvFlags = WTD_CACHE_ONLY_URL_RETRIEVAL;
    GUID policy = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    bool valid = false;
    if (WinVerifyTrust(nullptr, &policy, &data) == ERROR_SUCCESS) {
        auto provider = WTHelperProvDataFromStateData(data.hWVTStateData);
        auto signer = provider ? WTHelperGetProvSignerFromChain(provider, 0, FALSE, 0) : nullptr;
        if (signer && signer->csCertChain) {
            wchar_t publisher[256]{};
            const auto length = CertGetNameStringW(signer->pasCertChain[0].pCert, CERT_NAME_ATTR_TYPE, 0,
                const_cast<char*>(szOID_COMMON_NAME), publisher, 256);
            valid = length > 1 && wcscmp(publisher, L"Solid State Logic UK Ltd") == 0;
        }
    }
    data.dwStateAction = WTD_STATEACTION_CLOSE;
    WinVerifyTrust(nullptr, &policy, &data);
    return valid;
}

static fs::path sslDirectory() {
    wchar_t value[32768]{};
    DWORD size = sizeof(value);
    if (RegGetValueW(HKEY_LOCAL_MACHINE, L"SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
            L"SSL360Core", RRF_RT_REG_SZ, nullptr, value, &size) == ERROR_SUCCESS) {
        std::wstring raw(value);
        if (raw.size() >= 2 && raw.front() == '"' && raw.back() == '"') raw = raw.substr(1, raw.size()-2);
        const fs::path file(raw);
        if (file.is_absolute() && file.root_name().native().size() == 2 &&
            raw.find_first_of(L"\"\r\n") == std::wstring::npos && same(file.filename().native(), L"SSL360Core.exe"))
            return file.parent_path();
    }
    PWSTR programs = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &programs)))
        throw std::runtime_error("Cannot locate Program Files.");
    fs::path directory(programs);
    CoTaskMemFree(programs);
    return directory / L"Solid State Logic" / L"SSL 360";
}

static HANDLE lockFile(const fs::path& path) {
    return CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, 0, nullptr);
}

static void launch(const fs::path& file, bool hidden, Json& result) {
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    if (hidden) startup.dwFlags = STARTF_USESHOWWINDOW;
    PROCESS_INFORMATION process{};
    auto cmd = L"\"" + file.native() + L"\"";
    if (!CreateProcessW(file.c_str(), cmd.data(), nullptr, nullptr, FALSE, 0, nullptr,
                        file.parent_path().c_str(), &startup, &process))
        throw std::runtime_error("Could not launch " + file.filename().string());
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    result["events"].push_back({{"level","info"},{"message","Launched " + file.filename().string() +
        " (PID " + std::to_string(process.dwProcessId) + ")."}});
}

static std::set<std::string> sslProcesses(bool stop, Json& result) {
    DWORD current = 0;
    if (!ProcessIdToSessionId(GetCurrentProcessId(), &current)) throw std::runtime_error("Unknown Windows session.");
    std::set<std::string> names;
    enumerate([&](DWORD pid, const wchar_t* name) {
        const bool gui = same(name, L"SSL360Gui.exe");
        if (!gui && !same(name, L"SSL360Core.exe")) return;
        DWORD session = 0;
        if (!ProcessIdToSessionId(pid, &session)) {
            if (GetLastError() == ERROR_INVALID_PARAMETER) return;
            throw std::runtime_error("Unknown SSL session.");
        }
        if (session != current) return;
        std::string label = gui ? "SSL360Gui.exe" : "SSL360Core.exe";
        names.insert(label);
        if (!stop) return;
        Handle process(OpenProcess(stopAccess, FALSE, pid));
        if (!process.h && GetLastError() == ERROR_INVALID_PARAMETER) return;
        const auto path = imagePath(process.h);
        Handle file(lockFile(path));
        if (!same(path.filename().native(), name) || !signedBySsl(path, file.h))
            throw std::runtime_error("Cannot verify SSL publisher for " + label);
        if (gui && !EnumWindows(closeWindow, pid)) WaitForSingleObject(process.h, 2000);
        stopTarget(process.h, 2000);
        result["events"].push_back({{"level","info"},{"message","Stopped " + label + " (PID " + std::to_string(pid) + ")."}});
    });
    return names;
}

static int ssl(const std::wstring& action) {
    Json result{{"events",Json::array()}, {"started",false}, {"error",nullptr}};
    try {
        if (action == L"ssl-stop") sslProcesses(true, result);
        if (action == L"ssl-start" && sslProcesses(false, result).empty()) {
            auto directory = sslDirectory();
            auto core = directory / L"SSL360Core.exe", gui = directory / L"SSL360Gui.exe";
            Handle coreFile(lockFile(core)), guiFile(lockFile(gui));
            if (!signedBySsl(core, coreFile.h) || !signedBySsl(gui, guiFile.h))
                throw std::runtime_error("Missing SSL 360 files or unverified Solid State Logic signature.");
            launch(core, true, result);
            launch(gui, false, result);
            result["started"] = true;
        }
    } catch (const std::exception& e) { result["error"] = e.what(); }
    result["processes"] = sslProcesses(false, result);
    std::cout << result.dump();
    return 0;
}

namespace midi_service {
// No shell or PATH lookup. The command is built solely from the verified SCM identity.
static DWORD runTaskkill(std::wstring command) {
    wchar_t system[MAX_PATH];
    const auto length = GetSystemDirectoryW(system, ARRAYSIZE(system));
    if (!length || length >= ARRAYSIZE(system)) return ERROR_BAD_PATHNAME;
    const auto tool = fs::path(system) / L"taskkill.exe";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    PROCESS_INFORMATION info{};
    if (!CreateProcessW(tool.c_str(), command.data(), nullptr, nullptr, FALSE, CREATE_NO_WINDOW,
                        nullptr, system, &startup, &info)) return GetLastError();
    Handle child(info.hProcess), thread(info.hThread);
    const auto wait = WaitForSingleObject(child.h, 10000);
    if (wait == WAIT_TIMEOUT) {
        TerminateProcess(child.h, ERROR_TIMEOUT);
        return ERROR_TIMEOUT;
    }
    DWORD code;
    if (wait != WAIT_OBJECT_0 || !GetExitCodeProcess(child.h, &code)) return GetLastError();
    return code == 0 ? ERROR_SUCCESS : ERROR_PROCESS_ABORTED;
}
}

#include "midi-service.h"

int wmain(int argc, wchar_t** argv) try {
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (argc < 2) return 2;
    std::wstring action(argv[1]);
    if (argc == 2 && action == L"wasapi-sessions") {
        if (FAILED(CoInitializeEx(nullptr, COINIT_MULTITHREADED)))
            throw std::runtime_error("Cannot initialize the Windows audio session diagnostic.");
        struct Apartment { ~Apartment() { CoUninitialize(); } } apartment;
        std::vector<WasapiSessionInfo> sessions;
        std::string error;
        WasapiDeviceEnumerator{}.enumerateSessions(sessions, error);
        Json rows = Json::array();
        for (const auto& item : sessions) {
            // The Windows instance identifier may contain an absolute path.
            std::ostringstream token;
            if (!item.instance.empty()) token << std::hex << std::hash<std::wstring>{}(item.instance);
            rows.push_back({{"device", fs::path(item.endpoint).u8string()},
                {"direction", item.flow == WasapiDataFlow::Render ? "Render" : "Capture"},
                {"state", item.state}, {"id", token.str()}, {"pid", item.pid},
                {"application", fs::path(item.executable).u8string()},
                {"shared", item.shared}, {"system", item.systemSounds}});
        }
        std::cout << Json({{"sessions", rows}, {"error", error}}).dump();
        return 0;
    }
    if (argc == 2 && action == L"process-names") {
        // Only executable names leave this local helper. No paths or command lines.
        DWORD session = 0;
        if (!ProcessIdToSessionId(GetCurrentProcessId(), &session))
            throw std::runtime_error("Cannot identify the Windows session.");
        std::set<std::string> names;
        enumerate([&](DWORD pid, const wchar_t* name) {
            DWORD other = 0;
            if (!pid || pid == GetCurrentProcessId() || !ProcessIdToSessionId(pid, &other) || other != session) return;
            Handle process(OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid));
            if (!process.h) return;
            const auto file = imagePath(process.h).filename();
            if (same(file.native(), name) && same(file.extension().native(), L".exe"))
                names.insert(file.u8string());
        });
        std::cout << Json(names).dump();
        return 0;
    }
    if (argc == 2 && action == L"restart-midisrv-admin") return midi_service::restart();
    if (argc == 2 && action == L"restart-midisrv") {
        const auto hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        if (FAILED(hr)) return ERROR_INVALID_FUNCTION;
        const auto result = midi_service::elevate();
        CoUninitialize();
        return result;
    }
    if (argc == 2 && (action == L"ssl-status" || action == L"ssl-stop" || action == L"ssl-start"))
        return ssl(action);
    if (argc == 3 && action == L"stop-installed") {
        stopInstalled(argv[2]);
        return 0;
    }
    if (argc == 4 && action == L"check-driver") {
        std::string hash, error;
        return hashModule(argv[2], hash, error) && same(std::wstring(hash.begin(), hash.end()), argv[3]) ? 0 : 1;
    }
    return 2;
} catch (const std::exception& e) {
    std::cerr << e.what();
    return 1;
}
