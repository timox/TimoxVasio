# ProposalC

**Proposition C — « Studio » : surveiller le son sans quitter le graphe.** Elle vise l'usage en session, quand on route et qu'on écoute en même temps.

**Ce qui gêne aujourd'hui → ce que C change**

| Aujourd'hui | Avec C |
|---|---|
| Pour savoir si le moteur tient la charge (callback, CPU), il faut aller dans Analysis ou Performance, donc quitter le graphe. | La charge du callback physique, celle du callback hôte le plus lent et le format (48 kHz · 512) sont **toujours visibles dans l'en-tête**, sur toutes les vues. |
| Les niveaux sont éparpillés : petits vu-mètres dans certains ports du graphe, vu-mètres de sortie dans SSL 12, rien pour une vue d'ensemble. | Un **tiroir bas repliable** « Meters » réunit en barres stéréo toutes les sorties et sources actives. Ses autres onglets : **SSL 12** (console réduite) et **Events** (derniers événements du journal). |
| Un bloc replié n'indique pas s'il reçoit du son. | Un **mini vu-mètre dans l'en-tête de chaque bloc** : on voit d'un coup d'œil quel objet est actif. |
| La colonne « Sections » prend 176px de large. | Navigation horizontale dans l'en-tête ; « À propos » passe dans le menu « ⋯ ». |

Règle de `AGENTS.md` respectée : le tiroir ne contient aucune propriété de connexion ; il ne montre que des mesures globales.

**Nécessite du code** (non fourni)
- Navigation horizontale et menu « ⋯ » (la navigation est aujourd'hui une colonne `view-tabs`).
- Indicateurs de l'en-tête abonnés aux mesures du moteur sur toutes les vues (les données passent déjà par le WebSocket ; seules Analysis et Performance les lisent).
- Tiroir bas : conteneur repliable, hauteur mémorisée, panneaux SSL 12 et Logs en version réduite.
- Vu-mètre de bloc : agréger les crêtes des ports d'un bloc (les crêtes par port existent déjà).
