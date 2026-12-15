#pragma once

// Carte son USB Audio Class 1 servie en USB/IP sur 127.0.0.1.
// Windows la voit via usbip-win2 (pilotes signés Microsoft) et usbaudio.sys :
// TimoxVasio n'a aucun pilote à signer. Format fixe : stéréo, 48 kHz, 16 bits.
// Windows voit trois points de terminaison ordinaires, utilisables par les ponts WASAPI :
//   « Haut-parleurs (TimoxVasio) »  : les applications y jouent ; un pont loopback le copie dans le graphe.
//   « Retour micro (TimoxVasio) »   : un pont de rendu y envoie le graphe ; le serveur le renvoie tel quel...
//   « Microphone (TimoxVasio) »     : ...vers ce micro, que Discord, Zoom ou OBS sélectionnent.

#include <cstddef>
#include <cstdint>
#include <functional>
#include <memory>
#include <string>

namespace timox::usbip_audio {

struct DeviceCallbacks {
    // Windows -> TimoxVasio : audio joué sur « Haut-parleurs (TimoxVasio) ».
    std::function<void(const int16_t* interleaved, size_t frames)> playback;
    // Remplit « Microphone (TimoxVasio) ». Rend false pour garder le renvoi « Retour micro » -> « Microphone ».
    std::function<bool(int16_t* interleaved, size_t frames)> capture;
    // Appelé après chaque paquet rendu à « Microphone (TimoxVasio) », quelle que soit sa source (mesure).
    std::function<void(size_t frames)> captured;
    std::function<void(const std::string&)> log;
    // Appelé quand Windows importe la carte (true) puis quand la session USB/IP se termine (false).
    std::function<void(bool attached)> attachment;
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
