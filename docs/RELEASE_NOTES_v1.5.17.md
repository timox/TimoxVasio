## Canaux ASIO

Dans **Configure ASIO channels**, appliquez et validez une fois les nombres d’entrées et de sorties souhaités. TimoxVasio les annonce dès la prochaine ouverture ASIO pour tout processus portant le même nom. Les câbles restent propres à la session. Les anciens profils ne sont pas appliqués automatiquement.

Pour SCMixer, réglez par exemple `scsynth.exe` sur 16 entrées et 8 sorties. Ce réglage vaut aussi pour les autres instances de SuperCollider portant ce nom. La fenêtre de connexion indique les canaux que l’application doit encore ouvrir.

## Windows MIDI Services

Si MidiSrv reste bloqué pendant l’arrêt, TimoxVasio peut proposer une terminaison forcée après vérification du processus et confirmation. Cette action interrompt les connexions MIDI Windows des autres applications. Il peut être nécessaire de rouvrir leurs ports.

Le pilote ASIO reste en version 1.2.9.
