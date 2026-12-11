# Audit du contrat et preuve automatisée du SDK

État vérifié le 11 décembre 2026. La preuve retenue est constituée de deux clients
console, sans VST. Les instructions et commandes CI se trouvent dans
[`examples/sdk-proof/README.md`](../examples/sdk-proof/README.md).

## Modèle exercé

Le contrôle HTTP/WebSocket configure et observe le graphe ; il ne transporte pas
les médias. Les clients audio échangent par la mémoire partagée v10. Leur identité
est le PID et sa date de création, avec un transport par processus. Leurs sorties
sont des sources du graphe, leurs entrées des destinations. Les connexions utilisent
un gain en dB ; les gains du rapport interne du client sont linéaires. Le client
vérificateur publie bien son chemin interne entrée → sortie.

Le MIDI utilise les ports Windows MIDI Services. L'API MIDI configure le patchbay,
les filtres et les horloges ; les messages passent par les connexions aux endpoints
OS. Les IDs sont obtenus de l'inventaire. La preuve utilise le backend canonique
exporté par le target facultatif `TimoxVasio::MidiClient`.

Le banc utilise les vraies classes API, contrôleur, graphe et horloge logicielle.
Seule la découverte est injectée via le fixture de tests existant : transport 299,
PID explicites, aucune découverte globale, port HTTP dynamique annoncé par le
processus enfant attendu. Les clients ne lient aucune classe interne du moteur.
Les fichiers et ports MIDI transitoires sont propres à chaque campagne.

## Écarts corrigés

1. **Inventaire virtuel incomplet.** Le schéma prévoyait `processId`, mais les ports
   virtuels ne le publiaient pas. Le client devait interpréter l'ID ou rapprocher
   des informations incomplètes. Le serveur publie maintenant `processId` avec
   `processStart`. La preuve trouve les ports par ces données et réutilise leurs IDs.
2. **Schéma moins strict que le serveur.** Les listes `sources` et `outputs` vides
   étaient acceptées par JSON Schema et refusées par `client.routing.publish`.
   `minItems: 1` aligne maintenant les contrats racine et GUI sur le serveur.
3. **Documentation SDK obsolète.** La découverte n'exige plus de DLL ASIO chargée :
   elle ouvre les mappings versionnés. La documentation précise aussi le retrait
   explicite d'une génération et la publication de `Detached` avant destruction.

Le prototype VST et son IPC ont été retirés. Aucun chemin fonctionnel du moteur
n'a été supprimé au seul motif qu'il n'est pas utilisé par cette preuve.

## Résultats exécutés

Rapport audio : `build_sdk_console/runs/1796984986920-8bb84ded/report.json`.
Rapport audio + MIDI obligatoire :
`build_sdk_console/runs/1796985028220-a2aec97d/report.json`.
Les rapports contiennent les chemins, dates et SHA-256 des exécutables, la version
et révision du moteur, les codes de sortie et les mesures des deux clients.

| Format | Trames stéréo émises, vérifiées et retournées | Erreurs / pertes / silence intérieur | Aller-retour logiciel |
|---|---:|---|---:|
| 48 kHz, blocs de 256 | 144 000 | 0 / 0 / 0 | 512 trames, 10,67 ms |
| 44,1 kHz, blocs de 512 | 132 300 | 0 / 0 / 0 | 1 024 trames, 23,22 ms |

Les buffers accumulés pendant la préparation sont vidés avant l'émission et
comptés séparément. Le silence initial et final de vidange est distingué du
silence inséré entre deux trames du signal. Un déficit de sortie au premier
échange est enregistré par client ; aucune trame de la sonde n'est perdue.
Ces délais concernent le trajet entre les clients et le graphe logiciel.

Dans les deux formats, chaque côté MIDI envoie et reçoit les 98 messages attendus,
sans erreur : start, notes/CC/note-off sur 16 canaux, 48 ticks puis stop. Le
vérificateur reçoit environ 119,996 et 119,998 BPM ; les intervalles des ticks
reçus sont compris entre 20,787 et 20,888 ms. Le retour inclut la cadence du worker
d'écho : son intervalle maximal observé est 22,094 ms. Ce sont des mesures de
la campagne, pas une garantie temporelle universelle.

Les deux cycles vérifient également la suppression des publications et connexions
après la fin des processus. Les commandes en doublon et vers un canal non ouvert
sont refusées avec `DUPLICATE_CONNECTION` et `ENDPOINT_UNAVAILABLE`, sans changement
de la configuration ni de sa révision. Une commande inconnue est refusée.

Les deux tests C++ du consommateur passent avec et sans backend MIDI ; les 15
tests Node de contrat et orchestration passent. Neuf suites reconstruites passent :
`AsioSampleConversionTests`, `AsioSampleConversionBlockTests`, `RoutingGraphTests`,
`WasapiBridgeTests`, `WasapiRoutingRuntimeTests`, `DriftResamplerTests`,
`MidiRoutingGraphTests`, `MidiPatchbayTests`, `AudioTimebaseTests`.
Elles couvrent notamment les conversions bit à bit, le mixage, les générations,
le pont WASAPI simulé, la correction de remplissage/PI, le SRC et le routage MIDI.

Le workflow Windows est configuré pour construire les clients externes, exécuter
la campagne logicielle et conserver les rapports en artefacts. Son YAML a été
vérifié localement. Un lancement GitHub a ensuite révélé que le fixture devait
fournir un catalogue explicite pour ne pas dépendre d'un pilote TimoxVasio
enregistré sur l'agent. Le correctif conserve l'horloge logicielle réelle.
La validation du commit candidat doit être refaite selon la
[fiche de prérelease](PRE_RELEASE_SDK.md).

La campagne Windows publiée a réussi sur le correctif `1115837` :
[exécution GitHub Actions](https://github.com/timox/TimoxVasio/actions/runs/48769022476).
Elle construit le SDK et les clients depuis un checkout propre, puis exécute les
deux cycles audio sans pilote TimoxVasio installé. Le MIDI réel reste couvert par
la campagne locale décrite ci-dessus et doit être rejoué sur le candidat final.

## Limites de conclusion

- La découverte globale et la télémétrie ASIO du transport 1 ne sont pas prouvées
  par le fixture isolé. Le cycle de génération du transport est testé séparément.
- Les essais physiques ASIO, les captures/rendus WASAPI et les changements de
  périphérique nécessitent une session matérielle dédiée. Les tests de leurs
  algorithmes ne constituent pas une validation des pilotes installés.
- L'intégrité audio et la planification/transmission MIDI sont vérifiées
  séparément. La synchronisation audio/MIDI à l'échantillon près et l'horloge
  MIDI générée par le moteur ne sont pas certifiées par cette campagne réelle ;
  l'horloge du moteur a ses tests déterministes dans les suites existantes.
- Le scénario réel teste le changement de format entre deux sessions. Le
  remplacement de génération est éprouvé par le test ciblé du transport.
