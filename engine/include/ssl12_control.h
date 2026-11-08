#pragma once

#include <memory>
#include <chrono>
#include <array>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <optional>
#include <string>
#include <thread>
#include <vector>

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

struct Ssl12StatusObservation {
    std::int64_t observedAtUnixMs = 0;
    std::uint32_t sampleRateWord = 0;
    std::array<std::uint32_t, 3> unknownWords{};
    std::uint16_t unknownTrailingWord = 0;
};

struct Ssl12Snapshot {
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
    std::array<std::optional<double>, 4> busMasterLastSentDb;
    std::string pendingBusMaster;
    std::optional<double> pendingBusMasterDb;
    std::array<std::optional<double>, 4> analogInputLevelLastSentDb;
    std::uint8_t pendingAnalogInputLevelChannel = 0;
    std::optional<double> pendingAnalogInputLevelDb;
    std::array<std::array<std::optional<double>, 4>, 4> analogInputSendsLastSentDb;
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
    std::string error = "SSL Control I/F not found";
};

class Ssl12Control final {
public:
    Ssl12Control();
    explicit Ssl12Control(std::unique_ptr<Ssl12Transport> transport);
    ~Ssl12Control();
    Ssl12Control(const Ssl12Control&) = delete;
    Ssl12Control& operator=(const Ssl12Control&) = delete;

    Ssl12Snapshot Snapshot() const;
    bool SetIoMode(bool enabled, std::string& error);
    bool SetPreampControl(std::uint8_t channel, const std::string& control, bool value, std::string& error);
    bool SetMonitorControl(const std::string& control, bool value, std::string& error);
    bool SetBusMasterLevel(const std::string& bus, double db, std::string& error);
    bool SetAnalogInputLevel(std::uint8_t channel, double db, std::string& error);
    bool SetAnalogInputSend(std::uint8_t channel, const std::string& bus, double db, std::string& error);
    bool SetLoopbackSource(std::uint16_t source, std::string& error);
    bool SetUserButtonAssignment(std::uint8_t button, std::uint16_t function, std::string& error);

private:
    void Run();
    void Stop() noexcept;

    std::unique_ptr<Ssl12Transport> transport_;
    std::string statusHistorySerial_;
    mutable std::mutex mutex_;
    Ssl12Snapshot snapshot_;
    std::optional<bool> queuedIoMode_;
    struct PreampRequest { std::uint16_t control; std::uint8_t channel; bool value; };
    std::optional<PreampRequest> queuedPreamp_;
    struct MonitorRequest { std::uint16_t control; std::uint8_t instance; bool value; std::string name; };
    std::optional<MonitorRequest> queuedMonitor_;
    struct BusMasterRequest { std::size_t slot; std::uint8_t instance; double db; std::uint32_t linear; };
    std::optional<BusMasterRequest> queuedBusMaster_;
    struct AnalogInputLevelRequest { std::size_t channel; double db; std::uint32_t linear; };
    std::optional<AnalogInputLevelRequest> queuedAnalogInputLevel_;
    struct AnalogInputSendRequest { std::size_t channel; std::size_t bus; double db; std::uint32_t linear; };
    std::optional<AnalogInputSendRequest> queuedAnalogInputSend_;
    std::optional<std::uint16_t> queuedLoopbackSource_;
    struct UserButtonRequest { std::uint8_t button; std::uint16_t function; };
    std::optional<UserButtonRequest> queuedUserButton_;
    std::chrono::steady_clock::time_point pendingSince_{};
    bool stopping_ = false;
    std::thread worker_;
};
