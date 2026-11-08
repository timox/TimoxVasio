#include "ssl12_control.h"
#include "ssl12_protocol.h"
#include "ssl12_transport.h"

#include <chrono>
#include <algorithm>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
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
    explicit FakeTransport(bool answerHandshake = true) : answerHandshake_(answerHandshake) {}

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
}

int main() {
    if (!testWorkerHandshakeAndButtonCommand() || !testHandshakeFailureStaysUnavailable()) return 1;
    std::puts("SSL 12 control tests passed");
    return 0;
}
