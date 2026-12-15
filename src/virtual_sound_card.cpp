#include "virtual_sound_card.h"
#include "usbip_audio_device.h"

#define NOMINMAX
#include <windows.h>

#include <algorithm>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <mutex>
#include <thread>
#include <utility>

using Json = nlohmann::json;
using timox::usbip_audio::UsbipAudioServer;

namespace {
constexpr DWORD kAttachTimeoutMs = 15000;
constexpr size_t kMaxToolOutput = 16 * 1024;

std::string narrow(const std::wstring& text) {
    if (text.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0, nullptr, nullptr);
    std::string result(size > 0 ? size : 0, '\0');
    if (size > 0) WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), result.data(), size, nullptr, nullptr);
    return result;
}

std::wstring environment(const wchar_t* name) {
    const DWORD required = GetEnvironmentVariableW(name, nullptr, 0);
    if (!required) return {};
    std::wstring value(required, L'\0');
    const DWORD written = GetEnvironmentVariableW(name, value.data(), required);
    if (!written || written >= required) return {};
    value.resize(written);
    return value;
}

// usbip.exe installé par usbip-win2 (composant client), d'abord à son emplacement par défaut, puis dans le PATH.
std::wstring findUsbipTool() {
    const auto programFiles = environment(L"ProgramW6432").empty() ? environment(L"ProgramFiles") : environment(L"ProgramW6432");
    if (!programFiles.empty()) {
        const auto candidate = std::filesystem::path(programFiles) / L"USBip" / L"usbip.exe";
        std::error_code ignored;
        if (std::filesystem::is_regular_file(candidate, ignored)) return candidate.wstring();
    }
    wchar_t found[MAX_PATH]{};
    const DWORD length = SearchPathW(nullptr, L"usbip.exe", nullptr, MAX_PATH, found, nullptr);
    return length && length < MAX_PATH ? std::wstring(found, length) : std::wstring{};
}

// Lance usbip.exe sans fenêtre, attend sa fin (délai borné) et rend sa sortie.
bool runTool(const std::wstring& tool, const std::wstring& arguments, DWORD& exitCode, std::string& output, std::string& error) {
    SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
    HANDLE readPipe = nullptr, writePipe = nullptr;
    if (!CreatePipe(&readPipe, &writePipe, &inherit, 0)) { error = "CreatePipe a échoué (" + std::to_string(GetLastError()) + ")"; return false; }
    SetHandleInformation(readPipe, HANDLE_FLAG_INHERIT, 0);
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdOutput = writePipe;
    startup.hStdError = writePipe;
    startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    PROCESS_INFORMATION process{};
    std::wstring commandLine = L"\"" + tool + L"\" " + arguments;
    const BOOL created = CreateProcessW(tool.c_str(), commandLine.data(), nullptr, nullptr, TRUE, CREATE_NO_WINDOW,
        nullptr, nullptr, &startup, &process);
    const DWORD createError = GetLastError();
    CloseHandle(writePipe);
    if (!created) {
        CloseHandle(readPipe);
        error = "Impossible de lancer usbip.exe (" + std::to_string(createError) + ")";
        return false;
    }
    std::thread reader([&] {
        char buffer[1024]; DWORD read = 0;
        while (ReadFile(readPipe, buffer, sizeof(buffer), &read, nullptr) && read)
            if (output.size() < kMaxToolOutput) output.append(buffer, std::min<size_t>(read, kMaxToolOutput - output.size()));
    });
    if (WaitForSingleObject(process.hProcess, kAttachTimeoutMs) != WAIT_OBJECT_0) {
        TerminateProcess(process.hProcess, 1);
        WaitForSingleObject(process.hProcess, 5000);
        error = "usbip.exe n'a pas répondu en " + std::to_string(kAttachTimeoutMs / 1000) + " s";
    }
    reader.join();
    exitCode = 1;
    GetExitCodeProcess(process.hProcess, &exitCode);
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    CloseHandle(readPipe);
    while (!output.empty() && (output.back() == '\n' || output.back() == '\r' || output.back() == ' ')) output.pop_back();
    return error.empty();
}
}

struct VirtualSoundCard::Impl {
    std::wstring settingsPath;
    Logger logger;
    ChangeListener listener;

    std::mutex operationMutex;            // sérialise démarrage, activation et arrêt
    std::unique_ptr<UsbipAudioServer> server;
    std::thread starter;

    mutable std::mutex stateMutex;        // protège les champs publiés par Snapshot
    bool enabled = false;
    std::string state = "disabled";
    std::string lastError;
    std::wstring usbipPath;

    void log(bool error, const std::string& message) { if (logger) logger(error, message); }
    void publish(const std::string& newState, const std::string& newError) {
        { std::lock_guard<std::mutex> lock(stateMutex); state = newState; lastError = newError; }
        if (!newError.empty()) log(true, "Carte son virtuelle : " + newError);
        if (listener) listener();
    }

    bool loadEnabled() {
        std::ifstream file{std::filesystem::path(settingsPath)};
        if (!file) return false;
        try {
            const auto settings = Json::parse(std::string(std::istreambuf_iterator<char>(file), std::istreambuf_iterator<char>()));
            return settings.is_object() && settings.value("enabled", false);
        } catch (const std::exception&) {
            log(true, "Carte son virtuelle : réglage illisible, carte désactivée");
            return false;
        }
    }

    bool saveEnabled(bool value, std::string& error) {
        if (settingsPath.empty()) { error = "LOCALAPPDATA est indisponible"; return false; }
        const std::filesystem::path path(settingsPath);
        std::error_code ignored;
        std::filesystem::create_directories(path.parent_path(), ignored);
        const auto temporary = path.wstring() + L".tmp-" + std::to_wstring(GetCurrentProcessId());
        {
            std::ofstream file{std::filesystem::path(temporary), std::ios::binary | std::ios::trunc};
            file << Json{{"enabled", value}}.dump() << "\n";
            if (!file.flush()) { error = "Impossible d'écrire le réglage de la carte son virtuelle"; return false; }
        }
        if (!MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
            DeleteFileW(temporary.c_str());
            error = "Impossible d'enregistrer le réglage de la carte son virtuelle (" + std::to_string(GetLastError()) + ")";
            return false;
        }
        return true;
    }

    // operationMutex tenu par l'appelant.
    bool attachLocked(std::string& error) {
        if (server) return true;
        const auto tool = findUsbipTool();
        { std::lock_guard<std::mutex> lock(stateMutex); usbipPath = tool; }
        if (tool.empty()) {
            error = "usbip-win2 n'est pas installé (usbip.exe introuvable)";
            publish("failed", error);
            return false;
        }
        publish("starting", {});
        timox::usbip_audio::DeviceCallbacks callbacks;
        callbacks.log = [this](const std::string& message) { log(false, "usbip-audio : " + message); };
        auto candidate = std::make_unique<UsbipAudioServer>(std::move(callbacks));
        if (!candidate->start(UsbipAudioServer::kDefaultPort)) {
            error = "le port 127.0.0.1:" + std::to_string(UsbipAudioServer::kDefaultPort) + " est déjà utilisé";
            publish("failed", error);
            return false;
        }
        DWORD exitCode = 1; std::string output, runError;
        const std::wstring arguments = L"attach -r 127.0.0.1 -b " + std::wstring(UsbipAudioServer::kBusId,
            UsbipAudioServer::kBusId + strlen(UsbipAudioServer::kBusId));
        if (!runTool(tool, arguments, exitCode, output, runError) || exitCode != 0) {
            candidate->stop();
            error = runError.empty() ? "usbip attach a échoué (code " + std::to_string(exitCode) + ")" : runError;
            if (!output.empty()) error += " : " + output;
            publish("failed", error);
            return false;
        }
        server = std::move(candidate);
        log(false, "Carte son virtuelle attachée via " + narrow(tool));
        publish("attached", {});
        return true;
    }

    // operationMutex tenu par l'appelant. Arrêter le serveur ferme la session USB/IP : Windows retire la carte.
    void detachLocked() {
        if (!server) return;
        server->stop();
        server.reset();
        log(false, "Carte son virtuelle retirée");
    }

    void joinStarter() { if (starter.joinable() && starter.get_id() != std::this_thread::get_id()) starter.join(); }
};

VirtualSoundCard::VirtualSoundCard(std::wstring settingsPath) : impl_(std::make_unique<Impl>()) {
    impl_->settingsPath = std::move(settingsPath);
}

VirtualSoundCard::~VirtualSoundCard() { Stop(); }

std::wstring VirtualSoundCard::DefaultSettingsPath() {
    const auto localAppData = environment(L"LOCALAPPDATA");
    return localAppData.empty() ? std::wstring{} : localAppData + L"\\TimoxVasio\\virtual-sound-card.json";
}

void VirtualSoundCard::SetLogger(Logger logger) { impl_->logger = std::move(logger); }
void VirtualSoundCard::SetChangeListener(ChangeListener listener) { impl_->listener = std::move(listener); }

void VirtualSoundCard::Start() {
    std::lock_guard<std::mutex> operation(impl_->operationMutex);
    const bool enabled = impl_->loadEnabled();
    { std::lock_guard<std::mutex> lock(impl_->stateMutex); impl_->enabled = enabled; }
    if (!enabled || impl_->starter.joinable()) return;
    // L'attache prend quelques secondes : elle ne retarde pas l'ouverture de l'API.
    impl_->starter = std::thread([this] {
        std::lock_guard<std::mutex> worker(impl_->operationMutex);
        bool stillEnabled = false;
        { std::lock_guard<std::mutex> lock(impl_->stateMutex); stillEnabled = impl_->enabled; }
        std::string ignored;
        if (stillEnabled) impl_->attachLocked(ignored);
    });
}

void VirtualSoundCard::Stop() noexcept {
    if (!impl_) return;
    impl_->joinStarter();
    std::lock_guard<std::mutex> operation(impl_->operationMutex);
    impl_->detachLocked();
}

bool VirtualSoundCard::SetEnabled(bool enabled, std::string& error) {
    error.clear();
    impl_->joinStarter();
    std::lock_guard<std::mutex> operation(impl_->operationMutex);
    if (!impl_->saveEnabled(enabled, error)) return false;
    { std::lock_guard<std::mutex> lock(impl_->stateMutex); impl_->enabled = enabled; }
    if (!enabled) {
        impl_->detachLocked();
        impl_->publish("disabled", {});
        return true;
    }
    return impl_->attachLocked(error);
}

Json VirtualSoundCard::Snapshot() const {
    std::lock_guard<std::mutex> lock(impl_->stateMutex);
    return Json{
        {"enabled", impl_->enabled},
        {"state", impl_->state},
        {"error", impl_->lastError.empty() ? Json(nullptr) : Json(impl_->lastError)},
        {"usbipPath", impl_->usbipPath.empty() ? Json(nullptr) : Json(narrow(impl_->usbipPath))},
        {"port", UsbipAudioServer::kDefaultPort},
        {"busId", UsbipAudioServer::kBusId},
    };
}
