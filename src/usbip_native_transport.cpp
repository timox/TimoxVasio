#include "usbip_native_transport.h"
#include "native_audio_packet_validation.h"
#include <algorithm>
#include <atomic>
#include <cstring>
#include <vector>

namespace timox::usbip_audio {

AudioExchange& AudioExchange::Instance() {
    static AudioExchange exchange;
    return exchange;
}

void AudioExchange::SetAttached(bool attached) {
    std::lock_guard<std::mutex> lock(mutex_);
    attached_ = attached;
    playback_.clear();
    capture_.clear();
}

void AudioExchange::PushPlayback(const int16_t* interleaved, std::size_t frames) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!streamOpen_) return;
    playback_.insert(playback_.end(), interleaved, interleaved + frames * 2);
    if (playback_.size() > kMaxBufferedFrames * 2) {
        const auto excess = playback_.size() - kMaxBufferedFrames * 2;
        playback_.erase(playback_.begin(), playback_.begin() + excess);
        playbackDropped_ += excess / 2;
    }
}

bool AudioExchange::PullCapture(int16_t* interleaved, std::size_t frames) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!streamOpen_) return false;
    // Micro rouvert après une pause : ne pas rejouer l'audio accumulé pendant qu'aucune appli n'écoutait.
    const auto now = std::chrono::steady_clock::now();
    if (now - lastPull_ > std::chrono::milliseconds(100)) {
        captureDropped_ += capture_.size() / 2;
        capture_.clear();
    }
    lastPull_ = now;
    const auto available = std::min(frames * 2, capture_.size());
    std::copy(capture_.begin(), capture_.begin() + available, interleaved);
    capture_.erase(capture_.begin(), capture_.begin() + available);
    if (available < frames * 2) {
        std::fill(interleaved + available, interleaved + frames * 2, int16_t{0});
        captureSilenced_ += frames - available / 2;
    }
    return true;
}

bool AudioExchange::Attached() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return attached_;
}

bool AudioExchange::OpenStream(std::uint64_t& generation) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (!attached_ || streamOpen_) return false;
    streamOpen_ = true;
    generation = ++generation_;
    playback_.clear();
    capture_.clear();
    return true;
}

void AudioExchange::CloseStream() {
    std::lock_guard<std::mutex> lock(mutex_);
    streamOpen_ = false;
    playback_.clear();
    capture_.clear();
}

std::size_t AudioExchange::ReadPlayback(int16_t* interleaved, std::size_t maxFrames) {
    std::lock_guard<std::mutex> lock(mutex_);
    const auto samples = std::min(maxFrames, playback_.size() / 2) * 2;
    std::copy(playback_.begin(), playback_.begin() + samples, interleaved);
    playback_.erase(playback_.begin(), playback_.begin() + samples);
    return samples / 2;
}

bool AudioExchange::WriteCapture(const int16_t* interleaved, std::size_t frames) {
    std::lock_guard<std::mutex> lock(mutex_);
    // Jamais de contre-pression vers le graphe : micro inactif, on garde seulement les 200 ms les plus récentes.
    capture_.insert(capture_.end(), interleaved, interleaved + frames * 2);
    if (capture_.size() > kMaxBufferedFrames * 2) {
        const auto excess = capture_.size() - kMaxBufferedFrames * 2;
        capture_.erase(capture_.begin(), capture_.begin() + excess);
        captureDropped_ += excess / 2;
    }
    return true;
}

void AudioExchange::Counters(std::uint64_t (&counters)[3]) const {
    std::lock_guard<std::mutex> lock(mutex_);
    counters[0] = playbackDropped_;
    counters[1] = captureDropped_;
    counters[2] = captureSilenced_;
}

namespace {

void Put(unsigned char* packet, std::size_t offset, std::uint64_t value, unsigned width) {
    for (unsigned index = 0; index < width; ++index)
        packet[offset + index] = static_cast<unsigned char>(value >> (index * 8));
}

class UsbipNativeTransport final : public INativeAudioTransport {
public:
    explicit UsbipNativeTransport(AudioExchange& exchange) : exchange_(exchange) {}
    ~UsbipNativeTransport() override { Close(); }

    NativeTransferResult Open(NativeSessionInfo& session) noexcept override {
        if (cancelled_.load()) return {NativeTransferCode::Cancelled};
        if (open_) return {NativeTransferCode::OwnedElsewhere};
        if (!exchange_.Attached()) return {NativeTransferCode::Unavailable};
        std::uint64_t generation = 0;
        if (!exchange_.OpenStream(generation)) return {NativeTransferCode::OwnedElsewhere};
        open_ = true;
        generation_ = generation;
        sequence_ = 0;
        session.wireGeneration = generation;
        return {NativeTransferCode::Ok};
    }

    NativeTransferResult ReadRender(std::uint32_t maxFrames, void* packet, std::uint32_t capacity) noexcept override {
        if (cancelled_.load()) return {NativeTransferCode::Cancelled};
        if (!open_) return {NativeTransferCode::Failed};
        if (!exchange_.Attached()) return {NativeTransferCode::Removed};
        maxFrames = std::min<std::uint32_t>(maxFrames, TIMOX_NATIVE_MAX_FRAMES);
        if (capacity < TIMOX_NATIVE_HEADER_BYTES) return {NativeTransferCode::InvalidPacket};
        maxFrames = std::min<std::uint32_t>(maxFrames, (capacity - TIMOX_NATIVE_HEADER_BYTES) / (TIMOX_NATIVE_CHANNELS * 4));
        samples_.resize(static_cast<std::size_t>(maxFrames) * 2);
        const auto frames = static_cast<std::uint32_t>(exchange_.ReadPlayback(samples_.data(), maxFrames));
        if (!frames) return {NativeTransferCode::Empty};
        auto* bytes = static_cast<unsigned char*>(packet);
        std::memset(bytes, 0, TIMOX_NATIVE_HEADER_BYTES);
        Put(bytes, 0, 0x41575654u, 4);
        Put(bytes, 4, TIMOX_NATIVE_HEADER_BYTES, 4);
        Put(bytes, 8, 1, 2);
        Put(bytes, 12, TIMOX_NATIVE_RENDER_PACKET, 2);
        Put(bytes, 14, TIMOX_NATIVE_FROM_WINDOWS_RENDER, 2);
        Put(bytes, 16, generation_, 8);
        Put(bytes, 24, ++sequence_, 8);
        Put(bytes, 40, frames, 4);
        Put(bytes, 44, TIMOX_NATIVE_SAMPLE_RATE, 4);
        Put(bytes, 48, TIMOX_NATIVE_CHANNELS, 2);
        Put(bytes, 50, TIMOX_NATIVE_PCM_S32, 2);
        Put(bytes, 52, frames * TIMOX_NATIVE_CHANNELS * 4u, 4);
        for (std::uint32_t sample = 0; sample < frames * 2; ++sample)
            Put(bytes, TIMOX_NATIVE_HEADER_BYTES + sample * 4,
                static_cast<std::uint32_t>(static_cast<std::int32_t>(samples_[sample]) * 65536), 4);
        return {NativeTransferCode::Ok, TIMOX_NATIVE_HEADER_BYTES + frames * TIMOX_NATIVE_CHANNELS * 4u};
    }

    NativeTransferResult WriteCapture(const void* packet, std::uint32_t bytes) noexcept override {
        if (cancelled_.load()) return {NativeTransferCode::Cancelled};
        if (!open_) return {NativeTransferCode::Failed};
        if (!exchange_.Attached()) return {NativeTransferCode::Removed};
        const auto result = timox_native::ValidatePacket(packet, bytes,
            {generation_, TIMOX_NATIVE_TO_WINDOWS_CAPTURE, TIMOX_NATIVE_MAX_FRAMES});
        if (result.error != timox_native::PacketError::None) return {NativeTransferCode::InvalidPacket};
        const auto* data = static_cast<const unsigned char*>(packet);
        samples_.resize(static_cast<std::size_t>(result.metadata.frames) * 2);
        for (std::uint32_t sample = 0; sample < result.metadata.frames * 2; ++sample) {
            const auto raw = static_cast<std::int32_t>(static_cast<std::uint32_t>(
                timox_native::detail::ReadLittleEndian(data, TIMOX_NATIVE_HEADER_BYTES + sample * 4, 4)));
            samples_[sample] = static_cast<int16_t>(raw >> 16);
        }
        if (!exchange_.WriteCapture(samples_.data(), result.metadata.frames)) return {NativeTransferCode::Full};
        return {NativeTransferCode::Ok, bytes};
    }

    NativeTransferResult ReadStatus(std::uint64_t (&counters)[3]) noexcept override {
        if (!open_) return {NativeTransferCode::Failed};
        exchange_.Counters(counters);
        return {NativeTransferCode::Ok};
    }

    void RequestCancel() noexcept override { cancelled_.store(true); }

    void Close() noexcept override {
        if (!open_) return;
        open_ = false;
        exchange_.CloseStream();
    }

private:
    AudioExchange& exchange_;
    std::atomic<bool> cancelled_{false};
    bool open_ = false;
    std::uint64_t generation_ = 0, sequence_ = 0;
    std::vector<int16_t> samples_;
};

} // namespace

std::unique_ptr<INativeAudioTransport> CreateUsbipNativeAudioTransport(AudioExchange& exchange) {
    return std::make_unique<UsbipNativeTransport>(exchange);
}

} // namespace timox::usbip_audio
