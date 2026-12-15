#include "usbip_audio_device.h"

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <timeapi.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <map>
#include <mutex>
#include <thread>
#include <vector>

namespace timox::usbip_audio {
namespace {

using Clock = std::chrono::steady_clock;
using Bytes = std::vector<uint8_t>;

// --- Protocole USB/IP (champs en big-endian) ---------------------------------
constexpr uint16_t kUsbipVersion = 0x0111;
constexpr uint16_t kOpReqDevlist = 0x8005, kOpRepDevlist = 0x0005;
constexpr uint16_t kOpReqImport = 0x8003, kOpRepImport = 0x0003;
constexpr uint32_t kCmdSubmit = 1, kCmdUnlink = 2, kRetSubmit = 3, kRetUnlink = 4;
constexpr uint32_t kDirOut = 0, kDirIn = 1;
constexpr size_t kUrbHeaderSize = 48;
constexpr size_t kIsoDescSize = 16;
constexpr uint32_t kMaxIsoPackets = 1024;
constexpr int32_t kStatusUnlinked = -104; // -ECONNRESET
constexpr uint32_t kSpeedFull = 2;

// --- Carte son UAC1 : stéréo, 48 kHz, 16 bits, full-speed -------------------
constexpr size_t kBytesPerFrame = 4;
constexpr size_t kFramesPerPacket = 48; // 1 ms à 48 kHz
constexpr uint32_t kMaxPacketSize = 192; // wMaxPacketSize des deux points de terminaison
constexpr auto kMaxQueuedAudio = std::chrono::seconds(2); // file isochrone bornée par direction
constexpr uint32_t kPlaybackEp = 1;     // 0x01 « Haut-parleurs », isochrone adaptatif
constexpr uint32_t kCaptureEp = 2;      // 0x82 « Microphone », isochrone asynchrone
constexpr uint32_t kReturnEp = 3;       // 0x03 « Retour micro », renvoyé tel quel vers le micro
constexpr uint32_t kEndpointCount = 4;
constexpr size_t kMaxReturnFrames = 4800; // 100 ms d'avance au plus entre retour et micro
constexpr auto kMaxReturnAge = std::chrono::milliseconds(100); // retour plus ancien : jeté, le micro rend du silence
constexpr uint8_t kInterfaceCount = 4;  // contrôle, sortie, entrée, retour micro

// VID 0x1209 / PID 0x0001 : identifiant de test pid.codes, à remplacer avant diffusion.
const Bytes kDeviceDescriptor = {
    18, 0x01, 0x10, 0x01, 0x00, 0x00, 0x00, 64,
    0x09, 0x12, 0x01, 0x00, 0x00, 0x01,
    1, 2, 3, 1,
};

const Bytes kConfigDescriptor = {
    // Configuration : 248 octets, 4 interfaces, alimentée par le bus, 100 mA
    9, 0x02, 248, 0, kInterfaceCount, 1, 0, 0x80, 50,
    // Interface 0 : Audio Control
    9, 0x04, 0, 0, 0, 0x01, 0x01, 0, 0,
    11, 0x24, 0x01, 0x00, 0x01, 74, 0, 3, 1, 2, 3,           // en-tête AC, 3 interfaces de flux
    12, 0x24, 0x02, 1, 0x01, 0x01, 0, 2, 0x03, 0x00, 0, 0,   // IT1 : flux USB (sortie Windows)
    9, 0x24, 0x03, 2, 0x01, 0x03, 0, 1, 0,                   // OT2 : haut-parleur
    12, 0x24, 0x02, 3, 0x01, 0x02, 0, 2, 0x03, 0x00, 0, 0,   // IT3 : microphone
    9, 0x24, 0x03, 4, 0x01, 0x01, 0, 3, 0,                   // OT4 : flux USB (micro Windows)
    12, 0x24, 0x02, 5, 0x01, 0x01, 0, 2, 0x03, 0x00, 0, 0,   // IT5 : flux USB (retour micro)
    9, 0x24, 0x03, 6, 0x03, 0x06, 0, 5, 4,                   // OT6 : connecteur de ligne « Retour micro »
    // Interface 1 : flux de lecture (Windows -> TimoxVasio)
    9, 0x04, 1, 0, 0, 0x01, 0x02, 0, 0,
    9, 0x04, 1, 1, 1, 0x01, 0x02, 0, 0,
    7, 0x24, 0x01, 1, 1, 0x01, 0x00,                         // lié à IT1, PCM
    11, 0x24, 0x02, 0x01, 2, 2, 16, 1, 0x80, 0xBB, 0x00,     // type I, 2 canaux, 16 bits, 48 kHz
    9, 0x05, 0x01, 0x09, 192, 0, 1, 0, 0,                    // EP 0x01 iso adaptatif, 192 octets, 1 ms
    7, 0x25, 0x01, 0x00, 0, 0, 0,
    // Interface 2 : flux d'enregistrement (TimoxVasio -> Windows)
    9, 0x04, 2, 0, 0, 0x01, 0x02, 0, 0,
    9, 0x04, 2, 1, 1, 0x01, 0x02, 0, 0,
    7, 0x24, 0x01, 4, 1, 0x01, 0x00,                         // lié à OT4, PCM
    11, 0x24, 0x02, 0x01, 2, 2, 16, 1, 0x80, 0xBB, 0x00,
    9, 0x05, 0x82, 0x05, 192, 0, 1, 0, 0,                    // EP 0x82 iso asynchrone, 192 octets, 1 ms
    7, 0x25, 0x01, 0x00, 0, 0, 0,
    // Interface 3 : retour micro (graphe TimoxVasio -> Microphone)
    9, 0x04, 3, 0, 0, 0x01, 0x02, 0, 0,
    9, 0x04, 3, 1, 1, 0x01, 0x02, 0, 0,
    7, 0x24, 0x01, 5, 1, 0x01, 0x00,                         // lié à IT5, PCM
    11, 0x24, 0x02, 0x01, 2, 2, 16, 1, 0x80, 0xBB, 0x00,
    9, 0x05, 0x03, 0x09, 192, 0, 1, 0, 0,                    // EP 0x03 iso adaptatif
    7, 0x25, 0x01, 0x00, 0, 0, 0,
};

Bytes stringDescriptor(uint8_t index) {
    if (index == 0) return {4, 0x03, 0x09, 0x04};
    const char* text = index == 1 ? "Timox" : index == 2 ? "TimoxVasio" : index == 3 ? "TVUSB0001" :
                       index == 4 ? "Retour micro" : nullptr;
    if (!text) return {};
    Bytes d{0, 0x03};
    for (const char* c = text; *c; ++c) { d.push_back(static_cast<uint8_t>(*c)); d.push_back(0); }
    d[0] = static_cast<uint8_t>(d.size());
    return d;
}

void put16(Bytes& b, uint16_t v) { b.push_back(v >> 8); b.push_back(v & 0xFF); }
void put32(Bytes& b, uint32_t v) { for (int s = 24; s >= 0; s -= 8) b.push_back((v >> s) & 0xFF); }
uint32_t get32(const uint8_t* p) { return (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) | (uint32_t(p[2]) << 8) | p[3]; }
void set32(uint8_t* p, uint32_t v) { p[0] = v >> 24; p[1] = (v >> 16) & 0xFF; p[2] = (v >> 8) & 0xFF; p[3] = v & 0xFF; }

void putFixed(Bytes& b, const char* text, size_t size) {
    const size_t n = std::min(std::strlen(text), size - 1);
    b.insert(b.end(), text, text + n);
    b.insert(b.end(), size - n, 0);
}

void putExportedDevice(Bytes& b, bool withInterfaces) {
    putFixed(b, "/sys/devices/pci0000:00/0000:00:01.0/usb1/1-1", 256);
    putFixed(b, UsbipAudioServer::kBusId, 32);
    put32(b, 1); // busnum
    put32(b, 2); // devnum
    put32(b, kSpeedFull);
    put16(b, 0x1209); put16(b, 0x0001); put16(b, 0x0100);
    b.insert(b.end(), {0, 0, 0, 1, 1, kInterfaceCount});
    if (withInterfaces) {
        b.insert(b.end(), {0x01, 0x01, 0, 0});
        b.insert(b.end(), {0x01, 0x02, 0, 0});
        b.insert(b.end(), {0x01, 0x02, 0, 0});
        b.insert(b.end(), {0x01, 0x02, 0, 0});
    }
}

bool recvAll(SOCKET s, void* buf, size_t n) {
    auto* p = static_cast<char*>(buf);
    while (n) {
        const int r = recv(s, p, static_cast<int>(std::min<size_t>(n, 1 << 20)), 0);
        if (r <= 0) return false;
        p += r; n -= r;
    }
    return true;
}

bool sendAll(SOCKET s, const Bytes& b) {
    const char* p = reinterpret_cast<const char*>(b.data());
    size_t n = b.size();
    while (n) {
        const int r = send(s, p, static_cast<int>(n), 0);
        if (r <= 0) return false;
        p += r; n -= r;
    }
    return true;
}

// --- Session importée : traite les URB d'un appareil attaché ---------------
class Session {
public:
    Session(SOCKET s, const DeviceCallbacks& cb) : sock_(s), cb_(cb) {}

    void run() {
        std::thread scheduler([this] { scheduleIso(); });
        uint8_t h[kUrbHeaderSize];
        while (recvAll(sock_, h, sizeof h)) {
            const uint32_t cmd = get32(h), seq = get32(h + 4);
            if (cmd == kCmdUnlink) { unlink(seq, get32(h + 20)); continue; }
            if (cmd != kCmdSubmit) { log("commande USB/IP inconnue " + std::to_string(cmd)); break; }
            if (!submit(h)) break;
        }
        { std::lock_guard<std::mutex> l(qMu_); closing_ = true; }
        qCv_.notify_all();
        scheduler.join();
    }

private:
    struct IsoUrb { uint32_t ep = 0, dir = 0, packets = 0, xferLen = 0; Bytes payload, desc; Clock::time_point due; };

    void log(const std::string& m) { if (cb_.log) cb_.log(m); }

    bool submit(const uint8_t* h) {
        const uint32_t seq = get32(h + 4), dir = get32(h + 12), ep = get32(h + 16);
        const uint32_t xferLen = get32(h + 24), packets = get32(h + 32);
        if (dir > kDirIn) { log("direction USB/IP invalide " + std::to_string(dir)); return false; }
        const bool knownEp = ep == 0 || (dir == kDirOut ? (ep == kPlaybackEp || ep == kReturnEp) : ep == kCaptureEp);
        if (!knownEp) { log("point de terminaison inconnu " + std::to_string(ep)); return false; }
        if (ep != 0 && (packets == 0 || packets > kMaxIsoPackets)) { log("nombre de paquets isochrones invalide"); return false; }
        if (xferLen > (ep == 0 ? 0xFFFFu : packets * kMaxPacketSize)) { log("longueur de transfert invalide " + std::to_string(xferLen)); return false; }
        Bytes payload;
        if (dir == kDirOut && xferLen) {
            payload.resize(xferLen);
            if (!recvAll(sock_, payload.data(), xferLen)) return false;
        }
        if (ep == 0) return control(seq, h + 40, payload);

        IsoUrb u{ep, dir, packets, xferLen, std::move(payload), Bytes(packets * kIsoDescSize), {}};
        if (!recvAll(sock_, u.desc.data(), u.desc.size())) return false;
        uint64_t total = 0;
        for (uint32_t i = 0; i < packets; ++i) {
            const uint8_t* d = u.desc.data() + i * kIsoDescSize;
            const uint32_t offset = get32(d), length = get32(d + 4);
            total += length;
            if (length > kMaxPacketSize || uint64_t(offset) + length > xferLen || total > xferLen) {
                log("descripteur de paquet isochrone invalide"); return false;
            }
        }
        {
            // Cadence réelle : chaque paquet dure 1 ms, l'URB se termine après tous ses paquets.
            std::lock_guard<std::mutex> l(qMu_);
            Clock::time_point& due = due_[ep]; // cadence propre à chaque point de terminaison
            const Clock::time_point now = Clock::now();
            if (due > now + kMaxQueuedAudio) { log("file audio pleine : session fermee"); return false; }
            due = std::max(due, now) + std::chrono::milliseconds(packets);
            u.due = due;
            pending_.emplace(seq, std::move(u));
        }
        qCv_.notify_all();
        return true;
    }

    bool control(uint32_t seq, const uint8_t* setup, const Bytes&) {
        const uint8_t bm = setup[0], req = setup[1];
        const uint16_t value = setup[2] | (setup[3] << 8), index = setup[4] | (setup[5] << 8), length = setup[6] | (setup[7] << 8);
        Bytes data;
        if ((bm & 0x60) == 0) { // requêtes standard
            switch (req) {
            case 0x00: data = {0, 0}; break;                                  // GET_STATUS
            case 0x06:                                                       // GET_DESCRIPTOR
                switch (value >> 8) {
                case 1: data = kDeviceDescriptor; break;
                case 2: data = kConfigDescriptor; break;
                case 3: data = stringDescriptor(value & 0xFF); break;
                }
                break;
            case 0x08: data = {1}; break;                                     // GET_CONFIGURATION
            case 0x0A: data = {alt_[std::min<uint16_t>(index & 0xFF, kInterfaceCount - 1)]}; break; // GET_INTERFACE
            case 0x0B:                                                       // SET_INTERFACE
                if ((index & 0xFF) < kInterfaceCount) {
                    alt_[index & 0xFF] = static_cast<uint8_t>(value);
                    log("interface " + std::to_string(index & 0xFF) + " -> alt " + std::to_string(value) +
                        ((index & 0xFF) == 1 ? " (lecture)" : (index & 0xFF) == 2 ? " (enregistrement)" : ""));
                }
                break;
            }
        } else {
            log("requete de classe ignoree bm=" + std::to_string(bm) + " req=" + std::to_string(req));
        }
        if (data.size() > length) data.resize(length);
        return sendRet(seq, data, static_cast<uint32_t>(data.size()), 0, nullptr);
    }

    void unlink(uint32_t seq, uint32_t target) {
        int32_t status = 0;
        {
            std::lock_guard<std::mutex> l(qMu_);
            auto it = pending_.find(target);
            if (it != pending_.end()) {
                const uint32_t ep = it->second.ep;
                pending_.erase(it);
                status = kStatusUnlinked;
                // L'échéance du flux repart des URB restants, pas du retard annulé.
                Clock::time_point last{};
                for (const auto& p : pending_) if (p.second.ep == ep) last = std::max(last, p.second.due);
                due_[ep] = last;
            }
        }
        Bytes b;
        put32(b, kRetUnlink); put32(b, seq); put32(b, 0); put32(b, 0); put32(b, 0);
        put32(b, static_cast<uint32_t>(status));
        b.insert(b.end(), 24, 0);
        std::lock_guard<std::mutex> l(writeMu_);
        sendAll(sock_, b);
    }

    bool sendRet(uint32_t seq, const Bytes& data, uint32_t actual, uint32_t packets, const Bytes* iso) {
        Bytes b;
        put32(b, kRetSubmit); put32(b, seq); put32(b, 0); put32(b, 0); put32(b, 0);
        put32(b, 0);        // status
        put32(b, actual);
        put32(b, 0);        // start_frame
        put32(b, packets);
        put32(b, 0);        // error_count
        b.insert(b.end(), 8, 0);
        b.insert(b.end(), data.begin(), data.end());
        if (iso) b.insert(b.end(), iso->begin(), iso->end());
        std::lock_guard<std::mutex> l(writeMu_);
        return sendAll(sock_, b);
    }

    void scheduleIso() {
        std::unique_lock<std::mutex> l(qMu_);
        while (!closing_) {
            if (pending_.empty()) { qCv_.wait(l); continue; }
            auto next = std::min_element(pending_.begin(), pending_.end(),
                                         [](const auto& a, const auto& b) { return a.second.due < b.second.due; });
            const Clock::time_point due = next->second.due; // copie : unlink() peut effacer l'URB pendant l'attente
            if (Clock::now() < due) { qCv_.wait_until(l, due); continue; }
            const uint32_t seq = next->first;
            IsoUrb u = std::move(next->second);
            pending_.erase(next);
            l.unlock();
            complete(seq, u);
            l.lock();
        }
    }

    void complete(uint32_t seq, IsoUrb& u) {
        Bytes data;
        uint32_t actual = u.xferLen;
        for (uint32_t i = 0; i < u.packets; ++i) {
            uint8_t* d = u.desc.data() + i * kIsoDescSize;
            const uint32_t offset = get32(d), length = get32(d + 4);
            if (u.dir == kDirOut) {
                const auto* pcm = reinterpret_cast<const int16_t*>(u.payload.data() + offset);
                const size_t frames = length / kBytesPerFrame;
                if (u.ep == kReturnEp) {
                    returnRing_.insert(returnRing_.end(), pcm, pcm + frames * 2);
                    returnAt_ = Clock::now();
                    if (returnRing_.size() > kMaxReturnFrames * 2)
                        returnRing_.erase(returnRing_.begin(), returnRing_.end() - kMaxReturnFrames * 2);
                } else if (cb_.playback) {
                    cb_.playback(pcm, frames);
                }
                set32(d + 8, length);
            } else {
                const size_t frames = std::min<size_t>(kFramesPerPacket, length / kBytesPerFrame);
                const size_t start = data.size();
                data.resize(start + frames * kBytesPerFrame, 0);
                auto* out = reinterpret_cast<int16_t*>(data.data() + start);
                if (cb_.capture && (!frames || cb_.capture(out, frames))) {
                    returnRing_.clear(); // le graphe alimente le micro : le renvoi n'a plus d'objet
                } else { // le micro rend ce que le graphe a joué sur « Retour micro » ; silence s'il manque
                    // Retour arrêté depuis plus de 100 ms : ne pas rejouer un ancien flux à l'ouverture du micro.
                    if (Clock::now() - returnAt_ > kMaxReturnAge) returnRing_.clear();
                    const size_t n = std::min(frames * 2, returnRing_.size());
                    std::copy(returnRing_.begin(), returnRing_.begin() + n, out);
                    returnRing_.erase(returnRing_.begin(), returnRing_.begin() + n);
                }
                if (cb_.captured && frames) cb_.captured(frames);
                set32(d + 8, static_cast<uint32_t>(frames * kBytesPerFrame));
            }
            set32(d + 12, 0);
        }
        if (u.dir == kDirIn) actual = static_cast<uint32_t>(data.size());
        sendRet(seq, data, actual, u.packets, &u.desc);
    }

    SOCKET sock_;
    const DeviceCallbacks& cb_;
    std::mutex writeMu_, qMu_;
    std::condition_variable qCv_;
    std::map<uint32_t, IsoUrb> pending_;
    Clock::time_point due_[kEndpointCount]{};
    std::deque<int16_t> returnRing_; // fil de l'ordonnanceur uniquement
    Clock::time_point returnAt_{};   // dernier paquet reçu sur « Retour micro » (même fil)
    bool closing_ = false;
    uint8_t alt_[kInterfaceCount]{};
};

} // namespace

// --- Serveur : écoute, liste et import -------------------------------------
struct UsbipAudioServer::Impl {
    DeviceCallbacks cb;
    SOCKET listener = INVALID_SOCKET;
    std::thread acceptor;
    std::mutex mu;
    std::vector<SOCKET> clients;
    struct Worker { std::shared_ptr<std::atomic<bool>> done; std::thread thread; };
    std::vector<Worker> workers;
    std::atomic<bool> attached{false};

    // Appelé sous mu : rejoint les connexions terminées (les requêtes de liste sont courtes).
    void reapFinished() {
        for (auto it = workers.begin(); it != workers.end();) {
            if (it->done->load()) { it->thread.join(); it = workers.erase(it); } else ++it;
        }
    }

    void log(const std::string& m) { if (cb.log) cb.log(m); }

    void serve(SOCKET s) {
        uint8_t op[8];
        if (recvAll(s, op, sizeof op)) {
            const uint16_t code = (op[2] << 8) | op[3];
            Bytes b;
            if (code == kOpReqDevlist) {
                put16(b, kUsbipVersion); put16(b, kOpRepDevlist); put32(b, 0);
                put32(b, 1);
                putExportedDevice(b, true);
                sendAll(s, b);
            } else if (code == kOpReqImport) {
                char busId[32] = {};
                const bool ok = recvAll(s, busId, sizeof busId) && std::strncmp(busId, kBusId, sizeof busId) == 0 &&
                                !attached.exchange(true);
                put16(b, kUsbipVersion); put16(b, kOpRepImport); put32(b, ok ? 0 : 1);
                if (ok) putExportedDevice(b, false);
                if (sendAll(s, b) && ok) {
                    log("carte son attachee");
                    if (cb.attachment) cb.attachment(true);
                    Session(s, cb).run();
                    log("carte son detachee");
                    if (cb.attachment) cb.attachment(false);
                }
                if (ok) attached = false;
            }
        }
        // Fermeture et retrait ensemble : accept() pourrait sinon réutiliser le handle avant le retrait.
        std::lock_guard<std::mutex> l(mu);
        clients.erase(std::remove(clients.begin(), clients.end(), s), clients.end());
        closesocket(s);
    }
};

UsbipAudioServer::UsbipAudioServer(DeviceCallbacks callbacks) : impl_(std::make_unique<Impl>()) {
    impl_->cb = std::move(callbacks);
}

UsbipAudioServer::~UsbipAudioServer() { stop(); }

bool UsbipAudioServer::start(uint16_t port) {
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) return false;
    SOCKET l = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    sockaddr_in addr{};
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (l == INVALID_SOCKET || bind(l, reinterpret_cast<sockaddr*>(&addr), sizeof addr) != 0 || listen(l, 4) != 0) {
        impl_->log("ecoute impossible sur 127.0.0.1:" + std::to_string(port) + " (erreur " + std::to_string(WSAGetLastError()) + ")");
        if (l != INVALID_SOCKET) closesocket(l);
        WSACleanup();
        return false;
    }
    timeBeginPeriod(1);
    impl_->listener = l;
    impl_->acceptor = std::thread([impl = impl_.get()] {
        for (;;) {
            SOCKET s = accept(impl->listener, nullptr, nullptr);
            if (s == INVALID_SOCKET) break;
            BOOL nodelay = TRUE;
            setsockopt(s, IPPROTO_TCP, TCP_NODELAY, reinterpret_cast<const char*>(&nodelay), sizeof nodelay);
            std::lock_guard<std::mutex> g(impl->mu);
            impl->clients.push_back(s);
            impl->reapFinished();
            auto done = std::make_shared<std::atomic<bool>>(false);
            impl->workers.push_back({done, std::thread([impl, s, done] { impl->serve(s); *done = true; })});
        }
    });
    impl_->log("serveur USB/IP pret sur 127.0.0.1:" + std::to_string(port) + ", busid " + kBusId);
    return true;
}

void UsbipAudioServer::stop() {
    if (impl_->listener == INVALID_SOCKET) return;
    closesocket(impl_->listener);
    impl_->listener = INVALID_SOCKET;
    impl_->acceptor.join();
    std::vector<Impl::Worker> workers;
    {
        std::lock_guard<std::mutex> l(impl_->mu);
        for (SOCKET s : impl_->clients) shutdown(s, SD_BOTH);
        workers.swap(impl_->workers);
    }
    for (auto& w : workers) w.thread.join();
    timeEndPeriod(1);
    WSACleanup();
}

} // namespace timox::usbip_audio
