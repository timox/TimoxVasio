# TimoxVasio 1.17.1

- **Accès distant** : une page web montre la configuration en direct sur téléphone, tablette ou ordinateur. Un seul poste modifie à la fois, avec l’accord du PC TimoxVasio. Désactivé par défaut, dans **Audio setup → Remote access**.
- **Logs** : une seule vue, avec filtre. Chaque modification y figure avec son auteur.
- **Paquets Linux** (`.deb`, Debian 12 et 13, Ubuntu 24.04 et 26.04, PC 64 bits) : `timoxvasio-sdk` pour piloter le moteur, et `timoxvasio-pwar`, le relais PWAR de TimoxVasio, pour recevoir le son du PC Windows dans PipeWire.

Après activation du [canal APT unstable](https://timox.github.io/apt/#unstable) et mise à jour des index :

```sh
sudo apt install timoxvasio-pwar
sudo apt install timoxvasio-sdk
```

Le détail, depuis la 1.16.4, figure dans le [changelog](https://github.com/timox/TimoxVasio/blob/main/CHANGELOG.md).

L’accès distant n’a pas été vérifié avec une carte son réelle.

Binaires Windows non signés. Les empreintes figurent dans `SHA256SUMS.txt`.
