# TimoxVasio · essai Link Audio Windows x64

Dépend de la PR Linux #170 (audio.h) et de #169 fusionnée. Intégration expérimentale basée sur main ; elle conserve la version application fournie par main. Le brouillon 1.18.9-alpha.1 est un ancien artefact et ne qualifie pas cette révision. Ne pas utiliser en concert. Sauvegarder la configuration et arrêter les hôtes ASIO avant installation. Utiliser le Setup du SHA voulu décrit dans [DELIVERY.md](DELIVERY.md), avec le module MIDI optionnel et Windows MIDI Services. Conserver PWAR et RTP disponibles. Les mesures Linux sur un seul hôte ne préjugent pas du comportement de Windows.

## Diffuser depuis la section Link Audio

La section **Link Audio** de TimoxVasio Control utilise les ports du compagnon
Windows. Elle ne nécessite pas de lancer TimoxLinkClient.exe. Le moteur fournit
les échantillons à sa cadence habituelle, même quand le transport Link est arrêté.
Le SDK Ableton utilise la grille de la session pour dater les blocs. La diffusion
ne corrige aucune grille, ne change pas la vitesse de lecture et ne commande
ni le BPM ni le transport.

1. Démarrer le moteur à 48 kHz et le module MIDI, puis ouvrir **Link Audio**.
   Si nécessaire, choisir **Enable standalone Link**. Le participant est partagé
   avec la section **Ableton Link** et ses fonctions de synchronisation.
2. Choisir **Open stereo ports at 48 kHz**. Si l’état affiche *Attaching*,
   utiliser **Refresh status** pour observer l’état et les compteurs.
3. Dans **Open Routing**, relier la source aux entrées 1 et 2 de TimoxMidiModule.
   Appliquer les changements puis revenir dans **Link Audio**. Vérifier les
   sources, les gains et les mutes. Au moins une voie doit être reliée et non muette.
4. Saisir un nom puis choisir **Publish to session**. Tous les abonnés de la
   session peuvent recevoir le signal. Utiliser un réseau local de confiance.
5. Sur le relais Linux, lancer `timox-link linux list`, puis
   `timox-link linux subscribe ID 2 80` en remplaçant ID par l’identifiant
   annoncé. Les 80 ms sont une marge d’essai. Sur un autre participant compatible
   Link Audio, sélectionner ce canal et vérifier le signal à destination.
6. **Unpublish** arrête uniquement l’envoi. Si une réception utilise les mêmes
   ports, la gérer dans **Ableton Link** avant de les fermer.

## Essai bidirectionnel depuis Ableton Link

1. Démarrer le moteur avec le pilote habituel, à 48 kHz, blocs de 1 à 4096 trames. Vérifier la route locale Traktor vers SSL. Démarrer le module MIDI puis activer Standalone Link sur la page Ableton Link. Le tempo, la phase et la lecture restent indépendants des commandes audio.
2. Choisir Open stereo ports. Attendre l’état Ready et relever le PID du processus TimoxMidiModule. Dans Routing, vérifier les liaisons existantes pour ce processus. Seules les voies 1 et 2 sont actives. Aucune commande Link ne publie de routage. Toute liaison et tout gain ou mute restent gérés dans les menus de Routing.
3. Depuis le menu de routage, relier Traktor Out 1/2 à TimoxMidiModule In 1/2. Vérifier le niveau et la source avant de nommer la publication Mix puis de choisir Publish to session. Tous les abonnés de la session peuvent recevoir cette entrée. Le nom du participant reste TimoxVasio. Sous Linux, sélectionner l’ID de Mix avec la procédure du README.
4. Sur Linux publier Retour en stéréo, puis relier uniquement la source souhaitée. Dans Available channels sous Windows, contrôler l’ID, sélectionner un décalage d’essai et choisir Subscribe. Dans Routing relier TimoxMidiModule Out 1/2 à la destination de mesure. Ne relier SSL Mon L/R qu’après contrôle du niveau et de l’absence de boucle. Les boutons Isolate ciblent la paire de processus existante, sans modifier la route. Utiliser le même parcours sur un second PC Windows.
5. Contrôler les compteurs d’émission, de réception, de remplissage et le signal à destination. Active indique une activité récente, y compris le silence volontaire. Un retrait ou un défaut impose de supprimer explicitement la branche. Retirer les câbles de test, utiliser Unsubscribe et Unpublish, puis Close ports. Fermer les ports avant toute migration du participant. Ne pas redémarrer le module pour rétablir un abonnement.

## API

GET /api/v1/link expose channelProviders par peerId, avec deux tableaux alignés channels et ids. Le compagnon en mode standalone expose audioRevision et audio (null si fermé). PUT sur le même chemin accepte une propriété audio par requête. Chaque action utilise la révision observée. Le serveur refuse une révision périmée (409). Les valeurs suivantes illustrent un parcours sans autre intervenant.

```json
{"audio":{"op":"open","frames":256,"revision":0}}
{"audio":{"op":"publish","name":"Mix","shareSession":true,"revision":1}}
{"audio":{"op":"subscribe","id":"0x0123456789abcdef","offsetMs":80,"revision":2}}
{"audio":{"op":"unsubscribe","revision":3}}
{"audio":{"op":"unpublish","revision":4}}
{"audio":{"op":"close","revision":5}}
```

Open lance une demande d’attachement asynchrone. Contrôler running et error. Une commande identique sur une branche saine conserve les objets et le routage. Une demande incompatible échoue. Le compteur missedFrames compte les blocs SDK expirés avant traitement. Un échange de branche ne saute pas de bloc de rendu ; les échanges SDK terminés publient leur activité via PublishClientExchange. Un bloc sans signal ne suffit pas à prouver une perte réseau.

## Architecture et limites

TimoxVasio 1f174898, scripts/build-unified-preview.ps1 et src/midi_module_main.cpp wmain hébergent MidiPatchbay dans le compagnon. src/midi_patchbay.cpp LinkRequest et src/link_control.cpp request réutilisent le participant standalone, distinct du pair délégué à Mixxx. Le processus moteur sans compagnon ne crée pas de nouveau client. Aucun nouveau transport IPC. examples/sdk-proof/client.cpp et src/audio_transport.cpp CreateClient, SetActiveChannels, ReadClientInput, WriteClientOutput et RetireAudioGeneration fournissent le cycle SDK v10 et les anneaux stéréo. Les attentes se font hors rendu. src/vasio_client_manager.cpp découvre le processus sur le pilote 1. src/audio_controller.cpp ApplyPreparedLive conserve le pilote à format inchangé et src/audio_routing_runtime.cpp Process alimente les anneaux et signale le client. Aucune réécriture du graphe ni reprise automatique. Voir REFERENCES.md pour les contrats SDK audio.

Le client Windows utilise la date de traitement de son bloc, sans compensation de la durée du transport ASIO. Format stéréo uniquement sur Windows. Mono accessible sur Linux. Ni fonctionnement matériel, ni latence, ni continuité locale pendant la création du client ne sont qualifiés. Suivre QUALIFICATION.md avant toute décision de déploiement.
