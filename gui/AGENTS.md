# Interface TimoxVasio — consignes

Ce dossier contient l'interface Electron/React. Le moteur (`src/`), le pilote et PWAR (`pwar/`) sont dans ce même dépôt ; l'interface n'utilise que leurs binaires épinglés.

Avant un build, lire `git rev-parse --show-toplevel` et `git status`. Utiliser `package-lock.json` et `artifacts.lock.json`. L'empaquetage doit s'arrêter si une entrée moteur, PWAR, schéma ou pilote manque ou a changé. Le Setup fait une vraie installation NSIS par machine et installe et enregistre le pilote ASIO épinglé.

Conserver l'exigence explicite de l'API 1.1, la découverte limitée au loopback, l'authentification de l'API, ainsi que les données utilisateur `%APPDATA%/timox-vsounddealer` et le verrou d'instance unique. Aucune migration automatique de préférences ou de secrets depuis d'autres profils.

La navigation de gauche ne contient que des sections et l'état ou les actions globales. Les actions sur les objets partent des menus contextuels du fond, d'un processus ou d'un câble ; leurs formulaires sont modaux. Sélectionner un câble seul n'ouvre aucun détail. Jamais de panneau permanent de propriétés de connexion à côté du graphe.

Ne pas lancer l'interface, les processus audio ni de qualification matérielle sans demande explicite et coordonnée. Binaires attendus : `artifacts/backend/TimoxVirtualAsioEngine.exe`, `TimoxSsl12Module.exe` et `PwarAsioClient.exe`, et `artifacts/driver/TimoxVasio.dll`, épinglés par révision et SHA-256 dans `artifacts.lock.json`.
