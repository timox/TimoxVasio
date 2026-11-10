#include "ssl12_protocol.h"

#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

#define CHECK(condition) do { if (!(condition)) { \
    std::fprintf(stderr, "%s:%d: check failed: %s\n", __FILE__, __LINE__, #condition); return false; } } while (0)

namespace {

std::vector<std::uint8_t> usbPacket(const std::vector<std::uint8_t>& bytes, std::uint8_t marker = 0x60) {
    std::vector<std::uint8_t> packet{0x31, marker};
    packet.insert(packet.end(), bytes.begin(), bytes.end());
    return packet;
}

bool testEncodeFrame() {
    const std::uint8_t payload[]{0x01, 0x02};
    std::vector<std::uint8_t> encoded;
    CHECK(ssl12::EncodeFrame(0x6b, payload, sizeof(payload), encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x02, 0x01, 0x02, 0x70}));
    CHECK(!ssl12::EncodeFrame(0x6b, nullptr, 1, encoded));
    return true;
}

bool testEncodeIoModeWritesObservedOnHardware() {
    std::vector<std::uint8_t> encoded;
    CHECK(ssl12::EncodeIoModeSet(false, encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x07, 0x07, 0x00, 0x0e, 0x00, 0x00, 0x00, 0x00, 0x87}));
    CHECK(ssl12::EncodeIoModeSet(true, encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x07, 0x07, 0x00, 0x0e, 0x00, 0x00, 0x00, 0x01, 0x88}));
    return true;
}

bool testIoModeReadAndResponse() {
    std::vector<std::uint8_t> encoded;
    CHECK(ssl12::EncodeIoModeGet(encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x06, 0x03, 0x00, 0x0e, 0x00, 0x00, 0x00, 0x82}));

    ssl12::Frame response{0x6c, {0x05, 0x00, 0x0e, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01}};
    bool enabled = false;
    CHECK(ssl12::DecodeIoModeState(response, enabled) && enabled);
    response.payload[6] = 0;
    CHECK(ssl12::DecodeIoModeState(response, enabled) && !enabled);
    response.payload[2] = 0x0f;
    CHECK(!ssl12::DecodeIoModeState(response, enabled));
    return true;
}

bool testSampleRateReadRequestMatchesCapture() {
    std::vector<std::uint8_t> encoded;
    CHECK(ssl12::EncodeBoolGet(0x0c, 0, encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x06, 0x03, 0x00, 0x0c, 0x00, 0x00, 0x00, 0x80}));
    return true;
}

bool testUserButtonAssignmentEncoding() {
    std::vector<std::uint8_t> encoded;
    CHECK(ssl12::EncodeEnumSet(12, 0, 4, encoded));
    CHECK(encoded == std::vector<std::uint8_t>({0xff, 0x6b, 0x08, 0x08, 0x00, 0x0c, 0x00, 0x00, 0x00, 0x04, 0x00, 0x8b}));
    return true;
}

bool testReassemblesFrameAcrossUsbPackets() {
    ssl12::FrameDecoder decoder;
    const auto encoded = usbPacket({0xff, 0x4b, 0x02, 0x01});
    const auto rest = usbPacket({0x02, 0x50}, 0x00);
    std::vector<ssl12::Frame> frames;
    CHECK(decoder.FeedUsbPacket(encoded.data(), encoded.size(), frames));
    CHECK(frames.empty());
    CHECK(decoder.FeedUsbPacket(rest.data(), rest.size(), frames));
    CHECK(frames.size() == 1 && frames[0].opcode == 0x4b);
    CHECK(frames[0].payload == std::vector<std::uint8_t>({0x01, 0x02}));
    return true;
}

bool testMultipleFramesAndHeartbeat() {
    ssl12::FrameDecoder decoder;
    std::vector<ssl12::Frame> frames;
    const auto heartbeat = usbPacket({});
    CHECK(decoder.FeedUsbPacket(heartbeat.data(), heartbeat.size(), frames));
    CHECK(frames.empty());
    const auto packet = usbPacket({0xff, 0x01, 0x00, 0x01, 0xff, 0x02, 0x00, 0x02});
    CHECK(decoder.FeedUsbPacket(packet.data(), packet.size(), frames));
    CHECK(frames.size() == 2 && frames[0].opcode == 0x01 && frames[1].opcode == 0x02);
    return true;
}

bool testD2xxByteStream() {
    ssl12::FrameDecoder decoder;
    std::vector<ssl12::Frame> frames;
    const std::vector<std::uint8_t> bytes{0xff, 0x6c, 0x09, 0x05, 0x00, 0x0e, 0x00, 0x00,
        0x00, 0x01, 0x00, 0x01, 0x8a};
    CHECK(decoder.FeedStream(bytes.data(), 6, frames));
    CHECK(frames.empty());
    CHECK(decoder.FeedStream(bytes.data() + 6, bytes.size() - 6, frames));
    bool enabled = false;
    CHECK(frames.size() == 1 && ssl12::DecodeIoModeState(frames[0], enabled) && enabled);
    return true;
}

bool testRejectsInvalidPacketsAndFramesThenResynchronizes() {
    ssl12::FrameDecoder decoder;
    std::vector<ssl12::Frame> frames;
    const std::vector<std::uint8_t> badPacket{0x30, 0x60, 0xff, 0x01, 0x00, 0x01};
    CHECK(!decoder.FeedUsbPacket(badPacket.data(), badPacket.size(), frames));
    CHECK(frames.empty());
    // The invalid outer frame contains bytes that look like a valid empty frame.
    const auto packet = usbPacket({0xff, 0x03, 0x04, 0xff, 0x01, 0x00, 0x01, 0x00,
                                   0xff, 0x02, 0x00, 0x02});
    CHECK(decoder.FeedUsbPacket(packet.data(), packet.size(), frames));
    CHECK(frames.size() == 1 && frames[0].opcode == 0x02);
    CHECK(decoder.rejectedFrameCount() == 1);
    return true;
}

bool testRejectsOversizedOutboundPayload() {
    std::vector<std::uint8_t> payload(256, 0);
    std::vector<std::uint8_t> encoded;
    CHECK(!ssl12::EncodeFrame(0x6b, payload.data(), payload.size(), encoded));
    return true;
}

bool testMainMixCompilerMapsAnalogCenterPanToCapturedMatrixCells() {
    std::array<ssl12::MixerStripState, 8> strips{};
    for (auto& strip : strips) strip.faderDb.reset();
    strips[0].faderDb = 0.0;
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileMainMixer(strips, cells));
    CHECK(cells.size() == 16);
    CHECK(cells[0].instance == 8 && cells[1].instance == 38);
    constexpr std::uint32_t expectedMinus3Db = 23726566;
    CHECK(std::abs(static_cast<std::int64_t>(cells[0].linearGain) - expectedMinus3Db) <= 1);
    CHECK(cells[0].linearGain == cells[1].linearGain);
    return true;
}

bool testMainMixCompilerAppliesMuteAndSoloAndMapsPlaybackPairs() {
    std::array<ssl12::MixerStripState, 8> strips{};
    strips[0].faderDb = 0.0;
    strips[0].solo = true;
    strips[1].faderDb = 0.0;
    strips[4].faderDb = 0.0;
    strips[4].mute = true;
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileMainMixer(strips, cells));
    CHECK(cells.size() == 16);
    CHECK(cells[0].instance == 8 && cells[0].linearGain > 0);
    CHECK(cells[2].instance == 9 && cells[2].linearGain == 0);
    CHECK(cells[8].instance == 0 && cells[8].linearGain == 0);
    CHECK(cells[9].instance == 31 && cells[9].linearGain == 0);
    return true;
}

bool testMixerSendsUseOnlyThreeAuxiliaryBuses() {
    std::vector<ssl12::MatrixCell> cells;
    CHECK(ssl12::CompileSend(ssl12::MixerSource::Analog1, ssl12::MixerSendBus::HeadphoneA, 0.0, cells));
    CHECK(cells.size() == 2 && cells[0].instance == 128 && cells[1].instance == 158);
    CHECK(cells[0].linearGain == 23726566 && cells[1].linearGain == 23726566);
    CHECK(ssl12::CompileSend(ssl12::MixerSource::Playback34, ssl12::MixerSendBus::HeadphoneA, 0.0, cells));
    CHECK(cells.size() == 2 && cells[0].instance == 122 && cells[1].instance == 153);
    CHECK(cells[0].linearGain == (1u << 25) && cells[1].linearGain == (1u << 25));
    return true;
}

} // namespace

int main() {
    if (!testEncodeFrame() || !testEncodeIoModeWritesObservedOnHardware() || !testIoModeReadAndResponse() ||
        !testSampleRateReadRequestMatchesCapture() ||
        !testUserButtonAssignmentEncoding() ||
        !testReassemblesFrameAcrossUsbPackets() || !testMultipleFramesAndHeartbeat() || !testD2xxByteStream() ||
        !testRejectsInvalidPacketsAndFramesThenResynchronizes() || !testRejectsOversizedOutboundPayload() ||
        !testMainMixCompilerMapsAnalogCenterPanToCapturedMatrixCells() ||
        !testMainMixCompilerAppliesMuteAndSoloAndMapsPlaybackPairs() ||
        !testMixerSendsUseOnlyThreeAuxiliaryBuses()) return 1;
    std::puts("SSL 12 protocol tests passed");
    return 0;
}
