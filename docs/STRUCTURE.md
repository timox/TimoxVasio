# Structure du moteur TimoxVasio

**Français** | [English](STRUCTURE.en.md)

## Architecture active

`TimoxVasio.dll` est l’unique pilote ASIO virtuel. Sa capacité est de 256 entrées et 256 sorties ; il annonce à chaque client le nombre de canaux que le moteur lui fixe (valeur globale `defaultClientChannels`, nombres mémorisés par nom d’exécutable ou nœud d’un profil appliqué), et chaque client choisit ses canaux avec `createBuffers`. Le moteur identifie les clients par PID et heure de création du processus (`processStart`), jamais par nom d’exécutable, et maintient un mapping partagé versionné par client.

```mermaid
flowchart LR
    Host[Applications ASIO] --> Driver[TimoxVasio.dll]
    Driver <--> Mapping[Mapping audio partagé par PID]
    Mapping <--> Engine[TimoxVirtualAsioEngine.exe]
    Engine <--> Physical[Hôte ASIO physique]
    Engine <--> API[API HTTP et WebSocket]
    GUI[Timox VASIO Control] <--> API
```

Le pilote ASIO physique sélectionné fournit l’horloge, la fréquence et la taille de buffer. `PhysicalAsioHost` crée des buffers uniquement pour les canaux physiques référencés par les routes; les index matériels sont conservés dans le graphe.

## Composants

Le produit comporte trois composants distincts : le pilote ASIO virtuel
`TimoxVasio.dll`, le moteur `TimoxVirtualAsioEngine.exe` et l’interface
Electron `Timox VASIO Control`. L’interface configure le moteur par l’API
documentée; les applications audio chargent le pilote ASIO.

- `src/vasio_driver.cpp` et `src/audio_transport.cpp` : contrat ASIO, allocation client et transport partagé 256/256.
- `src/vasio_client_manager.cpp` : découverte et snapshots des clients actifs.
- `src/physical_asio_host.cpp` : énumération, capacités après application du taux, buffers matériels routés et callback physique.
- `src/audio_routing_runtime.cpp` et `src/routing_graph.cpp` : endpoints actifs et traitement des trois types de liaisons.
- `src/audio_controller.cpp` : reconfiguration arrêtée, validation du matériel et publication des états.
- `src/control_api_server.cpp` : inventaire, configuration et événements HTTP/WebSocket.
- `gui/electron/` et `gui/src/` : interface cliente de l’API documentée.

## Espaces mémoire

Le schéma ci-dessous situe chaque espace mémoire du système. Chaque boîte
indique son type (mémoire privée, section partagée, objet noyau, tampons du
pilote de la carte, fichier), les acteurs qui l'écrivent et la lisent, et sa
dimension ; les numéros renvoient aux détails qui suivent. Les exemples
chiffrés correspondent à une application stéréo avec des blocs de 256 frames.

![Espaces mémoire de TimoxVasio, numérotés de 1 à 16 : tampons ASIO, bloc de transport et voies annoncées dans le processus de l'application ; mapping de contrôle, événement et mapping audio en mémoire partagée Windows ; état du contrôleur, tampons de travail, plans, plans de conversion, tampons ASIO de la carte, graphe compilé et mesures dans le processus moteur ; configuration, profils-graphes et journal sur disque. Chaque boîte porte son type, ses acteurs et sa dimension.](images/memory-spaces-fr.svg)

Cinq acteurs touchent ces espaces :

- **C, callback de la carte.** Le thread du pilote ASIO physique appelle
  `bufferSwitch` ; `PhysicalAsioHost` convertit les tampons de la carte puis
  `AudioRoutingRuntime::Process` lit les anneaux, applique le graphe et écrit
  les anneaux. C'est le seul code temps réel du moteur.
- **P, thread du pilote dans l'application.** Créé par `TimoxVasio.dll` dans
  le processus hôte, il attend l'événement, copie l'anneau d'entrée vers les
  tampons ASIO, appelle le `bufferSwitch` de l'application, puis recopie les
  sorties vers l'anneau. L'application ne travaille que dans cet appel.
- **W, worker du contrôleur.** Le thread d'`AudioController` qui applique les
  configurations, ouvre la carte, compile le graphe et le publie, et écrit les
  fichiers.
- **A, threads de l'API.** Les threads HTTP et WebSocket de
  `ControlApiServer`, qui lisent les snapshots et les mesures et déposent
  les commandes dans la file du worker.
- **D, pilote de la carte.** Le matériel et son pilote, qui lisent et
  remplissent leurs propres tampons ASIO pendant que C travaille sur l'autre
  moitié.

Processus de l'application (hôte ASIO et `TimoxVasio.dll`) :

1. **Tampons ASIO du pilote.** Pour chaque voie demandée par `createBuffers`,
   deux tampons de `bufferFrames` échantillons float32, un par voie
   (planaires), que P et l'application alternent. P seul les touche, puisque
   le `bufferSwitch` de l'application s'exécute sur ce thread. Dimension :
   voies × 2 × frames × 4 o, soit 4 Kio pour une application stéréo.
2. **Bloc de transport.** Tampon entrelacé qui sert de copie entre les
   tampons ASIO planaires et les anneaux partagés entrelacés ; c'est ici que
   se fait la transposition (voir « Entrelacé ou planaire » plus bas). P seul.
   Dimension : frames × max(voies d'entrée, voies de sortie) × 4 o, soit
   2 Kio pour deux voies.
3. **Voies annoncées.** Nombres d'entrées et de sorties annoncés à l'hôte,
   lus par P dans le mapping de contrôle (4) à l'initialisation de la DLL,
   puis comparés pendant le flux : un changement arrête le thread du pilote
   et demande un reset à l'hôte. Deux entiers.

Mémoire partagée Windows (sections nommées `Local\VASIO-<type>-v10-<pid>-<pilote>-<création>`) :

4. **Mapping de contrôle « Map ».** Une section par application, pour toute
   sa session : état du client, format demandé et confirmé, nombres de voies
   annoncés (écrits par W avant l'attachement), masques de voies actives,
   compteurs d'underrun et d'overrun, mesures d'étape. P et W y
   écrivent des champs disjoints par opérations atomiques ; C lit l'époque
   et l'attachement à chaque bloc, A et les outils en lecture seule
   (`vasio-status`) lisent l'état. Environ 2,6 Kio, soit une page.
5. **Événement « Event ».** Objet noyau à remise à zéro automatique. C le
   signale après avoir déposé un bloc dans l'anneau d'entrée ; P l'attend.
6. **Mapping audio « Audio-…-<époque> ».** Une section par application et
   par `createBuffers` ; l'ancienne époque est démappée quand la suivante est
   publiée. Elle contient les tables de voies actives (2 × 256 × u16), deux
   anneaux entrelacés de 16 384 frames × 256 voies float32 (16 Mio chacun)
   et un index de blocs mesurés (16 384 × 40 o = 640 Kio). Chaque anneau a
   exactement un écrivain et un lecteur : P écrit l'anneau application vers
   moteur que C lit ; C écrit l'anneau moteur vers application que P lit.
   Environ 34 Mo engagés par application ; seules voies actives ×
   16 384 frames sont réellement utilisées.

Processus moteur (`TimoxVirtualAsioEngine.exe`) :

7. **État du contrôleur et file de commandes.** Snapshot d'état, historique
   d'événements et file des commandes vers le worker. Sous mutex : W écrit,
   A lit ; la file a n producteurs (A) et un consommateur (W). Borné par
   l'historique conservé. La configuration (14) et les profils-graphes (15)
   passent par ici.
8. **Tampons de travail.** Par client, `clientOutput` et `clientInput` :
   copies entrelacées du bloc lu dans l'anneau et du bloc à y écrire. C seul ;
   alloués hors callback, jamais réalloués. Dimension : voies × frames × 4 o
   par sens, soit 2 Kio × 2 pour deux voies.
9. **Plans source et destination.** Une ligne de `bufferFrames` par endpoint,
   physiques et virtuels actifs confondus, en planaire : c'est la forme sur
   laquelle le graphe applique gains et sommes. C seul. Dimension :
   endpoints × frames × 4 o × 2, soit 8 Kio × 2 pour deux voies de carte et
   deux voies d'application dans chaque sens.
10. **Plans de conversion.** Dans `PhysicalAsioHost`, une ligne float32 par
    voie routée de la carte, dans laquelle C convertit depuis et vers le type
    natif de la carte. C seul. Dimension : voies routées × frames × 4 o par
    sens.
11. **Tampons ASIO de la carte.** Alloués par le pilote de la carte dans son
    type natif, deux par voie routée. D utilise une moitié pendant que C
    remplit ou lit l'autre ; le tick les échange. Dimension : 2 × frames ×
    taille native par voie routée.
12. **Graphe compilé et `RealtimeCallbackSlot`.** Routes compilées en
    {source, destination, gain linéaire, mute}, immuables après
    `RoutingGraph::Create`. C les lit sans verrou ; W remplace le runtime
    entier par un pointeur atomique puis attend la quiescence avant de
    détruire l'ancien. Quelques dizaines d'octets par route.
13. **Mesures.** Crête par endpoint en `atomic<float>`, banques doubles de
    compteurs d'étape, sommes de corrélation. C écrit ; A lit à environ 2 Hz.
    Dimension : endpoints × 4 o plus des compteurs fixes.

Disque (`%LOCALAPPDATA%\TimoxVasio`) :

14. **`configuration.json`.** Pilote physique, fréquence, taille de bloc,
    `defaultClientChannels` et routes (ports virtuels sous
    `<pid>@<processStart>`). W l'écrit par remplacement atomique du fichier et le lit au
    démarrage du moteur. Quelques Kio.
15. **`profile-graphs.json`.** Catalogue des profils-graphes. W l'écrit sur
    `PUT` / `DELETE /api/v1/profiles/{id}` en gardant la version précédente
    dans `profile-graphs.json.previous`, et le lit pour le catalogue et
    l'application d'un profil. La DLL ne le lit jamais. Quelques Kio. Les
    fichiers d'une version précédente (`application-profiles.json`, routes
    sans identité de processus) sont mis de côté en `.pre-profile-graphs.bak`.
16. **`logs\engine.log`.** Journal du moteur et quatre archives par rotation.
    W et A écrivent, jamais C ni P ; A le lit pour `GET /api/v1/diagnostics`.

### Entrelacé ou planaire

Deux dispositions coexistent, et chacune sert un besoin différent.

- **Planaire** (1, 9, 10, 11) : un tableau par voie, les frames à la suite.
  C'est la forme d'ASIO, qui donne un tampon par voie, et la forme la plus
  efficace pour le graphe : appliquer un gain ou sommer deux voies parcourt
  une ligne contiguë, et une voie absente ne coûte rien.
- **Entrelacé** (2, 6, 8) : les voies d'une même frame sont contiguës
  (`f0v0 f0v1 f1v0 f1v1 …`), avec un pas égal au nombre de voies actives.
  C'est la forme des anneaux partagés, pour trois raisons. Un bloc de
  `bufferFrames` pour toutes les voies est une seule zone contiguë, donc une
  seule copie par bloc (deux au passage du bout de l'anneau) au lieu d'une par
  voie. Un seul couple de compteurs écriture et lecture suffit pour toutes les
  voies, donc les voies d'une application ne peuvent pas se décaler l'une par
  rapport à l'autre, et un bloc est soit entièrement présent, soit absent. La
  capacité de l'anneau ne dépend pas du nombre de voies : 16 384 frames quel
  que soit le pas, et une application qui n'ouvre que deux voies n'occupe que
  deux voies par frame.

Les blocs de transport (2) et les tampons de travail (8) sont les deux
endroits où se fait la transposition entre ces formes, une fois de chaque
côté de l'anneau, hors de tout verrou.

Deux règles traversent cette carte. Tout ce que touche C (6, 8, 9, 10, 11,
12, 13) est alloué avant lui et n'est jamais réalloué pendant qu'il tourne ;
les remplacements passent par une permutation de pointeur et une attente de
quiescence. Chaque anneau partagé (6) n'a qu'un écrivain et qu'un lecteur,
ce qui permet de se passer de verrou : chaque côté ne modifie que son propre
compteur.

## Threads et synchronisation

Le schéma ci-dessous recense les threads de chaque processus et les
primitives par lesquelles ils se synchronisent. Les flèches vont du côté qui
signale, écrit ou publie vers le côté qui attend ou lit.

![Threads et synchronisation de TimoxVasio : dans chaque application, le thread de l'hôte, le thread du pilote et le pool Windows ; dans le moteur, le callback de la carte, le worker du contrôleur, la découverte des clients, les threads de l'API, les tâches par commande et le thread principal ; entre eux, événements Win32, anneaux et atomiques sans verrou, mutex, file de commandes avec futur et scrutation.](images/threads-sync-fr.svg)

Threads dans chaque application (`TimoxVasio.dll`) :

- **T1, thread de l'hôte.** Le thread sur lequel l'application appelle les
  méthodes COM du pilote : `init`, `createBuffers`, `start`, `stop`. Il ne
  bloque jamais indéfiniment sur une primitive du moteur : `init` attend
  l'événement S1, que le moteur signale en l'attachant (S3), pendant 2,5 s au
  plus, et `start` attend de la même façon l'acquittement de la génération
  audio. `stop` positionne `running_`, signale l'événement S1 pour réveiller
  T2 et le rejoint (S11).
- **T2, thread du pilote.** Créé par `start`. À chaque tour il attend S1 avec
  un délai de 250 ms, vérifie que le moteur est toujours attaché et que le
  format n'a pas changé, puis, tant qu'un bloc complet est disponible dans
  l'anneau d'entrée (S2), copie vers les tampons ASIO, appelle le
  `bufferSwitch` de l'application et publie les sorties dans l'anneau de
  sortie. Si le format change, il s'arrête de lui-même.
- **T3, pool de threads Windows.** `QueueUserWorkItem` sert à deux tâches
  ponctuelles que T2 ne peut pas faire lui-même : livrer `kAsioResetRequest`
  à l'hôte hors du thread audio, et rejoindre T2 après son arrêt spontané
  pour libérer la référence COM qu'il détenait.

Threads du moteur (`TimoxVirtualAsioEngine.exe`) :

- **E1, thread principal.** Démarre E3, E2 puis E5, publie `api.ready` sur la
  sortie standard et attend l'événement d'arrêt (S9). Il arrête ensuite les
  trois composants dans l'ordre inverse.
- **E2, worker du contrôleur.** Seul thread autorisé à ouvrir la carte,
  compiler le graphe, écrire les fichiers et publier l'état. Sa boucle
  attend sans délai sur `MsgWaitForMultipleObjectsEx`, jamais sur une
  minuterie : tâches dans la file S4, changement de client signalé par E3,
  événement de pont WASAPI, de processus ou de session, changement de
  périphérique Windows, modification des pilotes ASIO dans le registre, ou
  message de la fenêtre ASIO (certains pilotes en ont besoin). Il réconcilie
  alors les routes avec les clients présents par permutation à chaud. Les
  fenêtres de santé de buffer et de mesure d'étape sont prises à la lecture :
  la première lecture ouvre la fenêtre, une lecture au moins 5 s plus tard la
  ferme.
- **E3, découverte des clients.** Lit les clients au démarrage, puis
  seulement quand un client signale un changement (événement
  `Local\VASIO-EngineChange-v9`, signalé par le pilote à chaque changement
  d'état ASIO) ou quand Windows signale la fin de son processus. Il ouvre
  alors le mapping de contrôle des nouveaux clients, les marque attachés
  (S3) et détache ceux dont le processus a disparu, dont le PID a été
  recyclé ou qui ont libéré le pilote. La liste est protégée par le mutex des clients (S8).
- **E4, callback de la carte.** Thread créé et cadencé par le pilote ASIO
  physique. Il n'attend jamais : il lit les anneaux disponibles (S2),
  applique le graphe, écrit les anneaux, signale S1 pour chaque client,
  dépose ses mesures dans des atomiques (S7) et lit l'époque et
  l'attachement dans S3. Il accède au runtime courant par le slot de
  callback (S6).
- **E5, threads de l'API.** Un thread écouteur `cpp-httplib` accepte les
  connexions et les confie à un pool d'au moins huit threads. Une requête
  HTTP lit un snapshot (S5), les mesures (S7) ou le journal. Une connexion
  WebSocket occupe un thread du pool pour toute sa durée : lecture avec un
  délai de 100 ms, envoi des changements d'état à chaque tour, mesures toutes
  les 500 ms, inventaire si changé, corrélation toutes les 100 ms.
- **E6, tâche par commande.** Chaque commande WebSocket est exécutée dans un
  `std::async` pour que la boucle de la connexion continue à relayer les
  changements d'état pendant que la commande attend le worker via S4 (elle
  scrute le futur toutes les 10 ms).
- **C, Timox VASIO Control.** Processus séparé : le processus main d'Electron
  lance le moteur, ouvre une connexion WebSocket (S12) vers E5 et la
  rouvre si elle tombe ; le renderer ne parle qu'au main par IPC.

Primitives de synchronisation :

- **S1, événement de bloc.** Objet noyau `Local\VASIO-Event-…` à remise à
  zéro automatique. E4 le signale après avoir écrit l'anneau d'entrée ; T2
  l'attend. E3 le signale aussi lorsqu'il détache un client, pour que T2 se
  réveille et constate la perte du moteur.
- **S2, anneaux SPSC.** Deux anneaux par application dans le mapping audio,
  chacun avec un compteur d'écriture et un compteur de lecture modifiés par
  opérations `Interlocked`. Un seul écrivain et un seul lecteur par anneau,
  donc aucun verrou.
- **S3, mapping de contrôle.** Champs partagés modifiés par opérations
  atomiques : T1 publie l'état et le format demandé, E3 l'attachement, E2 le
  format confirmé et l'acquittement de génération, E4 lit l'époque courante
  à chaque bloc, T1 scrute l'attachement et l'acquittement.
- **S4, file de commandes et futur.** `AudioController::Invoke` empaquette la
  tâche dans un `packaged_task`, la pousse dans une `deque` protégée par
  mutex, signale un événement à remise à zéro automatique, puis bloque sur le
  futur. E2 vide la file à chaque réveil. L'appelant (E5 ou E6) attend donc la
  fin effective de sa commande ; `Start` et `Stop` du contrôleur attendent de
  la même façon l'événement de démarrage (S10).
- **S5, mutex d'état.** Protège le snapshot d'état et l'historique
  d'événements : E2 écrit, E5 lit (`Snapshot`, `EventsSince`). Deux mutex
  voisins protègent de la même façon la santé de buffer et la fenêtre de
  mesures.
- **S6, slot de callback.** `RealtimeCallbackSlot` : un pointeur atomique vers
  le runtime courant et un compteur de callbacks en cours. E2 publie le
  nouveau pointeur puis attend que le compteur retombe à zéro (`Sleep(1)` en
  boucle) avant de détruire l'ancien runtime ; E4 ne fait qu'un chargement
  atomique.
- **S7, atomiques de mesure.** Crêtes par endpoint, compteurs de cadence de
  la carte, banques doubles de compteurs d'étape, sommes de corrélation,
  drapeau de changement de fréquence. E4 écrit ; E2 et E5 lisent ou
  consomment. Les banques doubles utilisent une génération et un compteur
  d'entrées en cours pour qu'E2 puisse remettre une banque à zéro sans
  perdre une écriture d'E4.
- **S8, mutex des clients.** Protège la liste des clients de E3. Les lecteurs
  (E2, E5) obtiennent une copie de `shared_ptr` vers chaque mapping, ce qui
  en fixe la durée de vie le temps de construire un runtime ou un snapshot.
- **S9, événement d'arrêt.** Événement manuel signalé par le gestionnaire de
  console (Ctrl+C, fermeture) ou par une demande d'arrêt reçue par E5 ; E1
  l'attend.
- **S10, événement de démarrage.** Événement manuel signalé par E2 une fois
  sa fenêtre créée et sa configuration restaurée ; `AudioController::Start`
  l'attend avant de rendre la main à E1.
- **S11, `running_` et mutex du thread.** Dans la DLL, un atomique `running_`
  et un mutex protègent la création et la jonction de T2 depuis T1 ou T3 ;
  une variable `thread_local` empêche T2 de tenter de se rejoindre lui-même.
- **S12, WebSocket.** Connexion locale entre Control et E5, avec un
  sous-protocole déclaré ; les commandes portent un identifiant et sont
  acquittées une à une.

Trois règles résument ce schéma. E4 et T2 ne prennent jamais de mutex ni
n'attendent un autre thread : ils ne touchent que des atomiques, des anneaux
et un événement. Tout ce qui modifie la configuration passe par E2, en série,
par la file S4. Les threads de l'API ne bloquent que sur des mutex courts ou
sur le futur d'une commande qu'ils ont eux-mêmes soumise.

## Artefacts et contrats

- DLL pilote : `TimoxVasio.dll` ; cible CMake : `TimoxVasio`.
- Moteur : `TimoxVirtualAsioEngine.exe` ; cible CMake : `TimoxVirtualAsioEngine`.
- Contrat API : [API.md](API.md), [openapi-v1.json](../api/openapi-v1.json) et [schemas/api-v1.json](../api/schemas/api-v1.json).
