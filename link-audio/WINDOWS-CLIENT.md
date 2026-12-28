# Client Link Audio Windows pour TimoxVasio

`TimoxLinkClient.exe` est un client séparé du moteur. Le Setup le lance aussi
depuis la vue Link Audio, sans dépendre du module MIDI ni de Windows
MIDI Services. Il nécessite le moteur TimoxVasio démarré à **48 kHz** (pilote 1).
Le ZIP x64 contient les licences, la version et le reçu `SOURCE.txt` ; aucune
installation de pilote n'est effectuée. Extraire le ZIP dans un dossier.

Utiliser le moteur fourni avec cette version. Le client demande des blocs
horodatés au moteur. Les anciens moteurs ne prennent pas en charge cette extension.
La commande `status` expose `clockRateHz`, `clockDriftPpm` et `clockSpanSeconds`.
Tant que la durée de mesure est nulle, la fréquence affichée est nominale.
La réception tient compte du prochain cycle et des trames de sortie en attente.
Le décalage d’écoute reste fixe en millisecondes et inclut le délai du filtre de 1 ms.
Le débit reçu est ajusté à l’horloge du moteur avec une limite de ±2 000 ppm.
La commande `status` expose cette correction dans `subscribe.correctionPpm`.

## Utilisation

Dans un terminal Windows, indiquer la taille de bloc actuelle du moteur :

```bat
TimoxLinkClient.exe --frames 256 --name Windows
```

Attendre l'événement JSON avec `audio.running: true`. Le processus apparaît
dans **Routing**, avec les canaux 1/2 dans chaque direction. Dans le même
terminal, les commandes suivantes contrôlent le client :

```text
list
publish "Mix Windows" --share-session
status
```

Relier la source souhaitée aux **entrées** de `TimoxLinkClient` dans Routing.
Sur Linux, `timox-link linux list` donne l'identifiant de `Mix Windows` ;
`timox-link linux subscribe ID 2 80` reçoit ce flux dans PipeWire.

Pour recevoir sous Windows un canal publié par Linux ou un autre participant :

```text
list
subscribe ID 80
status
```

Remplacer `ID` par l'identifiant réellement annoncé. Relier les **sorties** de
`TimoxLinkClient` à la destination dans Routing. `80` est une marge d'essai en
millisecondes, pas une latence mesurée ; la plage admise est 1 à 500 ms.
Une émission et une réception peuvent fonctionner simultanément. Aucun câble
n'est créé automatiquement et le tempo/transport des applications n'est pas piloté.

```text
unsubscribe
unpublish
stop
```

`stop`, Ctrl+C ou Ctrl+Z libère le client. En utilisation manuelle, un terminal interactif est
requis ; les entrées/sorties redirigées sont refusées. `status` est un instantané
explicitement demandé ; après un défaut SDK, un événement affiche l'erreur
`audio.error`, puis le client s'arrête. Les changements de pairs et de canaux
produisent également des événements. Arrêter et relancer explicitement le client
après un changement de format ou un arrêt du moteur. Ne pas modifier le moteur
pour contourner un refus de format : fournir sa taille de bloc réelle.

Le protocole expérimental Link Audio 5 bêta est distinct de PWAR. Même LAN avec
multicast local, 48 kHz stéréo, PCM16 réseau. Une publication expose son audio
aux abonnés de la session ; utiliser un LAN de confiance. Voir `DELIVERY.md`
pour les compteurs de pertes et les limites communes.

## Construction et qualification

Depuis un clone au SHA de `SOURCE.txt` ou les sources correspondantes extraites :

```bat
cmake -S link-audio -B build/link-windows -A x64
cmake --build build/link-windows --config Release
ctest --test-dir build/link-windows -C Release --output-on-failure
cpack --config build/link-windows/CPackConfig.cmake -C Release -B build/link-clients
```

Avec l'archive de sources contenant déjà le SDK, ajouter à la configuration
`-DFETCHCONTENT_SOURCE_DIR_LINK_SDK=CHEMIN_ABSOLU/link-sdk`.
MSVC utilise le runtime statique ; aucun runtime Visual C++ séparé n'est requis.

Plan retenu : réutiliser `LinkPorts`/`AudioClientMapping` et le transport commun,
ajouter uniquement le contrôle console borné, la cible CMake, son ZIP et les
branchements au CI/plan de livraison. L'autre voie étudiée était d'adapter le
client ASIO PWAR ; elle dupliquerait ici le cycle déjà disponible dans le SDK.
La CI couvre le vrai attachement SDK avec moteur simulé, le contrôle des branches,
le refus d'invalidation, les arguments et le ZIP extrait. Elle ne mesure pas
une liaison audio matérielle Windows/Linux, sa latence ou sa dérive.
