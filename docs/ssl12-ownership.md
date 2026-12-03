# Arbitrage du contrôle SSL 12 sous Windows

L’interface lit le statut et règle les contrôles du module SSL 12 via des opérations dédiées. L’activation de Direct Control passe par une opération distincte, qui vérifie que l’utilisateur a demandé la détection et que les processus SSL 360° sont arrêtés. Le démarrage de SSL 360° exige un état Direct Control désactivé confirmé par le module.

Le service d’arbitrage sérialise ces transitions. Il reçoit des fonctions pour lire et activer le module, confirmer l’arrêt et consigner les actions. Le module de processus gère les opérations Windows de détection, d’arrêt et de lancement. Electron fournit la confirmation au premier plan et vérifie que la demande IPC provient de la fenêtre TimoxVasio. [Service d’arbitrage](../gui/electron/ssl12-ownership.js) · [Processus SSL 360°](../gui/electron/ssl360-processes.js)

Le déplacement de l’arbitrage vers le moteur audio obligerait à redéfinir la coordination avec le module SSL 12 optionnel, la confirmation interactive avant l’arrêt et le contexte de session Windows utilisé pour relancer SSL 360°. Le service reste hébergé dans le processus principal Electron pour cette étape. Il peut être exercé avec des fonctions injectées, sans démarrer le moteur ni arrêter un processus.
