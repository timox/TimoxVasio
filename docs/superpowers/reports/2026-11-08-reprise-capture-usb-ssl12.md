# Reprise — capture USB SSL 12

**Date :** 2026-11-08  
**Dépôt :** `C:\Users\timo\Documents\GitHub\TimoxVasio`

## État au moment de l’interruption

- Wireshark n’était pas installé au début de la session. `winget` est absent ; Chocolatey est installé, mais son téléchargement est resté bloqué et a été interrompu.
- L’installeur officiel Wireshark 4.6.9 x64 a été téléchargé dans `%TEMP%\Wireshark-4.6.9-x64.exe` depuis `wireshark.org`.
- La signature Authenticode a été vérifiée : `Valid`, signataire `Wireshark Foundation`.
- L’assistant d’installation a été lancé. L’accès automatisé à sa fenêtre a expiré avant toute sélection de composant ou confirmation finale. Vérifier l’état de l’assistant avant de le relancer.
- L’utilisateur confirme avoir terminé l’installation de Wireshark et USBPcap.
- Vérification locale : Wireshark **4.6.9** est présent dans `C:\Program Files\Wireshark`; USBPcap **1.5.4.0** et `USBPcapCMD.exe` sont présents dans `C:\Program Files\USBPcap`; le pilote système `USBPcap` est à l’état `Running`.
- À l’interruption, aucune capture USB n’avait démarré. Aucun pilote SSL/ASIO n’a été modifié.

## Capture et résultat

- Capture fournie par l’utilisateur : `tmp/usbmodeio.pcapng` (2 651 004 octets).
- Wireshark/TShark décode 41 652 trames USB. L’interface de contrôle SSL (`31e9:0024`) apparaît sur le bus 3, adresse 14; l’interface audio `31e9:0005` est distincte, à l’adresse 15.
- Cinq écritures bulk OUT sur EP `0x02` portent l’opcode `0x6b`, sous-opération `0x07`, contrôle `0x000e`, instance `0` :
  - valeur `0` : `ff 6b 07 07 00 0e 00 00 00 00 87`
  - valeur `1` : `ff 6b 07 07 00 0e 00 00 00 01 88`
- L’utilisateur confirme avoir effectué la séquence désactiver, activer, désactiver, activer, désactiver. La capture confirme donc `0x000e` comme contrôle I/O Mode, avec `0 = désactivé` et `1 = activé`.
- Capture de démarrage SSL 360 : `tmp/ssl360-control-startup.pcap` (26 808 trames, 21,72 s). Elle montre la lecture du même contrôle par `ff 6b 06 03 00 0e 00 00 00 82` (GET, sous-opération `0x03`), puis la notification `ff 6c 09 05 00 0e 00 00 00 01 00 01 8a` (sous-opération `0x05`, valeur observée `1`).
- La capture de démarrage contient aussi une écriture SET de valeur `0` environ 155 ms après cette notification. Elle est distincte de la réponse GET; ne pas déduire l’ordre d’interface ou la raison de cette écriture sans autre corrélation.
- L’accès D2XX a été vérifié sans remplacer le pilote : `FT_OpenEx` par le numéro `S12-029094`, puis `FT_GetDeviceInfo` identifient `31e9:0024`, `SSL Control I/F`. Le handle a été fermé sans appel à `FT_Write`.
- Le test direct `FT_Read` sans session SSL 360 ouverte a renvoyé zéro octet; la capture de démarrage établit que SSL 360 demande explicitement l’état I/O Mode.
- Aucun pilote SSL/ASIO n’a été modifié et aucune commande n’a été envoyée par TimoxVasio.

## Suite convenue

Les commandes GET et SET I/O Mode sont identifiées par capture coordonnée. La capture de démarrage SSL 360 montre aussi le flush de 256 octets, le handshake `0x01/0x02/0x05/0x4b/0x4e`, les 36 inscriptions `0x13`, les trames de finalisation `0x1f/0x14`, puis le keepalive `0x1b`. Le worker D2XX reproduit cette séquence et lit I/O Mode, les booléens de préampli (48 V, filtre passe-haut, Line/Instrument, polarité) ainsi que les commandes de monitoring documentées (phase gauche, mono, dim, cut, ALT et activation ALT). Cette dernière commande écrit les contrôles `(5,2)`, `(0x20,2)`, `(0x20,3)` dans cet ordre; ALT reste verrouillé tant que la sortie n’est pas activée. L’API et l’interface exposent ces contrôles avec lecture de l’état. Le moteur et la cible API compilent; le build React réussit. Aucun échange runtime ni validation matérielle depuis TimoxVasio n’a encore été réalisé.

## Contexte technique utile

- Le guide SSL décrit I/O Mode comme un contournement de la matrice de mixage et un routage fixe ; il permet aussi d’exploiter les sorties à 176,4/192 kHz sans sous-échantillonnage.
- Les notes CC0 de Douze listent I/O Mode sans identifier le contrôle `0x000e`; les captures établissent le booléen sub-op `0x07`, instance `0`, et son GET/notification sub-op `0x03`/`0x05`.
- Le worker D2XX utilise les encodeurs GET/SET et le décodage de l’état; la vérification avec la SSL12 reste à faire.
- Fichiers du travail déjà en cours :
  - `docs/superpowers/specs/2026-11-08-ssl12-control-plugin-design.md`
  - `docs/superpowers/plans/2026-11-08-ssl12-control-plugin.md`
  - `docs/superpowers/reports/2026-11-08-ssl12-windows-control-feasibility.md`
  - codec hors ligne : `engine/include/ssl12_protocol.h`, `engine/src/ssl12_protocol.cpp`, `engine/tests/ssl12_protocol_tests.cpp`
- Le test isolé du codec a déjà réussi dans `C:\Users\timo\AppData\Local\Temp\TimoxVasio-ssl12-control`. La capture matérielle est analysée ci-dessus; aucun test de commande depuis TimoxVasio n’a été réalisé.

## Références

- Guide SSL : https://support.solidstatelogic.com/hc/en-gb/articles/5568765809309-SSL-12-User-Guide
- Protocole Douze (faits CC0) : https://github.com/xenicle/douze/blob/main/PROTOCOL.md
- Téléchargement Wireshark officiel : https://www.wireshark.org/download/win64/

## Vérification runtime et correction du taux (2026-11-08 15:59 UTC)

Lecture seule de l’API locale `127.0.0.1:52525` : le moteur est `running`, API 1.1, 48 kHz, buffer health `healthy`, zéro overrun. `GET /api/v1/devices/ssl12` répond `available: true`, série `S12-029094`, I/O Mode actif, sans commande en attente ni erreur. Les quatre pics d’entrée ont changé entre deux lectures rapprochées; les sorties étaient au plancher (`-120 dBFS`). Cette observation confirme la connexion D2XX et la lecture des mesures d’entrée, sans prouver qu’un signal de test était injecté. Aucun PUT n’a été envoyé.

Au même instant, `actualSampleRateHz` était `null` et `statusNotification.observationCount` valait `0`. La capture `tmp/ssl360-control-startup.pcap` relie pourtant le GET capturé `ff 6b 06 03 00 0c 00 00 00 80` (trame 481) à la réponse `0x6c/0x11` contenant `48000` Hz (trame 1070). `sendReadbackRequests` n’envoyait pas ce GET. Le commit `66ac1a1` ajoute cette requête et un test du codec ainsi qu’une vérification que le worker l’émet. Il reste à rebâtir et relancer le moteur pour vérifier le taux renvoyé par l’appareil.
