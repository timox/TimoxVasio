# Décrochages en capture WASAPI

Que devient le retard quand les paquets d’une entrée cessent d’arriver puis reviennent ensemble ? Le banc compare la file de capture à celle d’un trajet témoin sans incident. Il fonctionne hors ligne avec une horloge simulée et ne produit aucun son.

## Reproduire les mesures

À la racine du dépôt, avec CMake et un compilateur C++17, sans SDK ASIO ni carte son :

```sh
cmake -S . -B build-dropouts -DVASIO_BUILD_PURE_TESTS=ON -DCMAKE_BUILD_TYPE=Release
cmake --build build-dropouts --config Release --target WasapiDropoutTests
ctest --test-dir build-dropouts -C Release -R "^WasapiDropoutTests$" -V
```

Avec CMake antérieur à 3.20, lancer la dernière commande depuis le dossier de compilation sans l’option `--test-dir`. Pour obtenir uniquement le CSV, exécuter `build-dropouts/WasapiDropoutTests` ou `build-dropouts/Release/WasapiDropoutTests.exe` avec Visual Studio. Le workflow Windows du moteur affiche le même tableau.

## Protocole

[Le test](../tests/wasapi_dropout_tests.cpp) utilise la file réelle `WasapiBridgeIo`, le rééchantillonneur `DriftResampler` et le régulateur `FillLevelController`. Il reproduit la lecture par blocs et la mesure du remplissage moyen entre le début et la fin d’une livraison groupée. Les gains sont ceux de [WasapiBridgeConfig](../include/wasapi_bridge.h) et doivent rester synchronisés avec ses valeurs par défaut.

- Capture mono à 48 kHz, sans dérive imposée. Paquets de 480 trames toutes les 10 ms, blocs de 512 trames, première lecture à 5 ms. La livraison précède la lecture en cas de simultanéité.
- File dimensionnée par `WasapiBridgeCapacityFrames` avec un tampon natif de 480 trames. La file commence à moitié pleine (2 048 trames sur 4 096). Le démarrage du périphérique est exclu.
- Après au moins 10 secondes normales, le graphe continue de lire pendant une interruption. La durée désigne l’intervalle entre deux livraisons. Sur 80 ms, sept paquets sont retenus puis livrés avec le huitième, ou définitivement perdus dans le scénario `lost`. La rafale est synthétique et ne suppose pas que le périphérique puisse conserver huit paquets.
- Chaque essai continue pendant 240 secondes simulées après la reprise. Le témoin reçoit toujours un paquet toutes les 10 ms.

## Lire les résultats

`short_blocks` compte les lectures incomplètes. `silent_before_frames` et `silent_after_frames` comptent les trames remplacées par du silence avant et après la reprise. `rejected_frames` compte les rejets à l’écriture dans la file. Les paquets perdus en amont ne sont pas des rejets de la file.

Les colonnes `delta_*` donnent le remplissage après livraison moins celui du témoin au même instant, en trames. Diviser par 48 pour obtenir des millisecondes. Une valeur négative indique une réserve réduite. `settled_ms` mesure le temps depuis la reprise jusqu’au premier échantillon à partir duquel l’écart reste dans ±1 ms jusqu’à la fin, par pas de 10 ms. −1 indique une observation trop courte.

Exemple local sous Linux, compilation optimisée, moteur de référence `64aeaeb` :

| Scénario | Silence avant / après (trames) | Écart à la reprise | Après 10 s | Après 20 s | Stabilisation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Rafale après 20 ms | 0 / 0 | 0 ms | +0,02 ms | 0 ms | 0 s |
| Rafale après 80 ms | 1 591 / 0 | +33,15 ms | +12,81 ms | −6,00 ms | 119,02 s |
| Perte de sept paquets | 1 591 / 254 | −36,90 ms | −16,52 ms | +2,35 ms | 121,18 s |

Le seuil de non-régression de 150 s laisse une marge autour des deux reprises longues. La stabilisation décrit le remplissage du tampon et ne signifie pas deux minutes de silence. Ces résultats ne mesurent ni la latence de bout en bout ni la durée d’une coupure sur une carte réelle. Le banc exclut le pilote, les notifications Windows, le chemin de lecture WASAPI et les aléas de l’ordonnanceur.
