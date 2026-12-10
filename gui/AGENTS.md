# Interface TimoxVasio — consignes

Ce dossier contient l'interface Electron/React. Le moteur (`src/`), le pilote et PWAR (`pwar/`) sont dans ce même dépôt ; l'interface n'utilise que leurs binaires épinglés.

Avant un build, lire `git rev-parse --show-toplevel` et `git status`. Utiliser `package-lock.json` et `artifacts.lock.json`. L'empaquetage doit s'arrêter si une entrée moteur, PWAR, schéma ou pilote manque ou a changé. Le Setup fait une vraie installation NSIS par machine et installe et enregistre le pilote ASIO épinglé.

