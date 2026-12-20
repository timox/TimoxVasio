# Continuité numérique et temps de fin de bloc

Ouvrir Controle.html hors ligne, suivre les étapes et comparer le passage chargé au témoin seul. Le détecteur analyse la sortie gauche par fenêtres de 64 trames. La corrélation normalisée doit dépasser 0,97. Les sauts sont mesurés modulo 16 381 trames. Une répétition peut produire deux changements de phase. Ne pas convertir le nombre d’anomalies en un nombre de blocs ASIO perdus. Les silences avant le premier et après le dernier verrouillage sont exclus. Un décrochage de capture, un rééchantillonnage ou un effet sur le témoin peuvent fausser le diagnostic. Un signal intact sur 3–4 ne garantit pas la continuité d'un autre chemin audio. Le loopback numérique ne contrôle pas les convertisseurs.

Vérification locale du détecteur avec `node tools/ssl-continuity/test.cjs`. Un signal intact, une extinction, un saut, une répétition et une insertion de 256 trames sont simulés.

## Mesure TimoxVasio

Dans le test de stabilité synchrone, exporter le JSON. Chaque nouvelle fenêtre de cinq secondes contient `intervals[].health.syncTail`. Le moteur mesure au compteur QPC, sans modification de la règle d’attente. Seules les mesures passent par une file préallouée pour huit secondes au démarrage (plafond de 524 288 éléments). Un débordement invalide la fenêtre et n’interrompt pas le son.

- Mix couvre la préparation des pointeurs de destination et le mixage du graphe après décision sur les clients.
- Output couvre la conversion vers les buffers du pilote, l’éventuel appel outputReady et le chronométrage associé.
- Tail mesure toute la fin du callback depuis la décision, y compris les travaux intermédiaires. Ne pas additionner les deux maxima pour reconstituer ce pic.
- minFullWaitSlackNs est le minimum par fenêtre de la période moins le temps jusqu’au plus tardif entre décision et échéance, moins la fin de bloc réelle. Une valeur négative indique un dépassement dans ce modèle.
- Pour une première simulation, conserver au moins un huitième de période au-delà de cette fin de bloc. Inspecter le minimum de toutes les fenêtres sans pertes de mesure. Ce modèle à coût inchangé ne garantit pas la stabilité avec une attente prolongée. Vérifier aussi les retards de démarrage et le signal de retour.

## Microbenchmark CPU reproductible

Depuis la racine du dépôt sous Linux, exécuter les commandes suivantes.

```sh
g++ -O3 -std=c++17 -Iinclude -Iasiosdk/common tests/asio_tail_benchmark.cpp src/routing_graph.cpp src/asio_sample_conversion.cpp -o /tmp/tailbench
/tmp/tailbench
```

100 000 blocs de 256 trames après 1 000 blocs de chauffe, sortie PCM Int32LSB, huit canaux, sans pilote, sur une machine virtuelle AMD EPYC 9V74. Temps en microsecondes, incluant la gigue de la VM.

| Sources | Médiane mixage | Médiane conversion | Médiane totale | p99 total | Maximum total |
|---|---:|---:|---:|---:|---:|
| 2 × 2 | 0,160 | 6,750 | 6,910 | 50,225 | 3 202,364 |
| 2 × 8 | 0,591 | 6,830 | 7,421 | 58,797 | 5 769,414 |

La charge est synthétique. Le maximum dépasse même une période dans le second cas. Ces durées ne permettent pas de fixer la marge Windows.
