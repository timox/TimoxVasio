#include "ssl12_protocol.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace ssl12 {
namespace {

constexpr std::size_t kMaximumPayloadSize = 255;
constexpr std::size_t kUsbPacketSize = 64;
constexpr std::uint32_t kUnityGain = 1u << 25;
constexpr std::uint16_t kMatrixLayerStride = 30;
constexpr double kPi = 3.14159265358979323846;

struct SourceMap { std::uint8_t leftSlot, rightSlot; bool mono; };
constexpr SourceMap kSources[] = {
    {8, 8, true}, {9, 9, true}, {10, 10, true}, {11, 11, true},
    {0, 1, false}, {2, 3, false}, {4, 5, false}, {6, 7, false}
};
constexpr std::uint8_t kSendLayers[][2] = {{2, 3}, {4, 5}, {6, 7}};

bool linearGain(double db, std::uint32_t& value) noexcept {
    if (!std::isfinite(db) || db < -1000.0 || db > 12.0) return false;
    const auto gain = std::round(static_cast<double>(kUnityGain) * std::pow(10.0, db / 20.0));
    if (gain < 0.0 || gain > static_cast<double>((std::numeric_limits<std::uint32_t>::max)())) return false;
    value = static_cast<std::uint32_t>(gain);
    return true;
}

std::uint8_t checksum(std::uint8_t opcode, std::uint8_t size, const std::uint8_t* payload) noexcept {
    unsigned sum = opcode + size;
    for (std::size_t i = 0; i < size; ++i) sum += payload[i];
    return static_cast<std::uint8_t>(sum & 0xffu);
}

} // namespace

bool CompileMainMixer(const std::array<MixerStripState, 8>& strips, std::vector<MatrixCell>& cells) {
    cells.clear();
    const bool anySolo = std::any_of(strips.begin(), strips.end(), [](const auto& strip) { return strip.solo; });
    std::array<MatrixCell, 16> compiled{};
    std::size_t output = 0;
    for (std::size_t channel = 0; channel < strips.size(); ++channel) {
        const auto& strip = strips[channel];
        if (!std::isfinite(strip.pan) || strip.pan < -100.0 || strip.pan > 100.0 ||
            (strip.faderDb && (!std::isfinite(*strip.faderDb) || *strip.faderDb < -85.0 || *strip.faderDb > 12.0)))
            return false;
        const auto& source = kSources[channel];
        const bool audible = strip.faderDb && !strip.mute && (!anySolo || strip.solo);
        std::uint32_t left = 0, right = 0;
        if (audible) {
            double leftDb = *strip.faderDb, rightDb = *strip.faderDb;
            if (source.mono) {
                const double theta = (strip.pan + 100.0) / 200.0 * kPi / 2.0;
                const auto leftPan = std::cos(theta), rightPan = std::sin(theta);
                if (leftPan == 0.0) leftDb = -1000.0;
                else leftDb += 20.0 * std::log10(leftPan);
                if (rightPan == 0.0) rightDb = -1000.0;
                else rightDb += 20.0 * std::log10(rightPan);
            } else if (strip.pan != 0.0) {
                // Matches Douze's operational stereo-balance law; the source marks this law as presumed.
                const double attenuation = 20.0 * std::log10(std::max(
                    std::cos(std::abs(strip.pan) / 100.0 * kPi / 2.0), 1e-9));
                if (strip.pan > 0.0) leftDb += attenuation;
                else rightDb += attenuation;
            }
            if (!linearGain(leftDb, left) || !linearGain(rightDb, right)) return false;
        }
        compiled[output++] = {source.leftSlot, left};
        compiled[output++] = {static_cast<std::uint16_t>(kMatrixLayerStride + source.rightSlot), right};
    }
    cells.assign(compiled.begin(), compiled.end());
    return true;
}

bool CompileSend(MixerSource source, MixerSendBus bus, std::optional<double> levelDb,
                 std::vector<MatrixCell>& cells) {
    cells.clear();
    const auto sourceIndex = static_cast<std::size_t>(source);
    const auto busIndex = static_cast<std::size_t>(bus);
    if (sourceIndex >= std::size(kSources) || busIndex >= std::size(kSendLayers) ||
        (levelDb && (!std::isfinite(*levelDb) || *levelDb < -85.0 || *levelDb > 12.0))) return false;
    const auto& mapping = kSources[sourceIndex];
    double leftDb = levelDb.value_or(-1000.0), rightDb = leftDb;
    if (levelDb && mapping.mono) {
        constexpr double centerPanDb = -3.010299956639812;
        leftDb += centerPanDb;
        rightDb += centerPanDb;
    }
    std::uint32_t left = 0, right = 0;
    if (!linearGain(leftDb, left) || !linearGain(rightDb, right)) return false;
    const auto leftInstance = static_cast<std::uint16_t>(kMatrixLayerStride * kSendLayers[busIndex][0] + mapping.leftSlot);
    const auto rightInstance = static_cast<std::uint16_t>(kMatrixLayerStride * kSendLayers[busIndex][1] + mapping.rightSlot);
    cells = {{leftInstance, left}, {rightInstance, right}};
    return true;
}

bool EncodeFrame(std::uint8_t opcode, const std::uint8_t* payload, std::size_t size,
                 std::vector<std::uint8_t>& encoded) {
    encoded.clear();
    if (size > kMaximumPayloadSize || (size != 0 && payload == nullptr)) return false;
    encoded.reserve(size + 4);
    encoded.push_back(0xff);
    encoded.push_back(opcode);
    encoded.push_back(static_cast<std::uint8_t>(size));
    if (size != 0) encoded.insert(encoded.end(), payload, payload + size);
    encoded.push_back(checksum(opcode, static_cast<std::uint8_t>(size), payload));
    return true;
}

bool EncodeIoModeSet(bool enabled, std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x07, 0x00, 0x0e, 0x00, 0x00, 0x00,
                                 static_cast<std::uint8_t>(enabled)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeIoModeGet(std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x03, 0x00, 0x0e, 0x00, 0x00, 0x00};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeBoolGet(std::uint16_t control, std::uint16_t instance, std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x03, 0x00, static_cast<std::uint8_t>(control),
        static_cast<std::uint8_t>(control >> 8), static_cast<std::uint8_t>(instance),
        static_cast<std::uint8_t>(instance >> 8)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeBoolSet(std::uint16_t control, std::uint16_t instance, bool value,
                   std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x04, 0x00, static_cast<std::uint8_t>(control),
        static_cast<std::uint8_t>(control >> 8), static_cast<std::uint8_t>(instance),
        static_cast<std::uint8_t>(instance >> 8), static_cast<std::uint8_t>(value)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeModeSet(std::uint16_t control, std::uint16_t instance, bool value,
                   std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x07, 0x00, static_cast<std::uint8_t>(control),
        static_cast<std::uint8_t>(control >> 8), static_cast<std::uint8_t>(instance),
        static_cast<std::uint8_t>(instance >> 8), static_cast<std::uint8_t>(value)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeContinuousSet(std::uint16_t control, std::uint16_t instance, std::uint32_t value,
                         std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x06, 0x00, static_cast<std::uint8_t>(control),
        static_cast<std::uint8_t>(control >> 8), static_cast<std::uint8_t>(instance),
        static_cast<std::uint8_t>(instance >> 8), static_cast<std::uint8_t>(value),
        static_cast<std::uint8_t>(value >> 8), static_cast<std::uint8_t>(value >> 16),
        static_cast<std::uint8_t>(value >> 24)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeEnumSet(std::uint16_t control, std::uint16_t instance, std::uint16_t value,
                   std::vector<std::uint8_t>& encoded) {
    const std::uint8_t payload[]{0x08, 0x00, static_cast<std::uint8_t>(control),
        static_cast<std::uint8_t>(control >> 8), static_cast<std::uint8_t>(instance),
        static_cast<std::uint8_t>(instance >> 8), static_cast<std::uint8_t>(value),
        static_cast<std::uint8_t>(value >> 8)};
    return EncodeFrame(0x6b, payload, sizeof(payload), encoded);
}

bool EncodeSessionHandshake(std::uint8_t opcode, std::vector<std::uint8_t>& encoded) {
    switch (opcode) {
    case 0x01: case 0x02: case 0x05: case 0x4b: case 0x4e:
        return EncodeFrame(opcode, nullptr, 0, encoded);
    default:
        encoded.clear();
        return false;
    }
}

bool EncodeSessionGroup(std::uint8_t group, std::vector<std::uint8_t>& encoded) {
    if (group >= 36) { encoded.clear(); return false; }
    const std::uint8_t payload[]{0x01, group, 0x00, 0x00};
    return EncodeFrame(0x13, payload, sizeof(payload), encoded);
}

bool EncodeSessionFinalize(std::vector<std::uint8_t>& encoded) {
    const std::uint8_t first[]{0x10, 0x00};
    std::vector<std::uint8_t> second;
    if (!EncodeFrame(0x1f, first, sizeof(first), encoded)) return false;
    const std::uint8_t last[]{0x4c, 0x00};
    if (!EncodeFrame(0x14, last, sizeof(last), second)) return false;
    encoded.insert(encoded.end(), second.begin(), second.end());
    return true;
}

bool EncodeKeepAlive(std::uint8_t sequence, std::vector<std::uint8_t>& encoded) {
    if (sequence > 3) { encoded.clear(); return false; }
    return EncodeFrame(0x1b, &sequence, 1, encoded);
}

bool DecodeIoModeState(const Frame& frame, bool& enabled) noexcept {
    const auto& payload = frame.payload;
    if (frame.opcode != 0x6c || payload.size() != 9 || payload[0] != 0x05 || payload[1] != 0x00 ||
        payload[2] != 0x0e || payload[3] != 0x00 || payload[4] != 0x00 || payload[5] != 0x00 ||
        payload[6] > 1 || payload[7] > 1 || payload[8] != 1) return false;
    enabled = payload[6] != 0;
    return true;
}

bool DecodeBoolState(const Frame& frame, std::uint16_t control, std::uint16_t instance, bool& value) noexcept {
    const auto& payload = frame.payload;
    if (frame.opcode != 0x6c || payload.size() != 9 || payload[0] != 0x05 || payload[1] != 0x00 ||
        payload[2] != static_cast<std::uint8_t>(control) || payload[3] != static_cast<std::uint8_t>(control >> 8) ||
        payload[4] != static_cast<std::uint8_t>(instance) || payload[5] != static_cast<std::uint8_t>(instance >> 8) ||
        payload[6] > 1 || payload[7] > 1 || payload[8] != 1) return false;
    value = payload[6] != 0;
    return true;
}

bool FrameDecoder::FeedUsbPacket(const std::uint8_t* packet, std::size_t size,
                                std::vector<Frame>& frames) {
    if (packet == nullptr || size < 2 || size > kUsbPacketSize || packet[0] != 0x31 ||
        (packet[1] != 0x60 && packet[1] != 0x00)) return false;

    if (size > 2) buffered_.insert(buffered_.end(), packet + 2, packet + size);
    return DecodeBuffered(frames);
}

bool FrameDecoder::FeedStream(const std::uint8_t* bytes, std::size_t size, std::vector<Frame>& frames) {
    if (size != 0 && bytes == nullptr) return false;
    if (size > 65536) return false;
    if (size != 0) buffered_.insert(buffered_.end(), bytes, bytes + size);
    return DecodeBuffered(frames);
}

bool FrameDecoder::DecodeBuffered(std::vector<Frame>& frames) {
    for (;;) {
        const auto start = std::find(buffered_.begin(), buffered_.end(), 0xff);
        if (start == buffered_.end()) {
            buffered_.clear();
            return true;
        }
        if (start != buffered_.begin()) buffered_.erase(buffered_.begin(), start);
        if (buffered_.size() < 3) return true;

        const auto payloadSize = static_cast<std::size_t>(buffered_[2]);
        const auto frameSize = payloadSize + 4;
        if (buffered_.size() < frameSize) return true;
        const auto expected = checksum(buffered_[1], buffered_[2], buffered_.data() + 3);
        if (buffered_[frameSize - 1] != expected) {
            buffered_.erase(buffered_.begin(), buffered_.begin() + static_cast<std::ptrdiff_t>(frameSize));
            ++rejectedFrameCount_;
            continue;
        }

        Frame frame;
        frame.opcode = buffered_[1];
        frame.payload.assign(buffered_.begin() + 3, buffered_.begin() + static_cast<std::ptrdiff_t>(frameSize - 1));
        frames.push_back(std::move(frame));
        buffered_.erase(buffered_.begin(), buffered_.begin() + static_cast<std::ptrdiff_t>(frameSize));
    }
}

} // namespace ssl12
