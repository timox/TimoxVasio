# Utiliser TimoxVasio

**Français** | [English](FONCTIONS.en.md)

Cette page décrit l'interface de [TimoxVasio 1.3.5](https://github.com/timox/TimoxVasio/releases/tag/v1.3.5) (voir le [changelog](../CHANGELOG.md)). L'interface est en anglais. Le rail d'icônes à gauche donne accès aux vues :

| Vue | Usage principal |
| --- | --- |
| Routage | Relier les canaux, ouvrir les menus contextuels des objets et charger les profils. |
| Performance | Consulter les mesures du moteur et le profileur de graphe par client. |
| Audio setup | Choisir le périphérique maître, l’horloge et les nombres de canaux par défaut. |
| Logs | Consulter les journaux du moteur et des commandes de routage. |

## Profils de graphe

Enregistrez le graphe depuis son menu contextuel. Le profil conserve les nœuds, leurs canaux annoncés et les connexions. Le catalogue permet de rechercher, charger et supprimer les profils. Au chargement, choisissez les processus actifs et les pilotes physiques associés aux nœuds, puis appliquez le profil. Validez les adaptations de canaux proposées ; une réinitialisation ASIO par l’application peut être nécessaire.

Les connexions identifient un processus par son PID et son instant de démarrage. Elles ne sont pas restaurées au lancement d’un autre processus portant le même nom. Les anciennes configurations fondées sur le nom sont conservées à part ; recréez-les comme profils manuels. Les types de nœuds non pris en charge sont signalés lors de l’application.

## Performance et réseau

Le profileur présente l’horloge maître et les clients, le coût de leurs callbacks, l’attente et les écarts de format négocié. L’attente ne compte pas comme charge du callback. Les pertes de transport et les échantillons de mesure écartés sont affichés séparément.

Dans la configuration du client réseau, choisissez PWAR ou RTP L24. Pour RTP, utilisez la commande PipeWire proposée par l’interface et vérifiez les adresses et ports des deux machines.

[Notes de version 1.3.5](RELEASE_NOTES_v1.3.5.md) · [API](API_QUICKSTART.md)
