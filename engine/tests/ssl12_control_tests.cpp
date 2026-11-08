#include "ssl12_control.h"
#include "ssl12_protocol.h"
#include "ssl12_transport.h"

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
    explicit FakeTransport(bool answerHandshake = true, bool sendTelemetry = false, bool acknowledgeIoMode = false)
        : answerHandshake_(answerHandshake), sendTelemetry_(sendTelemetry), acknowledgeIoMode_(acknowledgeIoMode) {}

    bool Open(std::string& serial, std::string& error) override {
        std::lock_guard<std::mutex> lock(mutex_);
        open_ = true;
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
    bool open_ = false;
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
    CHECK(!control.SetUserButtonAssignment(3, 0, error));
    CHECK(!control.SetUserButtonAssignment(0, 6, error));
    CHECK(control.SetUserButtonAssignment(1, 4, error));
    CHECK(waitFor([&] { return control.Snapshot().userButtonAssignmentsLastSent[1] == 4; }, 500ms));

    std::vector<std::uint8_t> expected;
    CHECK(ssl12::EncodeEnumSet(12, 1, 4, expected));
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
}

int main() {
    if (!testWorkerHandshakeAndButtonCommand() || !testHandshakeFailureStaysUnavailable() ||
        !testHardwareMeterAndSampleRateSnapshots() || !testIoModeChangesOnlyAfterReadback()) return 1;
    std::puts("SSL 12 control tests passed");
    return 0;
}
