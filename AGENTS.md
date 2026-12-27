# TimoxVasio repository guide

## Active repository
- The root is the directory returned by `git rev-parse --show-toplevel` in this clone.
- Keep changes within this public repository.
- Before any build or installation, confirm the root with `git rev-parse --show-toplevel` and read `git status`.

## Canonical binaries and paths
| Component | Role | Build | Distribution |
|---|---|---|---|
| `TimoxVasio.dll` | ASIO driver loaded by applications | `build_driver_110\Release\TimoxVasio.dll` | Embedded in Setup and available in `gui\dist\TimoxVasio Driver 1.2.10.zip` |
| `TimoxVirtualAsioEngine.exe` | Audio engine and API server | `build_codex_110\Release\TimoxVirtualAsioEngine.exe` | Embedded under `resources\backend\` in both Electron executables |
| `Timox VASIO Control` | Electron interface | Sources in `gui\` | `gui\dist\TimoxVasio-<version>-Setup.exe` |

Electron uses the engine in `build_codex_110\Release` during development and packaging. The packaged application launches it from `process.resourcesPath\backend`. Electron Setup installs the interface, engine, and ASIO DLL, and registers the driver with administrator rights. The ZIP remains available for manual driver installation.

The 1.2.10 driver installs to `C:\Program Files\Steinberg\VirtualASIO\1.2.10\TimoxVasio.dll`. This versioned path allows registration while another application still holds an older DLL open. Restart that application to load the new version.

## Provenance
- Never select a binary by name alone. Check its path, timestamp, and SHA-256.
- Compare the packaged engine with the built engine and the driver in both Setup and ZIP with the built driver.
- If a file is missing or its hash differs, stop packaging and rebuild the relevant component.
- `gui\dist\win-unpacked\resources\backend\TimoxVirtualAsioEngine.exe` is a control copy, not a separate deliverable.

## Design system
- Before changing the interface, read `design/LISEZMOI.md`: the reference design system lives in `design/design-system/`, the application theme in `gui/src/theme/`, and `gui/src/theme/design-tokens.test.js` keeps them aligned.

## Mandatory interface rule
- The left navigation contains sections and global state/actions only. Never place contextual process, channel, connection, or selection details there.
- Routing object actions originate in the context menu of the background, process, or cable. Their detail forms open in modal dialogs.
- Never render a permanent connection-properties panel beside the graph, on either side. Selecting a cable alone must not open a detail panel or dialog.
- Keep this rule across screen sizes and future changes unless the user explicitly changes it.

## One-way routing publications — user decision, 2026-12-27
- No redundant processing or tests justified as reliability or security. One authoritative implementation and one proof per distinct invariant; fail fast, without fallback, retry or auxiliary cache.
- Send `client.routing.publish` once without an envelope ID, without waiting for an acknowledgement and without automatic state reads. An explicitly requested verification is one separate GET state call. Do not turn a state-change event or an old revision into a read loop or a simulated acknowledgement.
- Keep the actual audio state, a sent declaration and an observed rejection distinct. A legacy acknowledged publication is not an allowed fallback for new clients.

## Mandatory invariant: one path, fail fast
- If an engine, route, device, identity, capacity or revision changes and invalidates an operation already in progress, abort that operation immediately with an explicit error identifying the operation and expected/observed condition. Do not repair, re-read to check again, retry, wait for the inconsistency to disappear, substitute defaults or adapt parameters silently. A new attempt requires a new explicit request.
- Normal state changes are events, not confirmations. Waiting for a necessary event may use a single deadline; no polling or automatic replay. Any requested state read is a single snapshot. Do not treat an error, unavailable state or inconsistent data as a valid empty result.
- Cleanup may release only actually engaged resources; it is not an alternative execution path. Report cleanup failures separately. Do not interrupt the real-time audio stream to hide a control-plane design error.
- This applies to every component, GUI, SDK, examples, standalone tools and tests. One source of truth, one execution path, one proof per distinct invariant. No additional cache, duplicate validation or defensive fallback. Exceptions require the user's explicit decision based on a demonstrated constraint.

## Pull request ownership and qualification — user decision, 2026-12-27
- The agent who opens a PR owns its qualification through to completion: inspect the actual head and base, resolve conflicts, run and verify the applicable checks, and read and address every review comment. Resolve review threads only after the requested correction has actually been made or a documented technical objection has been agreed; never merely dismiss the comment.
- After every corrective change, qualify the new exact head (and integration with the current base). A previous green run, a queued suite, a skipped job or a result from another revision is not evidence that the current head passes. Report tests that were not run, measurements that were not made, and any unresolved limitations.
- Merge only after the agreed acceptance criteria, applicable required checks and review corrections are satisfied. Respect dependency order between PRs, including across SCMixer and TimoxVasio; do not merge a dependent PR before its prerequisite is qualified and merged. Do not circumvent checks or branch protection, force a merge, conceal failures, or claim qualification without evidence. If qualification is blocked by an unavailable environment or unresolved decision, stop and document the blocker rather than merging.

## **Réutilisation obligatoire — projets audio libres de référence**

**Interdiction d'implémenter quelque chose qui a déjà été fait.** Cette règle s'applique à tous les agents : architecture, génie logiciel, DSP, intégration et tests.

### **1. Recherche systématique de l'existant**

Avant de concevoir, modifier ou optimiser un traitement, rechercher systématiquement l'existant dans SCMixer, TimoxVasio, leurs bibliothèques et les projets libres pertinents.

Réutiliser la solution existante et son contrat. Supprimer les implémentations concurrentes, sans ajouter de couche de cache, de mécanisme de secours ou d'intermédiaire redondant.

### **2. Références techniques obligatoires**

Pour toute décision concernant l'audio, consulter les sources et la documentation des projets pertinents.

| Projet libre | Domaine de référence |
| --- | --- |
| [ALSA](https://alsa.alsa-project.org/alsa-doc/alsa-lib/pcm.html?utm_source=chatgpt.com) ([alsa-lib](https://github.com/alsa-project/alsa-lib)) | Interfaces audio, buffers et horloges |
| [PulseAudio](https://gitlab.freedesktop.org/pulseaudio/pulseaudio?utm_source=chatgpt.com) | Gestion des flux, états et contrôle |
| [PipeWire](https://gitlab.freedesktop.org/pipewire/pipewire?utm_source=chatgpt.com) | Graphe audio, routage, négociation et ordonnancement temps réel |
| [Mixxx](https://github.com/mixxxdj/mixxx?utm_source=chatgpt.com) | Architecture multiplateforme, mixage et DSP |
| [SuperCollider](https://github.com/supercollider/supercollider?utm_source=chatgpt.com) | Traitement du signal et exécution des graphes DSP |

### **3. Obligation de justification**

Chaque PR concernant l'audio doit identifier :

- Le projet libre consulté (y compris les bibliothèques SCMixer/TimoxVasio existantes lorsque pertinentes).
- Sa version ou son commit de référence.
- Le fichier et la fonction étudiés.
- Le comportement observé.
- La solution existante retenue, l'implémentation locale concernée et leurs contraintes.

Une simple citation du nom du projet ou l'utilisation d'un skill ne constitue pas une preuve suffisante. Si aucun équivalent n'est trouvé, documenter la recherche et la lacune avant de proposer du code.

### **4. Interdiction de réimplémenter par défaut**

Si une solution existante ne peut pas être intégrée pour des raisons de licence, de performances, de plateforme ou de compatibilité, **l'agent doit interrompre sa proposition et soumettre le problème à l'utilisateur.**

Aucune réimplémentation, adaptation divergente ou nouvelle dépendance structurante sans décision explicite de l'utilisateur. Respecter les obligations de licence, d'attribution et de distribution ; ne pas recopier aveuglément le code amont.

### **5. Primauté des règles architecturales**

Les projets libres constituent des références techniques, pas une justification pour introduire de nouvelles couches ou dépendances.

Les règles suivantes demeurent impératives :

- Un traitement unique.
- Une source de vérité unique.
- Une architecture événementielle.
- Une erreur explicite en cas d'incohérence.
- Aucun fallback, retry ou cache redondant.
- Aucun acquittement de publication.
- Aucun test redondant.

### **6. Application au MIDI et aux horloges**

Ces règles couvrent le routage et le filtrage MIDI, l’horloge MIDI (F8), le transport et les passerelles Ableton Link. Avant toute intervention, vérifier les contrats existants de `MidiRoutingGraph`, `MidiClockFollower`, `MidiLinkTransport` et `MidiPatchbay` selon le trajet concerné. Pour l’affichage, réutiliser les observations du moteur. Ne pas recréer une horloge dans l’interface ni déduire l’identité d’un pair Link du nom d’un port MIDI.
