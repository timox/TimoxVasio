# Clients autonomes de non-régression

Intégration à la prochaine prérelease : voir la
[fiche de livraison et de validation](../../docs/PRE_RELEASE_SDK.md).

Deux exécutables Windows x64, compilés séparément du moteur :

- `proof_sender` génère un signal stéréo déterministe et vérifie son retour.
- `proof_receiver` vérifie le signal reçu et le renvoie sans modification.

Ils utilisent uniquement les targets/headers publics du SDK et l'API publiée.
Le contrôle utilise HTTP et WebSocket `vasio.api.v1` (contrat 2.0), l'audio la
mémoire partagée v10, le MIDI Windows MIDI Services avec messages MIDI 1.0 encodés
en UMP. Aucun VST ni dépendance au SDK Steinberg VST3.

## Construire et automatiser

Depuis la racine du dépôt, après `git rev-parse --show-toplevel` et `git status` :

```powershell
cmake -S examples/sdk-proof -B build/proof-clients -A x64 -DTIMOX_CLIENT_MIDI=OFF
cmake --build build/proof-clients --config Release
ctest --test-dir build/proof-clients -C Release --output-on-failure
node --test examples/sdk-proof/run.test.cjs

cmake -S . -B build/proof-engine -A x64 -DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=OFF
cmake --build build/proof-engine --config Release --target SdkProofEngineHarness
node examples/sdk-proof/run.cjs build/proof-engine/Release/SdkProofEngineHarness.exe build/proof-clients/Release --audio-only
```

Prérequis : Windows x64, MSVC, CMake 3.25+, Node 22+. La commande finale renvoie 0
si tous les contrôles exécutés réussissent, 1 sinon. Elle imprime le chemin du
rapport `build_sdk_console/runs/<campagne>/report.json`, avec les journaux des
processus. Le workflow [Client SDK Windows](../../.github/workflows/client-sdk.yml)
exécute la campagne logicielle et conserve ces rapports.

Pour un projet externe, `TIMOX_SDK_ROOT` peut désigner un autre checkout du SDK.
Les clients ne lient aucune bibliothèque du contrôleur ou du graphe.

## Campagne MIDI réelle

Construire les clients avec `TIMOX_CLIENT_MIDI=ON` et le banc avec
`TIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON`. Fournir à leurs configurations CMake :

- `TIMOX_MIDI2_WINMD` : métadonnées `Windows.Devices.Midi2.winmd` de la version utilisée par le moteur ;
- `TIMOX_CPPWINRT` : chemin de `cppwinrt.exe` ;
- `TIMOX_CPPWINRT_HEADERS` si les headers WinRT ne sont pas trouvés automatiquement ;
- `TIMOX_MIDI2_RUNTIME_DIR` si DLL/PRI ne sont pas à côté du package SDK.

Voir le [SDK](../../sdk/client/README.md) et
[`WindowsMidiServices.cmake`](../../cmake/WindowsMidiServices.cmake) pour les versions.
Windows MIDI Services et le transport Virtual Device doivent être installés.

```powershell
node examples/sdk-proof/run.cjs <banc.exe> <dossier-clients> --require-midi
```

Le banc utilise TimoxVasio et un second périphérique bidirectionnel réservé au test isolé. Le module installé ne publie que TimoxVasio.
Il obtient leurs identifiants OS par l'API, configure deux routes et vérifie 98
messages : start, notes/CC/note-off sur les 16 canaux, 48 ticks à 120 BPM puis stop.
L'émetteur utilise `SendAt`, avec des échéances futures sur `steady_clock` ; le
vérificateur renvoie les messages. Les deux côtés vérifient les octets et l'ordre,
le nombre de ticks, le BPM mesuré (tolérance 2 %) et un intervalle maximal de
trois périodes. Les min/max et le BPM restent dans le rapport pour diagnostiquer
la gigue ; ce test ne certifie pas une précision temporelle arbitraire.

Sans option, le MIDI est exécuté si le service et les clients le permettent.
Sinon il figure comme `skipped`, avec sa raison. `--require-midi` transforme cette
absence en échec. Aucun backend simulé ne remplace un service MIDI manquant.

## Ce qui est vérifié

Deux cycles utilisent 48 kHz/256 puis 44,1 kHz/512, avec de nouveaux processus :
attachement, génération acquittée, publication WebSocket confirmée par HTTP,
quatre connexions déclarées, flux aller-retour, fermeture et suppression des
publications/connexions après la fin des processus. Une commande inconnue doit
être refusée. Les clients attendent des commandes explicites sur stdin ; aucun
port HTTP par défaut ni reconnexion implicite à un autre moteur.

Le signal encode un numéro d'échantillon exact sur deux canaux de signes opposés.
Chaque échantillon émis doit être vérifié par le destinataire puis par l'émetteur.
Les pertes, doublons, inversions et silences entre deux trames du signal font
échouer le test. Le silence initial et le silence final de vidange sont comptés
séparément des interruptions intérieures. Le délai aller-retour est mesuré dans
la même base d'échantillons, sans synchroniser les horloges murales des processus.
Le stock d'entrées accumulé avant `go` est vidé avant l'émission de la sonde et
compté dans `startupDiscardedInputFrames` ; il ne fait pas partie du délai mesuré.

Les tests unitaires vérifient aussi saturation/ordre de la file, données invalides,
wrap des numéros, changement de génération, refus de changer les canaux pendant
`Running`, et impossibilité pour une fermeture bloquée de suspendre indéfiniment
la production du rapport.

## Portée de la preuve

Le banc utilise les vraies classes API, contrôleur, graphe et horloge logicielle.
Il **ne démarre jamais la découverte globale ASIO**. Le fixture de test existant
attache seulement les PID demandés, sur le transport 299 que le moteur installé
ne découvre pas. Il présente ces clients comme TimoxVasio dans le graphe. Le port
HTTP est dynamique et doit être annoncé par le processus enfant attendu. Les
fichiers et les ports MIDI sont propres à la campagne.

La découverte globale et la télémétrie ASIO du transport 1 ne sont donc pas
validées par ce banc. Les conversions ASIO, le graphe MIDI, le contrôleur PI/SRC
WASAPI et les contrats ont leurs tests séparés. Les essais avec un vrai pilote
ASIO, les captures/rendus WASAPI et les périphériques physiques nécessitent une
session dédiée ; cette campagne ne les déclare jamais réussis par substitution.

Le signal numérique de diagnostic n'est pas destiné à l'écoute. Le script ne crée
aucune route matérielle et ne modifie pas la configuration du moteur installé.

The proof uses SDK 1.3.0 to check HTTP publication identity, process configuration and buffer readiness before starting the separate audio exchange test. The published event is local to the proof client. The engine sends no acknowledgement for an unidentified publication.
