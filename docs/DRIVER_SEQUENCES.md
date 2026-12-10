# Séquences du pilote TimoxVasio

**Français** | [English](DRIVER_SEQUENCES.en.md)

Cette page décrit les échanges observables entre l'hôte ASIO, la DLL, l'API,
le moteur et le pilote physique. Les diagrammes Mermaid peuvent être rendus
directement par GitHub. Ils distinguent le nombre de canaux annoncé à un hôte
du nombre de canaux réellement alloués et transportés.

## 1. Découverte et allocation ASIO

L'hôte charge le pilote enregistré sous le nom stable `TimoxVasio`, interroge
les capacités, puis choisit les canaux qu'il souhaite ouvrir. Le nombre de
canaux annoncé vient du moteur : il l'écrit dans le mapping de contrôle avant
d'attacher le client, et la DLL le lit à l'attachement. Aucun nom d'exécutable
n'intervient.

```mermaid
sequenceDiagram
    autonumber
    participant H as Hôte ASIO
    participant D as TimoxVasio.dll / IASIO
    participant M as Moteur TimoxVasio

    H->>D: "Création de l'instance COM TimoxVasio"
    H->>D: "init(systemHandle)"
    D->>M: "Mapping de contrôle créé, attente de l'attachement"
    M->>D: "Comptes annoncés écrits, puis engineAttached = 1"
    D->>D: "Lire les comptes annoncés"
    D-->>H: "ASIOTrue (métadonnées, pas de flux audio)"
    H->>D: "getChannels()"
    D-->>H: "inputCount, outputCount annoncés par le moteur"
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

## 2. Nombre de canaux annoncé par le moteur

Sans profil appliqué, le moteur annonce à chaque client la valeur globale
`defaultClientChannels` (8/8 par défaut, 1 à 256), réglée par
`configuration.apply` et enregistrée dans `configuration.json`. Un profil
appliqué à la main impose à un processus lié, désigné par `pid` et
`processStart`, les nombres de canaux de son nœud ; ce réglage dure tant que ce
processus vit, même s'il recrée le pilote. Si un nombre annoncé change pendant
que l'hôte joue, la DLL arrête son thread et demande une fois à l'hôte une
réinitialisation (`kAsioResetRequest`) ; l'hôte rappelle alors `init` et
`getChannels`. Sans moteur attaché, la DLL garde 256/256.

```mermaid
sequenceDiagram
    autonumber
    participant U as Client API / Timox VASIO Control
    participant A as API HTTP / WebSocket locale
    participant C as AudioController / VasioClientManager
    participant D as Instance TimoxVasio (dans l'hôte)
    participant H as Hôte ASIO

    U->>A: configuration.apply {defaultClientChannels}
    A->>C: Valider 1..256, enregistrer
    C->>D: Comptes annoncés des clients sans réglage propre
    U->>A: POST /api/v1/profiles/{id}/apply {bindings}
    A->>C: Contrôler liaisons, nom, canaux, extrémités
    C-->>A: 409 PROFILE_ADAPTATION_REQUIRED + proposalId
    A-->>U: Nombres actuels et imposés par nœud
    U->>A: Même requête + acceptProposalId
    A->>C: Imposer les comptes du nœud au processus lié
    C->>D: Comptes annoncés du nœud
    D->>H: kAsioResetRequest (si l'hôte joue)
    H->>D: init, getChannels, createBuffers
    C->>C: Canaux ouverts : créer les connexions du profil
```

L'API et ses schémas OpenAPI normatifs sont décrits dans [API.md](API.md) et
[`openapi-v1.json`](../api/openapi-v1.json). Les anciens profils par nom
d'exécutable (`application-profiles.json`) ne sont plus lus : le moteur les
renomme en `application-profiles.json.pre-profile-graphs.bak` au démarrage.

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

Les nombres annoncés ne redimensionnent pas les anneaux : chaque client
conserve un transport pouvant contenir jusqu'à 256 canaux par direction. Ils
limitent uniquement ce que l'application est autorisée à découvrir et à
allouer. Ainsi, deux applications avec des nombres annoncés différents peuvent
communiquer sur les canaux communs rendus actifs et reliés par des routes API.

## 4. Séquence pertinente pour une PR Mixxx

Annoncer 255 canaux à Mixxx (valeur globale ou profil appliqué à son
processus) contourne le problème ; cela ne prouve pas que 256 est
représentable par Mixxx. TimoxVasio n'applique plus de valeur particulière
d'après le nom `mixxx.exe`. La version stable étudiée reçoit un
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
annoncer 255 canaux côté TimoxVasio est un contournement pour la version
stable, pas une preuve de conformité Mixxx à 256 canaux.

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
l'identité du canal et ne signifie pas que l'index 255 existe pour un client
auquel le moteur annonce 255 canaux.

## 6. Démarrage et arrêt

Les deux schémas suivants placent sur une ligne de vie par thread les
séquences de démarrage et d'arrêt. Les threads sont ceux du schéma
« Threads et synchronisation » de [STRUCTURE.md](STRUCTURE.md) : E1 à E5
dans le moteur, T1 et T2 dans l'application, Control à part. Les primitives
S1 à S12 y sont décrites.

![Séquence de démarrage : Control lance le moteur ; le thread principal démarre la découverte, le worker (fenêtre ASIO, configuration, carte) et l'API, publie api.ready ; Control se connecte en WebSocket ; une application initialise la DLL, est attachée par la découverte, crée ses tampons, le worker réconcilie et acquitte, l'application démarre et le callback de la carte cadence le pilote.](images/startup-sequence-fr.svg)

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
   ASIO, instancie l'hôte physique, renomme un ancien
   `application-profiles.json` en `.pre-profile-graphs.bak` sans le lire, puis
   charge `configuration.json` : il écarte les routes sans identité de
   processus (copie `.pre-profile-graphs.bak` d'abord), détruit celles d'un
   processus terminé, annonce `defaultClientChannels` et, si une configuration
   existe, rouvre la carte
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
