# TimoxVasio

**Français** | [English](README.en.md)

L’interface Electron et React fait partie du dépôt TimoxVasio. La version stable est **1.2.7**. Le [guide de préversion](RELEASE.md) indique la version de test et les composants livrés. Le [guide d’utilisation](GUI_GUIDE.md) décrit le routage, les ponts WASAPI et le module SSL 12.

Depuis `gui/`, installer les dépendances épinglées avec `npm ci`. Les commandes `npm run react-build`, `npm run contract-test` et `npm run electron-test` vérifient l’interface et ses contrats. `npm start` démarre l’interface et peut lancer le moteur.

Pour produire l’installeur de test, suivre le [guide de build unifié](../docs/BUILD_UNIFIED_PREVIEW.md). Le script construit les composants, enregistre leur version et leur empreinte dans le [verrou des artefacts](artifacts.lock.json) et vérifie leur présence dans l’installeur.

L’interface conserve ses préférences et son verrou d’instance unique dans `%APPDATA%/timox-vsounddealer`.
