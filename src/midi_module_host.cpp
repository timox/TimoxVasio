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
    if (!mapping_) mapping_ = CreateFileMappingW(INVALID_HANDLE_VALUE, &security, PAGE_READWRITE, 0, sizeof(MidiChannel), nullptr);
    if (!request_) request_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    if (!response_) response_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    if (!updates_) updates_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    if (!changed_) changed_ = CreateEventW(&security, FALSE, FALSE, nullptr);
    if (!mapping_ || !request_ || !response_ || !updates_ || !changed_) return;
    if (!channel_) {
        auto view = MapViewOfFile(mapping_, FILE_MAP_ALL_ACCESS, 0, 0, sizeof(MidiChannel));
        if (!view) return;
        channel_ = new(view) MidiChannel;
    } else {
        // The ASIO callback keeps this exact clock address throughout the restart.
        ResetEvent(request_);
        ResetEvent(updates_);
        channel_->full.store(false);
        channel_->delayed.store(false);
        ResetEvent(response_);
        channel_->ready.store(false);
        channel_->stopping.store(false);
        channel_->stage.store(MidiStage::Launch);
        channel_->lostService.store(MAXDWORD);
        channel_->startupError[0] = 0;
        for (auto handle : {mapping_, request_, response_, updates_, changed_})
            if (!SetHandleInformation(handle, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) return;
    }
    HANDLE parent = OpenProcess(SYNCHRONIZE, TRUE, GetCurrentProcessId());
    if (!parent) return;
    HANDLE handles[] = {mapping_, request_, response_, parent, updates_, changed_};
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
            processExit_ = CreateThreadpoolWait([](PTP_CALLBACK_INSTANCE, void* event, PTP_WAIT, TP_WAIT_RESULT) {
                SetEvent(event);
            }, updates_, nullptr);
            if (processExit_) SetThreadpoolWait(processExit_, process_, nullptr);
            launchTick_ = GetTickCount64();
            if (&AudioTimebase::Shared() != &channel_->clock) AudioTimebase::BindShared(&channel_->clock);
        }
        DeleteProcThreadAttributeList(startup.lpAttributeList);
    }
    for (auto handle : handles) SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0);
    CloseHandle(parent);
}

void MidiModuleHost::Subscribe(unsigned subscription) {
    std::shared_lock lock(lifecycle_);
    if (!channel_) return;
    channel_->subscription.store(subscription);
    SetEvent(changed_);
}

bool MidiModuleHost::TakeUpdate(unsigned& version, std::string& data) {
    std::shared_lock lock(lifecycle_);
    if (!channel_) return false;
    if (process_ && WaitForSingleObject(process_, 0) == WAIT_OBJECT_0) {
        version = channel_->subscription.load();
        data = R"({"error":"MIDI module stopped. Check Diagnostic."})";
        return true;
    }
    if (!channel_->full.load()) return false;
    version = channel_->streamVersion;
    if (channel_->streamBytes <= sizeof(channel_->stream))
        data.assign(channel_->stream, channel_->streamBytes);
    channel_->full.store(false);
    if (channel_->delayed.exchange(false)) SetEvent(changed_);
    return !data.empty();
}

std::string MidiModuleHost::diagnostic() const {
    const auto service = midi_service::query();
    return " · PID " + std::to_string(process_ ? GetProcessId(process_) : 0) +
        " · " + (channel_ ? midiStageLabel(channel_->stage.load()) : "Launch") +
        " · " + service.description() + " (PID " + std::to_string(service.pid) +
        ", Win32 " + std::to_string(service.error) + ")";
}

bool MidiModuleHost::Restart(std::string& error) {
    std::unique_lock lock(lifecycle_, std::try_to_lock);
    if (!lock) { error = "MIDI request in progress. Try again when it completes."; return false; }
    if (!channel_ || &AudioTimebase::Shared() != &channel_->clock) {
        error = "MIDI module was not loaded. Check installation in Diagnostic.";
        return false;
    }
    const auto service = midi_service::query();
    if (!service.canConnect()) {
        error = "Cannot reconnect to Windows MIDI Services" + diagnostic();
        return false;
    }
    if (process_) {
        channel_->stopping.store(true);
        SetEvent(request_);
        if (WaitForSingleObject(process_, 3000) != WAIT_OBJECT_0) {
            error = "MIDI shutdown still pending. No second instance started. Retry after exit" + diagnostic();
            return false;
        }
        closeProcess();
    }
    pending_.store(false);
    initial_ = "absent";
    Start();
    if (!process_) { error = "MIDI module launch failed" + diagnostic(); return false; }
    return true;
}

const char* MidiModuleHost::State() const {
    std::shared_lock lock(lifecycle_);
    if (!process_) return initial_;
    if (channel_->lostService.load() != MAXDWORD || WaitForSingleObject(process_, 0) != WAIT_TIMEOUT || channel_->stopping.load()) return "stopped";
    if (pending_.load()) {
        std::unique_lock request(mutex_, std::try_to_lock);
        if (!request || !recoverResponse()) return "unavailable";
    }
    if (channel_->ready.load()) return "running";
    return startupOverdue() ? "unavailable" : "starting";
}

bool MidiModuleHost::recoverResponse() const {
    if (!pending_.load()) return true;
    if (WaitForSingleObject(response_, 0) != WAIT_OBJECT_0) return false;
    pending_.store(false);
    return true;
}

std::string MidiModuleHost::Detail() const {
    std::shared_lock lock(lifecycle_);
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
    if (channel_->stopping.load()) return "MIDI shutdown pending" + diagnostic();
    if (pending_.load()) return "MIDI request unanswered after 10 s" + diagnostic();
    if (!channel_->ready.load())
        return startupOverdue() ? "MIDI startup exceeded 90 s · " + stage + ". Check MidiSrv in Diagnostic." : stage;
    return std::string(channel_->startupError, strnlen_s(channel_->startupError, sizeof(channel_->startupError)));
}

int MidiModuleHost::Request(const std::string& command, std::string& body) {
    std::shared_lock lock(lifecycle_);
    std::lock_guard<std::mutex> guard(mutex_);
    if (!process_ || !channel_->ready.load() || channel_->stopping.load()) return 503;
    // A late response belongs to the previous request. Never overwrite an occupied slot.
    if (!recoverResponse()) return 503;
    if (command.size() > sizeof(channel_->data)) return 413;
    std::memcpy(channel_->data, command.data(), command.size());
    channel_->bytes = static_cast<unsigned>(command.size());
    HANDLE events[]{process_, response_};
    if (!SetEvent(request_)) return 503;
    if (WaitForMultipleObjects(2, events, FALSE, 10000) != WAIT_OBJECT_0 + 1) {
        pending_.store(true);
        return 503;
    }
    if (channel_->bytes > sizeof(channel_->data)) return 503;
    body.assign(channel_->data, channel_->bytes);
    return channel_->status;
}

void MidiModuleHost::closeProcess() {
    if (processExit_) {
        SetThreadpoolWait(processExit_, nullptr, nullptr);
        WaitForThreadpoolWaitCallbacks(processExit_, TRUE);
        CloseThreadpoolWait(processExit_);
        processExit_ = nullptr;
    }
    CloseHandle(process_);
    process_ = nullptr;
}

MidiModuleHost::~MidiModuleHost() {
    if (process_) {
        channel_->stopping.store(true);
        SetEvent(request_);
        WaitForSingleObject(process_, 3000); // Child retains its own mapping until it exits.
        closeProcess();
    }
    if (channel_ && &AudioTimebase::Shared() == &channel_->clock) AudioTimebase::BindShared(nullptr);
    if (channel_) UnmapViewOfFile(channel_);
    for (auto handle : {mapping_, request_, response_, updates_, changed_}) if (handle) CloseHandle(handle);
}
