# Client Link Audio Windows pour TimoxVasio

Qualification du 29 décembre 2026 : le test d'auto-abonnement du run CI
52619333215 a échoué avant réception PCM ou sur sa vérification (ancien message
commun aux deux cas). Le même test passe localement avec le SDK épinglé.
Le diagnostic distingue désormais l'échéance de réception de l'exactitude PCM
et affiche, à l'échéance, les trames émises et les blocs refusés existants.
Aucune attente supplémentaire ni nouvelle tentative. La cause de l'échec CI
reste à identifier ; une réussite locale ne qualifie pas le runner Windows.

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

La vue Link Audio affiche les compteurs cumulés depuis chaque publication ou
souscription : blocs rejetés, trames silencées ou tardives, séquences manquantes
et blocs d'une autre session. Ces catégories se recouvrent ; leur somme n'est
pas un taux de perte réseau. L'écrêtage du signal est une mesure distincte.

Le délai de compensation de réception est réglable de 1 à 500 ms. Son application
réabonne explicitement le canal courant, interrompt brièvement sa réception et
recommence les compteurs du récepteur. Si la réouverture échoue, l'erreur est
affichée et le récepteur reste désabonné. Davantage de marge augmente le retard
d'écoute ; elle ne garantit ni absence de pertes ni alignement avec un autre
récepteur réglé différemment. Il ne s'agit pas de la compensation du placement
des enregistrements proposée par Live.

L'objet `session` des événements expose l'activation Link et audio, le tempo,
le transport local, l'activation de sa synchronisation start/stop, ainsi que
`beat`, `phase`, `quantum` et `observedAtUs`. Cette dernière valeur est l'instant
monotone local de l'observation, pas UTC. Le quantum de quatre temps utilisé par
ce client n'impose pas une signature rythmique. React affiche les observations
sans recréer une horloge. Les participants comptés incluent les clients locaux.

La lecture reste indépendante : la timeline date les blocs, sans commander la
vitesse ou le transport du Fileplayer. Un lancement au beat près nécessite un
lecteur capable d'associer un beat du morceau à l'instant Link et de programmer
sa lecture. Cette vue n'active pas cette fonctionnalité sur un lecteur externe.

## Comprendre la session Link

Link découvre automatiquement les participants sur le réseau local. Il n'y a
pas ici de catalogue de sessions nommées à sélectionner. `start` rejoint les
pairs découverts ; `status` affiche leur nombre et notre état de session.
`list` affiche les canaux audio annoncés et leur ID, pas les noms de tous les
participants de tempo. Aucun abonnement ni démarrage de morceau n'est implicite.
`unsubscribe` coupe la réception ; `unpublish` retire notre émission ; `quit`
ou `stop` quitte Link et ferme le client sans arrêter les autres participants.
Leur tempo/phase sont observés, mais ces commandes ne pilotent pas leur lecteur.

## Utilisation

Ouvrir `TimoxLinkClient.exe` sans argument : le prompt `timox-link>` attend les commandes. Dans cette même console, indiquer la taille de bloc réelle du moteur :

```bat
start 256 "Windows"
```

L'état lisible indique si le moteur fonctionne. `status` demande un nouvel instantané ; `help` explique le parcours. Le démarrage direct `TimoxLinkClient.exe --frames 256 --name Windows` reste disponible. Le processus apparaît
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

La publication de ce même client apparaît aussi dans la liste des sources de
réception de l'interface et dans `list`. Pour un test local, publier son entrée,
sélectionner son canal dans **Source**, puis cliquer sur **Subscribe**. Relier
Out 1/2 à la destination voulue dans Routing. Aucun câble n'est créé implicitement.
La publication utilise un participant SDK dédié, dans le même processus : le
compteur de pairs inclut donc ce participant supplémentaire tant qu'elle existe.
L'abonnement utilise le même transport Link Audio et le même rendu que pour un
émetteur distant, avec l'horodatage de l'émetteur et la marge choisie. Ne pas relier
le retour à sa propre entrée : cela formerait une boucle audio.

Une émission et une réception peuvent fonctionner simultanément. Aucun câble
n'est créé automatiquement et le tempo/transport des applications n'est pas piloté.

```text
unsubscribe
unpublish
stop
```

`quit`, `stop`, Ctrl+C ou Ctrl+Z libère le client. En utilisation manuelle, un terminal interactif est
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

## Lecture de la vue Link Audio

Les crêtes L/R proviennent des événements audio.meter du moteur pour le processus et les ports affichés. Pending indique une mesure absente. La publication ne renvoie jamais son entrée sur sa propre sortie. Un bloc accepté par Link ne garantit pas une écoute. Un rejet ne prouve pas l’absence d’abonné.

Pour écouter Firefox dans Live, relier Firefox L/R à TimoxLinkClient In 1/2, publier un canal et sélectionner ce canal dans Audio From de la piste Live. Activer Monitor In et envoyer la sortie de Live vers le matériel. Éviter de réinjecter un retour dans sa propre source.

Le client géré signale les observations toutes les 24 000 trames échangées. Le thread de contrôle lit AudioTimebase::Current et les compteurs Link. La fréquence reste nominale avant la première mesure. La dérive locale et la correction de réception sont distinctes. Le décalage d’écoute en ms est demandé à l’abonnement et ne mesure pas la latence de bout en bout. Le transport conserve les horodatages Link sans analyser la grille rythmique ni modifier le tempo de la source.

Switch channel prépare la nouvelle source par identifiant avant remplacement du contexte de rendu. La révision et l’identifiant précédent doivent correspondre. La publication reste en place.

Le manuel de référence `man/man1/timox-link.1` accompagne aussi le ZIP Windows.
Les paramètres audio Windows sont décrits ici et par `--help` ; la page man
précise séparément le routage PipeWire de Linux. Le mode Electron `--managed`
conserve ses messages JSON sur stdin/stdout ; la console humaine n'en affiche pas.
