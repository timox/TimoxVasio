// Sonde de l'étape 2 : sert la carte son « TimoxVasio » en USB/IP et mesure les flux.
// Usage : UsbipAudioProbe [secondes] [tonalite]   (0 ou absent = jusqu'à Ctrl+C)
// Sortie Windows -> sonde : octets reçus et crête. Sonde -> micro Windows : tonalité 440 Hz.

#include "usbip_audio_device.h"

#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <mutex>
#include <string>
#include <thread>

int main(int argc, char** argv) {
    const int seconds = argc > 1 ? std::atoi(argv[1]) : 0;
    std::atomic<uint64_t> playedFrames{0};
    std::atomic<int> peak{0};
    std::atomic<uint64_t> capturedFrames{0};
    double phase = 0;
    std::mutex logMu;

    timox::usbip_audio::DeviceCallbacks cb;
    cb.playback = [&](const int16_t* s, size_t frames) {
        int p = peak.load();
        for (size_t i = 0; i < frames * 2; ++i) p = std::max(p, std::abs(int(s[i])));
        peak = p;
        playedFrames += frames;
    };
    // Sans argument « tonalite », le micro rend ce qui est joué sur « Retour micro ».
    if (argc > 2 && std::string(argv[2]) == "tonalite") cb.capture = [&](int16_t* s, size_t frames) {
        for (size_t i = 0; i < frames; ++i) {
            const int16_t v = static_cast<int16_t>(8000 * std::sin(phase));
            phase += 2 * 3.14159265358979 * 440 / 48000;
            if (phase > 2 * 3.14159265358979) phase -= 2 * 3.14159265358979;
            s[2 * i] = s[2 * i + 1] = v;
        }
        return true;
    };
    // Compté dans les deux modes : tonalité ou renvoi « Retour micro ».
    cb.captured = [&](size_t frames) { capturedFrames += frames; };
    cb.log = [&](const std::string& m) {
        std::lock_guard<std::mutex> l(logMu);
        std::printf("[usbip] %s\n", m.c_str());
        std::fflush(stdout);
    };

    timox::usbip_audio::UsbipAudioServer server(cb);
    if (!server.start()) return 1;
    for (int t = 1; seconds == 0 || t <= seconds; ++t) {
        std::this_thread::sleep_for(std::chrono::seconds(1));
        std::lock_guard<std::mutex> l(logMu);
        std::printf("t=%ds lecture=%llu trames (crete %d) enregistrement=%llu trames\n", t,
                    static_cast<unsigned long long>(playedFrames.load()), peak.exchange(0),
                    static_cast<unsigned long long>(capturedFrames.load()));
        std::fflush(stdout);
    }
    server.stop();
    return 0;
}
