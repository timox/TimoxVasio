# TimoxVasio 1.3.1

## Interface et routage

- Navigation par icônes, barre d’outils du graphe regroupée, thèmes clair et sombre, nouvelle icône d’application.
- Un bloc par interface ASIO. Les sorties physiques et les entrées occupent chacune une section sur toute la largeur, dans cet ordre.
- **Expand all** ouvre tous les blocs et affiche les ports inutilisés. La flèche de chaque bloc permet une ouverture compacte.
- Commandes de démarrage et d’arrêt dans l’en-tête. L’arrêt est désactivé tant que des clients ASIO sont connectés.
- L’onglet SSL 12 conserve sa session de contrôle pendant la navigation.

## Installation

Le Setup Windows x64 inclut l’interface, le moteur 1.3.0-alpha.2 avec API 1.1 et le pilote ASIO 1.2.7. Fermer les applications ASIO avant l’installation. Si **Timox VASIO Control 1.2.7** est présent, le désinstaller d’abord. [Guide d’installation](INSTALL.md)

SSL 12 Direct Control et PWAR 0.1.0-alpha.1 restent facultatifs. Lors d’une mise à niveau, Setup présélectionne les modules déjà installés. SSL 12 utilise D2XX 64 bits. PWAR nécessite un relais Linux PipeWire. Le module MIDI est désactivé dans ce paquet. [Prérequis et sources des modules](MODULES.md)

Le Setup est non signé. L’archive séparée du pilote contient la même DLL. Les fichiers peuvent être vérifiés avec `SHA256SUMS.txt`.

## Vérification

La mise à niveau depuis 1.3.1-alpha.5 a conservé le pilote, les modules SSL 12 et PWAR, ainsi que les 19 routes configurées sur le poste de test. Les 9 routes actives sont revenues après le redémarrage de `scsynth`. Les 200 tests React, 40 tests Electron et 8 tests du contrat API passent.

[Captures du graphe et de la configuration](../README.md#routage)
