# Journal du système de design

## 2026-12-09 · 1.3.4 · Vumètres de port et dépôt des câbles

- Le vumètre d’un port montre deux valeurs : la barre suit le dernier niveau de crête, et un trait marque la crête maintenue, qui retombe de 12 dB/s. Le libellé en dBFS reste sur la crête maintenue. Nouveaux jetons `--meter-hold` (`var(--text-primary)` dans les deux thèmes), `--meter-hold-width` (2 px) et `--meter-hold-height` (piste + 4 px). Contraste du trait sur la piste : 12,9:1 en clair, 5,5:1 en sombre.
- Pendant le tracé d’un câble, toute la ligne d’un port de destination autorisé accepte le câble, et la ligne survolée prend la teinte du bloc à 18 %. Hors tracé, rien ne change.
- `tokens.json` enregistre `--midi-monitor-panel-width` et `--midi-monitor-panel-max-width`, qui n’existaient que dans `tokens.css`.

## 2026-12-03 · 1.3.2-alpha.1 · Graphe MIDI

- Le graphe MIDI reprend le fond, les blocs, les ports, les câbles « circuit » et les commandes de zoom du routage audio. Les palettes existantes distinguent les catégories MIDI dans les deux thèmes.
- Les compteurs détaillés restent accessibles depuis le menu du câble, ouvrable au clavier. L’étiquette du câble affiche un état compact pour dégager le graphe.
- La barre MIDI réutilise le sélecteur déroulant et les commandes de viewport du graphe. Les profils de vue conservent les blocs choisis, les positions, les afficheurs BPM et l’apparence. Les palettes et variantes existantes s’appliquent aux blocs et câbles MIDI sans ajouter de tokens.

## 2026-12-03 · 1.3.1-alpha.1 · Vérification de livraison

- Audio setup masque l’action d’application lorsque la configuration ne comporte aucune modification. Le seuil des graphiques temporels utilise la même couleur que le token `--chart-limit` contrôlé par le relevé de contrastes.

## 2026-12-03 · 1.3.1-alpha.1 · Dessin du graphe

- L’en-tête du nœud mesure 40 px, les bandes de capacité et de pied 26 px, le liseré 4 px et le retrait des libellés de port 14 px. La teinte d’en-tête mélange la catégorie à 12 % en clair et 26 % en sombre. La piste d’un vu-mètre de port mesure 44 × 5 px dans les deux thèmes.
- Les contours des nœuds, le cadre et les nœuds de la minicarte partagent `--routing-outline`. Les valeurs changent de `#aebcc7` à `#758591` en clair et de `#525f6d` à `#738290` en sombre pour respecter le contraste de la minicarte.
- La barre de niveau SSL 12 passe de `#45c779` à `#269b58` en clair pour rester visible sur sa piste. Le sombre conserve `#45c779`.
- Les libellés de câble reprennent le contour du câble, y compris les dérogations de palette. Les câbles WASAPI restent pleins selon la règle déjà appliquée dans le graphe.
- Un bloc focalisé se déplace avec les flèches. « Modify connection… » permet aussi de réattacher un câble à deux ports compatibles au clavier.
- Le pictogramme de flux audio conserve son trait de 2,6 dans les deux thèmes via `--routing-flow-icon-stroke`.
- `tokens.json` devient le registre local. `tokens.css` en est généré. Les tests comparent les deux fichiers, recherchent les couleurs codées en dur et vérifient les 159 couples de contraste déclarés, variantes de câble comprises.
- Seize variantes de câble sont assombries en clair pour dépasser 3:1. Le relevé de contrastes donne les valeurs détaillées. Les choix enregistrés restent associés à la même variante.

## 2026-12-03 · 1.3.1-alpha.1 · Organisation Atelier

- Rail des sections et barre de routage unique. Le rail mesure 56 px, les cibles 40 px, les pictogrammes 20 px, avec un trait de 1,6. Les valeurs sont communes aux deux thèmes.
- Le menu de câble regroupe la modification, la coupure, l’apparence, la matrice et la suppression. Le menu s’ouvre aussi au clavier et conserve les dialogues existants.
- La légende repliable et la minicarte restent dans le graphe. Les tokens de minicarte définissent 168 × 104 px et un cadre de vue de 2 px dans les deux thèmes.

## 2026-12-03 · 1.3.1-alpha.1 · Composants existants

- Application de l’échelle typographique aux en-têtes, aux contrôles, aux mesures, aux légendes du graphe et à la page À propos. Les libellés de câble passent à 11 px, selon le guide de gestion du système de design.
- Les boutons principaux, les onglets, les notices et les indicateurs d’état utilisent les tokens correspondant à leur rôle.
- Les commandes de mixage SSL 12 affichent leur état en toutes lettres. Les commandes Mute et Cut actives reprennent les tokens d’avertissement.

## 2026-12-03 · 1.3.1-alpha.1 · Fondations Atelier

- Les styles de base partagés centralisent la police, les chiffres tabulaires et l’anneau de focus de 2 px décalé de 2 px. Cela concerne toutes les vues et le graphe.
- L’échelle typographique partage les interlignes entre les deux thèmes. Les titres de vue, de panneau, de section et de carte utilisent respectivement 28, 23, 22 et 20 px. Le corps et les contrôles utilisent 20 px, les légendes, sur-titres et badges 16 px, les niveaux 14 px, les mesures 28 px, la corrélation 38 px et le code 18 px. Les nouveaux tokens de taille définissent les sur-titres à 11 px et le code à 12 px.
- `--cable-muted` passe de `#89919a` à `#808892` en clair pour rendre les câbles coupés lisibles sur le fond du graphe. Le thème sombre conserve `#89919a`.
