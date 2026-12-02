# TimoxVasio 1.3.0

1.3.0 met à jour le moteur audio, l’interface et le graphe de routage sous Windows x64. Le moteur expose l’API 1.1. Le pilote ASIO livré conserve le numéro 1.2.7.

## Changements

- Graphe de routage avec recherche de sources et destinations, palettes persistantes, et styles, libellés, animations et vu-mètres par connexion.
- Générateur de signal ajouté depuis le menu du graphe, avec démarrage sur son bloc et visualisation des routes actives.
- Enregistrement de deux canaux en WAV stéréo float32. Le fichier est finalisé et libéré dès l’arrêt de la prise.
- Ponts WASAPI, interface et aide Windows audio mises à jour.

## Installation et modules

Fermer les applications ASIO et désinstaller **Timox VASIO Control 1.2.7** avant d’exécuter `TimoxVasio-1.3.0-Setup.exe`. Les deux versions partagent l’enregistrement ASIO. Démarrer TimoxVasio avant de rouvrir les applications audio. [Guide d’installation](INSTALL.md)

- **SSL 12 Direct Control** est facultatif. Le contrôle utilise D2XX 64 bits et nécessite de libérer l’interface de contrôle occupée par SSL 360°. La qualification matérielle complète reste ouverte. [Protocole Douze](https://github.com/xenicle/douze/blob/main/PROTOCOL.md)
- **PWAR 0.1.0-alpha.1** est facultatif. Il nécessite un relais Linux PipeWire, un pair configuré et le port UDP du relais, 8321 par défaut. La continuité audio aller-retour du module reste à qualifier. [Projet PipeWire ASIO Relay](https://github.com/ripxorip/PWAR)
- Le patchbay MIDI est absent de cette version. [Politique des modules et provenance](MODULES.md)

Le Setup Windows est non signé. L’archive séparée du pilote contient la DLL fournie avec ce Setup. Utiliser les empreintes publiées dans `SHA256SUMS.txt` pour vérifier les fichiers téléchargés.
