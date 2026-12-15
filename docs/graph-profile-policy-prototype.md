# Tests du prototype de sélection des profils

Ces scénarios concernent uniquement le [prototype JavaScript](../gui/src/graph-profile-policy.prototype.js) et ses [tests](../gui/src/graph-profile-policy.prototype.test.js). Dans le [moteur distribué](FONCTIONS.md), l’utilisateur charge les profils manuellement.

## Choix du profil

Situation commune :
- Reaper est installé dans `C:\Program Files\REAPER (x64)\reaper.exe`, signé « Cockos Incorporated » ;
- Mixxx est installé dans `C:\Program Files\Mixxx\mixxx.exe`, signé ;
- canaux par défaut : 8/8.

Les profils :

| Profil | Format | Nœuds (hors ancre Reaper 8/8) |
|---|---|---|
| concert | 48 000 Hz / 256 | sortie physique `ssl12` (2 canaux, requise), Mixxx (facultatif) |
| studio | 96 000 Hz / 128 | sortie physique `babyface` (8 canaux, requise) |
| nomade | aucun | Mixxx (facultatif) |
| répétition | aucun | sortie physique `ssl12` (2, requise) |
| mix A, mix B | aucun | sortie physique `ssl12` (2, requise) |
| streaming | aucun | rendu WASAPI `{headset-usb}` (requis) |

| # | Situation | Évaluation | Décision attendue | Test |
|---|---|---|---|---|
| S1 | **Concert** : SSL 12 en marche à 48 000 / 256 (12 canaux), Reaper et Mixxx lancés | concert : h1 a1 ; studio : `format-differs` | **Appliquer concert**, Mixxx et `ssl12` liés | `S1 concert…` |
| S2 | **Studio** : Babyface en marche à 96 000 / 128, Reaper seul | concert : `format-differs` (sans format : `hardware-absent`) ; studio : h1 a0 | **Appliquer studio** | `S2 studio…` |
| S3 | **Quasi-égalité** : SSL 12 à 48 000, Reaper seul ; mix A et mix B ne diffèrent que par leurs connexions | h1 a0 contre h1 a0 | **Proposer mix A et mix B** (`several-profiles`). Avec Q3 adopté et une priorité 5 sur mix B : appliquer mix B | `S3 near tie…` |
| S4 | **Carte débranchée** : SSL 12 absente, moteur sur horloge logicielle à 48 000 / 256 ; Reaper et Mixxx lancés | concert : `hardware-absent` ; studio : `format-differs` ; nomade : h0 a1 | **Appliquer nomade**. Sans nomade : ne rien appliquer (`no-eligible-profile`, journalisé) | `S4 card unplugged…` |
| S5 | **Périphérique Windows après l'application** : seul streaming ; le casque est branché après Reaper | t0 : `device-absent`, en attente ; t1 (`OnDeviceAdded`) : h1 | **Attendre**, puis **appliquer streaming** à l'arrivée du casque | `S5 Windows device…` |
| S6 | **Ordre de lancement** : concert (sans format) et répétition ; Reaper avant ou après Mixxx | Reaper seul : h1 a0 contre h1 a0 → proposition ; Mixxx arrive, proposition sans réponse : concert h1 a1 | **Appliquer concert**, quel que soit l'ordre | `S6 launch order…` |
| S7 | **Meilleur profil après application** : nomade appliqué sous horloge logicielle, puis l'utilisateur démarre la SSL 12 | concert h1 a1 > nomade h0 a1 | **Proposer concert** (`better-profile-available`), sans rien remplacer | `S7 a better profile…` |
| S8 | Reaper portable dans `D:\Portable\REAPER\` (même éditeur), ou exécutable non signé sans empreinte enregistrée | niveau 1 (`path-changed`, `file-unknown`) | **Proposer** (`identity-uncertain`) | `S8 the name alone…` |
| S9 | Deux instances de Reaper du même chemin | niveau −1 | **Proposer** ; au départ de l'une : **appliquer** | `S9 two instances…` |
| S10 | Studio seul, Babyface en marche à 48 000 / 256 | `format-differs` | **Proposer**, sans changer le format | `S10 …another format` |
| S11 | `python.exe` marqué générique | niveau 0 (`generic-executable`) | **Proposer** ; avec un nom de lancement (étape 2) : appliquer | `S11 a generic executable…` |
| S12 | Reconfiguration, transfert matériel, ou application en attente pour ce processus | — | **Attendre**, puis réévaluer à la fin | `S12 reconfiguration…` |

## Identification du processus

1. Si deux instances démarrent dans un autre ordre, utiliser leur nom de lancement explicite ou proposer un choix.
2. Distinguer les exécutables homonymes par leur chemin et leur fichier.
3. Demander confirmation après déplacement ou mise à jour du programme.
4. Identifier le processus qui charge le pilote, indépendamment de son parent.
5. Lors d’une relance, attendre la fin de l’ancienne instance.
