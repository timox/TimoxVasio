## TimoxVasio 1.4.6 pour Windows x64

- Les nouveaux blocs restent près du graphe. Le cadrage automatique respecte le zoom manuel.
- Le clavier retrouve sa position après l’assistant et l’affectation des ports. Les compteurs MIDI distinguent les routes des autres connexions.
- Les mesures de performance restent à la demande. Deux sessions enregistrées peuvent être comparées sur les graphiques.
- Le diagnostic s’exécute dans l’onglet, avec un terminal limité aux commandes prises en charge.

## Module MIDI facultatif

Cocher le routage MIDI dans **Optional modules**. Cette case est décochée à la première installation. Une mise à niveau propose de conserver le module. Décocher retire le compagnon et conserve ses réglages. Les cartes audio et MIDI restent distinctes. Windows MIDI Services doit être disponible. Le scan détecte les ticks sur les entrées accessibles. Il ne voit pas les sorties privées des autres applications. La capture est bornée et signale les pertes.

Choisir une entrée et les destinations, puis activer la correction avec une référence ASIO active. Seuls les ticks F8 sont concernés. En cas de perte de référence, une route directe peut transmettre les ticks d’origine. La simulation reste disponible. La précision sur matériel physique, la reconnexion, l’enregistrement WAV et les essais avec Narrateur restent à qualifier.

Binaires TimoxVasio non signés. Vérifier les empreintes avec `SHA256SUMS.txt` avant installation.
