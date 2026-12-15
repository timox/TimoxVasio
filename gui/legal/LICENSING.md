# Licence et nom du produit

Le code original du projet TimoxVasio est distribué sous licence GNU GPL version 3, version exacte (`GPL-3.0-only`). Dans le dépôt, le texte intégral se trouve dans [LICENSE](../LICENSE). Dans l’application installée, il se trouve dans `resources/legal/LICENSE.txt`.

Le SDK ASIO propose la GPLv3 ou une licence propriétaire Steinberg. Ses fichiers et les autres composants tiers conservent leurs propres avis de licence. [Licence SDK ASIO livrée avec l’application](ASIO-SDK-LICENSE.txt) · [Portail développeur Steinberg](https://www.steinberg.net/developers/).

## Modules et sources amont

- **SSL 12.** Le protocole public et les captures de Douze sont sous CC0 1.0. Le code de Douze est sous AGPL-3.0-or-later. L’en-tête TimoxVasio `include/ssl12_protocol.h` cite `tools/sslctl.py` pour l’adaptation des fonctions de mixage. [Protocole Douze](https://github.com/xenicle/douze/blob/main/PROTOCOL.md) · [Code cité](https://github.com/xenicle/douze/blob/main/tools/sslctl.py) · [Avis de licence Douze](https://github.com/xenicle/douze/blob/main/COPYING.md).
- **PWAR.** PipeWire ASIO Relay est un projet GPLv3. Le manifeste d’import TimoxVasio consigne la révision amont et les empreintes des fichiers repris. [Projet PWAR](https://github.com/ripxorip/PWAR) · [Dépôt TimoxVasio](https://github.com/timox/TimoxVasio).
- **usbip-win2 (carte son virtuelle).** Si l’option est cochée, l’installeur lance l’installeur officiel de usbip-win2 0.9.8.1, livré tel quel avec ses pilotes signés par Microsoft. usbip-win2 est distribué sous licence BSD à 2 clauses (copyright Vadym Hrynchyshyn). [Avis de licence livré avec l’application](usbip-win2-LICENSE.txt) · [Projet usbip-win2](https://github.com/vadimgrn/usbip-win2).

## Nom du produit

Le nom canonique du projet et le nom annoncé par le pilote officiel restent **TimoxVasio**. Les sources et versions officielles gardent cette identité. La licence porte sur le code source; elle ne concède aucun droit sur les marques Steinberg ou ASIO et ne constitue pas une autorisation de réutiliser le nom TimoxVasio comme marque pour un produit tiers.

La GPL est une licence de logiciel libre qui autorise la modification et la redistribution du code sous ses conditions. Elle ne permet pas de garantir qu’un tiers ne renommera jamais une version dérivée. La présente déclaration fixe le nom utilisé par le projet d’origine; toute restriction opposable à l’usage du nom par des tiers demanderait une protection de marque distincte et applicable.
