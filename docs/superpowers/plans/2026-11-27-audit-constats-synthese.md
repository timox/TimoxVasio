# Audit des constats issus des synthèses d'architecture

> **Pour l'agent :** cette fiche demande une **vérification**, pas une correction. Chaque point ci-dessous est une hypothèse formulée à la lecture du code par un relecteur qui n'a pas exécuté le logiciel. Certaines sont probablement fausses ou incomplètes. Ton travail est de les confirmer ou de les infirmer avec des preuves, puis de proposer une suite seulement pour celles qui tiennent. Ne modifie aucun fichier de `src/`, `include/`, `gui/` ou `api/`. Tu peux écrire des sondes temporaires dans ton répertoire de travail, jamais dans le dépôt.

**Contexte :** les synthèses se trouvent dans `docs/STRUCTURE.md` (espaces mémoire, threads et synchronisation) et `docs/DRIVER_SEQUENCES.md` (cycle d'horloge, démarrage et arrêt). Les lettres T1 à T3, E1 à E6 et S1 à S12 y sont définies. Lis ces deux documents avant de commencer.

**Livrable :** un rapport `docs/superpowers/reports/2026-11-27-audit-constats-synthese.md` suivant le gabarit de la fin de cette fiche. Un verdict par point : **confirmé**, **infirmé**, **partiel** ou **non vérifiable ici**, toujours accompagné de preuves (fichier et lignes, sortie de commande, mesure). Un verdict sans preuve ne vaut rien. Si tu infirmes un point, explique précisément ce que le relecteur a mal lu.

## Règles de vérification

1. **Lire le code, pas la synthèse.** Les synthèses décrivent le code ; en cas de désaccord entre les deux, le code a raison et la synthèse doit être signalée comme erronée dans le rapport.
2. **Distinguer la lecture de la mesure.** Un constat de type « ceci coûte » ou « ceci bloque » n'est confirmé que par une mesure sur Windows. Si tu n'as pas de Windows, le verdict est « non vérifiable ici » avec, à la place, ce que la lecture du code permet d'affirmer et le protocole de mesure à exécuter.
3. **Chercher ce qui contredit.** Pour chaque point, cherche activement le mécanisme qui rendrait le constat faux : un appel que le relecteur n'a pas vu, une protection ailleurs, un comportement de Windows qui annule l'effet. Cite-le s'il existe.
4. **Pas de correction.** Même si un point est confirmé et que la correction semble triviale, ne la fais pas. Décris-la dans le rapport, avec son coût et ses risques.
5. **Environnement.** Build et tests comme dans `docs/TEST_VERIFICATION.md`. Pour les mesures, utiliser des outils standard et nommer la version : Process Explorer ou `Get-Process` pour les priorités de threads, VMMap ou `Get-Process | Select WorkingSet, PagedMemorySize` pour la mémoire, un hôte ASIO réel (Mixxx ou Renoise) ou `VasioExternalHostProbe` pour le comportement du pilote. Identifier chaque processus que tu arrêtes par PID, commande et appartenance au projet avant de l'arrêter.

## Point 1 : aucun thread audio n'a de priorité temps réel

**Constat à vérifier.** Le dépôt ne contiendrait aucun appel à `SetThreadPriority` ni `AvSetMmThreadCharacteristics`. Le thread du pilote T2 (`VASIODriver::callbackLoop`, `src/vasio_driver.cpp`), qui exécute le `bufferSwitch` de l'application, tournerait donc en priorité normale, alors que le callback de la carte E4 hérite de la priorité fixée par le pilote ASIO physique.

**Pourquoi ce peut être faux.** La priorité peut être héritée du processus hôte si celui-ci élève sa classe de priorité ; l'hôte peut lui-même enregistrer le thread qui l'appelle auprès de MMCSS ; `std::thread` peut avoir été remplacé par un `CreateThread` avec attribut ailleurs ; un manifeste ou une stratégie Windows peut intervenir.

**À faire.**
- Grep complet (`src/`, `include/`, `tools/`, `legacy/` pour comparaison) de `SetThreadPriority`, `AvSetMmThreadCharacteristics`, `AvRt`, `SetPriorityClass`, `REALTIME_PRIORITY_CLASS`, `THREAD_PRIORITY`. Lister chaque occurrence et dire si elle concerne T2, E4, E2 ou autre chose.
- Lire `VASIODriver::start` et `callbackLoop` en entier et dire exactement comment T2 est créé.
- Sur Windows, moteur et Mixxx lancés avec une route active : relever dans Process Explorer la priorité de base et dynamique de chaque thread de `mixxx.exe` qui a `TimoxVasio.dll` dans sa pile, et celle du thread de `TimoxVirtualAsioEngine.exe` qui exécute `AudioRoutingRuntime::Process`. Comparer avec le thread audio de Mixxx lorsqu'il utilise directement le pilote de la carte.
- Charger la machine (compilation ou lecture vidéo) pendant dix minutes et relever les underruns publiés par l'API pour le client ; refaire la mesure avec Mixxx sur le pilote de la carte directement. Le constat n'est **confirmé** que si T2 est en priorité normale **et** que la charge produit des underruns absents du cas direct.

**Rapporter.** Priorités relevées, compteurs avant et après charge, et si le constat tient, le coût d'un enregistrement MMCSS « Pro Audio » de T2 (gestion de l'échec d'`AvSetMmThreadCharacteristics`, libération à l'arrêt).

## Point 2 : un moteur tué brutalement laisse l'application dans le silence

**Constat à vérifier.** Dans `callbackLoop`, T2 ne testerait que `EngineAttached()` à chaque tour. Ce drapeau est en mémoire partagée et seul le moteur le remet à zéro. Si le moteur est tué, le drapeau resterait à 1, T2 continuerait d'attendre S1 par tranches de 250 ms et l'application lirait des zéros sans recevoir de demande de reset. `EngineProcessAlive()` (`src/audio_transport.cpp`) existerait mais ne serait appelé que dans `init`, `createBuffers` et `start`.

**Pourquoi ce peut être faux.** Windows peut signaler l'événement ou invalider la section à la mort du processus ; `EngineAttached` peut être dérivé d'un handle de processus et non d'un simple entier ; l'hôte peut détecter lui-même l'absence de callbacks et réinitialiser le pilote ; le moteur relancé peut réattacher le client et tout remettre en route sans intervention.

**À faire.**
- Lire `AudioClientMapping::EngineAttached`, `EngineProcessAlive` et `WaitForClientSignal`, et dire ce que chacun lit réellement.
- Lire `callbackLoop` et lister toutes les conditions de sortie de la boucle.
- Sur Windows : moteur et Mixxx en lecture avec une route vers la carte. Tuer le moteur avec `Stop-Process -Force` (après identification). Observer pendant 30 s : Mixxx continue-t-il de tourner ? Son indicateur de périphérique signale-t-il une erreur ? Le thread T2 existe-t-il encore et dans quel état ? Puis relancer le moteur : l'audio reprend-il seul, après combien de temps, ou faut-il relancer Mixxx ? Refaire le test avec Renoise, dont le comportement face à `kAsioResetRequest` diffère.
- Vérifier ce que `EngineProcessAlive` ferait dans la boucle : coût d'un `OpenProcess` par tour de 250 ms, et risque de faux négatif si le PID est recyclé.

**Rapporter.** Le comportement observé à la mort du moteur et à sa relance pour chaque hôte, et si le constat tient, la proposition exacte (fréquence de la vérification, action déclenchée : arrêt de T2 et demande de reset, ou simple journal).

## Point 3 : le processus moteur ne peut pas être arrêté par l'API

**Constat à vérifier.** `ControlApiServer` reçoit un callback `stopRequest` qui signale `gStopEvent` (`src/main.cpp`), mais aucun chemin de `src/control_api_server.cpp` ne l'invoquerait. Les seuls déclencheurs d'arrêt seraient Ctrl+C, Ctrl+Break, la fermeture de la console et l'arrêt de Windows. Control ne pourrait donc pas arrêter un moteur qu'il a lancé, et une mise à jour laisserait tourner l'ancien exécutable.

**Pourquoi ce peut être faux.** L'invocation peut passer par une lambda ou un alias que le grep sur `stopRequest()` ne voit pas ; Control peut arrêter le moteur autrement (`taskkill`, `GenerateConsoleCtrlEvent`, fermeture du handle de job) ; l'installateur peut arrêter le processus avant mise à jour ; `engine.stop` peut suffire au besoin réel.

**À faire.**
- Chercher toutes les utilisations du membre `stopRequest` et de `gStopEvent`, y compris par capture de lambda, et dire si un chemin API y mène.
- Lire `gui/electron/main.js`, `gui/electron/engine-process.js` et les scripts d'installation (`install/`, `gui/scripts/`) pour trouver tout mécanisme qui termine le processus moteur.
- Sur Windows : lancer Control, le fermer, vérifier avec `Get-Process TimoxVirtualAsioEngine` que le moteur survit (comportement documenté), puis chercher comment un utilisateur est censé l'arrêter. Tester une mise à jour par-dessus un moteur en cours : que fait le Setup ?
- Vérifier l'historique git (`git log -S stopRequest`) pour savoir si ce callback a déjà été branché et pourquoi il ne l'est plus.

**Rapporter.** Si le constat tient, la spécification minimale d'une commande `engine.shutdown` : conditions de refus (clients attachés, comme `engine.stop`), réponse avant ou après l'arrêt, effet sur Control.

## Point 4 : le mapping audio coûte 34 Mo par application et par `createBuffers`

**Constat à vérifier.** `AudioClientMapping::Audio` (`src/audio_transport_layout.h`) contiendrait deux tableaux `float[16384 × 256]`, soit 16 Mio chacun, plus un index `sampledOutput` de 16 384 × 40 o. `SetActiveChannels` (`src/audio_transport.cpp`) créerait la section avec `sizeof(Audio)` puis ferait `memset(next, 0, sizeof(Audio))`, ce qui engagerait toutes les pages. Une application stéréo n'utiliserait que `16 384 × 2 × 4 o` par anneau. Chaque `createBuffers` créerait une nouvelle époque avant que l'ancienne ne soit démappée, d'où un pic de deux sections.

**Pourquoi ce peut être faux.** La taille réelle de `sizeof(Audio)` peut différer du calcul ; le `memset` peut porter sur une vue partielle ; Windows peut ne pas engager les pages d'un `memset` de zéros sur une section fraîche (les pages d'une section anonyme sont déjà à zéro, mais l'écriture les engage tout de même : à vérifier) ; l'ancienne époque peut être démappée avant la création de la nouvelle ; la mémoire est peut-être partagée entre les deux processus, donc comptée une fois.

**À faire.**
- Calculer `sizeof(Audio)` et `sizeof(Shared)` par un `static_assert` ou un petit programme compilé avec les mêmes en-têtes ; donner les valeurs exactes.
- Lire `SetActiveChannels` et `RetireAudioGeneration` et établir l'ordre exact entre création de la nouvelle section et démappage de l'ancienne, côté DLL et côté moteur (`RefreshAudioGeneration`, `VasioClientManager::Scan`).
- Sur Windows : mesurer avec VMMap ou `Get-Process` la mémoire engagée (« Private » et « Shareable » committed) de `mixxx.exe` et du moteur avant `createBuffers`, après, et après cinq changements de taille de buffer dans Mixxx. Donner les deltas. Mesurer aussi l'effet sur le fichier d'échange (`Get-Counter '\Memory\Committed Bytes'`).
- Vérifier si une taille de section réduite à `capacité × pas` est compatible avec la vérification de version `next->size == sizeof(Audio)` et avec les lecteurs du mapping (`ReadStatusReadOnly`, `vasio-status`, `vasio-probe`).

**Rapporter.** Les tailles exactes, les mesures, le pic observé, et si le constat tient, les deux options (section dimensionnée au pas, ou engagement différé sans `memset` des anneaux) avec leurs implications sur la compatibilité de version du transport.

## Point 5 : la découverte par scrutation ralentit le démarrage d'une application

**Constat à vérifier.** `init` attendrait l'attachement par scrutation toutes les 10 ms (2,5 s au plus), attachement que la découverte E3 ne donne qu'à son scan suivant (période 250 ms, `kScanPeriodMs` dans `src/vasio_client_manager.cpp`). Puis `start` attendrait l'acquittement de génération que le worker E2 ne donne qu'à sa réconciliation suivante (`nextRouteReconcile`, 250 ms). Le thread de l'hôte pourrait donc être bloqué jusqu'à environ 500 ms au total, et davantage si le scan tombe sur un inventaire de modules lent.

**Pourquoi ce peut être faux.** Le scan peut détecter le processus avant `init` grâce à l'inventaire des modules (la DLL est chargée avant `init`) ; la réconciliation peut être déclenchée immédiatement par le changement de génération et non par le minuteur ; les hôtes appellent souvent `init` au démarrage et `start` bien plus tard, auquel cas la latence est invisible.

**À faire.**
- Lire `Scan` en entier : dans quel ordre fait-il l'inventaire rapide par mappings existants et l'inventaire des modules ? Un processus qui vient d'appeler `init` est-il vu au scan suivant ou à celui d'après ?
- Lire la boucle de `AudioController::Run` : la réconciliation est-elle conditionnée au minuteur de 250 ms même pour une génération nouvelle, ou seulement après un échec ?
- Sur Windows : activer le niveau `debug` du journal, lancer Mixxx, et mesurer avec les horodatages du journal et ceux de l'hôte (ou un `VasioExternalHostProbe` instrumenté) la durée de `init`, de `createBuffers` et de `start`. Répéter dix fois et donner min, médiane, max. Comparer avec le pilote de la carte en direct.

**Rapporter.** Les durées mesurées, et si le constat tient, le mécanisme proposé (événement nommé signalé par la DLL, réveil immédiat de E3 et E2) et la règle de repli en cas de PID recyclé.

## Point 6 : chaque connexion WebSocket reconstruit l'inventaire toutes les 100 ms

**Constat à vérifier.** Dans le gestionnaire WebSocket (`src/control_api_server.cpp`), à chaque délai de lecture expiré (100 ms), `driversJson()` serait appelé pour comparer l'inventaire sérialisé avec le précédent. `driversJson` lirait le mapping de contrôle de chaque client et mesurerait le temps CPU de chaque processus (`ProcessCpuMonitor`). Le coût serait proportionnel au nombre de connexions et payé même sans changement.

**Pourquoi ce peut être faux.** `driversJson` peut être mis en cache ou protégé par une révision ; `ProcessCpuMonitor::Measure` peut ne recalculer qu'une fois par seconde (une garde `elapsedNs < 1 s` existe) ; la sérialisation JSON de quelques clients peut être négligeable même à 10 Hz.

**À faire.**
- Lire la boucle WebSocket et `driversJson`, `stateJson`, `ProcessCpuMonitor::Measure` ; lister ce qui est recalculé à chaque tour et ce qui est mémorisé.
- Sur Windows : moteur avec trois clients attachés et une route. Mesurer le temps CPU du moteur sur 60 s avec zéro, une, puis quatre connexions WebSocket ouvertes (Control plus des clients `wscat` ou un script Node). Donner les pourcentages. Mesurer aussi le temps d'un appel à `driversJson` avec un chronomètre temporaire dans une sonde, pas dans le dépôt.
- Vérifier si ce travail peut retarder la réponse aux commandes sur la même connexion.

**Rapporter.** Les mesures, et un verdict honnête : si le coût est inférieur à 1 % CPU par connexion, le constat est à classer « confirmé mais sans conséquence ».

## Point 7 : l'index de mesure est alloué même quand les mesures sont désactivées

**Constat à vérifier.** `sampledOutput[kRingCapacityFrames]` dans `Audio` ferait 640 Kio par application, utilisé seulement lorsque `performance.measurements.set` est actif, ce qui est désactivé par défaut et à chaque démarrage.

**À faire.**
- Confirmer la taille de `SampledBlock` et du tableau par calcul compilé.
- Lire tous les usages de `sampledOutput`, `sampledWriteIndex`, `sampledReadIndex` et dire si l'index est touché quand les mesures sont désactivées (écriture conditionnelle ou inconditionnelle dans `WriteClientOutput`).
- Ce point est subordonné au point 4 : s'il est confirmé, l'intégrer à la même proposition plutôt que d'en faire une correction séparée.

## Point 8 : deux règles de remplacement coexisteront dans `configuration.apply`

**Constat à vérifier.** Ce point ne concerne pas le code existant mais la spécification `docs/WASAPI_BRIDGE_SPEC.md`, section 8.3 : `routes` serait toujours remplacé en bloc, tandis que `wasapiBridges` absent du payload conserverait les ponts enregistrés. Deux sémantiques dans une même commande.

**À faire.**
- Relire `docs/API.md` et `src/control_api_server.cpp` pour établir la règle exacte actuelle de `configuration.apply` : quels champs sont obligatoires, que se passe-t-il si `routes` est absent, comment `expectedConfigurationRevision` est traité.
- Relire `gui/src/configuration-merge.js` et dire comment Control fusionne un brouillon avec l'état courant ; cette logique supporterait-elle un champ optionnel conservé par défaut ?
- Lister les clients existants de la commande dans le dépôt (`examples/`, `tests/`, `tools/`) et dire lesquels casseraient si `wasapiBridges` manquant signifiait « aucun pont ».
- Proposer un verdict entre les trois options : garder l'asymétrie documentée, rendre `wasapiBridges` obligatoire, ou introduire une commande versionnée où chaque section est optionnelle. Ce verdict est une recommandation au mainteneur, pas une décision.

## Gabarit du rapport

```markdown
# Rapport d'audit des constats de synthèse

Environnement : (Windows version, build utilisé et empreinte SHA-256 du moteur et de la DLL, hôtes ASIO testés, outils de mesure et versions)

## Synthèse

| Point | Verdict | Gravité si confirmé | Preuve principale |
|---|---|---|---|
| 1 | confirmé / infirmé / partiel / non vérifiable ici | | |
| … | | | |

## Point N : titre

Verdict : …
Ce que le code fait réellement : (fichiers et lignes)
Ce qui a été mesuré : (protocole, valeurs, répétitions)
Ce que le relecteur avait mal lu, le cas échéant : …
Suite proposée : (rien / correction décrite avec coût et risques / mesure complémentaire)

## Erreurs relevées dans les synthèses

Liste des phrases de STRUCTURE.md ou DRIVER_SEQUENCES.md contredites par le code, avec la correction à y apporter.
```

Termine par un paragraphe de trois phrases au plus qui dit, sans ménagement, lesquels des huit points méritent une suite et lesquels ne la méritent pas.
