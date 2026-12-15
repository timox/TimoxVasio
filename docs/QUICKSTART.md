# Démarrage rapide de TimoxVasio

**Français** | [English](QUICKSTART.en.md)

Le projet expose un pilote ASIO virtuel unique, `TimoxVasio.dll`, et un moteur audio distinct, `TimoxVirtualAsioEngine.exe`. Le pilote annonce jusqu’à 256 entrées et 256 sorties; l’API ne publie que les canaux effectivement alloués par chaque client.

## Compiler

Depuis un Developer Command Prompt Visual Studio 2026 x64, à la racine du dépôt :

```powershell
cmake -S . -B build_driver_110 -G "Visual Studio 18 2026" -A x64 `
  -DASIO_SDK_PATH="$PWD/asiosdk" `
  -DVASIO_BUILD_DRIVERS=ON
cmake --build build_driver_110 --config Release --target TimoxVasio DriverProbe DriverAudioProbe

cmake -S . -B build_codex_110 -G "Visual Studio 18 2026" -A x64
cmake --build build_codex_110 --config Release --target TimoxVirtualAsioEngine
```

La compilation produit `build_driver_110/Release/TimoxVasio.dll` et `build_codex_110/Release/TimoxVirtualAsioEngine.exe`.

## Installer et vérifier le pilote

Dans un terminal administrateur :

```powershell
.\install\build_and_install.bat
pwsh -NoProfile -File .\install\register_drivers.ps1 list
```

Le nom enregistré attendu est `TimoxVasio`. Pour vérifier COM sans démarrer de flux audio :

```powershell
.\build_driver_110\Release\DriverProbe.exe `
  --dll .\build_driver_110\Release\TimoxVasio.dll `
  --clsid "{A4D39126-78CB-4D89-9E0A-54494D4F5856}"
```

Voir [INSTALL.md](INSTALL.md) pour l’installation et [BUILD_DRIVERS.md](BUILD_DRIVERS.md) pour les probes.

## Démarrer et router

Ouvrez **Audio setup → Setup assistant**. Si votre interface dispose d’un pilote ASIO, choisissez-le et réglez la fréquence et la taille de tampon. Sans pilote ASIO matériel, sélectionnez **Find my Windows output**, baissez le volume et testez votre casque ou vos enceintes. Confirmez uniquement si vous entendez les deux notes sur la bonne sortie. Ce pont WASAPI principal fournit alors la sortie et l’horloge.

Cliquez sur **Apply configuration**. Dans **Routing**, reliez les sorties de l’application aux canaux de lecture. Les connexions s’appliquent immédiatement. Consultez le [guide des fonctions](FONCTIONS.md), le [démarrage rapide de l’API](API_QUICKSTART.md) et les [tests de validation sur matériel](TEST_VERIFICATION.md).
