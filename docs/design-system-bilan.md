# Bilan Atelier

Le rail des sections, la barre de routage, la légende repliable et la minicarte sont intégrés. Le menu contextuel du câble donne accès à la modification, à la coupure, à l’apparence, à la matrice de cette connexion et à la suppression. Les tests couvrent l’ouverture au clavier, la sélection seule et le réattachement depuis la fenêtre de modification. Le bouton « Apply configuration » apparaît lorsqu’un brouillon comporte des modifications, dans Routing comme dans Audio setup.

À 1920 × 1080, la hauteur du graphe est passée de **800 à 955 px**, soit **155 px de plus**. Les captures utilisent une configuration fictive. Les quatre commits d’implémentation concernent l’interface et ses vérifications. Le moteur, le pilote et le contrat API restent inchangés.

## Écarts consignés

| Référence | Valeur livrée | Raison |
|---|---|---|
| Colonne de navigation de 176 px | Rail de 56 px | Proposition Atelier |
| Libellé de câble de 10 px | 11 px | Minimum du guide de gestion |
| `--routing-outline` | `#758591` en clair, `#738290` en sombre | Contraste des marques de minicarte sur la carte et la toile |
| `--meter-ssl` | `#269b58` en clair, `#45c779` en sombre | Contraste de la barre SSL 12 sur sa piste |
| `--cable-muted` | `#808892` en clair, `#89919a` en sombre | Contraste du câble sur la toile claire |
| Variantes de câble | Seize variantes éclaircies sont légèrement assombries en clair | Rapport de contraste supérieur à 3:1. Les identifiants de variante restent stables. |
| Pointillés | Pointillés pour les câbles ASIO en attente ou coupés. Les câbles WASAPI restent pleins. | Convention WASAPI confirmée précédemment |

Les dimensions, leur emploi et les autres changements de tokens sont recensés dans le [journal du système de design](../gui/src/theme/CHANGELOG.md). Les couples et les valeurs des variantes sont détaillés dans le [relevé de contrastes](design-system-contrasts.md). La [vérification préalable](design-system-verification.md) donne le protocole de mesure et les vérifications clavier. Les [captures des 11 vues ou onglets](design-system-captures) couvrent les deux thèmes.

Les règles CSS de l’ancienne colonne de sections et de l’ancienne barre d’application ont été retirées. L’indicateur du moteur utilise la taille de légende de 12 px prévue par le système.

## Reste à vérifier

Le guide de gestion cite l’artefact Claude « TimoxVasio » comme référence visuelle. Son lien ou son export est nécessaire pour comparer le registre `tokens.json` et les fiches de composants aux maquettes externes. Le registre local, le CSS généré et les contrastes répertoriés sont contrôlés par les tests du dépôt.
