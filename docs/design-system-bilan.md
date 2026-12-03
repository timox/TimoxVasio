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

## Comparaison avec l’export Atelier

L’[export de référence](../gui/artifacts/Gui-Design-System/README.md) est versionné sur `main` depuis `f4ad4b9`. Son registre compte 72 tokens nommés hors typographie. Sur ces 72 tokens, 68 ont les mêmes valeurs dans les deux thèmes. Les quatre écarts concernent `nav-width`, `routing-outline`, `meter-ssl` et `cable-muted`. Le tableau ci-dessus documente les valeurs et leurs raisons. Les 43 comparaisons de typographie concordent après mise en correspondance des noms de rôles et normalisation de la notation décimale. Le registre de l’application contient aussi les palettes et les tokens propres à ses composants. [Registre de référence](../gui/artifacts/Gui-Design-System/tokens.json)

La maquette Proposal A a été rendue dans les deux thèmes à 1340 × 820 avec les feuilles CSS de l’export. La comparaison avec les captures de l’interface à 1920 × 1080 confirme le rail de 56 px, la barre unique du graphe, l’ordre des actions du menu de câble et la minicarte en bas à droite. Les deux captures utilisent des configurations de routage différentes. La disposition des nœuds dépend des routes et du cadrage du graphe. [Maquette Proposal A](../gui/artifacts/Gui-Design-System/components/ProposalA/preview.html)

| Élément | Maquette | Interface livrée |
|---|---|---|
| Barre supérieure | Nom, thème et état moteur | Ajoute les actions de démarrage et d’arrêt demandées précédemment |
| Barre du graphe | Sélecteur Graph/Help segmenté et recherche compacte | Onglets Graph/Help, recherche avec filtres et menu Graph view |
| Légende | Clés visibles en bas à gauche | Légende repliée au départ, en bas à gauche |
| Menu du câble | Ligne de menu surlignée dans l’exemple | Même ordre d’actions avec un contour visible au clavier |
| Câbles WASAPI | L’exemple montre des câbles en attente en pointillés | Traits pleins selon la convention décidée pour WASAPI |
| Graphiques temporels | Échelle nominale de 0 à 100 % | Le seuil reste à 100 % et l’échelle s’étend si une mesure dépasse le budget |

`npm run react-test` contrôle les valeurs des tokens partagés et l’échelle typographique dans les deux thèmes. Le test signale toute modification des six valeurs de thème qui correspondent aux quatre écarts documentés. Les propositions B et C et la réorganisation complète de la console SSL 12 sont des variantes de l’export.
