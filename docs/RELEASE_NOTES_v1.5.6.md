## TimoxVasio 1.5.6 pour Windows x64

Le pilote ASIO reste en version 1.2.9. Installez le module MIDI pour utiliser ces fonctions.

### Activer les ports virtuels

Dans **MIDI → MIDI ports and groups…**, lisez l’avertissement et cochez **Enable the TimoxVasio virtual device**. Au premier lancement de cette version, la publication attend votre choix. Les groupes déjà configurés restent enregistrés. Fermez les applications MIDI puis cliquez sur **Restart MIDI module** avant de les rouvrir.

- Windows MIDI Services peut se bloquer pendant la création du périphérique. Le contrôle de version Windows a été retiré. Le choix reste mémorisé.
- **Remove** supprime un port nommé après confirmation. Les autres numéros de groupe restent stables. Avant de réutiliser un groupe, vérifiez ses routes dans **MIDI routing table**. Les routes sont enregistrées automatiquement dans `%LOCALAPPDATA%\TimoxVasio\midi-patchbay.json`.
- Les noms acceptent plus de 20 octets. Certaines applications MIDI 1.0 peuvent tronquer les noms à l’affichage.

### Vérifier le transport et la reprise

Avec Renoise et la TD-3, vérifiez Start, Stop, Continue et la reprise des ticks après une interruption. Une suspicion d’écho ne filtre plus les messages. La perte des ticks conserve le dernier état du transport.

Après 10 secondes sans réponse, consultez le diagnostic et les journaux. Le redémarrage du module est manuel. Si le module ne se ferme pas, il reste en mémoire et le moteur ne lance pas une deuxième instance pendant cette tentative. TimoxVasio ne redémarre pas MidiSrv.
