#include "ssl12_control.h"
#include "ssl12_protocol.h"
#include "ssl12_transport.h"

#include <windows.h>

#include <chrono>
#include <algorithm>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cmath>
#include <deque>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#define CHECK(condition) do { if (!(condition)) { \
    std::fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #condition); return false; } } while (0)

namespace {
using namespace std::chrono_literals;

class FakeTransport final : public Ssl12Transport {
public:
    explicit FakeTransport(bool answerHandshake = true, bool sendTelemetry = false, bool acknowledgeIoMode = false,
        bool failWrites = false, bool failReads = false)
        : answerHandshake_(answerHandshake), sendTelemetry_(sendTelemetry), acknowledgeIoMode_(acknowledgeIoMode),
          failWrites_(failWrites), failReads_(failReads) {}

    bool Open(std::string& serial, std::string& error) override {
        std::lock_guard<std::mutex> lock(mutex_);
        open_ = true;
        ++openCount_;
        serial = "S12-FAKE";
        error.clear();
        return true;
    }

    void Close() noexcept override {
        std::lock_guard<std::mutex> lock(mutex_);
        open_ = false;
    }

    bool Write(const std::uint8_t* bytes, std::size_t size, std::string& error) override {
        std::lock_guard<std::mutex> lock(mutex_);
        if (!open_) { error = "fake transport is closed"; return false; }
        if (size == 256) { error.clear(); return true; }
        if (failWrites_) { error = "fake write failure"; return false; }
        writes_.emplace_back(bytes, bytes + size);
        if (answerHandshake_ && size >= 4 && bytes[0] == 0xff && isHandshake(bytes[1])) {
            std::vector<std::uint8_t> reply;
            if (!ssl12::EncodeFrame(bytes[1], nullptr, 0, reply)) { error = "cannot encode fake reply"; return false; }
            replies_.push_back(std::move(reply));
            ready_.notify_one();
        }
        if (sendTelemetry_ && size >= 4 && bytes[0] == 0xff && bytes[1] == 0x1f) {
            std::vector<std::uint8_t> meter(8 + 22 * 2);
            meter[0] = 0x09;
            meter[2] = 1;
            meter[6] = 22;
            meter[8] = 0x00;
            meter[9] = 0x40;
            meter[8 + 14 * 2] = 0x00;
            meter[8 + 14 * 2 + 1] = 0x20;
            std::vector<std::uint8_t> meterFrame;
            if (!ssl12::EncodeFrame(0x6c, meter.data(), meter.size(), meterFrame)) { error = "cannot encode fake meter"; return false; }
            replies_.push_back(std::move(meterFrame));

            std::vector<std::uint8_t> status(24);
            status[0] = 0x11;
            status[2] = 0x0c;
            status[6] = 0x80;
            status[7] = 0xbb;
            status[8] = 0;
            status[9] = 0;
            std::vector<std::uint8_t> statusFrame;
            if (!ssl12::EncodeFrame(0x6c, status.data(), status.size(), statusFrame)) { error = "cannot encode fake status"; return false; }
            replies_.push_back(std::move(statusFrame));
            ready_.notify_one();
        }
        if (acknowledgeIoMode_ && size >= 10 && bytes[0] == 0xff && bytes[1] == 0x6b &&
            bytes[3] == 0x07 && bytes[5] == 0x0e) {
            const std::uint8_t state[]{0x05, 0x00, 0x0e, 0x00, 0x00, 0x00, bytes[9], 0x00, 0x01};
            std::vector<std::uint8_t> reply;
            if (!ssl12::EncodeFrame(0x6c, state, sizeof(state), reply)) { error = "cannot encode fake I/O Mode acknowledgement"; return false; }
            replies_.push_back(std::move(reply));
            ready_.notify_one();
        }
        error.clear();
        return true;
    }

    bool Read(std::uint8_t* bytes, std::size_t capacity, std::size_t& size, std::string& error) override {
        std::unique_lock<std::mutex> lock(mutex_);
        if (failReads_) { error = "fake read failure"; size = 0; return false; }
        ready_.wait_for(lock, 2ms, [this] { return !open_ || !replies_.empty(); });
        if (!open_) { error = "fake transport closed"; size = 0; return false; }
        size = 0;
        if (!replies_.empty()) {
            const auto reply = std::move(replies_.front());
            replies_.pop_front();
            if (reply.size() > capacity) { error = "fake reply exceeds buffer"; return false; }
            std::copy(reply.begin(), reply.end(), bytes);
            size = reply.size();
        }
        error.clear();
        return true;
    }

    bool HasWrite(const std::vector<std::uint8_t>& expected) const {
        std::lock_guard<std::mutex> lock(mutex_);
        for (const auto& write : writes_) if (write == expected) return true;
        return false;
    }

    std::size_t OpenCount() const {
        std::lock_guard<std::mutex> lock(mutex_);
        return openCount_;
    }

private:
    static bool isHandshake(std::uint8_t opcode) {
        return opcode == 0x01 || opcode == 0x02 || opcode == 0x05 || opcode == 0x4b || opcode == 0x4e;
    }

    mutable std::mutex mutex_;
    std::condition_variable ready_;
    std::deque<std::vector<std::uint8_t>> replies_;
    std::vector<std::vector<std::uint8_t>> writes_;
    bool answerHandshake_;
    bool sendTelemetry_;
    bool acknowledgeIoMode_;
    bool failWrites_;
    bool failReads_;
    bool open_ = false;
    std::size_t openCount_ = 0;
};

bool waitFor(const std::function<bool()>& predicate, std::chrono::milliseconds timeout) {
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    while (std::chrono::steady_clock::now() < deadline) {
        if (predicate()) return true;
        std::this_thread::sleep_for(5ms);
    }
    return predicate();
}

bool testWorkerHandshakeAndButtonCommand() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    CHECK(control.Snapshot().serial == "S12-FAKE");

    std::string error;
    CHECK(!control.SetAnalogInputSend(1, "monitor", 0.0, error));
    CHECK(control.SetAnalogInputSend(1, "line34", 0.0, error));
    std::vector<std::uint8_t> expectedLeftSend, expectedRightSend;
    CHECK(ssl12::EncodeContinuousSet(1, 68, 23726566, expectedLeftSend));
    CHECK(ssl12::EncodeContinuousSet(1, 98, 23726566, expectedRightSend));
    CHECK(waitFor([&] { return observed->HasWrite(expectedLeftSend) && observed->HasWrite(expectedRightSend); }, 500ms));
    CHECK(waitFor([&] { return control.Snapshot().pendingAnalogInputSendDb == std::nullopt; }, 500ms));
    CHECK(!control.SetUserButtonAssignment(3, 0, error));
    CHECK(!control.SetUserButtonAssignment(0, 6, error));
    CHECK(control.SetUserButtonAssignment(1, 4, error));
    CHECK(waitFor([&] { return control.Snapshot().userButtonAssignmentsLastSent[1] == 4; }, 500ms));

    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeEnumSet(12, 1, 4, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(!control.SetLoopbackSource(9, error));
    CHECK(control.SetLoopbackSource(8, error));
    CHECK(waitFor([&] { return control.Snapshot().loopbackSourceLastSent == 8; }, 500ms));
    CHECK(ssl12::EncodeEnumSet(11, 0, 8, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    return true;
}

bool testHandshakeFailureStaysUnavailable() {
    Ssl12Control control(std::make_unique<FakeTransport>(false));
    CHECK(waitFor([&] { return control.Snapshot().error.find("did not answer initialization frame") != std::string::npos; }, 1500ms));
    CHECK(!control.Snapshot().available);
    return true;
}

bool testHardwareMeterAndSampleRateSnapshots() {
    auto fake = std::make_unique<FakeTransport>(true, true);
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] {
        const auto state = control.Snapshot();
        return state.actualSampleRateHz == 48000 && state.analogInputPeakDbfs[0].has_value() &&
            state.outputPeakDbfs[0].has_value();
    }, 1500ms));
    const auto state = control.Snapshot();
    CHECK(state.statusObservationCount == 1);
    CHECK(std::abs(*state.analogInputPeakDbfs[0] - (-6.0)) < 0.1);
    CHECK(std::abs(*state.outputPeakDbfs[0] - (-12.0)) < 0.1);
    std::vector<std::uint8_t> expectedRequest;
    CHECK(ssl12::EncodeBoolGet(0x0c, 0, expectedRequest));
    CHECK(waitFor([&] { return observed->HasWrite(expectedRequest); }, 500ms));
    return true;
}

bool testIoModeChangesOnlyAfterReadback() {
    auto fake = std::make_unique<FakeTransport>(true, false, true);
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));

    std::string error;
    CHECK(control.SetIoMode(false, error));
    CHECK(waitFor([&] {
        const auto state = control.Snapshot();
        return state.ioMode == false && !state.pendingIoMode.has_value();
    }, 500ms));
    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeIoModeSet(false, expected));
    CHECK(observed->HasWrite(expected));
    CHECK(control.Snapshot().error.empty());
    return true;
}

bool testMixerStripCompilesAndWritesMainMatrix() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));

    std::string error;
    CHECK(control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 100.0, false, true}, error));
    auto strips = std::array<ssl12::MixerStripState, 8>{};
    strips[0] = {-6.0, 100.0, false, true};
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileMainMixer(strips, cells));
    CHECK(cells.size() == 16);
    for (const auto& cell : cells) {
        std::vector<std::uint8_t> expected;
        CHECK(ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, expected));
        CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    }
    CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));
    CHECK(control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 100.0, false, false}, error));
    CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));
    const auto restoredState = control.Snapshot();
    CHECK(!restoredState.mixerStrips[0].solo);
    CHECK(!restoredState.mixerStrips[1].mute);
    std::vector<ssl12::MatrixCell> restoredCells;
    CHECK(ssl12::CompileMainMixer(restoredState.mixerStrips, restoredCells));
    CHECK(restoredCells[2].linearGain > 0);
    CHECK(restoredState.mixerMatrixLastSent[2] == restoredCells[2].linearGain);
    std::vector<std::uint8_t> restored;
    CHECK(ssl12::EncodeContinuousSet(1, restoredCells[2].instance, restoredCells[2].linearGain, restored));
    CHECK(waitFor([&] { return observed->HasWrite(restored); }, 500ms));
    return true;
}

bool testMixerCommandsAreNotBlockedByIoModeState() {
    auto fake = std::make_unique<FakeTransport>(true, false, true);
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));

    std::string error;
    CHECK(control.SetIoMode(true, error));
    CHECK(waitFor([&] { return control.Snapshot().ioMode == true && !control.Snapshot().pendingIoMode; }, 500ms));
    CHECK(control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 0.0, false, false}, error));
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileMainMixer(control.Snapshot().mixerStrips, cells));
    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeContinuousSet(1, cells[0].instance, cells[0].linearGain, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));

    CHECK(control.SetMixerStripSend(1, "line34", -12.0, error));
    std::vector<ssl12::MatrixCell> sendCells;
    CHECK(ssl12::CompileSend(ssl12::MixerSource::Analog1, ssl12::MixerSendBus::Line34, -12.0, sendCells));
    for (const auto& cell : sendCells) {
        CHECK(ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, expected));
        CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    }
    CHECK(waitFor([&] { return !control.Snapshot().pendingMixerStripSendDb.has_value(); }, 500ms));

    CHECK(control.SetBusMasterLevel("monitor", -12.0, error));
    const auto masterGain = static_cast<std::uint32_t>(std::llround(33554432.0 * std::pow(10.0, -12.0 / 20.0)));
    CHECK(ssl12::EncodeContinuousSet(9, 0, masterGain, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(waitFor([&] { return control.Snapshot().pendingBusMaster.empty(); }, 500ms));

    CHECK(control.SetLoopbackSource(5, error));
    CHECK(ssl12::EncodeEnumSet(11, 0, 5, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    return true;
}

bool testLegacyInputLevelKeepsMainMixerStateCoherent() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    std::string error;
    CHECK(control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 0.0, false, true}, error));
    CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));
    CHECK(control.SetAnalogInputLevel(2, -12.0, error));
    CHECK(waitFor([&] {
        const auto state = control.Snapshot();
        return state.analogInputLevelLastSentDb[1] == -12.0 && state.mixerStrips[1].faderDb == -12.0;
    }, 500ms));
    const auto state = control.Snapshot();
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileMainMixer(state.mixerStrips, cells));
    for (const auto& cell : cells) {
        std::vector<std::uint8_t> expected;
        CHECK(ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, expected));
        CHECK(observed->HasWrite(expected));
    }
    return true;
}

bool testPlaybackStripAuxiliarySendUsesTheSharedMatrixCompiler() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    std::string error;
    CHECK(control.SetMixerStripSend(5, "headphoneA", -6.0, error));
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileSend(ssl12::MixerSource::Playback12, ssl12::MixerSendBus::HeadphoneA, -6.0, cells));
    for (const auto& cell : cells) {
        std::vector<std::uint8_t> expected;
        CHECK(ssl12::EncodeContinuousSet(1, cell.instance, cell.linearGain, expected));
        CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    }
    CHECK(waitFor([&] { return control.Snapshot().mixerStripSendsLastSentDb[4][1] == -6.0; }, 500ms));
    return true;
}

bool testDouzeDirectRoutesUseMainMixAndFixedPlaybackBuses() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    std::string error;
    CHECK(control.SetDirectRoute(5, false, error));
    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeContinuousSet(1, 0, 0, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeContinuousSet(1, 31, 0, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(control.SetDirectRoute(6, true, error));
    CHECK(ssl12::EncodeContinuousSet(1, 62, 1u << 25, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeContinuousSet(1, 93, 1u << 25, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(control.SetDirectRoute(6, false, error));
    CHECK(ssl12::EncodeContinuousSet(1, 62, 0, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(!control.SetDirectRoute(4, true, error));
    CHECK(!control.SetDirectRoute(9, true, error));
    return true;
}

bool testHeadphoneBusModesUseDouzeModeWrites() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    std::string error;
    CHECK(control.SetHeadphoneBusMode("headphoneA", "mono", true, error));
    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeModeSet(2, 4, true, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected) &&
        control.Snapshot().headphoneBusModes[0].monoLastSent == true; }, 500ms));
    CHECK(control.SetHeadphoneBusMode("headphoneB", "follow", false, error));
    CHECK(ssl12::EncodeModeSet(7, 6, false, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected) &&
        control.Snapshot().headphoneBusModes[1].followMixLastSent == false; }, 500ms));
    CHECK(!control.SetHeadphoneBusMode("monitor", "cut", true, error));
    CHECK(!control.SetHeadphoneBusMode("headphoneA", "unsupported", true, error));
    return true;
}

bool testDouzePlaybackDefaultsStayClosedOnFirstMixerEdit() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    const auto initial = control.Snapshot();
    CHECK(initial.mixerStrips[4].faderDb == 0.0);
    CHECK(!initial.mixerStrips[5].faderDb && !initial.mixerStrips[6].faderDb && !initial.mixerStrips[7].faderDb);

    std::string error;
    CHECK(control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 0.0, false, false}, error));
    CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));
    std::vector<std::uint8_t> expected;
    for (const auto instance : {2, 33, 4, 35, 6, 37}) {
        CHECK(ssl12::EncodeContinuousSet(1, static_cast<std::uint16_t>(instance), 0, expected));
        CHECK(observed->HasWrite(expected));
    }
    return true;
}

bool testMixerPreferencesPersistAndReplayAfterRestart() {
    wchar_t temporaryDirectory[MAX_PATH]{};
    CHECK(GetTempPathW(MAX_PATH, temporaryDirectory) != 0);
    const std::wstring path = std::wstring(temporaryDirectory) + L"TimoxVasio-ssl12-mixer-" +
        std::to_wstring(GetCurrentProcessId()) + L".json";
    DeleteFileW(path.c_str());
    DeleteFileW((path + L".tmp").c_str());
    {
        auto fake = std::make_unique<FakeTransport>();
        auto* firstObserved = fake.get();
        Ssl12Control control(std::move(fake), true, {}, path);
        CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
        CHECK(waitFor([&] { return control.Snapshot().headphoneBusModes[0].followMixLastSent == false; }, 500ms));
        std::string error;
        CHECK(control.SetMixerStrip(5, ssl12::MixerStripState{-9.0, -25.0, true, false}, error));
        CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripChannel == 0; }, 500ms));
        CHECK(control.SetMixerStripSend(5, "headphoneA", -12.0, error));
        CHECK(waitFor([&] { return control.Snapshot().pendingMixerStripSendDb == std::nullopt; }, 500ms));
        CHECK(control.SetHeadphoneBusMode("headphoneA", "follow", true, error));
        CHECK(waitFor([&] { return control.Snapshot().headphoneBusModes[0].followMixLastSent == true; }, 500ms));
        CHECK(control.SetBusMasterLevel("monitor", -6.0, error));
        CHECK(waitFor([&] { return control.Snapshot().pendingBusMasterDb == std::nullopt; }, 500ms));
        CHECK(control.SetUserButtonAssignment(1, 4, error));
        CHECK(waitFor([&] { return control.Snapshot().pendingUserButtonFunction == std::nullopt; }, 500ms));
        CHECK(control.SetMonitorControl("altSpeakerEnabled", true, error));
        std::vector<std::uint8_t> altLeft, altRight, altThird;
        CHECK(ssl12::EncodeModeSet(5, 2, true, altLeft));
        CHECK(ssl12::EncodeModeSet(0x20, 2, true, altRight));
        CHECK(ssl12::EncodeModeSet(0x20, 3, true, altThird));
        CHECK(waitFor([&] { return firstObserved->HasWrite(altLeft) && firstObserved->HasWrite(altRight) &&
            firstObserved->HasWrite(altThird); }, 500ms));
    }
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control restored(std::move(fake), true, {}, path);
    CHECK(waitFor([&] {
        const auto state = restored.Snapshot();
        return state.available && state.mixerStrips[4].faderDb == -9.0 && state.mixerStrips[4].pan == -25.0 &&
            state.mixerStrips[4].mute && state.mixerStripSends[4][1] == -12.0 &&
            state.mixerMatrixLastSent[8].has_value() && state.headphoneBusModes[0].followMixLastSent == true &&
            state.busMasterLastSentDb[0] == -6.0 && state.userButtonAssignmentsLastSent[1] == 4;
    }, 1500ms));
    std::vector<std::uint8_t> expected;
    std::vector<ssl12::MatrixCell> cells;
    auto strips = std::array<ssl12::MixerStripState, 8>{};
    strips[4] = {-9.0, -25.0, true, false};
    CHECK(ssl12::CompileMainMixer(strips, cells));
    CHECK(ssl12::EncodeContinuousSet(1, cells[8].instance, cells[8].linearGain, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::CompileSend(ssl12::MixerSource::Playback12, ssl12::MixerSendBus::HeadphoneA, -12.0, cells));
    CHECK(ssl12::EncodeContinuousSet(1, cells[0].instance, cells[0].linearGain, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeModeSet(7, 4, true, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    const auto monitorGain = static_cast<std::uint32_t>(std::llround(33554432.0 * std::pow(10.0, -6.0 / 20.0)));
    CHECK(ssl12::EncodeContinuousSet(9, 0, monitorGain, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeEnumSet(12, 1, 4, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeModeSet(5, 2, true, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeModeSet(0x20, 2, true, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    CHECK(ssl12::EncodeModeSet(0x20, 3, true, expected));
    CHECK(waitFor([&] { return observed->HasWrite(expected); }, 500ms));
    DeleteFileW(path.c_str());
    DeleteFileW((path + L".tmp").c_str());
    return true;
}

bool testMalformedMixerPreferencesAreNotOverwritten() {
    wchar_t temporaryDirectory[MAX_PATH]{};
    CHECK(GetTempPathW(MAX_PATH, temporaryDirectory) != 0);
    const std::wstring path = std::wstring(temporaryDirectory) + L"TimoxVasio-ssl12-malformed-" +
        std::to_wstring(GetCurrentProcessId()) + L".json";
    const char invalid[] = "{";
    HANDLE file = CreateFileW(path.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr);
    CHECK(file != INVALID_HANDLE_VALUE);
    DWORD written = 0;
    CHECK(WriteFile(file, invalid, sizeof(invalid) - 1, &written, nullptr) && written == sizeof(invalid) - 1);
    CloseHandle(file);
    {
        auto fake = std::make_unique<FakeTransport>();
        Ssl12Control control(std::move(fake), true, {}, path);
        CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
        CHECK(control.Snapshot().error.find("preferences") != std::string::npos);
        std::string error;
        CHECK(!control.SetMixerStrip(1, ssl12::MixerStripState{-6.0, 0.0, false, false}, error));
        CHECK(error.find("preferences") != std::string::npos);
    }
    char saved[2]{};
    file = CreateFileW(path.c_str(), GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
    CHECK(file != INVALID_HANDLE_VALUE);
    DWORD read = 0;
    const bool unchanged = ReadFile(file, saved, sizeof(saved), &read, nullptr) && read == 1 && saved[0] == '{';
    CloseHandle(file);
    DeleteFileW(path.c_str());
    DeleteFileW((path + L".tmp").c_str());
    CHECK(unchanged);
    return true;
}

bool testOptionalModuleStaysDisconnectedUntilEnabled() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    Ssl12Control control(std::move(fake), false);
    std::this_thread::sleep_for(30ms);
    CHECK(!control.Snapshot().enabled);
    CHECK(observed->OpenCount() == 0);
    std::string error;
    CHECK(control.SetEnabled(true, error));
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    CHECK(control.SetEnabled(false, error));
    CHECK(waitFor([&] { return !control.Snapshot().enabled && !control.Snapshot().available; }, 500ms));
    return true;
}

bool testDebugLogCapturesSslControlReadAndWriteBytes() {
    std::mutex logMutex;
    std::vector<std::string> lines;
    Ssl12Control control(std::make_unique<FakeTransport>(), true, [&](std::string line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines.push_back(std::move(line));
    });
    CHECK(waitFor([&] { return control.Snapshot().available; }, 1500ms));
    CHECK(waitFor([&] {
        std::lock_guard<std::mutex> lock(logMutex);
        return std::any_of(lines.begin(), lines.end(), [](const auto& line) { return line.find("TX D2XX") != std::string::npos; }) &&
            std::any_of(lines.begin(), lines.end(), [](const auto& line) { return line.find("RX D2XX") != std::string::npos; });
    }, 500ms));
    std::lock_guard<std::mutex> lock(logMutex);
    CHECK(std::any_of(lines.begin(), lines.end(), [](const auto& line) { return line.find("FF 01 00 01") != std::string::npos; }));
    return true;
}

bool testDebugLogIncludesFailedExchangeBytesAndErrors() {
    const auto hasLine = [](const std::vector<std::string>& lines, const std::string& fragment) {
        return std::any_of(lines.begin(), lines.end(), [&](const auto& line) { return line.find(fragment) != std::string::npos; });
    };
    std::mutex logMutex;
    std::vector<std::string> lines;
    Ssl12Control control(std::make_unique<FakeTransport>(true, false, false, true), true, [&](std::string line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines.push_back(std::move(line));
    });
    CHECK(waitFor([&] {
        std::lock_guard<std::mutex> lock(logMutex);
        return hasLine(lines, "TX failed D2XX") && hasLine(lines, "FF 01 00 01") && hasLine(lines, "fake write failure");
    }, 500ms));
    std::string error;
    CHECK(control.SetEnabled(false, error));

    lines.clear();
    Ssl12Control readFailure(std::make_unique<FakeTransport>(true, false, false, false, true), true, [&](std::string line) {
        std::lock_guard<std::mutex> lock(logMutex);
        lines.push_back(std::move(line));
    });
    CHECK(waitFor([&] {
        std::lock_guard<std::mutex> lock(logMutex);
        return hasLine(lines, "RX failed D2XX") && hasLine(lines, "fake read failure");
    }, 500ms));
    return true;
}

bool testDisabledModuleShutsDownWhileWorkerIsWaiting() {
    auto fake = std::make_unique<FakeTransport>();
    auto* observed = fake.get();
    {
        Ssl12Control control(std::move(fake), false);
        std::this_thread::sleep_for(30ms);
        CHECK(!control.Snapshot().enabled);
        CHECK(observed->OpenCount() == 0);
    }
    return true;
}
}

int main() {
    if (!testWorkerHandshakeAndButtonCommand() || !testHandshakeFailureStaysUnavailable() ||
        !testHardwareMeterAndSampleRateSnapshots() || !testIoModeChangesOnlyAfterReadback() ||
        !testMixerStripCompilesAndWritesMainMatrix() || !testMixerCommandsAreNotBlockedByIoModeState() ||
        !testLegacyInputLevelKeepsMainMixerStateCoherent() ||
        !testPlaybackStripAuxiliarySendUsesTheSharedMatrixCompiler() || !testDouzeDirectRoutesUseMainMixAndFixedPlaybackBuses() ||
        !testHeadphoneBusModesUseDouzeModeWrites() ||
        !testDouzePlaybackDefaultsStayClosedOnFirstMixerEdit() ||
        !testMixerPreferencesPersistAndReplayAfterRestart() ||
        !testMalformedMixerPreferencesAreNotOverwritten() ||
        !testOptionalModuleStaysDisconnectedUntilEnabled() ||
        !testDebugLogCapturesSslControlReadAndWriteBytes() || !testDebugLogIncludesFailedExchangeBytesAndErrors() ||
        !testDisabledModuleShutsDownWhileWorkerIsWaiting()) return 1;
    std::puts("SSL 12 control tests passed");
    return 0;
}
