# Spécification — Choisir entre plusieurs profils d'une même application

Date : 10 décembre 2026. Destinataire : un agent qui travaille dans ce dépôt.

## Message à donner à l'agent

> Lis `AGENTS.md`, puis `docs/plans/2026-12-10-conditions-application-automatique-profils.md` (l'étude précédente et ses décisions, section 10), puis cette spécification `docs/plans/2026-12-10-spec-choix-entre-profils.md`.
> Ta mission est une **étude de conception, sans code de production** : quand plusieurs profils de graphe correspondent à la même application, comment le moteur choisit-il le bon, en examinant **tout ce qui décrit un profil** ?
> Vérifie dans le code chaque information que tu utilises.
> Livre le document décrit dans « Livrable » dans `docs/plans/`, et étends le prototype `gui/src/graph-profile-policy.prototype.js` avec ses tests. Ne crée pas de pull request.
> Si une question relève d'un choix de produit, ne la tranche pas : liste-la dans « Questions ouvertes », avec ta recommandation.

## 1. Contexte

L'étude précédente établit quand le moteur peut appliquer **un** profil automatiquement. Quand plusieurs profils automatiques correspondent au même client, elle se contente de les proposer à l'utilisateur.

L'utilisateur a refusé la règle « un seul profil automatique par application ». Exemple : Reaper a un profil « concert » (carte SSL 12, pont vers le casque, Mixxx lancé) et un profil « studio » (autre carte, autre format, pas de Mixxx). Le moteur doit pouvoir reconnaître la situation et choisir lui-même, **sans nom de lancement**.

Décisions déjà prises, à respecter (section 10 de l'étude) :
- chemin changé : appliquer avec un message ;
- mode exclusif : manuel seulement ;
- pas d'attente de toutes les applications du profil ;
- canaux écrits à l'enregistrement du profil ;
- correction préalable de la réattribution du numéro d'instance.

## 2. Questions à résoudre

### 2.1 Inventaire de ce qui décrit un profil

Dresser la liste **exhaustive** des informations qui décrivent un profil et la situation au moment du choix, en vérifiant dans le code ce qui existe déjà. Pour chacune, indiquer d'où vient la valeur (fichier, API, Windows), si elle est connue à l'arrivée du client ou plus tard, et si elle est stable.

Pistes, à vérifier et à compléter :
- **identité de l'ancre** : nom, chemin, nom de lancement, `slotN` ;
- **matériel** : pilote ASIO physique sélectionné ou présent, ses canaux, l'horloge (`clockSource`, matériel ou logicielle) ;
- **format** : fréquence et taille de buffer du moteur ;
- **périphériques Windows** : ponts WASAPI configurés, périphériques présents (`endpointId`, `defaultRole`), audio natif ;
- **autres applications** : celles du profil déjà lancées, et celles qui ne le sont pas ;
- **graphe courant** : connexions déjà en place, part des arêtes du profil déjà présentes ;
- **historique** : dernier profil appliqué à cette application, date d'utilisation, révision ;
- **canaux** ouverts par le client ;
- toute autre information trouvée dans le code (par exemple `clientRoutings`, attachement de plug-in).

### 2.2 Règle de choix

Proposer une règle qui compare les candidats à partir de ces informations, et la justifier. Par exemple : critères éliminatoires, puis score de correspondance, puis départage. Préciser :
- ce qui **élimine** un profil (matériel absent, format différent…) et ce qui le **favorise** seulement ;
- comment éviter qu'un critère faible l'emporte sur un critère fort ;
- l'écart minimal entre deux candidats pour choisir sans demander, et ce qui se passe en dessous (proposition à l'utilisateur) ;
- le moment du choix : à l'arrivée du client, ou après un court délai pour laisser arriver les autres applications et les périphériques. Préciser le délai et ce qui se passe si la situation change ensuite ;
- si un profil déjà appliqué peut être remplacé par un meilleur quand la situation change. Sinon, pourquoi.

### 2.3 Lisibilité pour l'utilisateur

L'utilisateur doit comprendre pourquoi un profil a été choisi : texte du message, entrée du journal du moteur (`EngineDiagnostics`), détail dans une boîte de dialogue ouverte depuis le menu contextuel du processus. Respecter la règle d'interface d'`AGENTS.md`.

Dire aussi comment l'utilisateur rend un profil plus spécifique quand le moteur se trompe : critères ajoutés au profil, priorité manuelle, etc.

## 3. Contraintes

- Aucun code de production. Étendre seulement le prototype et ses tests (`gui/src/graph-profile-policy.prototype*.js`).
- Le format reste imposé par le moteur : un profil ne le change jamais automatiquement.
- Appliquer n'ajoute que des connexions.
- L'ordre de lancement n'est jamais un signal d'identité.
- La première étape doit fonctionner sans modifier le pilote.
- S'inspirer de PipeWire et WirePlumber (règles `stream.rules`, priorités de nœuds, `priority.session`) ou d'autres outils (qpwgraph, gestionnaires de session JACK), sans copier. Dire ce qui change dans TimoxVasio.

## 4. Livrable

Un fichier `docs/plans/AAAA-MM-JJ-choix-entre-profils.md`, en français, qui contient :
1. l'**inventaire** de la section 2.1, sous forme de tableau : information | source dans le code | connue quand | stable ou non | rôle (élimine, favorise, inutile) ;
2. la **règle de choix**, avec un pseudo-code ;
3. au moins **six scénarios** chiffrés, dont le cas concert/studio ci-dessus, deux profils presque à égalité, une carte débranchée et un périphérique Windows qui arrive après l'application, avec la décision attendue ;
4. la mise à jour du **diagramme de décision** de l'étude précédente ;
5. les **modifications du modèle de profil** (champs ajoutés) et l'extrait de schéma JSON ;
6. les **tâches** ajoutées ou modifiées par rapport au découpage T1 à T8 ;
7. les **questions ouvertes**, avec une recommandation pour chacune.

## 5. Critères d'acceptation

- Chaque information de l'inventaire cite sa source dans le code, et a été vérifiée.
- Chaque scénario a une décision attendue unique, et il est couvert par un test du prototype.
- Tous les tests du prototype passent : `cd gui && CI=true npx react-scripts test --watchAll=false src/graph-profile-policy.prototype.test.js`.
- Aucune proposition ne change le format du moteur ni ne viole la règle d'interface.
