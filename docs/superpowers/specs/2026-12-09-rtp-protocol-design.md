# Protocole RTP à côté de PWAR — conception

## Intention
Faire passer du son dans les deux sens entre TimoxVasio (Windows) et une machine Linux qui n'a que PipeWire, sans installer PWAR côté Linux. Le format PWAR (structure C brute) n'est lisible que par un pair PWAR ; il faut un format ouvert et standard.

## Objectifs
- Deux protocoles au choix dans l'interface : **PWAR** (actuel) et **RTP (PipeWire)**.
- RTP : Windows → Linux reçu par `libpipewire-module-rtp-source`, Linux → Windows émis par `libpipewire-module-rtp-sink`.
- Même supervision, même journal « pwar-client », mêmes champs IP/ports.

## Non-objectifs
- Pas de contrainte de latence en RTP (choix de l'utilisateur). Pas de compensation de dérive : la file existante (âge max `maxQueueMs`) jette l'ancien et complète par du silence, comme aujourd'hui.
- Pas de SAP/SDP, de PTP, de multicast, ni de nœud réseau natif dans le moteur (option B écartée pour l'instant).

## Approches
- **A (retenue)** : ajouter un second format au client existant `PwarAsioClient.exe`. Réutilise ouverture ASIO, files, supervision, dialogue, journal.
- B : entrée/sortie réseau native du graphe moteur — plus propre à terme, plusieurs jours, reportée.
- C : remplacer PWAR par RTP — perd la compatibilité PWAR, écartée.

## Conception
- **Client** (`pwar/client/asio_client.cpp`) : option `--protocol pwar|rtp` (défaut `pwar`). Seule la boucle `network()` change selon le protocole ; ASIO et files inchangées.
  - Envoi RTP (RFC 3550/3551) : en-tête 12 octets, V=2, PT dynamique 127, numéro de séquence 16 bits, horodatage en échantillons, SSRC aléatoire. Charge utile L24 big-endian, 48 kHz, stéréo entrelacé, 48 trames par paquet (1 ms, usage AES67).
  - Réception RTP : valider V=2, ignorer CSRC/extension/padding, filtrer sur l'IP du pair, décoder L24 BE → float, écrire dans la file `rx`. Paquets invalides comptés dans `invalid_packets`.
  - `status` ajoute `"protocol"`.
- **Moteur** : la configuration PWAR porte `protocol` (persisté), transmis au client au démarrage ; API/OpenAPI mises à jour.
- **Interface** (`gui/src/PwarDialog.js`) : sélecteur « Protocole : PWAR / RTP (PipeWire) », désactivé pendant l'exécution. En RTP, afficher le fragment de configuration PipeWire à copier côté Linux (rtp-source et rtp-sink avec `audio.format = "S24BE"`, `audio.rate = 48000`, `audio.channels = 2`, IP/ports correspondants).
- **Tests** : encodage/décodage RTP (en-tête, L24, séquence, rejets) dans `asio_client_tests.cpp` ; dialogue (sélecteur, persistance, fragment affiché).

## Laissé au constructeur
Nom exact des champs d'API, mise en forme du fragment PipeWire, détails de validation des en-têtes.
