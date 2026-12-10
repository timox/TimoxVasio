# Spécification — Application automatique des profils de graphe

Date : 10 décembre 2026. Destinataire : un agent qui travaille dans ce dépôt.

## Message à donner à l'agent

> Lis `AGENTS.md` puis `docs/plans/2026-12-10-spec-application-automatique-profils.md`.
> Ta mission est une **étude de conception, sans code de production** : établir dans quelles conditions le moteur TimoxVasio peut appliquer **automatiquement** un profil de graphe sauvegardé, et dans quelles conditions il ne doit pas le faire.
> Vérifie chaque affirmation de la section « Existant » dans le code avant de t'en servir, et corrige-la si elle est fausse.
> Livre le document décrit dans « Livrable », dans `docs/plans/`, sur une branche dédiée, sans ouvrir de pull request.
> Si une question relève d'un choix de produit, ne la tranche pas : liste-la dans « Questions ouvertes », avec ta recommandation.

## 1. Objectif

Aujourd'hui, l'utilisateur peut construire et sauvegarder son routage à la main. On veut savoir **quand le moteur peut retrouver tout seul le bon profil** et l'appliquer, par exemple au lancement d'une application, sans risquer de router le son au mauvais endroit.

La question à résoudre n'est pas « comment sauvegarder ». C'est : **quelles conditions doivent être réunies pour qu'une application automatique soit sûre, et que fait le moteur quand elles ne le sont pas ?**

## 2. Définitions imposées

- **Profil** : une sauvegarde **manuelle** qui est **un graphe**, c'est-à-dire des nœuds (applications, entrées et sorties physiques, ponts WASAPI, etc.) et des connexions entre leurs ports, avec gain et mute. Un profil n'est pas une simple liste de réglages. Les nombres de canaux par application en font partie, comme propriétés des nœuds.
- **Nœud application** : un client ASIO de TimoxVasio, désigné par une **identité stable** (voir section 4), jamais par son PID.
- **Application automatique** : le moteur active un profil, ou la partie d'un profil qui concerne un nœud, sans action de l'utilisateur à ce moment-là.

## 3. Existant à vérifier

Ces constats viennent d'une lecture du code le 10 décembre 2026. Vérifie chacun.

1. **Un seul graphe sauvegardé.** Les connexions sont enregistrées dans `%LOCALAPPDATA%\TimoxVasio\configuration.json` (`src/audio_configuration_store.cpp`). `configuredRoutes` contient aussi les connexions d'applications absentes (`api/schemas/api-v1.json`). Il n'existe pas de profils multiples ni de scènes.
2. **Identité actuelle d'une application** (`src/persistent_routes.h`) : le nom de l'exécutable en minuscules plus une clé d'instance. La clé vaut `autoN` dans l'ordre d'arrivée (`VasioClientManager::NextIndex`, `src/vasio_client_manager.cpp`), ou `slotN` si elle a été réclamée par `PUT /api/v1/application-instances` avec le PID et l'heure de création du processus. Forme de l'identifiant : `virtual:TimoxVasio:app:<exe>[:<instance>]:<direction>:<canal>`.
3. **Il existe déjà deux applications automatiques :**
   - le nombre de canaux d'un profil d'application est appliqué à l'ouverture du pilote, d'après le seul nom de l'exécutable (`ApplicationProfileStore::EffectiveProfileForExecutable`) ;
   - une connexion sauvegardée s'active dès que les canaux du client existent (`PersistentRoutes::Resolve`). Avant, l'interface affiche « Waiting for channels ».
4. **Le format est imposé.** Quand le moteur tourne, le pilote n'accepte que sa taille de buffer et sa fréquence (`getBufferSize`, `canSampleRate`, `createBuffers` dans `src/vasio_driver.cpp`). C'est une condition de performance voulue : la spécification ne doit pas la remettre en cause.
5. **Ce qu'ASIO ne fournit pas.** ASIO ne transmet aucun nom de client au pilote. En revanche, `TimoxVasio.dll` s'exécute dans le processus de l'application : la DLL peut y lire le chemin de l'exécutable ou une variable d'environnement. Elle partage un état avec le moteur (`ClientStatusV2`, `src/audio_transport_layout.h`). Tout changement de cette structure change `kVersion` (`src/audio_transport.cpp`) et oblige à livrer pilote et moteur ensemble.
6. **Autres sources d'identité déjà présentes :** les rapports `clientRoutings`, qui donnent `clientId`, `displayName` et l'attachement d'un plug-in à son hôte (`hostApplication`) ; la reprise de connexions `connection-recovery.json` (`src/connection_recovery_store.h`) ; le transfert de connexions entre processus (`gui/src/process-connection-transfer.js`).

## 4. Questions auxquelles l'étude doit répondre

### 4.1 Identifier le client avec assez de certitude

- Lister les signaux d'identité disponibles ou faciles à obtenir : nom de l'exécutable, chemin complet, signature de l'éditeur, nom choisi par l'utilisateur dans une variable d'environnement de lancement, processus parent ou hôte de plug-in, `clientId` publié, ordre d'arrivée. Pour chacun, indiquer s'il existe déjà ou ce qu'il coûte (DLL, moteur, version du format partagé).
- Proposer un **niveau de confiance** par combinaison de signaux, et un ordre de correspondance du plus précis au plus large.
- Cas à traiter explicitement :
  - deux instances du même exécutable lancées dans un ordre différent ;
  - deux programmes différents avec le même nom d'exécutable (`python.exe`, `javaw.exe`) ;
  - une application déplacée ou mise à jour (chemin changé) ;
  - un hôte de plug-in ;
  - une application relancée pendant que l'ancienne instance n'a pas encore libéré le pilote.

### 4.2 Conditions d'application automatique

Pour chacune, dire si elle est **nécessaire**, **suffisante** ou **inutile**, et pourquoi :

- confiance d'identité minimale atteinte, et un seul profil candidat (pas d'ambiguïté) ;
- profil marqué par l'utilisateur comme applicable automatiquement ;
- tous les nœuds nécessaires présents (pilote physique, ponts, autres applications), ou application partielle acceptable ;
- aucun conflit avec le graphe en cours : connexions modifiées à la main depuis, brouillon non enregistré (`configurationDirty`), transfert matériel en cours, configuration verrouillée ;
- format compatible : fréquence et buffer du profil égaux à ceux du moteur. Préciser si un profil peut exiger un format, et que faire si le moteur tourne déjà à un autre ;
- nombre de canaux ouverts par le client suffisant pour les ports du profil ;
- idempotence : appliquer deux fois ne change rien ; un redémarrage du moteur ne réapplique pas un profil que l'utilisateur a quitté.

### 4.3 Comportement quand les conditions ne sont pas réunies

Pour chaque condition manquante : appliquer en partie, attendre, proposer à l'utilisateur ou ne rien faire. Préciser ce que l'interface montre, en respectant la règle d'interface d'`AGENTS.md` : action dans le menu contextuel du fond, du processus ou du câble ; détail dans une boîte de dialogue ; rien dans la navigation de gauche ; aucun panneau permanent à côté du graphe.

### 4.4 Priorité et retour arrière

- Ordre de priorité entre plusieurs profils candidats, et entre un profil et le graphe courant.
- Annulation : comment revenir à l'état d'avant une application automatique.
- Journal : ce qui est écrit dans le journal du moteur (`EngineDiagnostics`) à chaque décision, appliquée ou non, avec la raison.

## 5. Inspiration (s'inspirer, pas copier)

Étudier le fonctionnement de PipeWire et de WirePlumber, sans reprendre leur code :
- l'identité par propriétés : `application.name`, `application.process.binary`, `node.name` imposable au lancement par `PIPEWIRE_PROPS` ;
- la restauration des cibles et des liens par correspondance de règles (module `restore-stream` et politiques de liaison de WirePlumber) ;
- le changement de fréquence du graphe seulement au repos (`clock.allowed-rates`).

Pour chaque idée reprise, dire **ce qui change dans TimoxVasio** : clients ASIO, format imposé, un seul pilote physique, absence de nom de client dans ASIO. Écarter explicitement ce qui ne s'applique pas.

## 6. Contraintes

- Aucun code de production. Un prototype jetable de la **règle de correspondance** est permis s'il est isolé et testé (par exemple `tests/` ou `gui/src/*.test.js`). Il est signalé comme prototype.
- Ne pas remettre en cause l'imposition du buffer et de la fréquence.
- Garder la compatibilité avec les connexions déjà sauvegardées (`autoN`, `slotN`) : décrire la migration.
- Signaler tout changement du format partagé entre pilote et moteur, avec son effet sur l'installation (chemin versionné du pilote, `AGENTS.md`).
- Respecter la règle d'interface d'`AGENTS.md`.
- Ne pas modifier l'API publique. Proposer les changements d'API dans le document, avec un extrait de schéma.

## 7. Livrable

Un fichier `docs/plans/AAAA-MM-JJ-conditions-application-automatique-profils.md`, en français, qui contient :

1. L'**existant vérifié** : la section 3, corrigée, avec chemins et lignes.
2. Un **modèle de profil** : schéma JSON du profil-graphe, identité des nœuds, emplacement de stockage, lien avec `configuration.json` et `application-profiles`.
3. Le **tableau des conditions** : condition | nécessaire, suffisante ou inutile | vérifiée par qui (pilote, moteur, interface) | comportement si absente.
4. Un **diagramme de décision** : du client qui arrive à « appliqué », « proposé » ou « ignoré ».
5. Les **cas limites** de la section 4.1, avec le résultat attendu pour chacun.
6. Le **découpage en tâches** d'implémentation, ordonnées, chacune testable, en distinguant ce qui se vérifie hors Windows et ce qui demande Windows et le pilote installé.
7. Les **questions ouvertes**, avec une recommandation pour chacune.

## 8. Critères d'acceptation

- Chaque affirmation sur le code cite un fichier, et a été vérifiée.
- Chaque condition du tableau a une justification et un comportement de repli.
- Les cinq cas limites de 4.1 ont un résultat attendu non ambigu.
- Aucune proposition ne change le format imposé, ni ne viole la règle d'interface.
- Le découpage permet de livrer une première étape utile sans modifier le pilote.
