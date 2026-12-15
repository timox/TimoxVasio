#pragma once
// Carte son virtuelle USB/IP <-> flux audio natif du graphe (nœud « Windows »).
// L'échange relie le fil de l'ordonnanceur USB/IP (côté carte) au fil du
// NativeAudioBackend (côté graphe). Aucune méthode n'est appelée depuis un
// rappel du graphe ; un simple verrou suffit (paquets de 1 ms).
#include "native_audio_transport.h"
#include <chrono>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <memory>
#include <mutex>

namespace timox::usbip_audio {

class AudioExchange {
public:
    static constexpr std::size_t kMaxBufferedFrames = 48000 / 5; // 200 ms
    static AudioExchange& Instance();

    // Côté carte (fil USB/IP).
    void SetAttached(bool attached);
    void PushPlayback(const int16_t* interleaved, std::size_t frames);
    // false si aucun flux natif n'est ouvert : la carte garde son renvoi « Retour micro ».
    bool PullCapture(int16_t* interleaved, std::size_t frames);

    // Côté graphe (fil du NativeAudioBackend).
    bool Attached() const;
    bool OpenStream(std::uint64_t& generation);
    void CloseStream();
    std::size_t ReadPlayback(int16_t* interleaved, std::size_t maxFrames);
    bool WriteCapture(const int16_t* interleaved, std::size_t frames);
    void Counters(std::uint64_t (&counters)[3]) const;

private:
    mutable std::mutex mutex_;
    bool attached_ = false;
    bool streamOpen_ = false;
    std::uint64_t generation_ = 0;
    std::deque<int16_t> playback_, capture_;
    std::chrono::steady_clock::time_point lastPull_{};
    std::uint64_t playbackDropped_ = 0, captureDropped_ = 0, captureSilenced_ = 0;
};

// Transport natif servi par la carte USB/IP (48 kHz, stéréo, PCM32 sur le fil).
std::unique_ptr<INativeAudioTransport> CreateUsbipNativeAudioTransport(AudioExchange& exchange = AudioExchange::Instance());

} // namespace timox::usbip_audio
