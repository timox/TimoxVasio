# Carte son virtuelle via usbip-win2 : étape 1

La carte son virtuelle Windows est désormais une option stable du [Setup](../../docs/INSTALL.md). Pour utiliser les haut-parleurs et le microphone TimoxVasio, suivez le [guide de routage](../../docs/FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct). Les tests historiques ci-dessous ne sont pas nécessaires à l’installation.

Ce dossier teste si Windows peut voir une carte son USB émulée en mode utilisateur, sans que TimoxVasio signe de pilote. Le test passe par usbip-win2, dont les pilotes sont signés par Microsoft, et par le pilote audio USB intégré à Windows (`usbaudio.sys`).

Le plan complet est dans le document [Carte son virtuelle TimoxVasio via usbip-win2](https://claude.ai/artifact/RRsoi69MKuNzpH5tbHTsEV).

## Lancer le test

Dans un PowerShell ouvert en tant qu'administrateur, à la racine du dépôt :

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\usbip-audio\etape1-test-usbip-audio.ps1
```

Le rapport est écrit dans `%USERPROFILE%\source\vasio-uac-test\rapport-etape1.txt`.

## Ce que fait le script

1. Il télécharge usbip-win2 `v.0.9.8.1` et vérifie la signature de l'installeur. Il l'installe en silence, sans redémarrage (`/NORESTART`), avec les composants `main` et `client`. Le composant `client` contient le filtre `usbip2_filter`.
2. Il vérifie que `usbip2_ude.sys` et `usbip2_filter.sys`, installés dans le DriverStore, sont signés par Microsoft. Sinon, il s'arrête. Il signale aussi le mode test-signing et un éventuel certificat de test USBip dans les racines de confiance.
3. Il lance [VIIPER](https://github.com/Alia5/VIIPER), crée une manette `dualsense_full` (une carte son UAC1 avec haut-parleur et micro), et garde ouvert son flux de contrôle. VIIPER l'attache automatiquement au PC.
4. Il liste les points de terminaison audio que Windows voit, avec leur statut et leur service.
5. Il envoie une tonalité de 440 Hz dans le micro virtuel. Si `ffmpeg` est installé, il l'enregistre 10 s et mesure la durée et le volume, ce qui détecte le bug « enregistrement de 0 s ». En même temps, il joue une tonalité de 880 Hz sur le haut-parleur virtuel via `winmm` et compte les octets que Windows envoie à l'appareil.
6. Il débranche l'appareil et arrête VIIPER. usbip-win2 reste installé pour les étapes suivantes.

## Résultat attendu

- Deux points de terminaison DualSense présents, statut `OK`, service `usbaudio`.
- Un enregistrement d'environ 10 s, volume moyen autour de -15 dB.
- Un nombre d'octets reçus supérieur à 0 : environ 4,7 Mo en 12 s de lecture, car le haut-parleur DualSense a 4 canaux à 48 kHz en 16 bits.

## Étape 2 : carte son « TimoxVasio »

`src/usbip_audio_device.cpp` est un serveur USB/IP écrit pour TimoxVasio, sans code tiers. Il écoute sur 127.0.0.1:3240 et présente une carte son USB Audio Class 1 (stéréo, 48 kHz, 16 bits, full-speed). Windows la prend en charge avec `usbaudio.sys` : elle apparaît comme « Haut-parleurs (TimoxVasio) » et « Microphone (TimoxVasio) ». Les paquets isochrones sont rendus au rythme réel de 1 ms par paquet.

`UsbipAudioProbe` sert la carte, compte les trames reçues de Windows et envoie une tonalité de 440 Hz dans le micro :

```powershell
cmake -S tools\usbip-audio -B build_usbip_probe -G "Visual Studio 18 2026" -A x64
cmake --build build_usbip_probe --config Release
.\build_usbip_probe\Release\UsbipAudioProbe.exe 90
# dans un autre PowerShell :
& "$env:ProgramFiles\USBip\usbip.exe" attach -r 127.0.0.1 -b 1-1
```

Résultat mesuré le 15 déc. 2026 : les deux points de terminaison sont présents avec le statut `OK`. La lecture arrive à 48 000 trames par seconde, crête 8001 pour une tonalité jouée à 8000. L'enregistrement dure 9,99 s, avec un volume moyen de -16,1 dB. À l'arrêt de la sonde, la carte disparaît de Windows.

Depuis l'étape 3, la carte a une seconde sortie, « Retour micro (TimoxVasio) ». Le serveur renvoie tel quel vers « Microphone (TimoxVasio) » ce qu'il reçoit sur cette sortie. Les trois points de terminaison sont des périphériques Windows ordinaires, donc les ponts WASAPI existants peuvent les utiliser : un pont loopback sur les haut-parleurs et un pont de rendu vers le retour micro. Testé : une tonalité jouée sur « Retour micro » ressort dans le micro sans coupure (`UsbipAudioProbe 45` ; l'argument `tonalite` remplace ce renvoi par une tonalité de 440 Hz). Le micro baisse lentement de niveau en enregistrement partagé : c'est le traitement de capture de Windows, qu'on retrouve aussi avec la tonalité directe.

Depuis la version 1.4, la sortie « Retour micro » n'existe plus. La carte est le nœud « Windows » du graphe : ses entrées alimentent directement « Microphone (TimoxVasio) ». Windows ne voit donc plus que « Haut-parleurs » et « Microphone ». La carte annonce bcdDevice 2.00 et le numéro de série TVUSB0002, pour que Windows ne réutilise pas l'ancienne carte à trois points de terminaison. Sans flux ouvert, le micro rend du silence (`UsbipAudioProbe` sans `tonalite`).

Le VID/PID `1209:0001` est l'identifiant de test de pid.codes : il faudra en demander un avant toute diffusion.

## Étape 4 : la carte démarre avec le moteur

Le moteur `TimoxVirtualAsioEngine` sert lui-même la carte et l'attache avec `usbip.exe`, sans la sonde. Le réglage est désactivé par défaut et se change par l'API locale :

```powershell
Invoke-RestMethod -Method Put http://127.0.0.1:52525/api/v1/virtual-sound-card -ContentType application/json -Body '{"enabled":true}'
Invoke-RestMethod http://127.0.0.1:52525/api/v1/virtual-sound-card
```

Une carte activée est rattachée à chaque démarrage du moteur, et retirée de Windows à son arrêt. Le réglage est enregistré dans `%LOCALAPPDATA%\TimoxVasio\virtual-sound-card.json`. Les erreurs (usbip-win2 absent, port 3240 occupé, échec de l'attache) sont renvoyées dans `error` et écrites dans le journal du moteur sous `virtual-sound-card`.

## Licences

usbip-win2 est sous licence BSD 2 clauses depuis la 0.9.7.0. VIIPER est sous GPL-3.0 : il ne sert qu'à ce test et n'est pas destiné à être distribué avec TimoxVasio.
