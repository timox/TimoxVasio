#pragma once

// Carte son USB Audio Class 1 servie en USB/IP sur 127.0.0.1.
// Windows la voit via usbip-win2 (pilotes signés Microsoft) et usbaudio.sys :
// TimoxVasio n'a aucun pilote à signer. Format fixe : stéréo, 48 kHz, 16 bits.

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>

namespace timox::usbip_audio {

struct DeviceCallbacks {
    // Windows -> TimoxVasio : audio joué sur « Haut-parleurs (TimoxVasio) ».
    std::function<void(const int16_t* interleaved, size_t frames)> playback;
    // TimoxVasio -> Windows : audio enregistré depuis « Microphone (TimoxVasio) ».
    std::function<void(int16_t* interleaved, size_t frames)> capture;
    std::function<void(const std::string&)> log;
};

class UsbipAudioServer {
public:
    static constexpr const char* kBusId = "1-1";
    static constexpr uint16_t kDefaultPort = 3240;

    explicit UsbipAudioServer(DeviceCallbacks callbacks);
    ~UsbipAudioServer();
    UsbipAudioServer(const UsbipAudioServer&) = delete;
    UsbipAudioServer& operator=(const UsbipAudioServer&) = delete;

    bool start(uint16_t port = kDefaultPort);
    void stop();

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

} // namespace timox::usbip_audio
