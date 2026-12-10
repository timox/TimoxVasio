# PWAR dans TimoxVasio

Version **0.1.0-alpha.1**, protocole de contrôle **v1**. Ce dossier contient le transport PWAR (PipeWire ASIO Relay), le client ASIO Windows `PwarAsioClient.exe` et les backends Linux PipeWire. Il part du projet amont [ripxorip/PWAR](https://github.com/ripxorip/PWAR), commit `ed5b07c44c7635d006422d646d56368600504b3f`. Les modifications de Timox sont dans [`patches/`](patches).

Le client Windows est construit par le [build unifié](../docs/BUILD_UNIFIED_PREVIEW.md) et livré comme module optionnel du Setup. Le moteur le supervise : voir le [contrat de contrôle](client/CONTROL.md) et le [client](client/README.md). [Version et commandes de build](RELEASE.md).

L'aller-retour audio observé reste discontinu : PWAR n'est **pas qualifié comme stable**.

PWAR est sous GPL-3.0 ; les avis amont restent dans les sources et `LICENSE`. Les licences du SDK ASIO sont dans `deps/asiosdk` et celle de nlohmann JSON (MIT) dans `deps/nlohmann/LICENSE.MIT`. Le build ne télécharge aucune dépendance.
