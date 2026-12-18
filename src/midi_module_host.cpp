#include "midi_module.h"
#include "midi_service.h"
#include "midi_pins.h"
#include "module_hash.h"
#include <cstring>
#include <new>
#include <chrono>

void MidiModuleHost::Start() {
    startedAt_ = std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
    wchar_t path[32768];
    const auto length = GetModuleFileNameW(nullptr, path, 32768);
    if (!length || length >= 32768) return;
    const auto directory = std::filesystem::path(path).parent_path() / L"midi";
    const auto exe = directory / L"TimoxMidiModule.exe";
    if (GetFileAttributesW(exe.c_str()) == INVALID_FILE_ATTRIBUTES) return;
    initial_ = "invalid";
    std::string hash, error;
    if (!hashModule(exe, hash, error) || hash != MIDI_EXE_HASH ||
        !hashModule(directory / L"Windows.Devices.Midi2.dll", hash, error) || hash != MIDI_DLL_HASH ||
        !hashModule(directory / L"Windows.Devices.Midi2.pri", hash, error) || hash != MIDI_PRI_HASH) return;

    initial_ = "unavailable";
    SECURITY_ATTRIBUTES security{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
    mapping_ = CreateFileMappingW(INVALID_HANDLE_VALUE, &security, PAGE_READWRITE, 0, sizeof(MidiChannel), nullptr);
    request_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    response_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    if (!mapping_ || !request_ || !response_) return;
    auto view = MapViewOfFile(mapping_, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(MidiChannel));
    if (!view) return;
    channel_ = new(view) MidiChannel;
    HANDLE parent = OpenProcess(SYNCHRONIZE, TRUE, GetCurrentProcessId());
    if (!parent) return;
    HANDLE handles[] = {mapping_, request_, response_, parent};
    std::wstring command = L"\"" + exe.wstring() + L"\"";
    for (auto handle : handles) command += L" " + std::to_wstring(reinterpret_cast<uintptr_t>(handle));
    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<unsigned char> storage(size);
    startup.lpAttributeList = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if (InitializeProcThreadAttributeList(startup.lpAttributeList, 1, 0, &size)) {
        PROCESS_INFORMATION child{};
        if (UpdateProcThreadAttribute(startup.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                handles, sizeof(handles), nullptr, nullptr) &&
            CreateProcessW(exe.c_str(), command.data(), nullptr, nullptr, TRUE,
                EXTENDED_STARTUPINFO_PRESENT | CREATE_NO_WINDOW, nullptr, directory.c_str(), &startup.StartupInfo, &child)) {
            CloseHandle(child.hThread);
            process_ = child.hProcess;
            launchTick_ = GetTickCount64();
            AudioTimebase::BindShared(&channel_->clock);
        }
        DeleteProcThreadAttributeList(startup.lpAttributeList);
    }
    for (auto handle : handles) SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0);
    CloseHandle(parent);
}

const char* MidiModuleHost::State() const {
    if (!process_) return initial_;
    if (channel_->lostService.load() != MAXDWORD || WaitForSingleObject(process_, 0) != WAIT_TIMEOUT || channel_->stopping.load()) return "stopped";
    if (channel_->ready.load()) return "running";
    return startupOverdue() ? "unavailable" : "starting";
}

std::string MidiModuleHost::Detail() const {
    if (!process_) {
        if (std::strcmp(initial_, "absent") == 0) return "Optional MIDI module not installed";
        if (std::strcmp(initial_, "invalid") == 0) return "MIDI executable or runtime missing or failed integrity check";
        return "Unable to launch TimoxMidiModule.exe";
    }
    const auto lost = channel_->lostService.load();
    if (lost != MAXDWORD)
        return std::string(midi_service::Status{lost}.description()) + " · MIDI session lost. Check MidiSrv before restarting TimoxVasio.";
    const std::string stage = midiStageLabel(channel_->stage.load());
    DWORD code = 0;
    if (WaitForSingleObject(process_, 0) == WAIT_OBJECT_0 && GetExitCodeProcess(process_, &code))
        return "TimoxMidiModule.exe exited (" + std::to_string(code) + ") · " + stage;
    if (channel_->stopping.load()) return "MIDI module no longer responding";
    if (!channel_->ready.load())
        return startupOverdue() ? "MIDI startup exceeded 90 s · " + stage + ". Check MidiSrv in Diagnostic." : stage;
    return std::string(channel_->startupError, strnlen_s(channel_->startupError, sizeof(channel_->startupError)));
}

int MidiModuleHost::Request(const std::string& command, std::string& body) {
    std::lock_guard<std::mutex> guard(mutex_);
    if (!process_ || !channel_->ready.load() || channel_->stopping.load()) return 503;
    if (command.size() > sizeof(channel_->data)) return 413;
    std::memcpy(channel_->data, command.data(), command.size());
    channel_->bytes = static_cast<unsigned>(command.size());
    HANDLE events[]{process_, response_};
    if (!SetEvent(request_) || WaitForMultipleObjects(2, events, FALSE, 10000) != WAIT_OBJECT_0 + 1 ||
        channel_->bytes > sizeof(channel_->data)) {
        channel_->stopping.store(true);
        TerminateProcess(process_, 1);
        return 503;
    }
    body.assign(channel_->data, channel_->bytes);
    return channel_->status;
}

MidiModuleHost::~MidiModuleHost() {
    if (process_) {
        channel_->stopping.store(true);
        SetEvent(request_);
        if (WaitForSingleObject(process_, 3000) != WAIT_OBJECT_0) TerminateProcess(process_, 1);
        AudioTimebase::BindShared(nullptr);
        CloseHandle(process_);
    }
    if (channel_) UnmapViewOfFile(channel_);
    for (auto handle : {mapping_, request_, response_}) if (handle) CloseHandle(handle);
}
