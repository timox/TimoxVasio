# Module SSL 12 facultatif — conception

## Intention

Garder TimoxVasio centré sur le pilote ASIO et le routage audio. Le contrôle propre à la SSL 12 devient un module compagnon distinct, choisi pendant l’installation.

## Objectifs et limites

- Le moteur TimoxVasio ne compile ni protocole, ni transport USB, ni API propre à la SSL 12.
- Le module SSL 12 possède sa communication matérielle, son API locale et son interface dédiée.
- L’installateur permet d’inclure ou d’omettre le module ; l’installation du cœur et du pilote reste indépendante.
- Le module peut consulter l’API générique de TimoxVasio pour afficher les routes audio, mais le moteur ne connaît pas le module.
- Le pilote ASIO 1.2.7, son enregistrement et le transport audio restent inchangés.
- Cette étape produit une préversion de test ; elle ne publie ni ne remplace la version stable.

## Approches

1. **Deux moteurs sélectionnables** — réutilise `TIMOX_ENABLE_SSL12`, mais maintient le choix de fonctionnalité dans le moteur et double le binaire.
2. **DLL chargée par le moteur** — sépare les fichiers, mais garde une dépendance d’exécution et une API d’extension dans le cœur.
3. **Processus compagnon indépendant (retenu)** — le module possède le transport matériel, l’API et l’interface ; l’intégration avec le moteur est limitée à son API audio publique.

## Architecture retenue

Extraire le contrôle SSL 12 de `TimoxVirtualAsioEngine.exe` vers un exécutable local dédié. Déplacer le panneau SSL 12 vers l’interface compagnon. L’installateur ajoute le compagnon seulement si l’option est sélectionnée ; l’option sera décochée par défaut pour garder l’installation de base centrée sur TimoxVasio. Le module et le moteur ont des cycles de démarrage et d’arrêt indépendants ; l’absence du module ne change ni l’API générique ni le démarrage du moteur. Le compagnon peut lire l’état générique du moteur pour les informations de routage, mais le contrôle matériel ne passe jamais par le moteur.

## Contraintes

- Liaison locale uniquement pour l’API du module.
- Pas d’installation ou de modification du logiciel SSL tiers.
- Ne pas supprimer les préférences SSL 12 existantes sans migration ; documenter leur emplacement et préserver leur format.
- Aucun accès au matériel pendant les builds ou validations automatisées.
