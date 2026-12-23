# vasio-bench

Exécutable autonome qui mesure la latence et les performances du pilote virtuel **TimoxVasio**, conçu pour collecter des mesures comparables sur différents matériels. Il se comporte comme une application ASIO ordinaire : il ouvre le pilote, demande au moteur une route temporaire de sa propre sortie vers sa propre entrée, envoie une suite d'échantillons numérotés et la relit.

Chaque rapport JSON décrit la machine et la configuration audio, peut couvrir plusieurs tailles de buffer et fréquences, et `vasio-bench summarize` réunit les rapports de toutes les machines dans un tableau ou un fichier CSV.

`vasio-probe` reste l'outil de qualification détaillé (modes 1 à 6, scripts de matrice). `vasio-bench` donne en une commande les indicateurs utiles pour juger le pilote ou comparer des matériels et des réglages.

## Indicateurs mesurés

| Groupe | Indicateur | Ce qu'il signifie |
|---|---|---|
| Latence | **Aller-retour mesuré** (min / médiane / max, trames et ms) | Nombre exact de trames entre l'écriture d'un échantillon en sortie et sa relecture en entrée par le même hôte, à travers la route du moteur. Mesuré à l'échantillon près sur chaque bloc. |
| | Latence déclarée (`getLatencies`) | Valeurs que le pilote annonce aux STAN pour compenser l'enregistrement. |
| | Erreur de compensation | Aller-retour mesuré moins entrée + sortie déclarées. Une valeur non nulle signifie qu'une STAN recalera mal un enregistrement fait à travers TimoxVasio. |
| | Stabilité | Nombre de changements de latence pendant la mesure. Chaque changement est un glissement : des échantillons ont été perdus ou insérés. |
| Cadence | Période des callbacks (moyenne, min, max) | Intervalle réel entre deux `bufferSwitch` comparé à la période théorique `buffer / fréquence`. |
| | Jitter | Écart absolu à la période théorique : p50, p99, p99,9, max et écart-type. |
| | Callbacks en retard / bloqués | Intervalles supérieurs à 1,5 et à 2 périodes. Un callback bloqué est un risque de décrochage. |
| | Callbacks manquants | Trous dans les positions d'échantillon fournies par `ASIOTime`. |
| | Dérive d'horloge | Pente position d'échantillon / QPC, en ppm, avec une bande d'incertitude empirique sur les runs longs. |
| Intégrité | Échantillons manquants, dupliqués, corrompus | Contrôle bit à bit du motif transporté. Toute valeur non nulle signifie un décrochage audible. |
| Hôte | Durée du callback (moyenne, p99, max, % de la période) | Temps passé dans le callback de `vasio-bench`, charge simulée comprise. |
| Moteur | Callback client, écriture et attente d'anneau, blocs rejetés | Mesures internes du moteur pour ce client (fenêtre de 5 s de `performanceMeasurements`). |
| | Lecture clients, routage, copie de sortie | Étapes du callback d'horloge (physique ou logicielle). |
| | Santé du buffer | Départs retardés, dépassements et marge minimale du callback physique. |
| | CPU du processus | CPU de `vasio-bench` vu par le moteur. |

L'option `--load P` occupe le processeur pendant P % de chaque période dans le callback. En l'augmentant progressivement (0, 50, 75, 90), on vérifie jusqu'à quelle charge d'une application le pilote reste sans glissement ni callback bloqué.

## Utilisation

Prérequis : moteur démarré (interface TimoxVasio ouverte), horloge configurée (pilote physique ou horloge logicielle) et pilote TimoxVasio 1.2.10 enregistré.

```powershell
vasio-bench.exe                                  # format actuel, 20 s, canal 1
vasio-bench.exe --label "Portable A / Focusrite 2i2" --buffers auto
vasio-bench.exe --buffers 64,128,256 --rates 44100,48000 --seconds 30
vasio-bench.exe --load 75                        # simule une application chargée à 75 %
vasio-bench.exe summarize mesures\ --csv comparatif.csv --separator ";"
vasio-bench.exe --list                           # pilotes ASIO enregistrés
vasio-bench.exe --help
```

Déroulement :

1. Lecture de `GET /api/v1/state`. L'outil refuse de démarrer si le moteur n'a pas de format configuré.
2. Écriture d'un instantané `<rapport>.restore.json`. Les mesures de performance du moteur sont activées si elles ne l'étaient pas. Aucun profil n'est lu ni modifié.
3. Pour chaque format à mesurer : application de la configuration d'origine avec la fréquence et le buffer demandés, puis attente que le moteur tourne à ce format (20 s au plus). Les autres routes, la source d'horloge et les ponts WASAPI ne sont pas modifiés. Un format refusé par l'interface ou le moteur est noté `skipped` et le balayage continue.
4. Ouverture du pilote ; une fois ses canaux ouverts, l'outil lit dans `GET /api/v1/state` le PID que le moteur lui attribue et ajoute la route à gain unité `virtual:TimoxVasio:<pid>:output:N → virtual:TimoxVasio:<pid>:input:N`. Puis préchauffage (2 s par défaut, exclu des statistiques), mesure et résumé en console. Ctrl+C arrête proprement la mesure en cours et le balayage.
5. Arrêt du pilote, restauration du format, des routes et de l'état des mesures moteur, puis suppression de l'instantané. En cas d'échec de restauration, l'instantané est conservé et son chemin est affiché.
6. Tableau de synthèse si plusieurs formats ont été mesurés, et rapport JSON complet.

Avec `--buffers auto`, l'outil mesure les tailles que l'horloge active déclare : les puissances de deux de 16 à 2048 trames comprises entre son minimum et son maximum, ou sa taille préférée si sa granularité n'en admet aucune. `--rates auto` retient 44,1, 48, 88,2 et 96 kHz si l'horloge les déclare. Comptez environ `formats × (durée + préchauffage + 4 s)`.

Appliquer une configuration peut interrompre brièvement l'audio des autres applications : lancez la mesure dans une fenêtre de test. Les autres clients ASIO peuvent rester ouverts, tant qu'ils n'utilisent pas le canal choisi de `vasio-bench.exe`.

`--no-route` ne modifie rien dans le moteur (il est donc incompatible avec `--buffers` et `--rates`) : créez vous-même, une fois l'outil ouvert, la route `virtual:TimoxVasio:<pid>:output:N → …:input:N` avec le PID de `vasio-bench.exe`. Sans route, seules la cadence et la durée de callback sont mesurées et le verdict est « inconclusive ». `--offline` n'interroge pas l'API du tout.

Le nom de l'exécutable ne sert à rien : seul le PID désigne le processus.

## Campagne de mesures sur plusieurs machines

### Protocole conseillé

Pour que les chiffres soient comparables d'une machine à l'autre :

1. Utiliser la même version de Timox (moteur et pilote) sur toutes les machines. Elle est enregistrée dans le rapport.
2. Brancher le portable sur secteur et noter le mode d'alimentation. Les deux sont relevés automatiquement, car ils influencent fortement le jitter.
3. Fermer les autres applications audio, ou au minimum n'utiliser aucune route sur le canal de mesure.
4. Lancer la même commande partout, avec un libellé qui identifie la machine et l'interface :

   ```powershell
   vasio-bench.exe --label "Bureau B / RME Babyface" --buffers auto --seconds 30
   ```

   Pour comparer plus finement le jitter et la dérive, passer à `--seconds 120` ou plus. Pour évaluer la marge sous charge, refaire un passage avec `--load 75`.
5. Récupérer les fichiers `vasio-bench-*.json` dans un même dossier, puis :

   ```powershell
   vasio-bench.exe summarize campagne\ --csv campagne.csv --separator ";"
   ```

   La console affiche un tableau comparatif. Le CSV contient une ligne par format mesuré et s'ouvre dans Excel (`--separator ";"` pour un Excel en français, `,` par défaut).

`summarize` accepte des fichiers et des dossiers (fichiers `*.json`, sans les instantanés `.restore.json`). Il ignore les fichiers qui ne sont pas des rapports vasio-bench. Il fonctionne sans moteur ni pilote : on peut l'exécuter sur n'importe quel PC Windows.

### Données enregistrées dans chaque rapport

| Bloc | Contenu |
|---|---|
| `label`, `startedAt` | Libellé libre et horodatage local avec fuseau |
| `system` | Fabricant et modèle de la machine, processeur, fréquence nominale, cœurs logiques, mémoire, version de Windows (nom, version, build), mode d'alimentation actif, secteur ou batterie |
| `audioSetup` | Version et révision du moteur, source d'horloge, interface physique (nom, canaux, fréquences et buffers déclarés), format courant, nombre d'autres clients ASIO, de routes et de ponts WASAPI |
| `runs[]` | Un élément par format : format demandé et obtenu, version du pilote, latences, cadence, intégrité, callback hôte, compteurs moteur, constats et verdict |
| `options` | Paramètres de la commande |

Le rapport ne contient ni nom d'ordinateur, ni nom d'utilisateur, ni numéro de série. Le libellé est libre : n'y mettez que ce que vous acceptez de partager.

### Colonnes du CSV

`file`, `label`, `started_at`, `machine`, `cpu`, `logical_processors`, `os`, `power_plan`, `on_battery`, `interface`, `clock`, `engine_version`, `driver_version`, `sample_rate`, `buffer_frames`, `buffer_ms`, `seconds`, `load_pct`, `rtl_frames` (médiane), `rtl_ms`, `rtl_min_frames`, `rtl_max_frames`, `declared_rtl_frames`, `compensation_error_frames`, `compensation_error_ms`, `latency_changes`, `jitter_p99_ms`, `jitter_max_ms`, `late_callbacks`, `stalled_callbacks`, `missing_callbacks`, `drift_ppm`, `sample_errors`, `callback_max_pct`, `engine_client_callback_worst_us`, `engine_routing_worst_us`, `engine_discarded_blocks`, `buffer_health`, `verdict`.

Le champ `schemaVersion` du rapport (actuellement 1) changera si sa structure change de façon incompatible.

## Verdict et codes de sortie

| Verdict | Conditions | Code |
|---|---|---|
| `pass` | Signal reçu, aucune erreur d'intégrité, latence stable, aucun callback manquant | 0 |
| `warn` | Comme `pass`, avec erreur de compensation, callbacks bloqués, jitter p99 > 25 % de la période, blocs rejetés ou santé du buffer moteur en avertissement | 0 |
| `fail` | Signal non reçu malgré la route, échantillons perdus, dupliqués ou corrompus, latence instable, callbacks manquants, fermeture du pilote en échec | 1 |
| `inconclusive` | Mesure interrompue, changement de format pendant la mesure, format obtenu différent du format demandé, moins de 3 callbacks, mémoire de mesure saturée ou signal absent avec `--no-route` | 6 |
| `skipped` | Format refusé par l'interface ou le moteur (balayage uniquement) | — |

Chaque format a son verdict. Le verdict global est le plus sévère d'entre eux : `fail`, puis `inconclusive` (formats ignorés ou en erreur compris), puis `warn`, puis `pass`.

Autres codes : 2 usage, 3 horloge QPC, 4 hôte ASIO ou COM (pilote non enregistré, format refusé par le pilote), 5 fichier, 7 moteur injoignable ou configuration refusée.

## Interpréter la latence

La latence aller-retour minimale d'une boucle d'application vers elle-même est d'un buffer : un bloc écrit au callback *k* peut au plus tôt être relu au callback *k + 1*. Le rapport indique les trames mesurées au-delà de ce minimum (`latency-above-one-buffer`).

TimoxVasio déclare un buffer en entrée et un buffer en sortie. Une STAN qui compense entrée + sortie attend donc deux buffers. Si la boucle virtuelle n'en coûte qu'un, `vasio-bench` affiche une erreur de compensation négative d'un buffer, avec la durée correspondante. Cet écart concerne les enregistrements faits d'une application vers une autre à travers TimoxVasio. Il ne mesure pas la latence de l'interface physique.

La latence physique de bout en bout (convertisseurs, pilote de l'interface) n'est pas mesurée : elle exige une boucle câblée sur l'interface, hors du périmètre de cet outil.

## Compilation

```powershell
cmake -S . -B build_vasio_bench -A x64 -DASIO_SDK_PATH=C:/path/to/asiosdk
cmake --build build_vasio_bench --config Release --target vasio-bench VasioBenchStatsTests
build_vasio_bench\Release\VasioBenchStatsTests.exe
```

La cible n'existe qu'en 64 bits, comme `vasio-probe`. Le cœur de mesure (`bench_stats.h`), la planification de route et de formats (`engine_plan.h`) et la synthèse (`bench_summary.h`) ne dépendent ni de Windows ni du SDK ASIO. Leurs tests se compilent aussi sous Linux :

```bash
cmake -S . -B build_pure -DVASIO_BUILD_PURE_TESTS=ON
cmake --build build_pure --target VasioBenchStatsTests && ctest --test-dir build_pure -R VasioBench
```

## Limites

- Le canal doit être au format Float32LSB, celui de TimoxVasio.
- Le gain de la route doit rester à 0 dB et aucune autre source ne doit être mélangée sur l'entrée mesurée, sinon le motif est vu comme corrompu.
- Un changement de fréquence ou de buffer fait de l'extérieur pendant la mesure l'arrête (verdict `inconclusive`).
- Changer de format peut prendre plusieurs secondes avec certaines interfaces physiques et coupe l'audio des autres applications pendant ce temps.
- Les compteurs moteur proviennent de la dernière fenêtre de 5 s. Pour une mesure de moins de 6 s, ils peuvent être absents.
- L'outil n'a pas encore été exécuté sur une installation réelle : la compilation Windows et les tests portables ont été vérifiés, pas la mesure sur matériel.
