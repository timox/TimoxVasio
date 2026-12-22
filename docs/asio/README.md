# Comment le pilote physique cadence le client ASIO

[Expérience de partage direct des buffers, schéma et mesures](plans-partages.md)

![Séquence de deux cycles, avec deux rings et un appel au client](ASIO-interactions.png)

Le pilote physique appelle le moteur. Le moteur lit la sortie prête, applique les routes, écrit les entrées et réveille la DLL du client. La DLL appelle l'application et publie le bloc suivant à son retour. Le dépôt de ce bloc ne provoque aucun appel au pilote physique.

![Deux processus et deux buffers circulaires](ASIO-trajet.png)

- [Pilote physique](../../src/physical_asio_host.cpp) — le moteur négocie `outputReady` avec le pilote et ne l'appelle en sortie que si le pilote le prend en charge.
- [Moteur](../../src/audio_routing_runtime.cpp) — il réveille les clients dès la fin du calcul du graphe, avant les mesures et la publication des sorties vers les ponts. Les mesures utilisent des données privées du cycle. En mode standard, le moteur n'attend jamais le retour d'une application. L'option expérimentale **Try lower latency** l'attend dans une limite de temps fixée à chaque cycle ([diagnostic du mode synchrone](../ASIO_SYNC_DIAGNOSTIC.md)).
- [Rings](../../src/audio_transport.cpp) — les deux files partagées sont indépendantes. La DLL lit l'entrée et écrit la sortie. Le moteur fait l'inverse. Les données déjà publiées ne sont pas modifiées sur place.
- [DLL du client](../../src/vasio_driver.cpp) — les tableaux de pointeurs ASIO sont préparés à la création des buffers et ordonnés selon les canaux actifs. En mono, le ring échange directement avec le tableau de l'application. En stéréo, la DLL copie les deux canaux en une passe par sens. Les autres configurations conservent le chemin multicanal.

![Déplacement du réveil avant les mesures](ASIO-optimisation.png)

## Latences déclarées

Le contrôleur interroge le pilote physique après démarrage et à réception de `kAsioLatenciesChanged`. La DLL annonce l'entrée physique et la sortie physique augmentée d'une période pour le passage asynchrone par le moteur. Quand le mode synchrone expérimental est actif, elle retire cette période. Les deux valeurs sont publiées ensemble dans le bloc de contrôle. Quand elles sont indisponibles, la DLL conserve la valeur historique d'une période par sens. Un hôte compatible est averti des changements durant le flux.

Cette référence globale décrit un trajet simple vers la carte. ASIO donne une paire de valeurs pour le pilote entier. Les routes virtuelles, ponts et chaînes d'applications peuvent avoir des durées différentes. La déclaration guide la compensation des hôtes. Elle ne modifie ni le délai des convertisseurs ni la cadence matérielle.

## Repères dans les autres projets

- [JACK2, JackAudioDriver](https://github.com/jackaudio/jack2/blob/develop/common/JackAudioDriver.cpp#L210-L343) écrit le bloc précédent en mode asynchrone. Son mode synchrone attend que le graphe ait terminé.
- [PipeWire, trigger_targets](https://github.com/PipeWire/pipewire/blob/master/src/pipewire/impl-node.c#L184-L205) déclenche les cibles quand les dépendances sont prêtes.
- [PortAudio, backend ASIO](https://github.com/PortAudio/portaudio/blob/master/src/hostapi/asio/pa_asio.cpp#L2434-L2438) récupère les valeurs de latence auprès du pilote. Le [contrat ASIO](../../asiosdk/common/asio.h) distingue la latence des buffers du temps d'ordonnancement.
