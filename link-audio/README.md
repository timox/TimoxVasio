# Timox Link Audio · laboratoire Linux

Les livrables Windows et Linux reconstruits pour chaque révision sont décrits dans [DELIVERY.md](DELIVERY.md). Ils transportent l'audio sans piloter la synchronisation musicale des applications.

Link 5.0b4 est bêta. Une instance rejoint la session à 120 BPM initialement, sans démarrer la lecture. Elle ne publie rien au démarrage. Toute publication expose son entrée aux abonnés de la session. Noms et identifiants ne garantissent aucune identité. Utiliser uniquement sur un LAN de confiance, avec accord des participants. La découverte utilise le multicast UDP local 20808. Le SDK négocie aussi ses échanges unicast, sans tunnel ni serveur. Ne pas ouvrir globalement le pare-feu.

## Installer et lancer

Après installation du paquet, `man timox-link` donne la référence structurée
(commandes, paramètres, exemples, routage, diagnostics, compteurs et codes de
sortie). `timox-link --help` affiche le résumé des commandes.

Debian 13 amd64, PipeWire 1.4.2 et WirePlumber 0.5.8 testés sur graphe virtuel. Ubuntu non testé. Le paquet cible Debian 13. Pour construire sur cette distribution depuis la racine du dépôt, utiliser un clone propre et ces commandes.

```sh
sudo apt install build-essential pkg-config libpipewire-0.3-dev git pipewire-bin wireplumber
git clone --branch Link-5.0b4 --recursive https://github.com/Ableton/link /tmp/link
cd link-audio
./package.sh
sudo apt install ./timox-link_*.deb
timox-link --help
timox-link
```

Le prompt `timox-link>` attend les commandes dans **ce même terminal**, en texte lisible :

```text
status
start linux "Linux"
status
list
subscribe ID 2 160
unsubscribe
quit
```

Remplacer `ID` par l'identifiant réellement annoncé dans `list`. Pour envoyer,
utiliser `publish "Mix Linux" 2 --share-session`, puis relier la source dans le
graphe PipeWire. `unpublish` retire cette émission. `help` explique le parcours.
Link découvre les pairs automatiquement sur le réseau local : il n'existe pas
ici d'annuaire de sessions nommées à sélectionner. `status` compte les pairs ;
`list` montre les canaux audio annoncés, pas tous les participants de tempo.
Quitter arrête notre participation, sans fermer celle des autres.

Les commandes directes `timox-link INSTANCE COMMANDE` restent disponibles.
Les scripts et services demandent explicitement `--json` avant `INSTANCE` ;
ce mode conserve le protocole technique et ne lit pas la console.

Pour une session SSH, se connecter via PAM comme l’utilisateur qui possède PipeWire. Vérifier `echo "$XDG_RUNTIME_DIR"`, le répertoire privé /run/user/UID et `wpctl status`. Ne pas exécuter le relais avec sudo. En mode service, à la place du premier plan, utiliser les commandes suivantes. Le gestionnaire utilisateur doit rester actif après déconnexion si le service doit continuer (linger à convenir avec l’administrateur).

```sh
systemctl --user daemon-reload
systemctl --user start pipewire wireplumber
systemctl --user enable --now timox-link.service
journalctl --user -fu timox-link.service
```

## Deux machines sur le même LAN

Sur A lancer `timox-link studio start Studio`. Sur B lancer `timox-link linux start Linux`. Ouvrir un autre terminal sur chaque hôte. Sur A exécuter `timox-link studio publish Mix 2 --share-session`. Sur B exécuter les commandes suivantes, en remplaçant les ID et les ports par les valeurs observées. Les exemples utilisent des applications de test genb et recb sans cible automatique.

```sh
timox-link linux name Linux
timox-link linux list
timox-link linux subscribe "$MIX_ID" 2 80
timox-link linux publish Retour 2 --share-session
wpctl status
pw-link -o
pw-link -i
pw-link timox-linux-receive:output_FL recb:input_FL
pw-link timox-linux-receive:output_FR recb:input_FR
pw-link genb:output_FL timox-linux-send:input_FL
pw-link genb:output_FR timox-linux-send:input_FR
timox-link linux status
```

Sur A, relever dans la liste l’ID de Retour puis exécuter les commandes suivantes.

```sh
timox-link studio list
timox-link studio subscribe "$RETOUR_ID" 2 80
pw-link gena:output_FL timox-studio-send:input_FL
pw-link gena:output_FR timox-studio-send:input_FR
pw-link timox-studio-receive:output_FL reca:input_FL
pw-link timox-studio-receive:output_FR reca:input_FR
timox-link studio status
```

Un gestionnaire de graphe peut effectuer les mêmes liaisons. En mono choisir 1 des deux côtés et le port MONO. Aucun branchement implicite aux enceintes. Pour retirer une liaison seule, reprendre sa commande avec `pw-link -d`. Pour tout retirer, exécuter sur chaque machine avec son identifiant local.

```sh
timox-link linux unsubscribe
timox-link linux unpublish
timox-link linux stop
# Pour le service
systemctl --user disable --now timox-link.service
sudo apt remove timox-link
systemctl --user daemon-reload
```

## Contrôle local

Une commande par datagramme Unix dans le répertoire privé XDG_RUNTIME_DIR/timox-link-INSTANCE. INSTANCE accepte 1 à 24 lettres ASCII, chiffres ou tirets. Le client transmet le tableau JSON des arguments après INSTANCE. Le serveur renvoie un objet JSON. Code 0 pour succès local, 2 pour refus de commande par le serveur (failure), 1 pour erreur locale, démarrage impossible ou réponse indisponible après 3 s. Une absence de réponse laisse le résultat inconnu. Après arrêt brutal vérifier que le processus est terminé avant de supprimer son socket résiduel. Aucune commande rejouée.

Une publication et un abonnement par instance, indépendants. Format F32 entrelacé local, PCM16 Link, 48 kHz, 1 ou 2 voies, 4096 trames maximum. Le SDK annonce les noms et ID, le format se vérifie au premier bloc. L’argument de décalage est obligatoire (1 à 500 ms). 80 ms est une valeur expérimentale. Le quantum Link de quatre temps reste distinct du bloc audio. Le rendu convertit le début du bloc Link en heure locale dès sa prise en charge. La durée dépend uniquement du nombre de trames à 48 kHz. Les chevauchements sont coupés et les trous restent à zéro. Chaque récepteur adapte le débit du flux reçu à sa sortie locale. La correction est limitée à ±2 000 ppm et indépendante du BPM. Le régulateur utilise l’écart entre l’heure de la prochaine trame à lire et celle attendue à la sortie. Le délai du filtre de 1 ms est anticipé dans le décalage demandé. Les paquets perdus et les cycles manqués peuvent toujours créer des coupures. La dérive entre deux cartes physiques reste à qualifier. Une file de 128 blocs peut déborder, notamment avec de petits blocs, une longue marge ou une sortie non reliée.

Le champ `timestamp` indique la référence. En entrée, `pw_buffer.time` date le cycle du tampon, corrigé du délai du graphe et des trames internes. Pour une source qui fournit un PTS monotone en nanosecondes dans le domaine de l’horloge PipeWire, utiliser `timox-link linux publish Retour 2 --share-session --pts`. Ce mode exige `SPA_META_Header.pts` sur chaque bloc. Un mixage peut perdre cette métadonnée. En sortie, `pw_time.presentation` inclut les délais et la file de lecture annoncés par PipeWire. Ces heures ne mesurent pas la latence analogique de bout en bout.

Observer deux instantanés status pendant le signal. peers compte aussi les participants de tempo seuls. providers regroupe les annonces par peerId. frames augmente sur commit ou rendu effectif. active signifie qu’un tel bloc date de moins de 500 ms. signalBlockFrames compte les trames des blocs contenant au moins une valeur non nulle. Un commit ne prouve aucune écoute. receivedFrames compte les trames reçues avant mise en file. silencedFrames compte le remplissage local, lateFrames les fins de blocs périmés, foreignBlocks les blocs hors session, missingSequences les lacunes de séquence et rejectedBlocks les refus (y compris absence de tampon SDK sans abonné). `correctionPpm` donne la correction du rapport sortie/entrée. `filterDelayUs` indique le délai du filtre en microsecondes. measuredLatencyMs reste nul tant que non mesuré. Une erreur persistante exige de retirer puis recréer explicitement la branche. Après perte du serveur PipeWire arrêter puis relancer le relais. Les annonces peuvent réapparaître sans reprise du rendu.

## Version du paquet

`VERSION` porte le numéro X.Y.Z du client. Le plan de livraison le fixe avant la compilation ; le paquet, son nom et SOURCE.txt utilisent cette même version. Le SHA source reste distinct du numéro de version. Les anciennes archives historiques conservent leur propre version.

## Distribution

GPLv3 pour ce dépôt avec Link GPLv2 ou ultérieure, Asio sous Boost Software License et nlohmann/json MIT. Fournir les sources correspondantes, licences et scripts avec le binaire redistribué. Le Makefile vérifie le commit de cmake/MidiLink.cmake et le sous-module Asio. Publication propriétaire à négocier avec Ableton. Ne pas confondre ce laboratoire avec un produit certifié.
