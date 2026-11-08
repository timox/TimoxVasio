#include "ssl12_control.h"

#include "ssl12_protocol.h"
#include "ssl12_transport.h"

#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <iterator>
#include <stdexcept>
#include <thread>
#include <utility>
#include <vector>

namespace {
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

Ssl12Control::Ssl12Control() : Ssl12Control(std::make_unique<D2xxSsl12Transport>()) {}

Ssl12Control::Ssl12Control(std::unique_ptr<Ssl12Transport> transport)
    : transport_(std::move(transport)) {
    if (!transport_) throw std::invalid_argument("SSL 12 transport is required");
    worker_ = std::thread([this] { Run(); });
}

Ssl12Control::~Ssl12Control() { Stop(); }

Ssl12Snapshot Ssl12Control::Snapshot() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return snapshot_;
}

bool Ssl12Control::SetIoMode(bool enabled, std::string& error) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) { error = "An SSL 12 control change is already in progress"; return false; }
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
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) { error = "An SSL 12 control change is already in progress"; return false; }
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
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
        error = "An SSL 12 control change is already in progress"; return false;
    }
    queuedMonitor_ = MonitorRequest{registerId, instance, value, control};
    snapshot_.pendingMonitorControl = control;
    snapshot_.pendingMonitorValue = value;
    pendingSince_ = std::chrono::steady_clock::now();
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
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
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
    const auto index = static_cast<std::size_t>(channel - 1);
    const auto linear = db <= -85.0 ? 0u : static_cast<std::uint32_t>(std::llround(33554432.0 * std::pow(10.0, db / 20.0)));
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    queuedAnalogInputLevel_ = AnalogInputLevelRequest{index, db, linear};
    snapshot_.pendingAnalogInputLevelChannel = channel;
    snapshot_.pendingAnalogInputLevelDb = db;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetAnalogInputSend(std::uint8_t channel, const std::string& bus, double db, std::string& error) {
    constexpr const char* buses[]{"monitor", "line34", "headphoneA", "headphoneB"};
    const auto found = std::find(std::begin(buses), std::end(buses), bus);
    if (channel < 1 || channel > 4 || found == std::end(buses) || !std::isfinite(db) || db < -85.0 || db > 12.0) {
        error = "SSL 12 input send requires channel 1–4, a known output bus and a level between -85 and +12 dB";
        return false;
    }
    const auto channelIndex = static_cast<std::size_t>(channel - 1);
    const auto busIndex = static_cast<std::size_t>(std::distance(std::begin(buses), found));
    const auto cellDb = db <= -85.0 ? -85.0 : db - 3.0;
    const auto linear = db <= -85.0 ? 0u : static_cast<std::uint32_t>(std::llround(33554432.0 * std::pow(10.0, cellDb / 20.0)));
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
    queuedAnalogInputSend_ = AnalogInputSendRequest{channelIndex, busIndex, db, linear};
    snapshot_.pendingAnalogInputSendChannel = channel;
    snapshot_.pendingAnalogInputSendBus = bus;
    snapshot_.pendingAnalogInputSendDb = db;
    pendingSince_ = std::chrono::steady_clock::now();
    error.clear();
    return true;
}

bool Ssl12Control::SetLoopbackSource(std::uint16_t source, std::string& error) {
    if (source > 2) { error = "Only None, Playback 1–2 and Playback 3–4 are verified loopback sources"; return false; }
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) { error = "SSL control module is stopping"; return false; }
    if (!snapshot_.available) { error = snapshot_.error.empty() ? "SSL Control I/F is unavailable" : snapshot_.error; return false; }
    if (snapshot_.ioMode == true) { error = "SSL 12 mixer levels are unavailable while I/O Mode bypasses the mixer"; return false; }
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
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
    if (snapshot_.pendingIoMode || snapshot_.pendingPreampValue || snapshot_.pendingMonitorValue || snapshot_.pendingBusMasterDb || snapshot_.pendingAnalogInputLevelDb || snapshot_.pendingAnalogInputSendDb || snapshot_.pendingLoopbackSource || snapshot_.pendingUserButtonFunction) {
        error = "An SSL 12 control change is already in progress";
        return false;
    }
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
            std::lock_guard<std::mutex> lock(mutex_);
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
                snapshot_.preamps = {};
                snapshot_.actualSampleRateHz.reset();
                snapshot_.analogInputPeakDbfs = {};
                snapshot_.outputPeakDbfs = {};
                snapshot_.monitoring = {};
                queuedPreamp_.reset();
                queuedMonitor_.reset();
                queuedBusMaster_.reset();
                queuedAnalogInputLevel_.reset();
                queuedAnalogInputSend_.reset();
                queuedLoopbackSource_.reset();
                queuedUserButton_.reset();
                queuedIoMode_.reset();
                snapshot_.error = error;
            }
            for (int i = 0; i < 20; ++i) {
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    if (stopping_) return;
                }
                std::this_thread::sleep_for(milliseconds(100));
            }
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
                snapshot_.preamps = {};
                snapshot_.actualSampleRateHz.reset();
                snapshot_.analogInputPeakDbfs = {};
                snapshot_.outputPeakDbfs = {};
                snapshot_.monitoring = {};
                queuedIoMode_.reset();
                queuedPreamp_.reset();
                queuedMonitor_.reset();
                queuedBusMaster_.reset();
                queuedAnalogInputLevel_.reset();
                queuedAnalogInputSend_.reset();
                queuedLoopbackSource_.reset();
                queuedUserButton_.reset();
                snapshot_.error = error;
            }
            for (int i = 0; i < 20; ++i) {
                {
                    std::lock_guard<std::mutex> lock(mutex_);
                    if (stopping_) return;
                }
                std::this_thread::sleep_for(milliseconds(100));
            }
            continue;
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
            snapshot_.error.clear();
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
            std::optional<BusMasterRequest> pendingBusMaster;
            std::optional<AnalogInputLevelRequest> pendingAnalogInputLevel;
            std::optional<AnalogInputSendRequest> pendingAnalogInputSend;
            std::optional<std::uint16_t> pendingLoopbackSource;
            std::optional<UserButtonRequest> pendingUserButton;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                stopping = stopping_;
                pending = queuedIoMode_;
                queuedIoMode_.reset();
                pendingPreamp = queuedPreamp_;
                queuedPreamp_.reset();
                pendingMonitor = queuedMonitor_;
                queuedMonitor_.reset();
                pendingBusMaster = queuedBusMaster_;
                queuedBusMaster_.reset();
                pendingAnalogInputLevel = queuedAnalogInputLevel_;
                queuedAnalogInputLevel_.reset();
                pendingAnalogInputSend = queuedAnalogInputSend_;
                queuedAnalogInputSend_.reset();
                pendingLoopbackSource = queuedLoopbackSource_;
                queuedLoopbackSource_.reset();
                pendingUserButton = queuedUserButton_;
                queuedUserButton_.reset();
            }
            if (stopping) { connected = false; break; }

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
            } else if (pendingAnalogInputLevel) {
                const auto instance = static_cast<std::uint8_t>(pendingAnalogInputLevel->channel);
                bool written = ssl12::EncodeContinuousSet(1, static_cast<std::uint8_t>(8 + instance), pendingAnalogInputLevel->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error) &&
                    ssl12::EncodeContinuousSet(1, static_cast<std::uint8_t>(38 + instance), pendingAnalogInputLevel->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error);
                if (!written) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingAnalogInputLevelDb.reset();
                    snapshot_.pendingAnalogInputLevelChannel = 0;
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.analogInputLevelLastSentDb[pendingAnalogInputLevel->channel] = pendingAnalogInputLevel->db;
                snapshot_.pendingAnalogInputLevelDb.reset();
                snapshot_.pendingAnalogInputLevelChannel = 0;
            } else if (pendingAnalogInputSend) {
                const auto baseLayer = static_cast<std::uint8_t>(pendingAnalogInputSend->bus * 2);
                const auto sourceSlot = static_cast<std::uint8_t>(8 + pendingAnalogInputSend->channel);
                const auto leftInstance = static_cast<std::uint8_t>(30 * baseLayer + sourceSlot);
                const auto rightInstance = static_cast<std::uint8_t>(30 * (baseLayer + 1) + sourceSlot);
                bool written = ssl12::EncodeContinuousSet(1, leftInstance, pendingAnalogInputSend->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error) &&
                    ssl12::EncodeContinuousSet(1, rightInstance, pendingAnalogInputSend->linear, encoded) &&
                    transport_->Write(encoded.data(), encoded.size(), error);
                if (!written) {
                    std::lock_guard<std::mutex> lock(mutex_);
                    snapshot_.error = error;
                    snapshot_.pendingAnalogInputSendDb.reset();
                    snapshot_.pendingAnalogInputSendChannel = 0;
                    snapshot_.pendingAnalogInputSendBus.clear();
                    connected = false;
                    continue;
                }
                std::lock_guard<std::mutex> lock(mutex_);
                snapshot_.analogInputSendsLastSentDb[pendingAnalogInputSend->channel][pendingAnalogInputSend->bus] = pendingAnalogInputSend->db;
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
        snapshot_.preamps = {};
        snapshot_.actualSampleRateHz.reset();
        snapshot_.analogInputPeakDbfs = {};
        snapshot_.outputPeakDbfs = {};
        snapshot_.monitoring = {};
        queuedIoMode_.reset();
        queuedPreamp_.reset();
        queuedMonitor_.reset();
        queuedBusMaster_.reset();
        queuedAnalogInputLevel_.reset();
        queuedAnalogInputSend_.reset();
        queuedLoopbackSource_.reset();
        queuedUserButton_.reset();
    }
    transport_->Close();
}
