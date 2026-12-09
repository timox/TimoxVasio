# Séquences du pilote TimoxVasio

**Français** | [English](DRIVER_SEQUENCES.en.md)

Cette page décrit les échanges observables entre l'hôte ASIO, la DLL, l'API,
le moteur et le pilote physique. Les diagrammes Mermaid peuvent être rendus
directement par GitHub. Ils distinguent le nombre de canaux annoncé à un hôte
du nombre de canaux réellement alloués et transportés.

## 1. Découverte et allocation ASIO

L'hôte charge le pilote enregistré sous le nom stable `TimoxVasio`, interroge
les capacités, puis choisit les canaux qu'il souhaite ouvrir. La lecture du
profil intervient dans l'instance du pilote avant l'annonce des capacités.

```mermaid
sequenceDiagram
    autonumber
    participant H as Hôte ASIO
    participant D as TimoxVasio.dll / IASIO
    participant S as ApplicationProfileStore
    participant M as Moteur TimoxVasio

    H->>D: "Création de l'instance COM TimoxVasio"
    D->>S: "Résoudre le profil du nom d'exécutable"
    S-->>D: "Comptes d'entrée et de sortie effectifs"
    H->>D: "init(systemHandle)"
    D-->>H: "ASIOTrue (métadonnées, pas de flux audio)"
    H->>D: "getChannels()"
    D-->>H: "inputCount, outputCount du profil"
    loop Pour chaque canal demandé par l'hôte
        H->>D: getChannelInfo(direction, channel 0-based)
    D-->>H: "Nom, direction, format et état du canal"
    end
    H->>D: "createBuffers(liste sparse, frames, callbacks)"
    D->>D: "Vérifier compte, bornes, doublons et taille"
    D->>M: "Attacher le transport et publier les canaux actifs"
    M-->>D: "Confirmation du mapping client"
    D-->>H: "ASE_OK ou erreur ASIO"
```

`init` permet à l'hôte de demander les métadonnées du pilote même lorsque le
moteur audio n'a pas démarré. La création des buffers, elle, a besoin du
transport et de l'horloge du moteur. Les probes de métadonnées n'impliquent
donc pas à elles seules qu'un flux audio fonctionne.

Les bornes sont directionnelles. Avec un compte d'entrée de 255, les indices
valides sont 0–254; l'index 255 est refusé pour cette direction. Les comptes
de sortie sont vérifiés séparément. Les requêtes peuvent être clairsemées, mais
un canal hors limite ou dupliqué dans la même direction est refusé.

## 2. Profil par application via l'API et Swagger/OpenAPI

L'API propose une lecture de la liste complète et un remplacement atomique de
cette liste. Le profil est indexé par le basename de l'exécutable, comparé sans
distinction de casse. Une modification ne change pas une instance ASIO déjà
ouverte : l'hôte doit redémarrer pour interroger le pilote à nouveau.

```mermaid
sequenceDiagram
    autonumber
    participant U as Client API / Swagger UI
    participant A as API HTTP locale
    participant C as AudioController
    participant S as ApplicationProfileStore
    participant H as Hôte ASIO actif
    participant D as Nouvelle instance TimoxVasio

    U->>A: GET /api/v1/application-profiles
    A->>C: Lire les profils
    C->>S: Charger l'état persistant
    S-->>C: Profils explicites
    C-->>A: Profils
    A-->>U: 200 + profiles
    U->>A: PUT /api/v1/application-profiles {profiles: [...]}
    A->>A: Valider noms et comptes 1..256
    A->>C: Remplacer toute la liste
    C->>S: Écriture atomique
    S-->>C: Enregistré
    C-->>A: Profils + restartRequiredClients
    A-->>U: 200 ou erreur structurée
    Note over H: L'instance existante conserve ses comptes annoncés
    U->>H: Fermer puis relancer l'application
    H->>D: Créer une nouvelle instance COM
    D->>S: Résoudre le profil mis à jour
    S-->>D: Nouveau compte effectif
```

La route `PUT` remplace la liste complète; envoyer `profiles: []` retire les
dérogations et applique le défaut 256/256. Le profil initial `mixxx.exe`
255/255 est fourni par défaut lorsque le fichier de profils n'existe pas. Les
modifications enregistrées sont partagées par l'API et la DLL via
`%LOCALAPPDATA%\TimoxVasio\application-profiles.json`. L'API et ses schémas
OpenAPI normatifs sont décrits dans [API.md](API.md) et
[`openapi-v1.json`](../api/openapi-v1.json).

Les comptes valides sont de 1 à 256 inclusivement. Chaque profil contient
`processName`, `inputChannels` et `outputChannels`. L'API renvoie
`restartRequiredClients` pour signaler les clients connectés dont la capacité
effective change. Le redémarrage de l'hôte est manuel; l'API ne ferme aucun
processus.

## 3. Transport et routage audio

Après l'allocation ASIO, les callbacks de chaque application échangent les
échantillons avec leur anneau partagé. Le callback du pilote physique fournit
la cadence de traitement; le moteur applique ensuite le graphe courant.

```mermaid
sequenceDiagram
    autonumber
    participant P as Callback ASIO physique
    participant E as Moteur / RoutingGraph
    participant RA as Anneau partagé A
    participant DA as Instance TimoxVasio A
    participant A as Application A / callback ASIO
    participant RB as Anneau partagé B
    participant DB as Instance TimoxVasio B
    participant B as Application B / callback ASIO

    P->>E: Callback physique (frames, entrées)
    E->>RA: Lire le bloc de sorties A disponible
    E->>RB: Lire le bloc de sorties B disponible
    E->>E: Appliquer routes, gains et mute
    E->>P: Écrire les sorties physiques routées
    E->>RA: Publier les entrées virtuelles routées
    E->>DA: Signaler le bloc d'entrée prêt
    DA->>A: Appeler bufferSwitch / bufferSwitchTimeInfo
    A->>DA: Lire entrées et produire sorties dans ASIO buffers
    DA->>RA: Publier les sorties A pour un callback moteur suivant
    E->>RB: Publier les entrées virtuelles routées
    E->>DB: Signaler le bloc d'entrée prêt
    DB->>B: Appeler bufferSwitch / bufferSwitchTimeInfo
    B->>DB: Lire entrées et produire sorties dans ASIO buffers
    DB->>RB: Publier les sorties B pour un callback moteur suivant
```

À chaque callback physique, le moteur lit les blocs de sortie client déjà
disponibles, applique le graphe, remplit les sorties physiques, écrit les
entrées virtuelles dans les mappings puis réveille les callbacks clients. Le
callback client lit ses entrées ASIO, laisse l'application produire ses
sorties, puis publie celles-ci pour un callback moteur suivant. Les callbacks
ne communiquent pas directement entre applications : ils passent par le moteur
et le graphe. Le moteur traite les canaux actifs déclarés à l'allocation.

### Chronologie d'un cycle d'horloge

Le schéma ci-dessous place les mêmes étapes sur l'axe du temps, pour un
bloc de 256 frames à 48 kHz, soit 5,33 ms entre deux ticks de la carte. Il
suit un seul bloc, noté `k`, depuis l'application jusqu'à la carte.

![Chronologie d'un cycle d'horloge : au tick k, le callback du moteur lit les anneaux de sortie des applications, applique le graphe, écrit les sorties de la carte, écrit les anneaux d'entrée et signale les applications ; le pilote TimoxVasio copie l'anneau dans les tampons ASIO, appelle bufferSwitch, recopie les sorties dans l'anneau ; le bloc produit est lu par le moteur au tick suivant.](images/asio-clock-cycle-fr.svg)

Lecture du schéma :

1. **Tick.** La carte physique a fini de jouer une moitié de ses tampons et
   appelle `bufferSwitch` en désignant l'autre moitié. C'est la seule
   cadence du système : ni le moteur ni les applications n'ont d'horloge
   propre.
2. **Callback moteur, étapes ① à ④.** Sur le thread de la carte, le moteur
   lit dans l'anneau de sortie de chaque application le bloc produit au cycle
   précédent, applique le graphe (gain, mute, somme), copie les destinations
   physiques dans la moitié de tampon libérée par la carte, écrit les
   destinations virtuelles dans l'anneau d'entrée de chaque application et
   signale son pilote. L'ensemble prend quelques dizaines de microsecondes.
3. **Pilote TimoxVasio, étapes ① à ③.** Dans le processus de l'application,
   le thread du pilote attendait ce signal. Il copie le bloc de l'anneau
   d'entrée vers les tampons ASIO d'entrée, appelle le `bufferSwitch` de
   l'application avec l'indice de la moitié courante, puis recopie les
   tampons ASIO de sortie vers l'anneau de sortie et inverse l'indice.
4. **Attente.** Le bloc `k` reste dans l'anneau de sortie jusqu'au tick
   `k+1`, où le moteur le lit et l'écrit dans la carte ; la carte le joue
   pendant le cycle `k+1`. Il y a donc un bloc de latence par sens, constant.
5. **Dépassement.** Si l'application n'a pas rendu son bloc avant le tick
   `k+1`, le moteur lit des zéros, incrémente le compteur d'underrun et
   continue : les autres applications et la carte ne sont pas interrompues.

Un canal ASIO n'est pas une file d'attente : c'est une paire de tampons de
taille fixe par canal, créée par `createBuffers`, dont le matériel utilise une
moitié pendant que le logiciel remplit l'autre. La file est l'anneau partagé
de TimoxVasio : un tampon circulaire en mémoire partagée de 16 384 frames,
entrelacé sur les canaux réellement ouverts, avec un compteur d'écriture et un
compteur de lecture dont la position est prise modulo la capacité. Il n'y a
ni allocation ni verrou : chaque côté n'écrit que son compteur, et les
compteurs d'underrun et d'overrun publiés par l'API mesurent les décalages.

Les profils ne redimensionnent pas les anneaux : chaque client conserve un
transport pouvant contenir jusqu'à 256 canaux par direction. Ils limitent
uniquement ce que l'application est autorisée à découvrir et à allouer. Ainsi,
deux applications ayant des profils différents peuvent communiquer sur les
canaux communs rendus actifs et reliés par des routes API.

## 4. Séquence pertinente pour une PR Mixxx

Le contournement TimoxVasio annonce 255 canaux à `mixxx.exe`; il ne prouve pas
que 256 est représentable par Mixxx. La version stable étudiée reçoit un
compte depuis ASIO/PortAudio, le convertit dans son type `ChannelCount`, puis
filtre les valeurs invalides lors de l'inventaire. À 256, le type 8 bits
observé dans cette révision produit la valeur sentinelle invalide 0.

```mermaid
sequenceDiagram
    autonumber
    participant T as TimoxVasio
    participant PA as PortAudio ASIO
    participant SD as SoundDevicePortAudio
    participant CC as mixxx::audio::ChannelCount
    participant SM as SoundManager

    T-->>PA: ASIO getChannels = 256/256
    PA-->>SD: maxInputChannels/maxOutputChannels = 256
    SD->>CC: Construire ChannelCount depuis int(256)
    Note over CC: Dans la révision stable étudiée : uint8_t max=255
    CC-->>SD: Valeur invalide (0)
    SD->>SM: Publier capacités converties
    SM->>SM: Écarter le périphérique sans capacité valide
```

Ce diagramme décrit le chemin constaté dans le commit Mixxx identifié dans
[la note de compatibilité](mixxx-256-channel-compatibility.md). Pour une PR
Mixxx, joindre le commit exact, les lignes/source du type et de la conversion,
la trace PortAudio recevant 256, puis un test ciblé qui couvre 255, 256 et la
capacité supérieure rejetée ou représentée. Une correction générique doit
préserver 256 dans le type et les chemins de découverte/sélection/allocation;
le profil 255 côté TimoxVasio est un contournement pour la version stable, pas
une preuve de conformité Mixxx à 256 canaux.

## 5. Conventions d'index

```mermaid
flowchart LR
    subgraph ASIO[Compte renvoyé par getChannels]
        C255["255 canaux<br/>indices 0 … 254"]
        C256["256 canaux<br/>indices 0 … 255"]
    end
    subgraph API[Numérotation des endpoints API]
        A1["Premier canal : 1"]
        A256["Canal 256 : 256"]
    end
    C255 -->|l'index 0 devient canal API 1| A1
    C256 -->|l'index 255 devient canal API 256| A256
```

ASIO `channelNum` est indexé à partir de zéro; les identifiants d'extrémité
publiés par l'API utilisent des numéros à partir de un. Le mapping conserve
l'identité du canal et ne signifie pas que l'index 255 existe dans un profil
annonçant 255 canaux.

## 6. Démarrage et arrêt

Les deux schémas suivants placent sur une ligne de vie par thread les
séquences de démarrage et d'arrêt. Les threads sont ceux du schéma
« Threads et synchronisation » de [STRUCTURE.md](STRUCTURE.md) : E1 à E5
dans le moteur, T1 et T2 dans l'application, Control à part. Les primitives
S1 à S12 y sont décrites.

![Séquence de démarrage : Control lance le moteur ; le thread principal démarre la découverte, le worker (fenêtre ASIO, profils, configuration, carte) et l'API, publie api.ready ; Control se connecte en WebSocket ; une application initialise la DLL, est attachée par la découverte, crée ses tampons, le worker réconcilie et acquitte, l'application démarre et le callback de la carte cadence le pilote.](images/startup-sequence-fr.svg)

### Démarrage

1. **Control lance le moteur.** Au démarrage, le processus main d'Electron
   tente d'abord de se rattacher à un moteur déjà en cours sur le port
   connu ; sinon il lance `TimoxVirtualAsioEngine.exe` en processus détaché,
   fenêtre cachée, et lit sa sortie standard.
2. **Journal et découverte.** Le thread principal du moteur initialise le
   journal `engine.log`, puis `VasioClientManager::Start` crée le thread de
   découverte, qui lit les clients au démarrage puis à chaque changement signalé
   par un pilote ou à la fin d'un processus client.
3. **Contrôleur.** `AudioController::Start` crée le thread worker et attend
   son événement de démarrage (S10). Le worker crée la fenêtre de messages
   ASIO, instancie l'hôte physique, charge `application-profiles.json`, puis
   `configuration.json` : si une configuration existe, il rouvre la carte
   avec la même séquence qu'un `configuration.apply` (état `stopped` sans
   route, `running` avec routes). Une configuration illisible ou une carte
   absente laissent le moteur en `stopped` avec `lastError`.
4. **API.** `ControlApiServer::Start` lit les documents OpenAPI, énumère les
   pilotes ASIO sans les ouvrir, lie `127.0.0.1` au port demandé (52525,
   ou un port libre) et lance le thread écouteur.
5. **Prêt.** Le thread principal imprime `{"event":"api.ready","port":N}`
   sur la sortie standard, installe le gestionnaire de console et attend
   l'événement d'arrêt (S9). Toute erreur avant ce point arrête les
   composants déjà démarrés et termine le processus avec un code non nul.
6. **Connexion de Control.** Control lit `api.ready`, ouvre la WebSocket
   avec le sous-protocole `vasio.api.v1` et reçoit aussitôt `engine.status`,
   `devices.changed` et `audio.stereoPairs.changed`, puis les changements
   d'état dès qu'ils se produisent et, s'il y est abonné, les mesures toutes les
   500 ms.
7. **Initialisation de la DLL.** L'hôte instancie le pilote COM et appelle
   `init`. La DLL crée le mapping de contrôle et l'événement, publie l'état
   `Initialized` et le format demandé, signale le changement au moteur et attend
   son attachement 2,5 s au plus. Sans moteur, `init` renvoie tout
   de même `ASIOTrue` pour rester énumérable ; c'est `createBuffers` qui
   refusera.
8. **Attachement.** Réveillée par ce signal, la découverte ouvre le mapping du
   nouveau processus, y écrit la fréquence et la taille de bloc préférées,
   puis `engineAttached = 1`. `init` renvoie avec la fréquence du moteur.
9. **Tampons.** L'hôte lit les voies annoncées (profil par exécutable) et
   appelle `createBuffers` : la DLL alloue ses tampons, publie une nouvelle
   époque audio (section `Audio-…-<époque>`) et l'état `BuffersReady`.
10. **Réconciliation.** Le worker, réveillé par le changement de client, voit la nouvelle
    génération : il construit le runtime, le permute à chaud (S6) ou, si la
    carte n'est pas encore démarrée, l'ouvre et la démarre, puis acquitte la
    génération avec la fréquence et le bloc confirmés
    (`AckAudioGeneration`). L'API publie `engine.status` et
    `devices.changed`.
11. **Démarrage de l'application.** `start` attend cet acquittement 2,5 s au
    plus, crée le thread du pilote et publie `Running`. Dès lors le callback
    de la carte écrit l'anneau d'entrée et signale S1 à chaque bloc ; le
    thread du pilote appelle le `bufferSwitch` de l'application et publie
    les sorties.

![Séquences d'arrêt : fermeture d'une application, arrêt audio à la demande refusé tant qu'un client est attaché, fermeture de Control qui laisse le moteur tourner, et arrêt du processus moteur par la console qui ferme l'API, le contrôleur, la carte et détache les clients.](images/shutdown-sequence-fr.svg)

### Arrêt

Les quatre arrêts sont indépendants ; aucun n'entraîne les autres.

12. **Une application se ferme.** `stop` positionne `running_`, signale S1 et
    rejoint le thread du pilote, puis publie `Stopped`. `disposeBuffers`
    retire l'époque audio. La destruction de l'objet COM publie `Detached`.
    Si le format change pendant que l'application tourne, le thread du
    pilote s'arrête de lui-même et le pool Windows livre
    `kAsioResetRequest` à l'hôte.
13. **Détachement.** Au scan suivant, la découverte ne trouve plus la DLL
    dans le processus (ou le processus a disparu) : elle écrit
    `engineAttached = 0`, signale S1 et retire le client. Le worker
    réconcilie : les routes de l'application restent dans
    `configuredRoutes` en attente, et le graphe est recompilé sans elles.
14. **Arrêt audio à la demande.** `engine.stop` est refusé avec
    `ENGINE_CLIENTS_CONNECTED` tant qu'un client est attaché. Sinon le worker
    passe en `reconfiguring`, retire le runtime du slot, arrête la carte,
    attend la quiescence du callback, ferme la carte et publie `stopped`.
    La configuration est conservée ; `engine.start` la réapplique.
15. **Fermeture de Control.** `before-quit` ferme la WebSocket et détache
    les tuyaux du processus moteur (`unref`) sans l'arrêter. Le moteur
    continue à servir l'API et les applications ; un prochain Control s'y
    rattache (étape 1).
16. **Arrêt du processus moteur.** Il n'existe pas de commande API pour
    arrêter le processus : seuls Ctrl+C, Ctrl+Break, la fermeture de la
    console et l'arrêt de Windows signalent S9. Le thread principal arrête
    alors l'API (connexions fermées, écouteur rejoint ; Control reçoit
    `disconnect`), le contrôleur (worker réveillé par S4, runtime retiré,
    carte arrêtée et fermée, fenêtre détruite, thread rejoint), puis la
    découverte (thread rejoint, `engineAttached = 0` et S1 pour chaque
    client, de sorte que leur thread du pilote constate le détachement et
    s'arrête). Il écrit « Engine process stopped » et quitte.
