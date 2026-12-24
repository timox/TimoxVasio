# PWAR dans TimoxVasio

Version **0.1.0-alpha.3**, protocole de contrôle **v1**. Ce dossier contient le transport PWAR (PipeWire ASIO Relay), le client ASIO Windows `PwarAsioClient.exe` et le relais Linux pour PipeWire. Il part du projet amont [ripxorip/PWAR](https://github.com/ripxorip/PWAR), commit `ed5b07c44c7635d006422d646d56368600504b3f`. Les modifications de Timox sont dans [`patches/`](patches).

Le client Windows est construit par le [build unifié](../docs/BUILD_UNIFIED_PREVIEW.md) et livré comme module optionnel du Setup. Le moteur le supervise : voir le [contrat de contrôle](client/CONTROL.md) et le [client](client/README.md). [Version et commandes de build](RELEASE.md).

[Deux PC Windows peuvent échanger du son directement](../docs/FONCTIONS.md#pwar-entre-deux-pc-windows). Chaque module PWAR est à la fois client et serveur. Sur chacun, saisissez l’adresse de l’autre. [Recevoir sous Linux le son du PC Windows](../docs/FONCTIONS.md#avec-pipewire-sous-linux).

La version reste en **alpha**. Des interruptions ont été observées lors de certains essais aller-retour.

PWAR est sous GPL-3.0 ; les avis amont restent dans les sources et `LICENSE`. Les licences du SDK ASIO sont dans `deps/asiosdk` et celle de nlohmann JSON (MIT) dans `deps/nlohmann/LICENSE.MIT`. Le build ne télécharge aucune dépendance.
