## TimoxVasio 1.5.10 pour Windows x64

**Restart MIDI module** donne trois secondes au module pour quitter. Si nécessaire, TimoxVasio force la fermeture de son propre module MIDI puis confirme sa sortie avant de lancer son remplaçant. Si la sortie reste non confirmée après trois secondes supplémentaires, le moteur signale le blocage et ne lance aucune autre instance.

Le moteur audio et MidiSrv restent en place. Arrêtez la lecture et relâchez les notes avant le redémarrage, car les messages en cours peuvent être perdus. Le diagnostic indique la dernière étape atteinte pendant la fermeture. Le pilote ASIO reste en version 1.2.9.
