# Protocole RTP à côté de PWAR — plan de mise en œuvre

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `PwarAsioClient.exe` peut parler RTP L24 (PipeWire `module-rtp-source`/`module-rtp-sink`) ou PWAR, choisi dans l'interface.

**Architecture:** codec RTP pur dans un en-tête testable ; le client choisit le codec dans `network()` ; le moteur transmet `protocol` ; le dialogue offre le sélecteur et le fragment PipeWire.

**Tech Stack:** C++17 (Winsock, ASIO SDK), CMake/CTest, React (react-scripts test).

**Spec:** `docs/superpowers/specs/2026-12-09-rtp-protocol-design.md`

## Global Constraints
- Valeurs de protocole exactes : `"pwar"` (défaut) et `"rtp"`.
- RTP : V=2, PT 127, séquence 16 bits, horodatage += trames, SSRC aléatoire non nul, L24 big-endian, 48000 Hz, 2 canaux entrelacés, 48 trames/paquet (12 + 288 = 300 octets).
- Aucun changement au comportement PWAR existant ni au format des paquets PWAR.
- Moteur canonique : racine `src/`, `include/` (pas `engine/`). Libellés UI en anglais comme le dialogue actuel.
- Pas de compensation de dérive : la file `rx` existante (âge `maxQueueMs`) suffit.

## Review Focus
1. Paquet RTP d'un autre émetteur que l'IP du pair → ignoré, compté `invalid_packets` (déjà le cas pour PWAR ; même filtre).
2. Paquet RTP au nombre d'octets de charge non multiple de 6 (L24 stéréo) → rejeté sans écriture partielle.
3. Échantillons float hors [-1, 1] ou NaN à l'envoi → écrêtés / mis à 0, jamais d'entier débordant.
4. Champ `protocol` absent dans une requête d'un ancien GUI → défaut `"pwar"`, pas d'erreur.
5. Changement de protocole pendant l'exécution → sélecteur désactivé ; il faut arrêter puis relancer.

---

### Task 1: Codec RTP

**Files:**
- Create: `pwar/client/rtp_codec.h`
- Create: `pwar/client/rtp_codec_tests.cpp`
- Modify: `pwar/tests/CMakeLists.txt` (ajouter `PwarRtpCodecTests`, même modèle que `PwarControlProtocolTests`)

**Interfaces:**
- Produces (namespace `pwar::rtp`):
  - `constexpr unsigned kFrames = 48, kChannels = 2, kHeader = 12, kPacketBytes = 300; constexpr std::uint8_t kPayloadType = 127;`
  - `struct Sender { std::uint16_t sequence; std::uint32_t timestamp; std::uint32_t ssrc; };`
  - `std::size_t encode(Sender& s, const float* interleaved, unsigned frames, std::uint8_t* out, std::size_t capacity);` → octets écrits (0 si capacité insuffisante ou `frames==0`) ; avance `sequence` de 1 et `timestamp` de `frames`.
  - `int decode(const std::uint8_t* data, std::size_t bytes, float* interleaved, unsigned maxFrames);` → trames décodées, `-1` si invalide (taille < 12, V≠2, CSRC/extension/padding dépassant la taille, charge non multiple de 6, trames > maxFrames).

- [ ] **Step 1: Écrire les tests** dans `rtp_codec_tests.cpp` (style `CHECK` des tests voisins) :
  - `encode` de 48 trames → 300 octets ; `out[0]==0x80`, `out[1]==127` ; séquence/horodatage/SSRC big-endian aux octets 2–11 ; second appel : séquence +1, horodatage +48.
  - Échantillon `1.0f` → octets `7F FF FF` ; `-1.0f` → `80 00 01` ; `2.0f` → `7F FF FF` ; `NaN` → `00 00 00`.
  - Aller-retour `encode`→`decode` : 48 trames, écart ≤ 1/8388607 par échantillon.
  - `decode` rejette : 11 octets ; V=1 ; charge de 287 octets ; CC=15 avec paquet de 40 octets ; bit X avec longueur d'extension dépassant ; padding dépassant la charge ; trames > maxFrames → `-1`.
  - `decode` accepte un en-tête avec CC=1 et extension d'1 mot, et ignore le padding valide.
- [ ] **Step 2:** `cmake --build build_pwar_tests --target PwarRtpCodecTests` → échec de compilation (en-tête absent).
- [ ] **Step 3:** Implémenter `rtp_codec.h` (header-only, sans dépendance Windows).
- [ ] **Step 4:** `ctest --test-dir build_pwar_tests -C Release -R PwarRtpCodecTests --output-on-failure` → PASS.
- [ ] **Step 5:** Commit `feat(pwar-client): RTP L24 codec`.

### Task 2: Client — option `--protocol`

**Files:**
- Modify: `pwar/client/asio_client.cpp` (`Options`, `parse`, `Client::network`, `Client::status`, texte `--help`)
- Modify: `pwar/CMakeLists.txt` (test `PwarAsioClientInvalidProtocol` : `PwarAsioClient --protocol foo --peer 1.2.3.4 --seconds 1`, `WILL_FAIL` ou code retour 2 comme `PwarAsioClientInvalidArguments`)
- Modify: `pwar/client/CONTROL.md` (option et champ `status.protocol`)

**Interfaces:**
- Consumes: `pwar::rtp::encode/decode`, constantes de la tâche 1.
- Produces: argument `--protocol pwar|rtp` (défaut `pwar`, doublon ou autre valeur → refus) ; `status()` contient `{"protocol","pwar"|"rtp"}`.

- [ ] **Step 1:** Ajouter deux tests CTest : `PwarAsioClientInvalidProtocol` (code retour 2) et `PwarAsioClientHelpMentionsProtocol` (`PwarAsioClient --help`, `PASS_REGULAR_EXPRESSION "--protocol pwar\\|rtp"`). Le second échoue aujourd'hui.
- [ ] **Step 2:** Implémenter : `enum class Protocol { Pwar, Rtp }` dans `Options` ; dans `network()`, branche RTP : envoi par blocs de `pwar::rtp::kFrames` lus dans `tx` (au lieu de `wireFrames`), `Sender` initialisé avec séquence et horodatage aléatoires et SSRC aléatoire non nul (`BCryptGenRandom` ou `std::random_device`) ; réception : `recvfrom` dans un tampon de 1500 octets, même filtre d'IP, `decode` → `rx.write` ; `-1` → `++invalid`. Le journal stderr de démarrage indique le protocole (`Protocol RTP L24 48 kHz stereo, 48 frames/packet`).
- [ ] **Step 3:** Construire `PwarAsioClient` et lancer `ctest -R PwarAsioClient` → PASS.
- [ ] **Step 4:** Commit `feat(pwar-client): RTP protocol option`.

### Task 3: Moteur et API

**Files:**
- Modify: `include/pwar_client_supervisor.h` (`Network` gagne `std::string protocol = "pwar";`)
- Modify: `src/pwar_client_supervisor.cpp` (validation `pwar|rtp`, ajout ` --protocol <p>` à la ligne de commande, `Snapshot()` publie `"protocol"`, message de log de lancement mentionne le protocole)
- Modify: `src/control_api_server.cpp:1345-1372` (`pwar.client.start` : `protocol` optionnel chaîne `pwar|rtp` ; taille de payload 5 ou 6 ; message d'erreur mis à jour)
- Modify: `api/openapi-v1.json` (payload `pwar.client.start` et schéma du client : `protocol` enum `["pwar","rtp"]`, défaut `pwar`)
- Test: test existant qui couvre `pwar.client.start` (rechercher `pwar.client.start` dans `tests/`) ; sinon ajouter les cas dans `tests/` du même exécutable que `ApplicationProfilesApiTests`.

**Interfaces:**
- Consumes: option client `--protocol` (tâche 2).
- Produces: commande `pwar.client.start` payload `{localAddress, localPort, peerAddress, peerPort, maxQueueMs, protocol?}` ; `Snapshot().protocol`.

- [ ] **Step 1:** Tests : payload sans `protocol` accepté (Snapshot `protocol=="pwar"`) ; `protocol:"rtp"` accepté et ligne de commande contient `--protocol rtp` ; `protocol:"udp"` → `INVALID_PWAR_CLIENT_CONFIGURATION` ; `protocol:1` → même erreur.
- [ ] **Step 2:** Les lancer → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Construire `build_codex_110` et lancer les tests concernés → PASS ; `npm run contract-test` dans `gui/` → PASS.
- [ ] **Step 5:** Commit `feat(engine): PWAR client protocol selection`.

### Task 4: Dialogue — sélecteur et fragment PipeWire

**Files:**
- Modify: `gui/src/PwarDialog.js` (défaut `protocol: 'pwar'` ; `<select>` « Protocol » options `PWAR` / `RTP (PipeWire)`, désactivé si `disabled || clientRunning` ; `protocol` envoyé à `startPwarClient` ; formulaire réinitialisé depuis `clientStatus.protocol` comme les autres champs ; en RTP, `<pre>` « PipeWire configuration (Linux) » avec bouton « Copy »)
- Modify: `gui/src/PatchbayNode.js:72` (préfixer `RTP` ou `PWAR` à la ligne UDP)
- Test: `gui/src/PwarDialog.test.js`

**Interfaces:**
- Consumes: `pwar.client.start` avec `protocol`, `client.protocol` (tâche 3).

Fragment exact (valeurs du formulaire substituées ; `<WINDOWS_IP>` = adresse locale si ≠ `0.0.0.0`, sinon première adresse Windows connue du dialogue) :

```
context.modules = [
  { name = libpipewire-module-rtp-source
    args = { source.ip = "<WINDOWS_IP>" source.port = <peerPort> sess.ignore-ssrc = true
             audio.format = "S24BE" audio.rate = 48000 audio.channels = 2 audio.position = [ FL FR ]
             stream.props = { node.name = "timoxvasio-rtp-in" node.description = "TimoxVasio (RTP)" } } }
  { name = libpipewire-module-rtp-sink
    args = { destination.ip = "<WINDOWS_IP>" destination.port = <localPort> rtp.framecount = 48
             audio.format = "S24BE" audio.rate = 48000 audio.channels = 2 audio.position = [ FL FR ]
             stream.props = { node.name = "timoxvasio-rtp-out" node.description = "TimoxVasio (RTP)" } } }
]
```

Indication sous le fragment : « Save as ~/.config/pipewire/pipewire.conf.d/timoxvasio-rtp.conf, then restart PipeWire. »

- [ ] **Step 1:** Tests : sélecteur présent, défaut PWAR ; choisir RTP puis Start → `startPwarClient` appelé avec `protocol: 'rtp'` ; fragment affiché seulement en RTP et contient `source.port = 8321` et `S24BE` ; sélecteur désactivé quand le client tourne ; statut `protocol:'rtp'` présélectionne RTP.
- [ ] **Step 2:** `cd gui && CI=true NODE_OPTIONS=--max-old-space-size=8192 npx react-scripts test --watchAll=false src/PwarDialog` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → PASS.
- [ ] **Step 5:** Commit `feat(gui): choose PWAR or RTP protocol`.
