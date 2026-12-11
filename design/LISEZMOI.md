# Système de design de TimoxVasio

Ce dossier contient la **référence graphique** de l'interface Electron. Il n'est ni compilé ni livré.

## Deux endroits, deux rôles

| Dossier | Rôle | Qui le lit |
|---|---|---|
| `design/design-system/` | Copie du système de design publié (artefact Design System « TimoxVasio ») : principes, jetons de référence, maquettes. | Les personnes et les agents qui conçoivent ou modifient l'interface. |
| `gui/src/theme/` | Thème réel de l'application : `tokens.json`, puis `tokens.css` généré par `node src/theme/generate-tokens.cjs` (depuis `gui/`). | L'interface. |

Le test `gui/src/theme/design-tokens.test.js` relie les deux. Il vérifie que le thème de l'application reprend les **80 jetons** de `design/design-system/tokens.json`, et qu'ils ne diffèrent qu'aux écarts qu'il liste (décisions de l'Atelier). Il vérifie aussi l'échelle typographique. Les noms changent légèrement d'un côté à l'autre (`text-workspace-title` devient `--text-view-title`, par exemple) : le test contient la table de correspondance.

## Contenu de `design/design-system/`

| Fichier | Statut |
|---|---|
| `README.md` | Principes : contenu et ton, mise en page, couleur, typographie, formes, iconographie, propositions. **À lire en premier.** |
| `tokens.json` | Jetons de référence (listes `{ name, value, usage }`, thèmes clair et sombre). |
| `components/<Nom>/preview.html` et `README.md` | Maquette en HTML/CSS et ses règles. Les maquettes utilisent `components/bundle.css` (classes `tv-`). |
| `rendus/` | Captures PNG des maquettes récentes, pour les lire sans navigateur. |
| `tokens.css`, `manifest.json`, `api/` | **Générés** par la page du système de design. Ne pas les éditer à la main : ils sont régénérés à la prochaine synchronisation. |

## Synchroniser

La référence est le système de design publié. Après une modification de celui-ci, recopier ses fichiers `project/` dans `design/design-system/` (mêmes chemins, sans le préfixe `project/`), puis lancer les tests du thème (`npm test -- design-tokens` dans `gui/`).

Ajouter un jeton à la référence **demande du code**. Le test exige qu'il existe aussi dans `gui/src/theme/tokens.json`, avec la même valeur ou un écart déclaré. On l'ajoute donc des deux côtés dans le même changement, et on met à jour le compte de 80.

## État au 11 décembre 2026

- **MIDI : bridge temporel et domaine synchronisé.** Les huit jetons de `MidiBridgeMap` et `MidiBridgeAssign` existent maintenant dans la référence locale et le thème de l’application. La publication n’a pas pu être vérifiée : les valeurs solides suivantes ont été relevées dans `rendus/MidiBridgeMap.png` et `MidiBridgeMap-sombre.png` (pixels et couleurs dominantes via System.Drawing), sans prétendre reproduire des valeurs publiées exactes.

| Jeton | Clair | Sombre |
|---|---|---|
| `routing-midi-device` | `#6b5bd6` | `#b7acf0` |
| `routing-midi-loopback` | `#087f73` | `#69ceba` |
| `routing-midi-clock` | `#8f5a00` | `#efc281` |
| `routing-midi-alias` | `#0f6f86` | `#8fd0de` |
| `midi-domain-surface` | `#e9f5f7` | `#1c2a2f` |
| `midi-domain-outline` | `#4b8d9a` | `#4f8b95` |
| `cable-midi` | `#5d6b77` | `#9aa6b1` |
| `cable-midi-timed` | `#0f7f8f` | `#7fd0dc` |

Le loopback apparaît en clair dans `MidiBridgeAssign.png` (`#087f73`, également contour loopback existant). Sa valeur sombre est un **choix local**, reprenant `palette-teal-accent`, car aucun rendu sombre du dialogue ne la confirme. Les autres couleurs sont relevées dans les aplats du rendu (liserés, câbles et cadre). Les tests couvrent les libellés sur carte à 4,5:1, les textes du domaine à 4,5:1 et les contours/câbles sur le graphe et le domaine à 3:1. Revalider ces choix lors de la prochaine synchronisation publiée.

- Les cartes `api/components/MidiBridge*.md` et les entrées correspondantes de `manifest.json` seront produites à la prochaine synchronisation.
