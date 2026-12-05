# vasio-bench

Exécutable autonome qui mesure en une seule commande la latence et les performances du pilote virtuel **TimoxVasio**. Il se comporte comme une application ASIO ordinaire : il ouvre le pilote, demande au moteur une route temporaire de sa propre sortie vers sa propre entrée, envoie une suite d'échantillons numérotés et la relit.

`vasio-probe` reste l'outil de qualification détaillé (modes 1 à 6, scripts de matrice). `vasio-bench` donne en une commande les indicateurs utiles pour juger le pilote ou comparer deux réglages.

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

Prérequis : moteur Timox démarré (Timox VASIO Control ouvert), horloge configurée (pilote physique ou horloge logicielle) et pilote 1.2.7 enregistré.

```powershell
vasio-bench.exe                          # 20 s sur le canal 1, rapport JSON horodaté
vasio-bench.exe --seconds 120 --channel 8
vasio-bench.exe --load 75                # simule une application chargée à 75 %
vasio-bench.exe --output mesure-128.json
vasio-bench.exe --list                   # pilotes ASIO enregistrés
vasio-bench.exe --help
```

Déroulement :

1. Lecture de `GET /api/v1/state` et `GET /api/v1/application-profiles`. L'outil refuse de démarrer si une autre instance est connectée ou si le canal choisi est déjà routé.
2. Écriture d'un instantané `<rapport>.restore.json`, puis ajout d'un profil d'application pour `vasio-bench.exe` si nécessaire et d'une route à gain unité `sortie N → entrée N`. Les autres routes, la source d'horloge et les ponts WASAPI ne sont pas modifiés. Les mesures de performance du moteur sont activées si elles ne l'étaient pas.
3. Ouverture du pilote, préchauffage (2 s par défaut, exclu des statistiques), puis mesure. Ctrl+C arrête proprement la mesure.
4. Arrêt du pilote, restauration de la configuration, des profils et de l'état des mesures moteur, puis suppression de l'instantané. En cas d'échec de restauration, l'instantané est conservé et son chemin est affiché.
5. Résumé en console et rapport JSON complet (distributions, histogramme de latence, compteurs moteur, constats).

Appliquer une configuration peut interrompre brièvement l'audio des autres applications : lancez la mesure dans une fenêtre de test. Les autres clients ASIO peuvent rester ouverts, tant qu'ils n'utilisent pas le canal choisi de `vasio-bench.exe`.

`--no-route` ne modifie rien dans le moteur : créez vous-même la route `virtual:TimoxVasio:app:vasio-bench.exe:output:N → …:input:N`. Sans route, seules la cadence et la durée de callback sont mesurées et le verdict est « inconclusive ». `--offline` n'interroge pas l'API du tout.

Si l'exécutable est renommé, le nom du processus utilisé pour les profils et les routes suit le nouveau nom.

## Verdict et codes de sortie

| Verdict | Conditions | Code |
|---|---|---|
| `pass` | Signal reçu, aucune erreur d'intégrité, latence stable, aucun callback manquant | 0 |
| `warn` | Comme `pass`, avec erreur de compensation, callbacks bloqués, jitter p99 > 25 % de la période, blocs rejetés ou santé du buffer moteur en avertissement | 0 |
| `fail` | Signal non reçu malgré la route, échantillons perdus, dupliqués ou corrompus, latence instable, callbacks manquants, fermeture du pilote en échec | 1 |
| `inconclusive` | Mesure interrompue, changement de format pendant la mesure, moins de 3 callbacks, mémoire de mesure saturée ou signal absent avec `--no-route` | 6 |

Autres codes : 2 usage, 3 horloge QPC, 4 hôte ASIO ou COM (pilote non enregistré, format refusé), 5 écriture du rapport, 7 moteur injoignable ou configuration refusée.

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

La cible n'existe qu'en 64 bits, comme `vasio-probe`. Le cœur de mesure (`bench_stats.h`) et la planification de route (`engine_plan.h`) ne dépendent ni de Windows ni du SDK ASIO. Leurs tests se compilent aussi sous Linux :

```bash
cmake -S . -B build_pure -DVASIO_BUILD_PURE_TESTS=ON
cmake --build build_pure --target VasioBenchStatsTests && ctest --test-dir build_pure -R VasioBench
```

## Limites

- Le canal doit être au format Float32LSB, celui de TimoxVasio.
- Le gain de la route doit rester à 0 dB et aucune autre source ne doit être mélangée sur l'entrée mesurée, sinon le motif est vu comme corrompu.
- Un changement de fréquence ou de buffer pendant la mesure l'arrête (verdict `inconclusive`). Relancez avec le nouveau format.
- Les compteurs moteur proviennent de la dernière fenêtre de 5 s. Pour une mesure de moins de 6 s, ils peuvent être absents.
- L'outil n'a pas encore été exécuté sur une installation réelle : la compilation Windows et les tests portables ont été vérifiés, pas la mesure sur matériel.
