#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace ssl12 {

struct Frame {
    std::uint8_t opcode = 0;
    std::vector<std::uint8_t> payload;
};

// Writes an SSL Control I/F frame (without the USB IN packet header).
bool EncodeFrame(std::uint8_t opcode, const std::uint8_t* payload, std::size_t size,
                 std::vector<std::uint8_t>& encoded);

// Encodes the hardware-captured I/O Mode setter (false = disabled, true = enabled).
bool EncodeIoModeSet(bool enabled, std::vector<std::uint8_t>& encoded);
// Encodes the hardware-captured read request for I/O Mode.
bool EncodeIoModeGet(std::vector<std::uint8_t>& encoded);
bool EncodeBoolGet(std::uint16_t control, std::uint16_t instance, std::vector<std::uint8_t>& encoded);
bool EncodeBoolSet(std::uint16_t control, std::uint16_t instance, bool value, std::vector<std::uint8_t>& encoded);
bool EncodeModeSet(std::uint16_t control, std::uint16_t instance, bool value, std::vector<std::uint8_t>& encoded);
bool EncodeContinuousSet(std::uint16_t control, std::uint16_t instance, std::uint32_t value,
                         std::vector<std::uint8_t>& encoded);
bool EncodeEnumSet(std::uint16_t control, std::uint16_t instance, std::uint16_t value,
                   std::vector<std::uint8_t>& encoded);
// Captured SSL 360 session initialization and keepalive frames.
bool EncodeSessionHandshake(std::uint8_t opcode, std::vector<std::uint8_t>& encoded);
bool EncodeSessionGroup(std::uint8_t group, std::vector<std::uint8_t>& encoded);
bool EncodeSessionFinalize(std::vector<std::uint8_t>& encoded);
bool EncodeKeepAlive(std::uint8_t sequence, std::vector<std::uint8_t>& encoded);
// Reads the I/O Mode boolean from a validated parameter-state response frame.
bool DecodeIoModeState(const Frame& frame, bool& enabled) noexcept;
bool DecodeBoolState(const Frame& frame, std::uint16_t control, std::uint16_t instance, bool& value) noexcept;

class FrameDecoder final {
public:
    // Accepts one 64-byte-or-shorter USB IN packet, strips its 0x31 header,
    // and appends every complete, checksum-valid frame to frames.
    bool FeedUsbPacket(const std::uint8_t* packet, std::size_t size, std::vector<Frame>& frames);
    // Accepts the byte stream returned by D2XX, which has USB packet status bytes removed.
    bool FeedStream(const std::uint8_t* bytes, std::size_t size, std::vector<Frame>& frames);
    std::size_t rejectedFrameCount() const noexcept { return rejectedFrameCount_; }

private:
    bool DecodeBuffered(std::vector<Frame>& frames);
    std::vector<std::uint8_t> buffered_;
    std::size_t rejectedFrameCount_ = 0;
};

} // namespace ssl12
