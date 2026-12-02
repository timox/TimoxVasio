#pragma once

#include <memory>
#include <chrono>
#include <array>
#include <atomic>
#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

#include "ssl12_protocol.h"

class Ssl12Transport;

struct Ssl12PreampSnapshot {
    std::optional<bool> phantom;
    std::optional<bool> highPass;
    std::optional<bool> lineInstrument;
    std::optional<bool> polarity;
};

struct Ssl12MonitoringSnapshot {
    std::optional<bool> phaseInvertLeft;
    std::optional<bool> mono;
    std::optional<bool> dim;
    std::optional<bool> cut;
    std::optional<bool> alt;
    std::optional<bool> altSpeakerEnabled;
};

struct Ssl12HeadphoneBusModes {
    std::optional<bool> monoLastSent;
    std::optional<bool> cutLastSent;
    std::optional<bool> followMixLastSent;
};

struct Ssl12HeadphoneBusModeRequest {
    std::string bus;
    std::string mode;
    bool value = false;
};

struct Ssl12StatusObservation {
    std::int64_t observedAtUnixMs = 0;
    std::uint32_t sampleRateWord = 0;
    std::array<std::uint32_t, 3> unknownWords{};
    std::uint16_t unknownTrailingWord = 0;
};

struct Ssl12Snapshot {
    bool enabled = false;
    bool available = false;
    std::string serial;
    std::optional<std::uint32_t> actualSampleRateHz;
    std::uint64_t statusObservationCount = 0;
    // Change counts: sample rate, unknown words 1–3, and unknown trailing word.
    std::array<std::uint64_t, 5> statusFieldChangeCounts{};
    std::vector<Ssl12StatusObservation> recentStatusObservations;
    std::array<std::optional<double>, 4> analogInputPeakDbfs;
    // Stereo pairs ordered Line 3-4, Headphones A, Headphones B, Monitor.
    std::array<std::optional<double>, 8> outputPeakDbfs;
    std::optional<bool> ioMode;
    std::optional<bool> pendingIoMode;
    std::array<Ssl12PreampSnapshot, 4> preamps;
    Ssl12MonitoringSnapshot monitoring;
    std::array<Ssl12HeadphoneBusModes, 2> headphoneBusModes;
    std::optional<Ssl12HeadphoneBusModeRequest> pendingHeadphoneBusMode;
    std::array<ssl12::MixerStripState, 8> mixerStrips;
    std::array<std::optional<std::uint32_t>, 16> mixerMatrixLastSent;
    std::uint8_t pendingMixerStripChannel = 0;
    std::array<std::optional<double>, 4> busMasterLastSentDb;
    std::string pendingBusMaster;
    std::optional<double> pendingBusMasterDb;
    std::array<std::optional<double>, 4> analogInputLevelLastSentDb;
    std::uint8_t pendingAnalogInputLevelChannel = 0;
    std::optional<double> pendingAnalogInputLevelDb;
    std::array<std::array<std::optional<double>, 3>, 4> analogInputSendsLastSentDb;
    std::array<std::array<std::optional<double>, 3>, 8> mixerStripSends;
    std::array<std::array<std::optional<double>, 3>, 8> mixerStripSendsLastSentDb;
    std::uint8_t pendingMixerStripSendStrip = 0;
    std::string pendingMixerStripSendBus;
    std::optional<double> pendingMixerStripSendDb;
    std::uint8_t pendingAnalogInputSendChannel = 0;
    std::string pendingAnalogInputSendBus;
    std::optional<double> pendingAnalogInputSendDb;
    std::optional<std::uint16_t> loopbackSourceLastSent;
    std::optional<std::uint16_t> pendingLoopbackSource;
    std::array<std::optional<std::uint16_t>, 3> userButtonAssignmentsLastSent;
    std::optional<std::uint8_t> pendingUserButton;
    std::optional<std::uint16_t> pendingUserButtonFunction;
    std::string pendingPreampControl;
    std::uint8_t pendingPreampChannel = 0;
    std::optional<bool> pendingPreampValue;
    std::string pendingMonitorControl;
    std::optional<bool> pendingMonitorValue;
    std::string error;
};

class Ssl12Control final {
public:
    using DebugLog = std::function<void(std::string)>;
    static std::wstring DefaultMixerPreferencesPath();
    Ssl12Control();
    explicit Ssl12Control(bool enabled, DebugLog debugLog = {}, std::wstring mixerPreferencesPath = {});
    explicit Ssl12Control(std::unique_ptr<Ssl12Transport> transport, bool enabled = true,
        DebugLog debugLog = {}, std::wstring mixerPreferencesPath = {});
    ~Ssl12Control();
    Ssl12Control(const Ssl12Control&) = delete;
    Ssl12Control& operator=(const Ssl12Control&) = delete;

    Ssl12Snapshot Snapshot() const;
    bool SetEnabled(bool enabled, std::string& error);
    bool SetIoMode(bool enabled, std::string& error);
    bool SetPreampControl(std::uint8_t channel, const std::string& control, bool value, std::string& error);
    bool SetMonitorControl(const std::string& control, bool value, std::string& error);
    bool SetHeadphoneBusMode(const std::string& bus, const std::string& mode, bool value, std::string& error);
    bool SetMixerStrip(std::uint8_t strip, const ssl12::MixerStripState& state, std::string& error);
    bool SetDirectRoute(std::uint8_t strip, bool enabled, std::string& error);
    bool SetBusMasterLevel(const std::string& bus, double db, std::string& error);
    bool SetAnalogInputLevel(std::uint8_t channel, double db, std::string& error);
    bool SetAnalogInputSend(std::uint8_t channel, const std::string& bus, double db, std::string& error);
    bool SetMixerStripSend(std::uint8_t strip, const std::string& bus, double db, std::string& error);
    bool SetLoopbackSource(std::uint16_t source, std::string& error);
    bool SetUserButtonAssignment(std::uint8_t button, std::uint16_t function, std::string& error);

private:
    void Run();
    void Stop() noexcept;
    bool SetMixerStripInternal(std::uint8_t strip, const ssl12::MixerStripState* replacement,
        std::optional<double> legacyInputLevel, std::string& error);

    std::unique_ptr<Ssl12Transport> transport_;
    std::wstring mixerPreferencesPath_;
    std::string mixerPreferencesError_;
    std::atomic<bool> mixerPreferencesLoaded_{false};
    std::string statusHistorySerial_;
    mutable std::mutex mutex_;
    std::condition_variable workerWake_;
    Ssl12Snapshot snapshot_;
    std::array<std::optional<bool>, 2> desiredHeadphoneFollowMix_{};
    std::array<std::optional<double>, 4> desiredBusMasterLevels_{};
    std::array<std::optional<std::uint16_t>, 3> desiredUserButtonAssignments_{};
    std::optional<bool> desiredAltSpeakerEnabled_;
    std::optional<bool> queuedIoMode_;
    struct PreampRequest { std::uint16_t control; std::uint8_t channel; bool value; };
    std::optional<PreampRequest> queuedPreamp_;
    struct MonitorRequest { std::uint16_t control; std::uint8_t instance; bool value; std::string name; };
    std::optional<MonitorRequest> queuedMonitor_;
    struct HeadphoneBusModeRequest { std::uint8_t bus; std::uint16_t control; std::string busName; std::string mode; bool value; };
    std::optional<HeadphoneBusModeRequest> queuedHeadphoneBusMode_;
    struct MixerMatrixRequest { std::uint8_t strip; std::array<ssl12::MatrixCell, 16> cells; std::optional<double> legacyInputLevel; };
    std::optional<MixerMatrixRequest> queuedMixerMatrix_;
    struct BusMasterRequest { std::size_t slot; std::uint8_t instance; double db; std::uint32_t linear; };
    std::optional<BusMasterRequest> queuedBusMaster_;
    struct MixerStripSendRequest { std::size_t strip; std::size_t bus; double db; std::uint16_t leftInstance; std::uint16_t rightInstance; std::uint32_t linear; };
    std::optional<MixerStripSendRequest> queuedMixerStripSend_;
    std::optional<std::uint16_t> queuedLoopbackSource_;
    struct UserButtonRequest { std::uint8_t button; std::uint16_t function; };
    std::optional<UserButtonRequest> queuedUserButton_;
    std::chrono::steady_clock::time_point pendingSince_{};
    bool stopping_ = false;
    bool enabled_ = false;
    std::thread worker_;
};
