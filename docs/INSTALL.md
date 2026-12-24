# Installation de TimoxVasio

**Français** | [English](INSTALL.en.md)

Le [Setup 1.16.4](https://github.com/timox/TimoxVasio/releases/tag/v1.16.4) installe l’interface et le moteur 1.16.4 ainsi que le pilote virtuel ASIO 1.2.9.

Utilisez Windows 10 ou 11 x64, des applications ASIO 64 bits et le [redistribuable Visual C++ v14 x64](https://aka.ms/vc14/vc_redist.x64.exe). L’enregistrement du pilote nécessite les droits administrateur. Pour écouter le résultat, branchez une interface ASIO ou utilisez une sortie Windows fonctionnelle via WASAPI.

**Mise à jour depuis la 1.5.17.** Le pilote garde le numéro 1.2.9 et le même dossier, mais son fichier a changé. Fermez toutes les applications ASIO avant le Setup. Si l’une d’elles garde l’ancienne DLL ouverte, le Setup ne peut pas la remplacer et s’interrompt.

## Installer depuis une release

1. Téléchargez `TimoxVasio-1.16.4-Setup.exe` et vérifiez son empreinte dans `SHA256SUMS.txt` sur la page de cette version.
2. Fermez les applications ASIO. Le Setup bloque tant que **Timox VASIO Control 1.2.7** est installé. Retirez cette ancienne version depuis **Paramètres → Applications → Applications installées**.
3. Lancez le Setup et acceptez l’élévation Windows. Il enregistre le pilote ASIO sous `C:\Program Files\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll`.
4. Démarrez TimoxVasio avant de rouvrir les applications ASIO.

Les options sont indépendantes et décochées à la première installation. Lors d’une mise à jour, les composants présents sont présélectionnés. Décocher un composant le retire.

- **Virtual sound card** ajoute les haut-parleurs et le microphone TimoxVasio pour les applications Windows. Si USBip manque, le Setup installe la version 0.9.8.1. Les périphériques USB peuvent se déconnecter brièvement. Enregistrez votre travail et redémarrez Windows si demandé. Un pont WASAPI principal fonctionne sans cette option. [Relier le bloc Windows](FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct).
- **Install MIDI routing and clock sync** nécessite Windows MIDI Services. [Configurer le périphérique virtuel et ses groupes](MIDI_PATCHBAY.md#groups).
- **TimoxConsole** ajoute `bin/TimoxConsole.exe` et le raccourci du menu Démarrer qui lance `setup`. Démarrez d’abord le moteur.
- **C++ client SDK** installe les en-têtes, les sources des exemples et la documentation dans `SDK`. Copiez ce dossier dans un emplacement accessible en écriture avant de compiler. Le [ZIP 1.3.0](https://github.com/timox/TimoxVasio/releases/download/v1.16.4/TimoxVasio-SDK-1.3.0-win-x64.zip) regroupe SDK et console, sans moteur ni pilote.
- [SSL 12 Direct Control et PWAR](MODULES.md) ajoutent le contrôle matériel et le client réseau.

Pour une installation manuelle du pilote, extraire `TimoxVasio-Driver-1.2.9.zip` livré avec cette release et exécuter `Installer TimoxVasio.bat` en administrateur.

L'enregistrement retire uniquement les anciennes entrées TimoxVasio et VASIO1–VASIO4 ; les autres pilotes ASIO installés ne sont pas touchés.

## Vérifier et démarrer

Depuis le dossier extrait (ou `install\` dans le dépôt) :

```cmd
.\register_drivers.cmd list
dir "C:\Program Files\Steinberg\VirtualASIO\1.2.9\TimoxVasio.dll"
```

Le pilote attendu est `TimoxVasio`. Il annonce 256 entrées et 256 sorties ; chaque application n'expose que les canaux qu'elle alloue réellement avec `createBuffers`.

Suivez l’[assistant audio](FONCTIONS.md) pour valider l’interface ASIO ou tester la sortie Windows avant de créer le pont principal. Choisissez ensuite **TimoxVasio** dans votre application ASIO.

L’API du moteur écoute sur `127.0.0.1`. Le moteur annonce son port dans l’événement `api.ready`. Fermer l’interface laisse le moteur en marche. Une route enregistrée pour une application absente figure dans `configuredRoutes` et devient active dans `routes` lorsque ses canaux s’ouvrent.

## Compiler et installer depuis les sources

Prérequis supplémentaires : Visual Studio 2026 avec les outils C++, CMake, et le SDK ASIO dans `asiosdk`. Les commandes détaillées sont dans [BUILD_DRIVERS.md](BUILD_DRIVERS.md).

Dans un terminal administrateur, à la racine du dépôt :

```cmd
.\install\build_and_install.bat
```

Le script compile la cible `TimoxVasio` dans `build_driver_110`, copie `TimoxVasio.dll` dans `C:\Program Files\Steinberg\VirtualASIO\1.2.9`, retire les anciennes entrées VASIO1–VASIO4 et enregistre le pilote. Si une ancienne DLL reste verrouillée par une application, il le signale ; elle n'est plus enregistrée comme pilote.

Le moteur et l'application se compilent séparément : voir [BUILD_DRIVERS.md](BUILD_DRIVERS.md) et [gui/README.md](../gui/README.md).

## Désinstaller

La désinstallation du Setup retire aussi l'enregistrement du pilote, uniquement s'il pointe encore vers sa DLL. Si une application audio la garde ouverte, le fichier peut rester sur disque jusqu'à sa fermeture. Pour une installation manuelle depuis l'archive, dans un terminal administrateur depuis le dossier extrait (ou `install\` dans le dépôt) :

```cmd
.\register_drivers.cmd uninstall
```

La commande retire l’enregistrement ASIO et COM. Pour une installation manuelle, supprimer la DLL installée dans `C:\Program Files\Steinberg\VirtualASIO\1.2.9\` une fois les applications audio fermées. Pour une installation faite par Setup, désinstaller **TimoxVasio** depuis les paramètres Windows.

## Linux · Debian 12 ou 13 et Ubuntu 24.04 ou 26.04

Le moteur et le pilote ASIO restent sur le PC Windows. Sur le poste Linux amd64, [vérifiez la clé et activez le canal unstable](https://timox.github.io/apt/#unstable), puis lancez `sudo apt update`. Ces paquets proviennent de brouillons et peuvent évoluer indépendamment du Setup.

- Pour écouter le PC Windows dans PipeWire, installez `sudo apt install timoxvasio-pwar` et [configurez le relais](FONCTIONS.md#avec-pipewire-sous-linux).
- Pour lire ou modifier la configuration sans transporter de son, installez `sudo apt install timoxvasio-sdk` et [ouvrez le tunnel SSH](../sdk/client/README.md#linux).

Vérifiez la version proposée avec `apt policy timoxvasio-pwar timoxvasio-sdk`. Pour utiliser un navigateur, consultez [Accès distant](FONCTIONS.md#accès-distant). Cette fonction de la série 1.17 est désactivée par défaut et utilise HTTP en clair. Réservez-la à un réseau de confiance.
