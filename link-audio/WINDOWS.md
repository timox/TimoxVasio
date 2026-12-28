# Link Audio dans TimoxVasio pour Windows x64

Le Setup installe automatiquement TimoxLinkClient.exe. L’interface démarre
ce processus à l’ouverture des ports. Le module MIDI et Windows MIDI Services
sont facultatifs. Le ZIP séparé sert à l’utilisation en terminal uniquement.

## Envoyer vers Linux ou un autre participant

1. Démarrer le moteur à 48 kHz, avec un bloc de 1 à 4096 trames.
2. Dans **Link Audio**, sélectionner **Open stereo ports at 48 kHz**.
   Attendre **Ready**. Le participant s’appelle **TimoxVasio Audio**.
3. Dans **Open Routing**, relier la source à **TimoxLinkClient In 1/2**.
   Appliquer les changements. Les anciens câbles vers TimoxMidiModule ne sont
   pas transférés. Vérifier les sources, les gains et les mutes dans **Link Audio**.
4. Saisir un nom puis choisir **Publish to session**. Tous les abonnés de la
   session peuvent recevoir le signal. Utiliser un réseau local de confiance
   autorisant le multicast.
5. Avec le [relais Linux](README.md) démarré, lancer `timox-link linux list`,
   puis `timox-link linux subscribe ID 2 80` avec l’identifiant observé.
   Les 80 ms sont une marge d’essai. Relier les sorties du relais dans PipeWire.
   Sur un autre participant Link Audio, sélectionner le canal par son identifiant.
6. **Refresh status** actualise les compteurs. Vérifier la réception à destination.
   **Unpublish** arrête uniquement l’envoi.

## Recevoir sous Windows

Choisir une publication dans **Available channels** par son identifiant et
indiquer le décalage souhaité en millisecondes. Cliquer sur **Subscribe**,
puis relier **TimoxLinkClient Out 1/2** à la destination dans Routing.
Vérifier le niveau et éviter les boucles. **Unsubscribe** arrête la réception.

**Close ports and stop both flows** ferme le client. Quitter TimoxVasio Control
ferme aussi le client. Changer de page laisse les flux actifs. Après un changement
de format ou une erreur du moteur, fermer les ports avant toute nouvelle ouverture.

## Séparation des fonctions

Le client utilise Ableton Link Audio 5 bêta et le SDK TimoxVasio.
Le moteur fournit les trames à sa cadence, même lorsque le transport Link
est arrêté. Le client utilise la position des échantillons et l’heure QPC
fournies par `AudioTimebase` à chaque bloc. Sélectionner la carte ASIO ou
WASAPI comme horloge du moteur pour travailler à sa cadence. En mode logiciel,
la référence reste celle du moteur logiciel. Le récepteur ajuste le débit du flux entrant à cette
référence pour corriger la dérive des oscillateurs. Le BPM ne pilote pas la lecture.

Les commandes et événements locaux passent par les flux standards privés du
client lancé avec `--managed`. Le son reste dans les anneaux du SDK et dans
Link Audio. L’API `/api/v1/link` concerne uniquement la synchronisation.
Les anciennes commandes `audio` de la version alpha sont retirées.
