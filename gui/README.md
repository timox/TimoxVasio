# TimoxVasio

**Français** | [English](README.en.md)

Ce dossier contient l’interface Electron et React de TimoxVasio. Le [guide d’utilisation](GUI_GUIDE.md) décrit les commandes de l’interface. Le [document de release](RELEASE.md) liste les composants livrés avec la 1.3.5.

Depuis `gui/`, installer les dépendances épinglées avec `npm ci`. Les commandes `npm run react-build`, `npm run contract-test` et `npm run electron-test` vérifient l’interface et ses contrats. `npm start` démarre l’interface et peut lancer le moteur.

Pour produire l’installeur Windows, suivre le [guide de compilation](../docs/BUILD_UNIFIED_PREVIEW.md). Le [verrou des artefacts](artifacts.lock.json) contient les versions et empreintes des composants.

L’interface conserve ses préférences et son verrou d’instance unique dans `%APPDATA%/timox-vsounddealer`.
