# Propositions inspirées de SIDbase — 9 décembre 2026

Source : [slaygon/sidbase](https://github.com/slaygon/sidbase), éditeur musical C64 en Rust/egui (GPL-2.0+). Son kit de widgets `egui-daw` est sous licence MIT. Aucun code n'est repris : seulement des constats et des principes.

Ce document accompagne la PR qui ajoute le contrôle `systemtime-backwards` à `vasio-probe cadence`. Les propositions graphiques ci-dessous sont des **maquettes à valider avant toute implémentation**. Rien n'est codé dans l'interface.

Maquette : [`docs/mockups/port-meter-and-drop-zone.svg`](../mockups/port-meter-and-drop-zone.svg), dessinée avec les couleurs existantes du thème sombre.

## Ce qui est implémenté dans cette PR : `systemTime` du pilote

**Constat dans SIDbase.** Le dépôt embarque une copie corrigée de cpal 0.18.2 (`editor/vendor/cpal/VENDORED.md`, correctif RustAudio/cpal#1396). Le pilote Focusrite USB ASIO fait reculer son `systemTime` plusieurs fois par seconde. cpal prenait chaque recul pour le rebouclage de `timeGetTime()`, qui survient tous les 49,7 jours. Au bout d'une dizaine de minutes, chaque buffer était horodaté des siècles en avance. En build de debug, le callback paniquait et le processus s'arrêtait.

**Vérifications faites dans TimoxVasio.**
- Le pilote (`src/vasio_driver.cpp`) tire `systemTime` de QueryPerformanceCounter, dans `bufferSwitchTimeInfo` comme dans `getSamplePosition`. La valeur ne recule pas : le pilote n'a pas le défaut.
- Le moteur (`engine/src/physical_asio_host.cpp`) n'utilise pas le `systemTime` des pilotes physiques. Il prend leur `samplePosition` et l'horodate lui-même avec QPC.
- `AudioTimebase` encaisse une remise à zéro de position sans `End()`. Une simulation (10 s, position remise à 0, puis 4 s) montre que le point aberrant échoue au contrôle de plausibilité (±1000 ppm). La régression repart et retrouve une mesure 2 s après la remise à zéro, comme prévu (`kMinimumFitSeconds`). Aucune correction n'est nécessaire.

**Ajout.** Aucun outil ne vérifiait ce comportement, ni sur TimoxVasio ni sur les pilotes physiques (SSL 12, Focusrite). `vasio-probe cadence` relève maintenant le `systemTime` du pilote :
- dans les callbacks `TimeInfo` (`kSystemTimeValid`) ;
- dans chaque relevé `ASIOGetSamplePosition`.

Il compte les reculs (`backwardSteps`, le plus grand dans `maxBackwardNs`) et les répétitions (`repeatedSteps`). Les répétitions sont normales pour une horloge à la milliseconde avec un buffer court, ou pour deux relevés entre deux buffers. Au-delà de `cadence.maxSystemTimeBackwardSteps` (0 par défaut), le probe ajoute le constat `systemtime-backwards`.

Sur TimoxVasio, ce contrôle protège contre une régression. Sur un pilote physique, il indique quels hôtes ce pilote peut casser. On peut aussi le reprendre dans `vasio-doctor`.

Tests : `tests/vasio_cadence_stats_tests.cpp`, codes 15 à 19, exécutables hors Windows (`system_time_stats.h` ne dépend que de la bibliothèque standard). `cadence.cpp` a été vérifié à la compilation avec MinGW (`-fsyntax-only`). Il n'a pas été exécuté sur matériel.

## P1 · Vumètre de port à deux valeurs (maquette, à valider)

**Modèle.** `egui-daw/src/meter.rs` (`paint_meter`) dessine deux grandeurs : une barre jusqu'au niveau courant et un trait fin pour la crête maintenue. Le `Meter.qml` de SCMixer suit le même principe.

**État actuel.** `PatchbayPort.js` dimensionne la barre avec `meterPeakDbfs(meter)`, c'est-à-dire `displayPeakDbfs`. Cette crête maintenue retombe de 12 dB/s (`EngineClientProvider.js`, `elapsedMs * 0.012`). La barre ne montre donc jamais la dynamique du signal : elle reste haute et ne fait que descendre lentement.

**Proposition.** La barre affiche `peakDbfs`, le dernier relevé. Un trait affiche `displayPeakDbfs`, qui garde la retombée actuelle. Le libellé `… dBFS` reste sur la crête maintenue, lisible et sans scintillement. Aucune donnée nouvelle : les deux valeurs arrivent déjà au client.

**Mise en œuvre, pour un agent :**
1. `gui/src/PatchbayPort.js` : calculer `levelPercent` depuis `meter.peakDbfs` et `holdPercent` depuis `meterPeakDbfs(meter)`. Ajouter dans `.patchbay-signal-meter-track` un `<span className="patchbay-signal-meter-hold" style={{ left: \`${holdPercent}%\` }} />`, masqué quand la crête maintenue est sous le plancher de `meterFraction`.
2. `gui/src/theme/tokens.css` : ajouter `--meter-hold`, `--meter-hold-width` et `--meter-hold-height`, dans le thème clair et le thème sombre. Valeurs proposées : `var(--text-primary)`, `2px`, `calc(var(--meter-port-height) + 4px)`. Aucune valeur écrite en dur dans le CSS du composant.
3. `gui/src/PatchbayPort.css` : `position: relative` sur la piste, trait en `position: absolute`, centré verticalement, avec les trois jetons.
4. `gui/src/RoutingPatchbay.meters.test.js` : avec `peakDbfs: -30` et `displayPeakDbfs: -6`, vérifier que la barre correspond à −30 dBFS et le trait à −6 dBFS.
5. Vérifier le contraste du trait sur `--meter-track` dans les deux thèmes (3:1), selon `docs/design-system-contrasts.md`.

## P2 · Lâcher un câble sur toute la ligne du port (maquette, à valider)

**Modèle.** `egui-daw/src/cabling.rs` (`PortRowOut::port_at`) accepte un câble lâché n'importe où dans la case du port, pas seulement sur le rond.

**État actuel.** Dans le patchbay, un câble doit finir sur la poignée de 13 px (`--handle-size`) ou à moins de 20 px de son centre (`connectionRadius` par défaut de React Flow). Les lignes de port sont plus hautes que la poignée, mais un lâcher sur le libellé « In 3 » ne connecte rien.

**Pourquoi ne pas augmenter `connectionRadius`.** Le rayon part du centre de la poignée. Au-delà d'une demi-hauteur de ligne, il attrape la ligne voisine.

**Proposition.** Pendant le tracé d'un câble seulement, la ligne entière d'un port de destination devient zone de dépôt. Hors tracé, rien ne change : le clic sur la ligne garde son rôle actuel (`connect`).

**Mise en œuvre, pour un agent :**
1. `gui/src/RoutingPatchbay.js`, dans `PatchbayCanvas` : `const connecting = useConnection(c => c.inProgress)` (`@xyflow/react` 12). Ajouter la classe `connecting` au conteneur du graphe pendant le tracé.
2. `gui/src/PatchbayPort.css` : sous `.connecting`, donner à la poignée cible (`.patchbay-port.destination .patchbay-flow-handle`) un pseudo-élément `::after` transparent qui couvre la ligne du port. React Flow repère la poignée sous le pointeur, et le pseudo-élément fait partie de l'élément poignée. La largeur et la hauteur viennent de jetons existants (`--patchbay-node-width`, 380 px, pour la largeur). La poignée visible ne change pas.
3. Mettre en évidence la ligne survolée pendant le tracé avec la couleur du bloc (`--block-tint`) à faible opacité, comme sur la maquette.
4. Test : simuler un tracé (`inProgress` vrai) et vérifier la classe et la présence de la zone. Vérifier aussi qu'une ligne refusée par `isValidConnection` ne s'allume pas.
5. Cette proposition ne touche ni la navigation de gauche ni les menus contextuels : la règle d'interface de `AGENTS.md` est respectée.

## Écartés

- **Palette unique** (`egui-daw/src/theme.rs`) : déjà en place avec `gui/src/theme/tokens.css`.
- **Hachure d'une voie muette** (`scope.rs`, `mute_hatch`) : une route muette a déjà un câble en tirets (`--cable-dash-muted`). Une hachure ferait double emploi.
- **Oscilloscope calé sur le passage par zéro** pour le testeur de phase : la technique est utile (trace immobile d'une image à l'autre), mais le moteur ne diffuse pas d'échantillons à l'interface. C'est à revoir si l'inversion de phase amène un tel flux.
