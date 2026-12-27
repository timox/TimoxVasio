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

## **Réutilisation obligatoire — projets audio libres de référence**

**Interdiction d'implémenter quelque chose qui a déjà été fait.** Cette règle s'applique à tous les agents : architecture, génie logiciel, DSP, intégration et tests.

### **1. Recherche systématique de l'existant**

Avant de concevoir, modifier ou optimiser un traitement, rechercher systématiquement l'existant dans SCMixer, TimoxVasio, leurs bibliothèques et les projets libres pertinents.

Réutiliser la solution existante et son contrat. Supprimer les implémentations concurrentes, sans ajouter de couche de cache, de mécanisme de secours ou d'intermédiaire redondant.

### **2. Références techniques obligatoires**

Pour toute décision concernant l'audio, consulter les sources et la documentation des projets pertinents.

| Projet libre | Domaine de référence |
| --- | --- |
| [ALSA](https://alsa.alsa-project.org/alsa-doc/alsa-lib/pcm.html?utm_source=chatgpt.com) | Interfaces audio, buffers et horloges |
| [PulseAudio](https://gitlab.freedesktop.org/pulseaudio/pulseaudio?utm_source=chatgpt.com) | Gestion des flux, états et contrôle |
| [PipeWire](https://gitlab.freedesktop.org/pipewire/pipewire?utm_source=chatgpt.com) | Graphe audio, routage, négociation et ordonnancement temps réel |
| [Mixxx](https://github.com/mixxxdj/mixxx?utm_source=chatgpt.com) | Architecture multiplateforme, mixage et DSP |
| [SuperCollider](https://github.com/supercollider/supercollider?utm_source=chatgpt.com) | Traitement du signal et exécution des graphes DSP |

### **3. Obligation de justification**

Chaque PR concernant l'audio doit identifier :

- Le projet libre consulté.
- Sa version ou son commit de référence.
- Le fichier et la fonction étudiés.
- Le comportement observé.
- La solution existante retenue et ses contraintes.

Une simple citation du nom du projet ou l'utilisation d'un skill ne constitue pas une preuve suffisante.

### **4. Interdiction de réimplémenter par défaut**

Si une solution existante ne peut pas être intégrée pour des raisons de licence, de performances, de plateforme ou de compatibilité, **l'agent doit interrompre sa proposition et soumettre le problème à l'utilisateur.**

Aucune réimplémentation, adaptation divergente ou nouvelle dépendance structurante sans décision explicite de l'utilisateur.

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
