#pragma once

// Carte son « TimoxVasio » vue par les applications Windows (Discord, Zoom, OBS...).
// Le moteur sert la carte USB Audio Class 1 en USB/IP sur 127.0.0.1 (usbip_audio_device)
// et l'attache avec usbip.exe d'usbip-win2, dont les pilotes sont signés par Microsoft.
// Windows la prend en charge avec usbaudio.sys : aucun pilote à signer pour TimoxVasio.
// Le réglage est conservé dans %LOCALAPPDATA%\TimoxVasio\virtual-sound-card.json.

#include <nlohmann/json.hpp>

#include <functional>
#include <memory>
#include <string>

class VirtualSoundCard final {
public:
    using Logger = std::function<void(bool error, const std::string& message)>;
    using ChangeListener = std::function<void()>;

    explicit VirtualSoundCard(std::wstring settingsPath = DefaultSettingsPath());
    ~VirtualSoundCard();
    VirtualSoundCard(const VirtualSoundCard&) = delete;
    VirtualSoundCard& operator=(const VirtualSoundCard&) = delete;

    static std::wstring DefaultSettingsPath();

    void SetLogger(Logger logger);
    void SetChangeListener(ChangeListener listener);

    // Relit le réglage et, s'il est activé, sert et attache la carte en arrière-plan.
    void Start();
    // Détache la carte (arrêt du serveur) sans modifier le réglage enregistré.
    void Stop() noexcept;
    // Enregistre le réglage puis sert/attache ou retire la carte. Bloque le temps de l'attache (15 s au plus).
    // settingSaved distingue un réglage non enregistré d'un réglage enregistré dont l'attache a échoué.
    // Une carte activée mais détachée est rattachée par un nouvel appel avec enabled = true.
    bool SetEnabled(bool enabled, std::string& error, bool* settingSaved = nullptr);

    // { enabled, state: disabled|starting|attached|detached|failed, error, usbipPath, port, busId }
    nlohmann::json Snapshot() const;

private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};
