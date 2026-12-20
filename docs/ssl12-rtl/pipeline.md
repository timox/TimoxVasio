# Où passe le bloc audio ?

[Mesure SSL 12](README.md) · [Schémas en PDF](TimoxVasio-trames.pdf) · [Tests Windows](https://github.com/timox/TimoxVasio/actions/runs/50570151341)

Une trame contient les valeurs de tous les canaux au même instant. Le pilote ASIO expose à l'application un tableau par canal, en alternant les jeux de buffers 0 et 1. La DLL regroupe ensuite les canaux actifs par trame pour traverser la mémoire partagée.

![Douze trames stéréo, trois blocs et leur rangement en mémoire](ASIO-1.png)

## Deux rings, un seul décalage de cycle en régime normal

La simulation ci-dessous traite une entrée synthétique et recopie le bloc dans la sortie. **Ne jamais activer ce renvoi avec le jack branché.** La sonde physique émet un balayage indépendant et capture le retour, sans le renvoyer en sortie.

![Simulation du passage par les deux rings et positions des curseurs à 256 trames](ASIO-2.png)

1. Dans [PhysicalAsioHost](../../src/physical_asio_host.cpp), chaque callback décode les entrées, prépare les sorties et appelle le routage.
2. [AudioRoutingRuntime::Process](../../src/audio_routing_runtime.cpp) lit le ring de sortie clientToEngine **avant** de calculer le graphe. Le graphe peut utiliser les entrées physiques du cycle courant et les réponses déjà publiées. Il calcule ensuite les mesures et publie les entrées dans engineToClient puis signale le client.
3. [VASIODriver::callbackLoop](../../src/vasio_driver.cpp) lit ce second ring, remplit le jeu de buffers ASIO actif, appelle l'application puis copie sa réponse dans clientToEngine. Le moteur a déjà effectué sa lecture pour ce cycle. Même un client instantané ne peut plus en modifier le résultat.
4. Le moteur encode les sorties physiques et appelle outputReady si le pilote le permet. La réponse du client est consommée au prochain callback disponible, normalement N+1.

[Chaque ring](../../src/audio_transport_layout.h) a une capacité de [16 384 trames](../../include/audio_transport.h) par sens. Dans le sens sortie, clientWriteFrame − engineReadFrame donne le nombre de trames disponibles. Dans le sens entrée, le calcul est engineWriteFrame − clientReadFrame. Les compteurs avancent et l'adresse physique revient au début par modulo. À 256 trames, 64 blocs tiennent en mémoire. Aucun préremplissage de 64 blocs n'est exigé.

[AudioClientMapping::Read et Write](../../src/audio_transport.cpp) complètent une lecture incomplète par du silence et refusent une écriture qui déborde. Un bloc livré tardivement peut rester en file. La simulation vérifie une réponse absente, pas le rattrapage d'un retard réel.

## Ce que vérifient les tests

Le [test de routage](../../tests/audio_routing_runtime_tests.cpp) passe par le vrai moteur de graphe et deux vues de la mémoire partagée. Les callbacks et le client sont simulés séquentiellement, sans périphérique. Les séries de 515, 259, 131 et 67 cycles à 64, 128, 256 et 512 trames traversent chacune deux tours complets. Elles vérifient la réponse au cycle suivant, le silence si une réponse manque, puis la reprise. Ces tests ne mesurent ni la gigue Windows ni les conversions physiques.

Le [client externe](../../tests/vasio_client_manager_probe.cpp) charge la DLL et obtient 512 + 512 trames à 96 kHz sans périphérique physique. Dans [getLatencies](../../src/vasio_driver.cpp), chaque direction vaut la taille du bloc, quelle que soit la carte. Cela explique les 512 trames cumulées déclarées à 256 sur la SSL. Le test physique en mesure 1 394. Attention à distinguer trois écarts à 48 kHz et 256 trames.

| Comparaison | Trames | ms |
|---|---:|---:|
| Un cycle du graphe | 256 | 5,33 |
| Surcoût mesuré B − A | 1 394 − 1 151 = 243 | 5,06 |
| Écart entre B mesuré et B déclaré | 1 394 − 512 = 882 | 18,38 |

La structure explique un cycle logique. Les mesures ne suffisent pas à attribuer les 13 trames de différence à un composant. Le banc direct ne négocie pas outputReady, contrairement au moteur. Le [SDK ASIO](../../asiosdk/common/asio.h) indique que cette négociation peut modifier la latence. Il faut relever son résultat sur la SSL.

## Prochaine expérience, sans modifier le chemin stable

- Comparer à négociation outputReady identique. Relever séparément les latences d'entrée et de sortie du pilote physique après création de ses buffers, puis celles de la DLL avant démarrage et après activation des routes. Sur un trajet physique simple, tester comme modèle l'entrée physique et la sortie physique augmentée d'un bloc. Vérifier les changements de format et kAsioLatenciesChanged. Les routes virtuelles seules demandent une référence distincte. Changer les valeurs déclarées peut améliorer la compensation dans le séquenceur, sans accélérer le son.
- Mesurer la durée du callback client, la copie et le temps de résidence ringWait déjà instrumentés, puis les sous-alimentations et débordements. Déplacer les calculs de mesure après le réveil peut rendre du temps au client, mais conserve la lecture à N+1.
- Pour viser N, il faudrait publier les entrées indépendantes des réponses, traiter en parallèle puis finaliser les sorties avant l'échéance matérielle. Une seconde lecture immédiate ne garantit pas que le processus client a fini. Ne pas attendre le client dans le callback physique, ne pas alterner entre N et N+1 au gré de la charge. Étudier d'abord la faisabilité d'une remise asynchrone autorisée par le pilote. Sans cette garantie, conserver N+1. Une écoute directe physique peut déjà éviter le passage par l'application lorsqu'aucun effet logiciel n'est nécessaire.
- Valider sur des blocs numérotés avec client lent, plusieurs clients et charge prolongée avant un nouvel essai physique. Exiger un délai fixe sans répétition, saut, décrochage ni régression pour les autres clients. Réduire la capacité des rings ne change pas l'ordre des opérations.

## Isoler le Safe Mode de la SSL 12

Sur la capture du panneau SSL à 48 kHz, tampon 512 et Safe Mode coché, l’entrée annonce 728 trames et la sortie 984, soit 1 712 trames (35,67 ms). Cette somme correspond au rapport A à 512. Les JSON n'enregistrent pas cette case. L'écart de 256 trames entre entrée et sortie ne donne pas à lui seul le coût du Safe Mode.

Le [guide SSL 12, section Safe Mode](https://support.solidstatelogic.com/hc/en-gb/articles/5568765809309-SSL-12-User-Guide) indique que désactiver cette option réduit la latence de sortie avec un risque de craquements sous charge. Pour isoler son effet, conserver 48 kHz et comparer à tampon identique A activé / A désactivé puis B activé / B désactivé. Comparer ensuite B − A dans chaque mode. Débrancher le câble et fermer les clients ASIO avant tout changement. Consigner le mode avec chaque fichier et vérifier le comportement sous charge réelle, câble retiré.
