# Installation de TimoxVasio

**Français** | [English](INSTALL.en.md)

Le Setup de TimoxVasio installe l’interface, le moteur et le pilote ASIO `TimoxVasio.dll`. Utiliser le pilote livré avec cette version ou son archive associée.

Prérequis : Windows 10 ou 11 x64, des applications ASIO 64 bits, les droits administrateur pour enregistrer le pilote et, pour sortir du son, un pilote ASIO physique.

## Installer depuis une release

1. Télécharger le fichier `TimoxVasio-<version>-Setup.exe` depuis la [dernière release](https://github.com/timox/TimoxVasio/releases/latest).
2. Fermer les applications ASIO. Le Setup bloque tant que **Timox VASIO Control 1.2.7** est installé. Retirer cette ancienne version depuis **Paramètres → Applications → Applications installées**.
3. Lancer le Setup et accepter l’élévation Windows. Il enregistre le pilote ASIO sous `C:\Program Files\Steinberg\VirtualASIO\1.2.8\TimoxVasio.dll`.
4. Démarrer TimoxVasio avant de rouvrir les applications ASIO.

Le Setup propose les modules [SSL 12 et PWAR](MODULES.md). Ils sont décochés lors d’une installation neuve. En mise à niveau, les modules présents sont présélectionnés. Décocher un module retire ses binaires et conserve ses réglages.

Pour une installation manuelle du pilote, extraire `TimoxVasio-Driver-1.2.8.zip` livré avec cette release et exécuter `Installer TimoxVasio.bat` en administrateur.

Pour enregistrer la DLL à la main depuis le dossier extrait, dans un PowerShell administrateur :

```powershell
$driverDir = 'C:\Program Files\Steinberg\VirtualASIO\1.2.8'
New-Item -ItemType Directory -Force -Path $driverDir | Out-Null
Copy-Item -LiteralPath '.\TimoxVasio.dll' -Destination (Join-Path $driverDir 'TimoxVasio.dll') -Force
pwsh -NoProfile -File '.\register_drivers.ps1' install -DllDirectory $driverDir
```

L'enregistrement retire uniquement les anciennes entrées TimoxVasio et VASIO1–VASIO4 ; les autres pilotes ASIO installés ne sont pas touchés.

## Vérifier et démarrer

Depuis le dossier extrait (ou `install\` dans le dépôt) :

```powershell
pwsh -NoProfile -File .\register_drivers.ps1 list
Get-ChildItem "C:\Program Files\Steinberg\VirtualASIO\1.2.8\TimoxVasio.dll"
```

Le pilote attendu est `TimoxVasio`. Il annonce 256 entrées et 256 sorties ; chaque application n'expose que les canaux qu'elle alloue réellement avec `createBuffers`.

Démarrer l’interface TimoxVasio avant de sélectionner son pilote dans une application audio. Dans **Audio setup → ASIO**, choisir le pilote physique, puis une fréquence et une taille de bloc acceptées. L’API du moteur écoute sur `127.0.0.1`. Le moteur annonce son port dans l’événement `api.ready`. Fermer l’interface laisse le moteur en marche. Une route enregistrée pour une application absente figure dans `configuredRoutes` et devient active dans `routes` lorsque ses canaux s’ouvrent.

Dans un clone du dépôt, `pwsh -NoProfile -File .\tests\verify-installed-stack.ps1` contrôle l'enregistrement du pilote et le moteur installé.

## Compiler et installer depuis les sources

Prérequis supplémentaires : Visual Studio 2026 avec les outils C++, CMake, et le SDK ASIO dans `asiosdk`. Les commandes détaillées sont dans [BUILD_DRIVERS.md](BUILD_DRIVERS.md).

Dans un terminal administrateur, à la racine du dépôt :

```powershell
.\install\build_and_install.bat
```

Le script compile la cible `TimoxVasio` dans `build_driver_110`, copie `TimoxVasio.dll` dans `C:\Program Files\Steinberg\VirtualASIO\1.2.8`, retire les anciennes entrées VASIO1–VASIO4 et enregistre le pilote. Si une ancienne DLL reste verrouillée par une application, il le signale ; elle n'est plus enregistrée comme pilote.

Le moteur et l'application se compilent séparément : voir [BUILD_DRIVERS.md](BUILD_DRIVERS.md) et [gui/README.md](../gui/README.md).

## Désinstaller

La désinstallation du Setup retire aussi l'enregistrement du pilote, uniquement s'il pointe encore vers sa DLL. Si une application audio la garde ouverte, le fichier peut rester sur disque jusqu'à sa fermeture. Pour une installation manuelle depuis l'archive, dans un PowerShell administrateur depuis le dossier extrait (ou `install\` dans le dépôt) :

```powershell
pwsh -NoProfile -File .\register_drivers.ps1 uninstall
```

La commande retire l’enregistrement ASIO et COM. Pour une installation manuelle, supprimer la DLL installée dans `C:\Program Files\Steinberg\VirtualASIO\1.2.8\` une fois les applications audio fermées. Pour une installation faite par Setup, désinstaller **TimoxVasio** depuis les paramètres Windows.
