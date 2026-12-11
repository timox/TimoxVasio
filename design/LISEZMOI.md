# Système de design de TimoxVasio

Ce dossier contient la **référence graphique** de l'interface Electron. Il n'est ni compilé ni livré.

## Deux endroits, deux rôles

| Dossier | Rôle | Qui le lit |
|---|---|---|
| `design/design-system/` | Copie du système de design publié (artefact Design System « TimoxVasio ») : principes, jetons de référence, maquettes. | Les personnes et les agents qui conçoivent ou modifient l'interface. |
| `gui/src/theme/` | Thème réel de l'application : `tokens.json`, puis `tokens.css` généré par `node src/theme/generate-tokens.cjs` (depuis `gui/`). | L'interface. |

Le test `gui/src/theme/design-tokens.test.js` relie les deux. Il vérifie que le thème de l'application reprend les **72 jetons** de `design/design-system/tokens.json`, et qu'ils ne diffèrent qu'aux écarts qu'il liste (décisions de l'Atelier). Il vérifie aussi l'échelle typographique. Les noms changent légèrement d'un côté à l'autre (`text-workspace-title` devient `--text-view-title`, par exemple) : le test contient la table de correspondance.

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

Ajouter un jeton à la référence **demande du code**. Le test exige qu'il existe aussi dans `gui/src/theme/tokens.json`, avec la même valeur ou un écart déclaré. On l'ajoute donc des deux côtés dans le même changement, et on met à jour le compte de 72.

## État au 11 décembre 2026

- **MIDI : bridge temporel et domaine synchronisé.** Maquettes `MidiBridgeMap` et `MidiBridgeAssign` (rendus dans `rendus/`), alignées sur `docs/superpowers/specs/2026-12-11-midi-virtual-router-design.md`. Elles utilisent huit jetons qui existent dans le système publié mais **pas encore dans `tokens.json` ni dans le thème de l'application** : `routing-midi-device`, `routing-midi-loopback`, `routing-midi-clock`, `routing-midi-alias`, `midi-domain-surface`, `midi-domain-outline`, `cable-midi`, `cable-midi-timed`. Les valeurs et notes d'usage sont dans le système publié. Les créer avec le code du lot « Frontend » du plan `docs/superpowers/plans/2026-12-11-midi-virtual-router.md`, en suivant la règle ci-dessus.
- Les cartes `api/components/MidiBridge*.md` et les entrées correspondantes de `manifest.json` seront produites à la prochaine synchronisation.
