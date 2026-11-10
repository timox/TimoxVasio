#include "ssl12_control.h"

#include "ssl12_protocol.h"
#include "ssl12_transport.h"

#include <windows.h>
#include <nlohmann/json.hpp>

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <iterator>
#include <iomanip>
#include <sstream>
#include <stdexcept>
#include <thread>
#include <utility>
#include <vector>

namespace {
using Json = nlohmann::json;
constexpr DWORD kMaximumMixerPreferencesBytes = 64 * 1024;

bool validMixerPreferences(const std::array<ssl12::MixerStripState, 8>& strips,
    const std::array<std::array<std::optional<double>, 3>, 8>& sends) {
    for (const auto& strip : strips)
        if (!std::isfinite(strip.pan) || strip.pan < -100.0 || strip.pan > 100.0 ||
            (strip.faderDb && (!std::isfinite(*strip.faderDb) || *strip.faderDb < -85.0 || *strip.faderDb > 12.0))) return false;
    for (const auto& strip : sends)
        for (const auto& send : strip)
            if (send && (!std::isfinite(*send) || *send < -85.0 || *send > 12.0)) return false;
    return true;
}

bool loadMixerPreferences(const std::wstring& path, std::array<ssl12::MixerStripState, 8>& strips,
    std::array<std::array<std::optional<double>, 3>, 8>& sends,
    std::array<std::optional<bool>, 2>& followMix, std::array<std::optional<double>, 4>& busMasters,
    std::array<std::optional<std::uint16_t>, 3>& userButtons, std::optional<bool>& altSpeakerEnabled,
    bool& exists, std::string& error) {
    if (path.empty()) return true;
    const HANDLE file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) {
        if (GetLastError() == ERROR_FILE_NOT_FOUND || GetLastError() == ERROR_PATH_NOT_FOUND) return true;
        error = "Unable to open SSL 12 mixer preferences";
        return false;
    }
    LARGE_INTEGER size{};
    if (!GetFileSizeEx(file, &size) || size.QuadPart < 0 || size.QuadPart > kMaximumMixerPreferencesBytes) {
        CloseHandle(file); error = "SSL 12 mixer preferences have an invalid size"; return false;
    }
    std::string content(static_cast<std::size_t>(size.QuadPart), '\0');
    DWORD read = 0;
    const BOOL complete = content.empty() || ReadFile(file, content.data(), static_cast<DWORD>(content.size()), &read, nullptr);
    CloseHandle(file);
    if (!complete || read != content.size()) { error = "Unable to read complete SSL 12 mixer preferences"; return false; }
    try {
        const auto json = Json::parse(content);
        if (!json.is_object() || json.value("version", 0) != 1 || !json.contains("strips") ||
            !json["strips"].is_array() || json["strips"].size() != strips.size() ||
            !json.contains("sends") || !json["sends"].is_array() || json["sends"].size() != sends.size()) {
            error = "SSL 12 mixer preferences do not match the supported format"; return false;
        }
        auto decodedStrips = strips;
        auto decodedSends = sends;
        auto decodedFollowMix = followMix;
        auto decodedBusMasters = busMasters;
        auto decodedUserButtons = userButtons;
        auto decodedAltSpeakerEnabled = altSpeakerEnabled;
        for (std::size_t i = 0; i < decodedStrips.size(); ++i) {
            const auto& item = json["strips"][i];
            if (!item.is_object() || !item.contains("faderDb") || !item.contains("pan") ||
                !item.contains("mute") || !item.contains("solo") ||
                !(item["faderDb"].is_null() || item["faderDb"].is_number()) || !item["pan"].is_number() ||
                !item["mute"].is_boolean() || !item["solo"].is_boolean()) {
                error = "SSL 12 mixer strip preference is malformed"; return false;
            }
            decodedStrips[i].faderDb = item["faderDb"].is_null() ? std::optional<double>{} :
                std::optional<double>{item["faderDb"].get<double>()};
            decodedStrips[i].pan = item["pan"].get<double>();
            decodedStrips[i].mute = item["mute"].get<bool>();
            decodedStrips[i].solo = item["solo"].get<bool>();
        }
        for (std::size_t i = 0; i < decodedSends.size(); ++i) {
            if (!json["sends"][i].is_array() || json["sends"][i].size() != decodedSends[i].size()) {
                error = "SSL 12 mixer send preference is malformed"; return false;
            }
            for (std::size_t bus = 0; bus < decodedSends[i].size(); ++bus) {
                const auto& item = json["sends"][i][bus];
                if (!(item.is_null() || item.is_number())) { error = "SSL 12 mixer send value is malformed"; return false; }
                decodedSends[i][bus] = item.is_null() ? std::optional<double>{} : std::optional<double>{item.get<double>()};
            }
        }
        if (json.contains("followMix")) {
            if (!json["followMix"].is_array() || json["followMix"].size() != decodedFollowMix.size()) {
                error = "SSL 12 headphone follow preferences are malformed"; return false;
            }
            for (std::size_t i = 0; i < decodedFollowMix.size(); ++i) {
                const auto& item = json["followMix"][i];
                if (!(item.is_null() || item.is_boolean())) {
                    error = "SSL 12 headphone follow preference is malformed"; return false;
                }
                decodedFollowMix[i] = item.is_null() ? std::optional<bool>{} : std::optional<bool>{item.get<bool>()};
            }
        }
        if (json.contains("busMasters")) {
            if (!json["busMasters"].is_array() || json["busMasters"].size() != decodedBusMasters.size()) {
                error = "SSL 12 bus master preferences are malformed"; return false;
            }
            for (std::size_t i = 0; i < decodedBusMasters.size(); ++i) {
                const auto& item = json["busMasters"][i];
                if (!(item.is_null() || item.is_number())) { error = "SSL 12 bus master preference is malformed"; return false; }
                if (item.is_number()) {
                    const auto db = item.get<double>();
                    if (!std::isfinite(db) || db < -85.0 || db > 12.0) { error = "SSL 12 bus master preference is out of range"; return false; }
                    decodedBusMasters[i] = db;
                } else decodedBusMasters[i].reset();
            }
        }
        if (json.contains("userButtons")) {
            if (!json["userButtons"].is_array() || json["userButtons"].size() != decodedUserButtons.size()) {
                error = "SSL 12 user button preferences are malformed"; return false;
            }
            for (std::size_t i = 0; i < decodedUserButtons.size(); ++i) {
                const auto& item = json["userButtons"][i];
                if (!(item.is_null() || (item.is_number_unsigned() && item.get<std::uint64_t>() <= 5))) {
                    error = "SSL 12 user button preference is malformed"; return false;
                }
                decodedUserButtons[i] = item.is_null() ? std::optional<std::uint16_t>{} :
                    std::optional<std::uint16_t>{item.get<std::uint16_t>()};
            }
        }
        if (json.contains("altSpeakerEnabled")) {
            const auto& item = json["altSpeakerEnabled"];
            if (!(item.is_null() || item.is_boolean())) { error = "SSL 12 ALT speaker preference is malformed"; return false; }
            decodedAltSpeakerEnabled = item.is_null() ? std::optional<bool>{} : std::optional<bool>{item.get<bool>()};
        }
        if (!validMixerPreferences(decodedStrips, decodedSends)) { error = "SSL 12 mixer preference value is out of range"; return false; }
        strips = std::move(decodedStrips);
        sends = std::move(decodedSends);
        followMix = std::move(decodedFollowMix);
        busMasters = std::move(decodedBusMasters);
        userButtons = std::move(decodedUserButtons);
        altSpeakerEnabled = decodedAltSpeakerEnabled;
        exists = true;
        return true;
    } catch (const Json::exception&) {
        error = "SSL 12 mixer preferences are malformed";
        return false;
    }
}

bool saveMixerPreferences(const std::wstring& path, const std::array<ssl12::MixerStripState, 8>& strips,
    const std::array<std::array<std::optional<double>, 3>, 8>& sends,
    const std::array<std::optional<bool>, 2>& followMix, const std::array<std::optional<double>, 4>& busMasters,
    const std::array<std::optional<std::uint16_t>, 3>& userButtons, std::optional<bool> altSpeakerEnabled,
    const std::string& loadError, std::string& error) {
    if (path.empty()) return true;
    if (!loadError.empty()) { error = loadError; return false; }
    if (!validMixerPreferences(strips, sends)) { error = "SSL 12 mixer preference value is out of range"; return false; }
    Json encoded{{"version", 1}, {"strips", Json::array()}, {"sends", Json::array()},
        {"followMix", Json::array()}, {"busMasters", Json::array()}, {"userButtons", Json::array()},
        {"altSpeakerEnabled", altSpeakerEnabled ? Json(*altSpeakerEnabled) : Json(nullptr)}};
    for (const auto& strip : strips)
        encoded["strips"].push_back({{"faderDb", strip.faderDb ? Json(*strip.faderDb) : Json(nullptr)},
            {"pan", strip.pan}, {"mute", strip.mute}, {"solo", strip.solo}});
    for (const auto& strip : sends) {
        Json row = Json::array();
        for (const auto& send : strip) row.push_back(send ? Json(*send) : Json(nullptr));
        encoded["sends"].push_back(std::move(row));
    }
    for (const auto& follow : followMix)
        encoded["followMix"].push_back(follow ? Json(*follow) : Json(nullptr));
    for (const auto& master : busMasters) {
        if (master && (!std::isfinite(*master) || *master < -85.0 || *master > 12.0)) {
            error = "SSL 12 bus master preference is out of range"; return false;
        }
        encoded["busMasters"].push_back(master ? Json(*master) : Json(nullptr));
    }
    for (const auto& button : userButtons) {
        if (button && *button > 5) { error = "SSL 12 user button preference is out of range"; return false; }
        encoded["userButtons"].push_back(button ? Json(*button) : Json(nullptr));
    }
    const auto content = encoded.dump();
    if (content.size() > kMaximumMixerPreferencesBytes) { error = "SSL 12 mixer preferences exceed the supported size"; return false; }
    const auto separator = path.find_last_of(L"\\/");
    if (separator != std::wstring::npos) {
        const auto directory = path.substr(0, separator);
        if (!CreateDirectoryW(directory.c_str(), nullptr) && GetLastError() != ERROR_ALREADY_EXISTS) {
            error = "Unable to create the SSL 12 mixer preferences directory"; return false;
        }
    }
    const auto temporary = path + L".tmp";
    HANDLE file = CreateFileW(temporary.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    if (file == INVALID_HANDLE_VALUE) { error = "Unable to create temporary SSL 12 mixer preferences"; return false; }
    DWORD written = 0;
    const BOOL complete = WriteFile(file, content.data(), static_cast<DWORD>(content.size()), &written, nullptr) &&
        written == content.size() && FlushFileBuffers(file);
    CloseHandle(file);
    if (!complete || !MoveFileExW(temporary.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(temporary.c_str()); error = "Unable to atomically save SSL 12 mixer preferences"; return false;
    }
    return true;
}

class LoggingTransport final : public Ssl12Transport {
public:
    LoggingTransport(std::unique_ptr<Ssl12Transport> transport, Ssl12Control::DebugLog log)
        : transport_(std::move(transport)), log_(std::move(log)) {}
    bool Open(std::string& serial, std::string& error) override { return transport_->Open(serial, error); }
    void Close() noexcept override { transport_->Close(); }
    bool Write(const std::uint8_t* bytes, std::size_t size, std::string& error) override {
        const bool written = transport_->Write(bytes, size, error);
        Log(written ? "TX" : "TX failed", bytes, size, written ? std::string{} : error);
        return written;
    }
    bool Read(std::uint8_t* bytes, std::size_t capacity, std::size_t& size, std::string& error) override {
        const bool read = transport_->Read(bytes, capacity, size, error);
        if (read && size) Log("RX", bytes, size);
        else if (!read) Log("RX failed", nullptr, 0, error);
        return read;
    }
private:
    void Log(const char* direction, const std::uint8_t* bytes, std::size_t size,
             const std::string& error = {}) noexcept {
        if (!log_) return;
        try {
            std::ostringstream message;
            message << "SSL Control I/F " << direction << " D2XX";
            if (size) {
                message << " (" << std::dec << size << " bytes):" << std::hex << std::uppercase;
                for (std::size_t i = 0; i < size; ++i)
                    message << ' ' << std::setw(2) << std::setfill('0') << static_cast<unsigned>(bytes[i]);
            }
            if (!error.empty()) message << " — " << error;
            log_(message.str());
        } catch (...) { }
    }
    std::unique_ptr<Ssl12Transport> transport_;
    Ssl12Control::DebugLog log_;
};

bool readHandshakeReply(Ssl12Transport& transport, ssl12::FrameDecoder& decoder, std::uint8_t opcode,
                        std::array<std::uint8_t, 256>& input, std::vector<ssl12::Frame>& frames,
                        std::string& error) {
    const auto deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(900);
    while (std::chrono::steady_clock::now() < deadline) {
        std::size_t received = 0;
        if (!transport.Read(input.data(), input.size(), received, error)) return false;
        if (received && !decoder.FeedStream(input.data(), received, frames)) {
            error = "Invalid SSL Control I/F stream during initialization";
            return false;
        }
        for (auto it = frames.begin(); it != frames.end(); ++it) {
            if (it->opcode == opcode) {
                frames.erase(frames.begin(), std::next(it));
                return true;
            }
        }
        frames.clear();
    }
    error = "SSL Control I/F did not answer initialization frame " + std::to_string(opcode);
    return false;
}

bool initializeControlSession(Ssl12Transport& transport, ssl12::FrameDecoder& decoder,
                              std::array<std::uint8_t, 256>& input, std::string& error) {
    std::array<std::uint8_t, 256> flush{};
    if (!transport.Write(flush.data(), flush.size(), error)) return false;
    std::vector<ssl12::Frame> frames;
    std::vector<std::uint8_t> encoded;
    for (const auto opcode : {0x01, 0x02, 0x05, 0x4b, 0x4e}) {
        if (!ssl12::EncodeSessionHandshake(static_cast<std::uint8_t>(opcode), encoded) ||
            !transport.Write(encoded.data(), encoded.size(), error) ||
            !readHandshakeReply(transport, decoder, static_cast<std::uint8_t>(opcode), input, frames, error)) return false;
    }
    for (std::uint8_t group = 0; group < 36; ++group) {
        if (!ssl12::EncodeSessionGroup(group, encoded) || !transport.Write(encoded.data(), encoded.size(), error)) return false;
    }
    if (!ssl12::EncodeSessionFinalize(encoded) || !transport.Write(encoded.data(), encoded.size(), error)) return false;
    return true;
}

bool sendReadbackRequests(Ssl12Transport& transport, std::vector<std::uint8_t>& encoded, std::string& error) {
    if (!ssl12::EncodeIoModeGet(encoded) || !transport.Write(encoded.data(), encoded.size(), error)) return false;
    if (!ssl12::EncodeBoolGet(0x0c, 0, encoded) || !transport.Write(encoded.data(), encoded.size(), error)) return false;
    constexpr std::pair<std::uint16_t, std::uint8_t> controls[]{
        {1, 0}, {1, 1}, {1, 2}, {1, 3}, {2, 0}, {2, 1}, {2, 2}, {2, 3},
        {3, 2}, {3, 3}, {15, 0}, {15, 1}, {15, 2}, {15, 3},
        {4, 0}, {5, 0}, {6, 0}, {7, 0}, {8, 0}, {5, 2}};
    for (const auto& [control, channel] : controls) {
        if (!ssl12::EncodeBoolGet(control, channel, encoded) || !transport.Write(encoded.data(), encoded.size(), error)) return false;
    }
    return true;
}

bool readbackMatchesBooleanControl(const ssl12::Frame& frame, std::uint16_t& control, std::uint8_t& instance, bool& value) {
    constexpr std::pair<std::uint16_t, std::uint8_t> controls[]{
        {1, 0}, {1, 1}, {1, 2}, {1, 3}, {2, 0}, {2, 1}, {2, 2}, {2, 3},
        {3, 2}, {3, 3}, {15, 0}, {15, 1}, {15, 2}, {15, 3},
        {4, 0}, {5, 0}, {6, 0}, {7, 0}, {8, 0}, {5, 2}};
    for (const auto& [candidate, candidateInstance] : controls) {
        if (ssl12::DecodeBoolState(frame, candidate, candidateInstance, value)) {
            control = candidate;
            instance = candidateInstance;
            return true;
        }
    }
    return false;
}
}

std::wstring Ssl12Control::DefaultMixerPreferencesPath() {
    const DWORD required = GetEnvironmentVariableW(L"LOCALAPPDATA", nullptr, 0);
    if (!required) return {};
    std::wstring localAppData(required, L'\0');
    const DWORD written = GetEnvironmentVariableW(L"LOCALAPPDATA", localAppData.data(), required);
    if (!written || written >= required) return {};
    localAppData.resize(written);
    return localAppData + L"\\TimoxVasio\\ssl12-mixer.json";
}

Ssl12Control::Ssl12Control() : Ssl12Control(false) {}

Ssl12Control::Ssl12Control(bool enabled, DebugLog debugLog, std::wstring mixerPreferencesPath)
    : Ssl12Control(std::make_unique<D2xxSsl12Transport>(), enabled, std::move(debugLog),
        std::move(mixerPreferencesPath)) {}

Ssl12Control::Ssl12Control(std::unique_ptr<Ssl12Transport> transport, bool enabled, DebugLog debugLog,
                           std::wstring mixerPreferencesPath)
    : transport_(std::move(transport)), mixerPreferencesPath_(std::move(mixerPreferencesPath)), enabled_(enabled) {
    if (!transport_) throw std::invalid_argument("SSL 12 transport is required");
    snapshot_.mixerStrips[static_cast<std::size_t>(ssl12::MixerSource::Playback34)].faderDb.reset();
    snapshot_.mixerStrips[static_cast<std::size_t>(ssl12::MixerSource::Playback56)].faderDb.reset();
    snapshot_.mixerStrips[static_cast<std::size_t>(ssl12::MixerSource::Playback78)].faderDb.reset();
    std::string preferencesError;
    bool preferencesLoaded = false;
    if (!loadMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips, snapshot_.mixerStripSends,
            desiredHeadphoneFollowMix_, desiredBusMasterLevels_, desiredUserButtonAssignments_,
            desiredAltSpeakerEnabled_, preferencesLoaded, preferencesError)) {
        mixerPreferencesError_ = std::move(preferencesError);
        snapshot_.error = mixerPreferencesError_;
    }
    mixerPreferencesLoaded_ = preferencesLoaded;
    if (debugLog) transport_ = std::make_unique<LoggingTransport>(std::move(transport_), std::move(debugLog));
    snapshot_.enabled = enabled_;
    worker_ = std::thread([this] { Run(); });
}

Ssl12Control::~Ssl12Control() { Stop(); }

Ssl12Snapshot Ssl12Control::Snapshot() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return snapshot_;
}

bool Ssl12Control::SetEnabled(bool enabled, std::string& error) {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (stopping_) { error = "SSL control module is stopping"; return false; }
        enabled_ = enabled;
        snapshot_.enabled = enabled;
        if (!enabled) {
            snapshot_.available = false;
            snapshot_.error.clear();
        }
    }
    workerWake_.notify_one();
    error.clear();
    return true;
}

bool Ssl12Control::SetIoMode(bool enabled, std::string& error) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) { error = "An SSL 12 control change is already in progress"; return false; }
    snapshot_.pendingIoMode = enabled;
    queuedIoMode_ = enabled;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetPreampControl(std::uint8_t channel, const std::string& control, bool value, std::string& error) {
    std::uint16_t registerId = 0;
    if (control == "phantom") registerId = 1;
    else if (control == "highPass") registerId = 2;
    else if (control == "lineInstrument") {
        if (channel < 3 || channel > 4) { error = "Line/Instrument is available only on input channels 3 and 4"; return false; }
        registerId = 3;
    } else if (control == "polarity") registerId = 15;
    else { error = "Unsupported SSL 12 preamp control"; return false; }
    if (channel < 1 || channel > 4) { error = "Input channel must be between 1 and 4"; return false; }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) { error = "An SSL 12 control change is already in progress"; return false; }
    queuedPreamp_ = PreampRequest{registerId, static_cast<std::uint8_t>(channel - 1), value};
    snapshot_.pendingPreampControl = control;
    snapshot_.pendingPreampChannel = channel;
    snapshot_.pendingPreampValue = value;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetMonitorControl(const std::string& control, bool value, std::string& error) {
    std::uint16_t registerId = 0;
    std::uint8_t instance = 0;
    if (control == "phaseInvertLeft") registerId = 4;
    else if (control == "mono") registerId = 5;
    else if (control == "dim") registerId = 6;
    else if (control == "cut") registerId = 7;
    else if (control == "alt") registerId = 8;
    else if (control == "altSpeakerEnabled") { registerId = 5; instance = 2; }
    else { error = "Unsupported SSL 12 monitoring control"; return false; }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (control == "alt" && value && snapshot_.monitoring.altSpeakerEnabled != true) {
        error = "Enable the ALT speaker output before selecting it";
        return false;
    }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress"; return false;
    }
    if (control == "altSpeakerEnabled") {
        if (!saveMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips, snapshot_.mixerStripSends,
            desiredHeadphoneFollowMix_, desiredBusMasterLevels_, desiredUserButtonAssignments_, value,
            mixerPreferencesError_, error)) return false;
        desiredAltSpeakerEnabled_ = value;
        if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    }
    queuedMonitor_ = MonitorRequest{registerId, instance, value, control};
    snapshot_.pendingMonitorControl = control;
    snapshot_.pendingMonitorValue = value;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetHeadphoneBusMode(const std::string& bus, const std::string& mode,
                                      bool value, std::string& error) {
    std::uint8_t busIndex = 0;
    std::uint8_t instance = 4;
    if (bus == "headphoneB") { busIndex = 1; instance = 6; }
    else if (bus != "headphoneA") { error = "SSL 12 bus modes are supported for Headphones A and B"; return false; }
    std::uint16_t control = 0;
    if (mode == "mono") control = 2;
    else if (mode == "cut") control = 4;
    else if (mode == "follow") control = 7;
    else { error = "Unsupported SSL 12 headphone bus mode"; return false; }

    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue ||
        snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb ||
        snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource ||
        snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    if (mode == "follow") {
        auto desired = desiredHeadphoneFollowMix_;
        desired[busIndex] = value;
        if (!saveMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips,
                snapshot_.mixerStripSends, desired, desiredBusMasterLevels_, desiredUserButtonAssignments_,
                desiredAltSpeakerEnabled_, mixerPreferencesError_, error)) return false;
        desiredHeadphoneFollowMix_ = desired;
        if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    }
    queuedHeadphoneBusMode_ = HeadphoneBusModeRequest{busIndex, control, bus, mode, value};
    snapshot_.pendingHeadphoneBusMode = Ssl12HeadphoneBusModeRequest{bus, mode, value};
    error.clear();
    return true;
}

bool Ssl12Control::SetMixerStrip(std::uint8_t strip, const ssl12::MixerStripState& state, std::string& error) {
    return SetMixerStripInternal(strip, &state, std::nullopt, error);
}

bool Ssl12Control::SetMixerStripInternal(std::uint8_t strip, const ssl12::MixerStripState* replacement,
                                         std::optional<double> legacyInputLevel, std::string& error) {
    if (strip < 1 || strip > 8) { error = "SSL 12 mixer strip must be between 1 and 8"; return false; }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    auto desired = snapshot_.mixerStrips;
    if (replacement) desired[strip - 1] = *replacement;
    else if (legacyInputLevel) desired[strip - 1].faderDb = *legacyInputLevel <= -85.0
        ? std::optional<double>{} : std::optional<double>{*legacyInputLevel};
    std::vector<ssl12::MatrixCell> compiled;
    if (!ssl12::CompileMainMixer(desired, compiled) || compiled.size() != 16) {
        error = "SSL 12 mixer strip values are invalid";
        return false;
    }
    if (!saveMixerPreferences(mixerPreferencesPath_, desired, snapshot_.mixerStripSends, desiredHeadphoneFollowMix_,
            desiredBusMasterLevels_, desiredUserButtonAssignments_, desiredAltSpeakerEnabled_, mixerPreferencesError_, error)) return false;
    if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    MixerMatrixRequest request{};
    request.strip = strip;
    std::copy(compiled.begin(), compiled.end(), request.cells.begin());
    request.legacyInputLevel = legacyInputLevel;
    snapshot_.mixerStrips = desired;
    snapshot_.pendingMixerStripChannel = strip;
    queuedMixerMatrix_ = request;
    pendingSince_ = std::chrono::steady_clock::now();
    workerWake_.notify_one();
    error.clear();
    return true;
}

bool Ssl12Control::SetBusMasterLevel(const std::string& bus, double db, std::string& error) {
    constexpr double minimumDb = -85.0;
    constexpr double maximumDb = 12.0;
    std::size_t slot = 0;
    std::uint8_t instance = 0;
    if (bus == "monitor") { slot = 0; instance = 0; }
    else if (bus == "line34") { slot = 1; instance = 2; }
    else if (bus == "headphoneA") { slot = 2; instance = 4; }
    else if (bus == "headphoneB") { slot = 3; instance = 6; }
    else { error = "Unsupported SSL 12 output bus"; return false; }
    if (!std::isfinite(db) || db < minimumDb || db > maximumDb) {
        error = "SSL 12 bus level must be between -85 and +12 dB";
        return false;
    }
    // shortcut: the UI's -85 dB floor maps to device mute (0); add a separate control if finite -85 dB is needed.
    const auto linear = db <= minimumDb ? 0u : static_cast<std::uint32_t>(std::llround(33554432.0 * std::pow(10.0, db / 20.0)));
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    auto desired = desiredBusMasterLevels_;
    desired[slot] = db;
    if (!saveMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips, snapshot_.mixerStripSends,
            desiredHeadphoneFollowMix_, desired, desiredUserButtonAssignments_, desiredAltSpeakerEnabled_,
            mixerPreferencesError_, error)) return false;
    desiredBusMasterLevels_ = desired;
    if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    queuedBusMaster_ = BusMasterRequest{slot, instance, db, linear};
    snapshot_.pendingBusMaster = bus;
    snapshot_.pendingBusMasterDb = db;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetAnalogInputLevel(std::uint8_t channel, double db, std::string& error) {
    if (channel < 1 || channel > 4 || !std::isfinite(db) || db < -85.0 || db > 12.0) {
        error = "SSL 12 analog input level requires channel 1–4 and a level between -85 and +12 dB";
        return false;
    }
    return SetMixerStripInternal(channel, nullptr, db, error);
}

bool Ssl12Control::SetAnalogInputSend(std::uint8_t channel, const std::string& bus, double db, std::string& error) {
    if (channel < 1 || channel > 4) { error = "SSL 12 input send requires channel 1–4"; return false; }
    return SetMixerStripSend(channel, bus, db, error);
}

bool Ssl12Control::SetDirectRoute(std::uint8_t strip, bool enabled, std::string& error) {
    if (strip < 5 || strip > 8) {
        error = "SSL 12 direct routing is defined for Playback strips 5–8";
        return false;
    }
    if (strip == 5) {
        auto state = Snapshot().mixerStrips[strip - 1];
        state.faderDb = enabled ? std::optional<double>{0.0} : std::nullopt;
        return SetMixerStrip(strip, state, error);
    }
    constexpr const char* destinations[]{"line34", "headphoneA", "headphoneB"};
    return SetMixerStripSend(strip, destinations[strip - 6], enabled ? 0.0 : -85.0, error);
}

bool Ssl12Control::SetMixerStripSend(std::uint8_t strip, const std::string& bus, double db, std::string& error) {
    constexpr const char* buses[]{"line34", "headphoneA", "headphoneB"};
    const auto found = std::find(std::begin(buses), std::end(buses), bus);
    if (strip < 1 || strip > 8 || found == std::end(buses) || !std::isfinite(db) || db < -85.0 || db > 12.0) {
        error = "SSL 12 mixer send requires strip 1–8, a known output bus and a level between -85 and +12 dB";
        return false;
    }
    const auto stripIndex = static_cast<std::size_t>(strip - 1);
    const auto busIndex = static_cast<std::size_t>(std::distance(std::begin(buses), found));
    constexpr ssl12::MixerSendBus sendBuses[]{ssl12::MixerSendBus::Line34,
        ssl12::MixerSendBus::HeadphoneA, ssl12::MixerSendBus::HeadphoneB};
    std::vector<ssl12::MatrixCell> cells;
    if (!ssl12::CompileSend(static_cast<ssl12::MixerSource>(stripIndex), sendBuses[busIndex], db <= -85.0
            ? std::optional<double>{} : std::optional<double>{db}, cells)) {
        error = "Invalid SSL 12 mixer send matrix";
        return false;
    }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    auto desiredSends = snapshot_.mixerStripSends;
    desiredSends[stripIndex][busIndex] = db <= -85.0 ? std::optional<double>{} : std::optional<double>{db};
    if (!saveMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips, desiredSends, desiredHeadphoneFollowMix_,
            desiredBusMasterLevels_, desiredUserButtonAssignments_, desiredAltSpeakerEnabled_, mixerPreferencesError_, error)) return false;
    if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    queuedMixerStripSend_ = MixerStripSendRequest{stripIndex, busIndex, db,
        cells[0].instance, cells[1].instance, cells[0].linearGain};
    snapshot_.mixerStripSends = desiredSends;
    snapshot_.pendingMixerStripSendStrip = strip;
    snapshot_.pendingMixerStripSendBus = bus;
    snapshot_.pendingMixerStripSendDb = db;
    if (strip <= 4) {
        snapshot_.pendingAnalogInputSendChannel = strip;
        snapshot_.pendingAnalogInputSendBus = bus;
        snapshot_.pendingAnalogInputSendDb = db;
    }
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetLoopbackSource(std::uint16_t source, std::string& error) {
    if (source > 8) { error = "SSL 12 loopback source must be between 0 and 8"; return false; }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    queuedLoopbackSource_ = source;
    snapshot_.pendingLoopbackSource = source;
    error.clear();
    return true;
}

bool Ssl12Control::SetUserButtonAssignment(std::uint8_t button, std::uint16_t function, std::string& error) {
    if (button > 2 || function > 5) {
        error = "SSL 12 user button index must be 0–2 and function must be one of the six verified assignments";
        return false;
    }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingMixerStripChannel || snapshot_.pendingMixerStripSendDb || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction || snapshot_.pendingHeadphoneBusMode) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    auto desired = desiredUserButtonAssignments_;
    desired[button] = function;
    if (!saveMixerPreferences(mixerPreferencesPath_, snapshot_.mixerStrips, snapshot_.mixerStripSends,
            desiredHeadphoneFollowMix_, desiredBusMasterLevels_, desired, desiredAltSpeakerEnabled_,
            mixerPreferencesError_, error)) return false;
    desiredUserButtonAssignments_ = desired;
    if (!mixerPreferencesPath_.empty()) mixerPreferencesLoaded_ = true;
    queuedUserButton_ = UserButtonRequest{button, function};
    snapshot_.pendingUserButton = static_cast<std::uint8_t>(button + 1);
    snapshot_.pendingUserButtonFunction = function;
    error.clear();
    return true;
}

void Ssl12Control::Stop() noexcept {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        stopping_ = true;
    }
    workerWake_.notify_one();
    if (worker_.joinable()) worker_.join();
}

void Ssl12Control::Run() {
    using namespace std::chrono;
    ssl12::FrameDecoder decoder;
    std::vector<std::uint8_t> encoded;
    std::array<std::uint8_t, 256> input{};
    auto nextGet = steady_clock::now();
    while (true) {
        {
            std::unique_lock<std::mutex> lock(mutex_);
            workerWake_.wait(lock, [this] { return stopping_ || enabled_; });
            if (stopping_) break;
        }

        std::string serial, error;
        if (!transport_->Open(serial, error)) {
            {
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.available = false;
                snapshot_.serial.clear();
                snapshot_.ioMode.reset();
                snapshot_.pendingIoMode.reset();
                snapshot_.pendingPreampValue.reset();
                snapshot_.pendingPreampControl.clear();
                snapshot_.pendingPreampChannel = 0;
                snapshot_.pendingMonitorControl.clear();
                snapshot_.pendingMonitorValue.reset();
                snapshot_.pendingBusMaster.clear();
                snapshot_.pendingBusMasterDb.reset();
                snapshot_.pendingAnalogInputLevelDb.reset();
                snapshot_.pendingAnalogInputLevelChannel = 0;
                snapshot_.pendingAnalogInputSendDb.reset();
                snapshot_.pendingAnalogInputSendChannel = 0;
                snapshot_.pendingAnalogInputSendBus.clear();
                snapshot_.pendingLoopbackSource.reset();
                snapshot_.pendingUserButton.reset();
                snapshot_.pendingUserButtonFunction.reset();
                snapshot_.pendingHeadphoneBusMode.reset();
                snapshot_.preamps = {};
                snapshot_.actualSampleRateHz.reset();
                snapshot_.analogInputPeakDbfs = {};
                snapshot_.outputPeakDbfs = {};
                snapshot_.monitoring = {};
                queuedPreamp_.reset();
                queuedMonitor_.reset();
                queuedBusMaster_.reset();
                queuedLoopbackSource_.reset();
                queuedUserButton_.reset();
                queuedHeadphoneBusMode_.reset();
                queuedIoMode_.reset();
                snapshot_.error = error;
            }
            std::unique_lock<std::mutex> lock(mutex_);
            workerWake_.wait_for(lock, seconds(2), [this] { return stopping_ || !enabled_; });
            if (stopping_) return;
            continue;
        }

        decoder = ssl12::FrameDecoder{};
        if (!initializeControlSession(*transport_, decoder, input, error)) {
            transport_->Close();
            {
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.available = false;
                snapshot_.serial = serial;
                snapshot_.ioMode.reset();
                snapshot_.pendingIoMode.reset();
                snapshot_.pendingPreampValue.reset();
                snapshot_.pendingPreampControl.clear();
                snapshot_.pendingPreampChannel = 0;
                snapshot_.pendingMonitorControl.clear();
                snapshot_.pendingMonitorValue.reset();
                snapshot_.pendingBusMaster.clear();
                snapshot_.pendingBusMasterDb.reset();
                snapshot_.pendingAnalogInputLevelDb.reset();
                snapshot_.pendingAnalogInputLevelChannel = 0;
                snapshot_.pendingAnalogInputSendDb.reset();
                snapshot_.pendingAnalogInputSendChannel = 0;
                snapshot_.pendingAnalogInputSendBus.clear();
                snapshot_.pendingLoopbackSource.reset();
                snapshot_.pendingUserButton.reset();
                snapshot_.pendingUserButtonFunction.reset();
                snapshot_.pendingHeadphoneBusMode.reset();
                snapshot_.preamps = {};
                snapshot_.actualSampleRateHz.reset();
                snapshot_.analogInputPeakDbfs = {};
                snapshot_.outputPeakDbfs = {};
                snapshot_.monitoring = {};
                queuedIoMode_.reset();
                queuedPreamp_.reset();
                queuedMonitor_.reset();
                queuedBusMaster_.reset();
                queuedLoopbackSource_.reset();
                queuedUserButton_.reset();
                queuedHeadphoneBusMode_.reset();
                snapshot_.error = error;
            }
            std::unique_lock<std::mutex> lock(mutex_);
            workerWake_.wait_for(lock, seconds(2), [this] { return stopping_ || !enabled_; });
            if (stopping_) return;
            continue;
        }
        if (mixerPreferencesLoaded_.load()) {
            std::array<ssl12::MixerStripState, 8> strips;
            std::array<std::array<std::optional<double>, 3>, 8> sends;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                strips = snapshot_.mixerStrips;
                sends = snapshot_.mixerStripSends;
            }
            std::vector<ssl12::MatrixCell> cells;
            bool restored = ssl12::CompileMainMixer(strips, cells) && cells.size() == 16;
            for (const auto& cell : cells) {
                if (!ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) { restored = false; break; }
            }
            constexpr ssl12::MixerSendBus buses[]{ssl12::MixerSendBus::Line34,
                ssl12::MixerSendBus::HeadphoneA, ssl12::MixerSendBus::HeadphoneB};
            for (std::size_t strip = 0; restored && strip < strips.size(); ++strip) {
                for (std::size_t bus = 0; bus < std::size(buses); ++bus) {
                    std::vector<ssl12::MatrixCell> sendCells;
                    if (!ssl12::CompileSend(static_cast<ssl12::MixerSource>(strip), buses[bus], sends[strip][bus], sendCells)) {
                        error = "Unable to compile saved SSL 12 mixer send";
                        restored = false;
                        break;
                    }
                    for (const auto& cell : sendCells) {
                        if (!ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, encoded) ||
                            !transport_->Write(encoded.data(), encoded.size(), error)) { restored = false; break; }
                    }
                    if (!restored) break;
                }
            }
            if (!restored) {
                transport_->Close();
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.available = false;
                    snapshot_.error = error.empty() ? "Unable to restore SSL 12 mixer preferences" : error;
                }
                std::unique_lock<std::mutex> lock(mutex_);
                workerWake_.wait_for(lock, seconds(2), [this] { return stopping_ || !enabled_; });
                if (stopping_) return;
                continue;
            }
            std::lock_guard<std::mutex> lock(mutex_);
            for (std::size_t i = 0; i < cells.size(); ++i) snapshot_.mixerMatrixLastSent[i] = cells[i].linearGain;
            snapshot_.mixerStripSendsLastSentDb = sends;
            for (std::size_t i = 0; i < snapshot_.analogInputSendsLastSentDb.size(); ++i)
                snapshot_.analogInputSendsLastSentDb[i] = sends[i];
            for (std::size_t i = 0; i < snapshot_.analogInputLevelLastSentDb.size(); ++i)
                snapshot_.analogInputLevelLastSentDb[i] = strips[i].faderDb.value_or(-85.0);
            queuedMixerMatrix_.reset();
            queuedMixerStripSend_.reset();
            snapshot_.pendingMixerStripChannel = 0;
            snapshot_.pendingMixerStripSendStrip = 0;
            snapshot_.pendingMixerStripSendBus.clear();
            snapshot_.pendingMixerStripSendDb.reset();
        }
        {
            std::array<std::optional<bool>, 2> followMix;
            std::array<std::optional<double>, 4> busMasters;
            std::array<std::optional<std::uint16_t>, 3> userButtons;
            std::optional<bool> altSpeakerEnabled;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                followMix = desiredHeadphoneFollowMix_;
                busMasters = desiredBusMasterLevels_;
                userButtons = desiredUserButtonAssignments_;
                altSpeakerEnabled = desiredAltSpeakerEnabled_;
            }
            bool restored = true;
            for (std::size_t i = 0; i < followMix.size(); ++i) {
                const auto value = followMix[i].value_or(false);
                if (!followMix[i].has_value() && i != 0) continue;
                if (!ssl12::EncodeModeSet(7, i == 0 ? 4 : 6, value, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) { restored = false; break; }
            }
            constexpr std::uint8_t masterInstances[]{0, 2, 4, 6};
            for (std::size_t i = 0; restored && i < busMasters.size(); ++i) {
                if (!busMasters[i]) continue;
                const auto db = *busMasters[i];
                const auto linear = db <= -85.0 ? 0u : static_cast<std::uint32_t>(
                    std::llround(33554432.0 * std::pow(10.0, db / 20.0)));
                if (!ssl12::EncodeContinuousSet(9, masterInstances[i], linear, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) restored = false;
            }
            for (std::size_t i = 0; restored && i < userButtons.size(); ++i) {
                if (userButtons[i] && (!ssl12::EncodeEnumSet(12, static_cast<std::uint16_t>(i), *userButtons[i], encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error))) restored = false;
            }
            if (restored && altSpeakerEnabled) {
                constexpr std::pair<std::uint16_t, std::uint8_t> controls[]{{5, 2}, {0x20, 2}, {0x20, 3}};
                for (const auto& [control, instance] : controls) {
                    if (!ssl12::EncodeModeSet(control, instance, *altSpeakerEnabled, encoded) ||
                        !transport_->Write(encoded.data(), encoded.size(), error)) { restored = false; break; }
                }
            }
            if (!restored) {
                transport_->Close();
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.available = false;
                    snapshot_.error = error.empty() ? "Unable to restore saved SSL 12 preferences" : error;
                }
                std::unique_lock<std::mutex> lock(mutex_);
                workerWake_.wait_for(lock, seconds(2), [this] { return stopping_ || !enabled_; });
                if (stopping_) return;
                continue;
            }
            std::lock_guard<std::mutex> lock(mutex_);
            for (std::size_t i = 0; i < followMix.size(); ++i)
                if (followMix[i].has_value() || i == 0) snapshot_.headphoneBusModes[i].followMixLastSent = followMix[i].value_or(false);
            snapshot_.busMasterLastSentDb = busMasters;
            snapshot_.userButtonAssignmentsLastSent = userButtons;
        }
        {
            std::lock_guard<std::mutex> lock(mutex_);
            if (statusHistorySerial_ != serial) {
                statusHistorySerial_ = serial;
                snapshot_.actualSampleRateHz.reset();
                snapshot_.statusObservationCount = 0;
                snapshot_.statusFieldChangeCounts = {};
                snapshot_.recentStatusObservations.clear();
            }
            snapshot_.available = true;
            snapshot_.serial = serial;
            snapshot_.error = mixerPreferencesError_;
        }
        nextGet = steady_clock::now();
        auto nextKeepAlive = steady_clock::now() + milliseconds(150);
        std::uint8_t keepAliveSequence = 0;
        bool connected = true;
        while (connected) {
            bool stopping = false;
            std::optional<bool> pending;
            std::optional<PreampRequest> pendingPreamp;
            std::optional<MonitorRequest> pendingMonitor;
            std::optional<HeadphoneBusModeRequest> pendingHeadphoneBusMode;
            std::optional<MixerMatrixRequest> pendingMixerMatrix;
            std::optional<BusMasterRequest> pendingBusMaster;
            std::optional<MixerStripSendRequest> pendingMixerStripSend;
            std::optional<std::uint16_t> pendingLoopbackSource;
            std::optional<UserButtonRequest> pendingUserButton;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                stopping = stopping_ || !enabled_;
                pending = queuedIoMode_;
                queuedIoMode_.reset();
                pendingPreamp = queuedPreamp_;
                queuedPreamp_.reset();
                pendingMonitor = queuedMonitor_;
                queuedMonitor_.reset();
                pendingHeadphoneBusMode = queuedHeadphoneBusMode_;
                queuedHeadphoneBusMode_.reset();
                pendingMixerMatrix = queuedMixerMatrix_;
                queuedMixerMatrix_.reset();
                pendingBusMaster = queuedBusMaster_;
                queuedBusMaster_.reset();
                pendingMixerStripSend = queuedMixerStripSend_;
                queuedMixerStripSend_.reset();
                pendingLoopbackSource = queuedLoopbackSource_;
                queuedLoopbackSource_.reset();
                pendingUserButton = queuedUserButton_;
                queuedUserButton_.reset();
            }
            if (stopping) {
                if (pendingMixerMatrix || pendingMixerStripSend || pendingHeadphoneBusMode) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    if (pendingMixerMatrix) queuedMixerMatrix_ = pendingMixerMatrix;
                    if (pendingMixerStripSend) queuedMixerStripSend_ = pendingMixerStripSend;
                    if (pendingHeadphoneBusMode) queuedHeadphoneBusMode_ = pendingHeadphoneBusMode;
                }
                connected = false;
                break;
            }

            if (pending) {
                if (!ssl12::EncodeIoModeSet(*pending, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingIoMode.reset();
                    connected = false;
                    continue;
                }
                nextGet = steady_clock::now() + seconds(3);
            } else if (pendingPreamp) {
                if (!ssl12::EncodeBoolSet(pendingPreamp->control, pendingPreamp->channel,
                        pendingPreamp->value, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingPreampValue.reset();
                    snapshot_.pendingPreampControl.clear();
                    snapshot_.pendingPreampChannel = 0;
                    connected = false;
                    continue;
                }
                nextGet = steady_clock::now() + seconds(3);
            } else if (pendingMonitor) {
                bool written = true;
                if (pendingMonitor->name == "altSpeakerEnabled") {
                    constexpr std::pair<std::uint16_t, std::uint8_t> altSpeakerControls[]{{5, 2}, {0x20, 2}, {0x20, 3}};
                    for (const auto& [control, instance] : altSpeakerControls) {
                        if (!ssl12::EncodeModeSet(control, instance, pendingMonitor->value, encoded) ||
                            !transport_->Write(encoded.data(), encoded.size(), error)) {
                            written = false;
                            break;
                        }
                    }
                } else {
                    written = ssl12::EncodeBoolSet(pendingMonitor->control, pendingMonitor->instance, pendingMonitor->value, encoded) &&
                        transport_->Write(encoded.data(), encoded.size(), error);
                }
                if (!written) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingMonitorControl.clear();
                    snapshot_.pendingMonitorValue.reset();
                    connected = false;
                    continue;
                }
                nextGet = steady_clock::now() + seconds(3);
            } else if (pendingHeadphoneBusMode) {
                if (!ssl12::EncodeModeSet(pendingHeadphoneBusMode->control,
                        pendingHeadphoneBusMode->bus == 0 ? 4 : 6, pendingHeadphoneBusMode->value, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingHeadphoneBusMode.reset();
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                auto& state = snapshot_.headphoneBusModes[pendingHeadphoneBusMode->bus];
                if (pendingHeadphoneBusMode->mode == "mono") state.monoLastSent = pendingHeadphoneBusMode->value;
                else if (pendingHeadphoneBusMode->mode == "cut") state.cutLastSent = pendingHeadphoneBusMode->value;
                else state.followMixLastSent = pendingHeadphoneBusMode->value;
                snapshot_.pendingHeadphoneBusMode.reset();
                snapshot_.error.clear();
            } else if (pendingMixerMatrix) {
                bool written = true;
                for (const auto& cell : pendingMixerMatrix->cells) {
                    if (!ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, encoded) ||
                        !transport_->Write(encoded.data(), encoded.size(), error)) {
                        written = false;
                        break;
                    }
                }
                std::lock_guard<std::mutex> lock(mutex_);
                if (!written) {
                    queuedMixerMatrix_ = pendingMixerMatrix;
                    snapshot_.error = error;
                    connected = false;
                    continue;
                }
                for (std::size_t i = 0; i < pendingMixerMatrix->cells.size(); ++i)
                    snapshot_.mixerMatrixLastSent[i] = pendingMixerMatrix->cells[i].linearGain;
                if (pendingMixerMatrix->legacyInputLevel)
                    snapshot_.analogInputLevelLastSentDb[pendingMixerMatrix->strip - 1] = pendingMixerMatrix->legacyInputLevel;
                snapshot_.pendingMixerStripChannel = 0;
                snapshot_.error.clear();
            } else if (pendingBusMaster) {
                if (!ssl12::EncodeContinuousSet(9, pendingBusMaster->instance, pendingBusMaster->linear, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingBusMaster.clear();
                    snapshot_.pendingBusMasterDb.reset();
                    connected = false;
                    continue;
                }
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.busMasterLastSentDb[pendingBusMaster->slot] = pendingBusMaster->db;
                    snapshot_.pendingBusMaster.clear();
                    snapshot_.pendingBusMasterDb.reset();
                }
            } else if (pendingMixerStripSend) {
                bool written = ssl12::EncodeContinuousSet(1, pendingMixerStripSend->leftInstance, pendingMixerStripSend->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error) &&
                    ssl12::EncodeContinuousSet(1, pendingMixerStripSend->rightInstance, pendingMixerStripSend->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error);
                if (!written) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    queuedMixerStripSend_ = pendingMixerStripSend;
                    snapshot_.error = error;
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.mixerStripSendsLastSentDb[pendingMixerStripSend->strip][pendingMixerStripSend->bus] = pendingMixerStripSend->db;
                if (pendingMixerStripSend->strip < snapshot_.analogInputSendsLastSentDb.size())
                    snapshot_.analogInputSendsLastSentDb[pendingMixerStripSend->strip][pendingMixerStripSend->bus] = pendingMixerStripSend->db;
                snapshot_.pendingMixerStripSendStrip = 0;
                snapshot_.pendingMixerStripSendBus.clear();
                snapshot_.pendingMixerStripSendDb.reset();
                snapshot_.pendingAnalogInputSendDb.reset();
                snapshot_.pendingAnalogInputSendChannel = 0;
                snapshot_.pendingAnalogInputSendBus.clear();
            } else if (pendingLoopbackSource) {
                if (!ssl12::EncodeEnumSet(11, 0, *pendingLoopbackSource, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingLoopbackSource.reset();
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.loopbackSourceLastSent = pendingLoopbackSource;
                snapshot_.pendingLoopbackSource.reset();
            } else if (pendingUserButton) {
                if (!ssl12::EncodeEnumSet(12, pendingUserButton->button, pendingUserButton->function, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingUserButton.reset();
                    snapshot_.pendingUserButtonFunction.reset();
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.userButtonAssignmentsLastSent[pendingUserButton->button] = pendingUserButton->function;
                snapshot_.pendingUserButton.reset();
                snapshot_.pendingUserButtonFunction.reset();
            } else if (steady_clock::now() >= nextGet) {
                if (!sendReadbackRequests(*transport_, encoded, error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    connected = false;
                    continue;
                }
                nextGet = steady_clock::now() + seconds(3);
            }

            std::size_t received = 0;
            if (!transport_->Read(input.data(), input.size(), received, error)) {
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.error = error;
                connected = false;
                continue;
            }
            std::vector<ssl12::Frame> frames;
            if (received && !decoder.FeedStream(input.data(), received, frames)) {
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.error = "Invalid SSL Control I/F byte stream";
                connected = false;
                continue;
            }
            for (const auto& frame : frames) {
                const auto& payload = frame.payload;
                if (frame.opcode == 0x6c && payload.size() >= 8 && payload[0] == 0x09 &&
                    payload[1] == 0 && payload[2] == 1 && payload[3] == 0 &&
                    payload[4] == 0 && payload[5] == 0) {
                    const auto count = static_cast<std::size_t>(payload[6]) |
                        (static_cast<std::size_t>(payload[7]) << 8);
                    if (payload.size() == 8 + count * 2) {
                        std::lock_guard<std::mutex> lock(mutex_);
                        snapshot_.analogInputPeakDbfs = {};
                        snapshot_.outputPeakDbfs = {};
                        const auto readPeakDbfs = [&payload](std::size_t index) {
                            const auto offset = 8 + index * 2;
                            const auto raw = static_cast<std::uint16_t>(payload[offset]) |
                                (static_cast<std::uint16_t>(payload[offset + 1]) << 8);
                            const auto peak = raw < 32767u ? raw : 32767u;
                            return peak == 0 ? -120.0 : 20.0 * std::log10(static_cast<double>(peak) / 32767.0);
                        };
                        for (std::size_t channel = 0; channel < snapshot_.analogInputPeakDbfs.size() && channel < count; ++channel)
                            snapshot_.analogInputPeakDbfs[channel] = readPeakDbfs(channel);
                        constexpr std::size_t outputIndices[]{14, 15, 16, 17, 18, 19, 20, 21};
                        for (std::size_t channel = 0; channel < snapshot_.outputPeakDbfs.size(); ++channel)
                            if (outputIndices[channel] < count)
                                snapshot_.outputPeakDbfs[channel] = readPeakDbfs(outputIndices[channel]);
                    }
                    continue;
                }
                if (frame.opcode == 0x6c && payload.size() == 24 && payload[0] == 0x11 &&
                    payload[1] == 0 && payload[2] == 0x0c && payload[3] == 0 &&
                    payload[4] == 0 && payload[5] == 0) {
                    const auto readWord = [&payload](std::size_t offset) {
                        return static_cast<std::uint32_t>(payload[offset]) |
                            (static_cast<std::uint32_t>(payload[offset + 1]) << 8) |
                            (static_cast<std::uint32_t>(payload[offset + 2]) << 16) |
                            (static_cast<std::uint32_t>(payload[offset + 3]) << 24);
                    };
                    Ssl12StatusObservation observation;
                    observation.sampleRateWord = readWord(6);
                    for (std::size_t i = 0; i < observation.unknownWords.size(); ++i)
                        observation.unknownWords[i] = readWord(10 + i * 4);
                    observation.unknownTrailingWord = static_cast<std::uint16_t>(payload[22]) |
                        (static_cast<std::uint16_t>(payload[23]) << 8);
                    observation.observedAtUnixMs = duration_cast<milliseconds>(system_clock::now().time_since_epoch()).count();
                    std::lock_guard<std::mutex> lock(mutex_);
                    if (!snapshot_.recentStatusObservations.empty()) {
                        const auto& previous = snapshot_.recentStatusObservations.back();
                        if (previous.sampleRateWord != observation.sampleRateWord && snapshot_.statusFieldChangeCounts[0] < UINT64_MAX)
                            ++snapshot_.statusFieldChangeCounts[0];
                        for (std::size_t i = 0; i < observation.unknownWords.size(); ++i)
                            if (previous.unknownWords[i] != observation.unknownWords[i] && snapshot_.statusFieldChangeCounts[i + 1] < UINT64_MAX)
                                ++snapshot_.statusFieldChangeCounts[i + 1];
                        if (previous.unknownTrailingWord != observation.unknownTrailingWord && snapshot_.statusFieldChangeCounts[4] < UINT64_MAX)
                            ++snapshot_.statusFieldChangeCounts[4];
                    }
                    if (snapshot_.statusObservationCount < UINT64_MAX) ++snapshot_.statusObservationCount;
                    if (snapshot_.recentStatusObservations.size() == 32)
                        snapshot_.recentStatusObservations.erase(snapshot_.recentStatusObservations.begin());
                    snapshot_.recentStatusObservations.push_back(observation);
                    if (observation.sampleRateWord >= 8000 && observation.sampleRateWord <= 768000)
                        snapshot_.actualSampleRateHz = observation.sampleRateWord;
                    else
                        snapshot_.actualSampleRateHz.reset();
                    continue;
                }
                bool enabled = false;
                if (ssl12::DecodeIoModeState(frame, enabled)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.ioMode = enabled;
                    if (snapshot_.pendingIoMode) {
                        if (*snapshot_.pendingIoMode == enabled) {
                            snapshot_.pendingIoMode.reset();
                            snapshot_.error.clear();
                        } else if (steady_clock::now() - pendingSince_ > seconds(5)) {
                            snapshot_.pendingIoMode.reset();
                            snapshot_.error = "SSL 12 did not acknowledge the requested I/O Mode";
                        }
                    } else snapshot_.error.clear();
                    continue;
                }
                std::uint16_t control = 0;
                std::uint8_t instance = 0;
                if (readbackMatchesBooleanControl(frame, control, instance, enabled)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    const auto channel = static_cast<std::uint8_t>(instance + 1);
                    if (control <= 3 || control == 15) {
                        auto& state = snapshot_.preamps[channel - 1];
                        switch (control) {
                        case 1: state.phantom = enabled; break;
                        case 2: state.highPass = enabled; break;
                        case 3: state.lineInstrument = enabled; break;
                        case 15: state.polarity = enabled; break;
                        }
                        const auto controlName = control == 1 ? "phantom" : control == 2 ? "highPass" :
                            control == 3 ? "lineInstrument" : "polarity";
                        if (snapshot_.pendingPreampValue && snapshot_.pendingPreampChannel == channel &&
                            snapshot_.pendingPreampControl == controlName) {
                            if (*snapshot_.pendingPreampValue == enabled) {
                                snapshot_.pendingPreampValue.reset();
                                snapshot_.pendingPreampControl.clear();
                                snapshot_.pendingPreampChannel = 0;
                                snapshot_.error.clear();
                            } else if (steady_clock::now() - pendingSince_ > seconds(5)) {
                                snapshot_.pendingPreampValue.reset();
                                snapshot_.pendingPreampControl.clear();
                                snapshot_.pendingPreampChannel = 0;
                                snapshot_.error = "SSL 12 did not acknowledge the requested preamp setting";
                            }
                        } else snapshot_.error.clear();
                    } else if (control == 5 && instance == 2) {
                        snapshot_.monitoring.altSpeakerEnabled = enabled;
                        if (snapshot_.pendingMonitorControl == "altSpeakerEnabled" && snapshot_.pendingMonitorValue) {
                            if (*snapshot_.pendingMonitorValue == enabled) {
                                snapshot_.pendingMonitorControl.clear();
                                snapshot_.pendingMonitorValue.reset();
                                snapshot_.error.clear();
                            } else if (steady_clock::now() - pendingSince_ > seconds(5)) {
                                snapshot_.pendingMonitorControl.clear();
                                snapshot_.pendingMonitorValue.reset();
                                snapshot_.error = "SSL 12 did not acknowledge the requested ALT speaker setting";
                            }
                        } else snapshot_.error.clear();
                    } else {
                        switch (control) {
                        case 4: snapshot_.monitoring.phaseInvertLeft = enabled; break;
                        case 5: snapshot_.monitoring.mono = enabled; break;
                        case 6: snapshot_.monitoring.dim = enabled; break;
                        case 7: snapshot_.monitoring.cut = enabled; break;
                        case 8: snapshot_.monitoring.alt = enabled; break;
                        }
                        const auto controlName = control == 4 ? "phaseInvertLeft" : control == 5 ? "mono" :
                            control == 6 ? "dim" : control == 7 ? "cut" : "alt";
                        if (snapshot_.pendingMonitorControl == controlName && snapshot_.pendingMonitorValue) {
                            if (*snapshot_.pendingMonitorValue == enabled) {
                                snapshot_.pendingMonitorControl.clear();
                                snapshot_.pendingMonitorValue.reset();
                                snapshot_.error.clear();
                            } else if (steady_clock::now() - pendingSince_ > seconds(5)) {
                                snapshot_.pendingMonitorControl.clear();
                                snapshot_.pendingMonitorValue.reset();
                                snapshot_.error = "SSL 12 did not acknowledge the requested monitor setting";
                            }
                        } else snapshot_.error.clear();
                    }
                }
            }
            if (steady_clock::now() >= nextKeepAlive) {
                if (!ssl12::EncodeKeepAlive(keepAliveSequence, encoded) ||
                    !transport_->Write(encoded.data(), encoded.size(), error)) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    connected = false;
                    continue;
                }
                keepAliveSequence = static_cast<std::uint8_t>((keepAliveSequence + 1) & 0x03);
                nextKeepAlive = steady_clock::now() + milliseconds(150);
            }
        }
        transport_->Close();
        std::lock_guard<std::mutex> lock(mutex_);
        snapshot_.available = false;
        snapshot_.enabled = enabled_;
        snapshot_.ioMode.reset();
        snapshot_.pendingIoMode.reset();
        snapshot_.pendingPreampValue.reset();
        snapshot_.pendingPreampControl.clear();
        snapshot_.pendingPreampChannel = 0;
        snapshot_.pendingMonitorControl.clear();
        snapshot_.pendingMonitorValue.reset();
        snapshot_.pendingBusMaster.clear();
        snapshot_.pendingBusMasterDb.reset();
        snapshot_.pendingAnalogInputLevelDb.reset();
        snapshot_.pendingAnalogInputLevelChannel = 0;
        snapshot_.pendingAnalogInputSendDb.reset();
        snapshot_.pendingAnalogInputSendChannel = 0;
        snapshot_.pendingAnalogInputSendBus.clear();
        snapshot_.pendingLoopbackSource.reset();
        snapshot_.pendingUserButton.reset();
        snapshot_.pendingUserButtonFunction.reset();
        snapshot_.pendingHeadphoneBusMode.reset();
        snapshot_.preamps = {};
        snapshot_.actualSampleRateHz.reset();
        snapshot_.analogInputPeakDbfs = {};
        snapshot_.outputPeakDbfs = {};
        snapshot_.monitoring = {};
        queuedIoMode_.reset();
        queuedPreamp_.reset();
        queuedMonitor_.reset();
        queuedBusMaster_.reset();
        queuedLoopbackSource_.reset();
        queuedUserButton_.reset();
        queuedHeadphoneBusMode_.reset();
        if (!enabled_) snapshot_.error.clear();
    }
    transport_->Close();
}
