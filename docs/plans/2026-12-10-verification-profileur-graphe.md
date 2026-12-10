# Vérification du profileur de graphe inspiré de PipeWire — 10 décembre 2026

Objet : décider si le tableau « driver + suiveurs » ajouté à **Performance › Applications** (commit `Performance : profileur de graphe inspiré de pw-top / pw-profiler`, branche `claude/wonderful-franklin-li78ai`) est pertinent et juste pour TimoxVasio, avant toute fusion.

Modèle : `pw-top` et `pw-profiler` de PipeWire. Chaque nœud y est affiché avec son quantum, sa fréquence, WAIT (du signal au réveil), BUSY (du réveil à la fin), W/Q, B/Q et ERR (xruns). Ces mesures sont prises à chaque cycle.

Statut : **en attente**. Ne pas fusionner avant la fin de l'étape 4.

## 1. Constats déjà établis en lisant le code

Ces écarts entre PipeWire et TimoxVasio invalident en partie la première version. Il faut les corriger, quelle que soit la suite.

| Colonne | Hypothèse PipeWire reprise | Réalité TimoxVasio | Conséquence |
|---|---|---|---|
| Quantum / Rate | Chaque nœud peut tourner à un quantum différent ; le graphe s'adapte. | `getBufferSize` impose `min = max = preferred` = bloc du moteur. `canSampleRate` et `setSampleRate` refusent toute autre fréquence. `createBuffers` renvoie `ASE_InvalidMode` si la taille ou la fréquence diffère (`src/vasio_driver.cpp`). | Un écart n'entraîne pas de rééchantillonnage : il signale un format **refusé**. Le message actuel (« avoid resampling ») est faux. L'information reste utile pour comprendre pourquoi une application ne démarre pas. |
| Wait, W/Q | WAIT = latence d'ordonnancement, un indicateur de charge. | `ringWait` mesure le temps entre la publication d'un bloc par le client et sa lecture par le moteur (`ReadClientOutput`, `src/audio_transport.cpp`). C'est le temps passé dans l'anneau, fixé surtout par le déphasage entre client et moteur. | W/Q n'est **pas** une charge. Le seuil 75 %, la couleur « near budget » et le tri sur W/Q sont trompeurs. Il ne concerne de plus que le sens client → moteur. |
| Busy, B/Q | BUSY mesuré à chaque cycle. | `hostCallback` est échantillonné **1 callback sur 16** (`vasio_driver.cpp:480`), dans une fenêtre de 5 s. | « Pire valeur » signifie « pire valeur échantillonnée ». Le libellé doit le dire. B/Q reste le bon indicateur de charge. |
| Err | Compteur de xruns du nœud. | Driver : incidents de la fenêtre de 5 s. Suiveurs : underruns et overruns **cumulés** depuis le démarrage, plus `ringWaitDiscardedBlocks` (mesures écartées, pas des pertes audio). | La colonne mélange des durées et des natures différentes. Il faut séparer les pertes de transport des mesures écartées, et indiquer la période. |
| Driver | Le driver est un nœud du graphe. | Correct : `bufferHealth` décrit le callback physique ou l'horloge logicielle. | Rien à changer. |

## 2. Vérifications hors Windows (dans ce dépôt)

1. **Contrat API** : chaque champ lu par `gui/src/graph-profiler.js` existe dans `api/schemas/api-v1.json` avec le type attendu (`activity.requestedBufferFrames`, `performanceClient.ringWait`, etc.). Ajouter au test un état validé par `api-contract.test.cjs`.
2. **Publication du format demandé** : vérifier à quel moment `requestedBufferFrames` est publié (initialisation, avec la valeur `block`, ou au moment de `createBuffers`). Si c'est seulement à l'initialisation, l'écart de quantum ne montre jamais une demande refusée et la colonne Quantum doit être retirée.
3. **Plusieurs instances** : un même processus avec `routingInstance` différents doit donner des lignes distinctes, et les compteurs de transport doivent être rattachés à la bonne instance (`belongsToApplication`).
4. **Horloge logicielle** : quand `engine.clockSource` vaut `software`, vérifier le libellé du driver et le calcul de `blockPeriod`.
5. **Tests** : réécrire `graph-profiler.test.js` à partir de ces règles corrigées (W/Q n'est pas une charge, format refusé, Err séparé).

## 3. Vérifications sur Windows (VM ou poste réel)

À faire avec les outils du dépôt (`tools/vasio-probe`, `tools/vasio-status`) et au moins deux applications ASIO (par exemple Reaper et Renoise, cf. `docs/RENOISE_SUPERCOLLIDER_CLI.md`).

1. **Charge** : charger un projet lourd dans une application, activer *Measure stages*. B/Q doit monter et l'application doit passer en tête. Comparer avec l'indicateur de charge DSP de l'application.
2. **Dépassement** : réduire le buffer jusqu'aux craquements. B/Q ≥ 100 % et des underruns doivent apparaître. Noter combien de fenêtres passent avant que l'échantillonnage 1/16 attrape un dépassement.
3. **Format refusé** : configurer une application sur une autre fréquence ou taille de buffer que le moteur. Vérifier ce qu'affiche la ligne et ce que l'application rapporte.
4. **W/Q** : faire varier la charge sans changer le buffer. Si W/Q bouge peu, cela confirme qu'il mesure un déphasage et non une charge.
5. **Coût** : vérifier que l'affichage n'ajoute rien au moteur (aucune requête nouvelle, seul `GET /api/v1/state` existant).

## 4. Critères de décision

- **Garder** si l'étape 3.1 identifie bien l'application chargée et si l'étape 3.3 rend un format refusé visible, ce que l'interface ne montre pas aujourd'hui.
- **Réduire** si seul B/Q est fiable : garder une colonne B/Q dans les cartes existantes, sans tableau séparé.
- **Retirer** si le tableau ne dit rien de plus que les cartes « Routed application load » et l'onglet *Transport*.

## 5. Corrections à faire si on garde

1. Retirer W/Q du calcul de charge (`load`) et du tri. L'afficher sous le nom « Ring latency », sans seuil.
2. Remplacer le message de format par : « TimoxVasio refuses this format; the application cannot create its buffers until it uses N frames at R Hz. »
3. Libellés : « Worst sampled (1 in 16 callbacks, 5 s window) ».
4. Séparer *Losses* (underruns + overruns, cumulés depuis le démarrage) et *Discarded* (mesures écartées).
5. Mettre à jour la section « Graph profiler » de l'aide (`AudioHelpDialog.js`) et `docs/API.md` si un terme change.
6. Vérifier la règle d'interface d'`AGENTS.md` : le tableau reste dans la zone principale, sans panneau latéral ni action contextuelle.
