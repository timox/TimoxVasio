# Patch bay MIDI 1.0

[Français](MIDI_PATCHBAY.md) | [English](MIDI_PATCHBAY.en.md)

Le moteur relie des ports MIDI 1.0 entre eux, comme un patch bay matériel. Il s'appuie sur **Windows MIDI Services** (préversion 12) mais reste **exclusivement MIDI 1.0** : seuls les appareils MIDI 1.0 sont listés, les endpoints MIDI 2.0 sont ignorés, et seuls les messages MIDI 1.0 circulent. ASIO ne transporte pas le MIDI : ces ports sont distincts du pilote audio.

## Bridge temporel audio–MIDI

Le bridge est un **routeur MIDI virtuel facultatif**, représenté sur la frontière du domaine synchronisé dans le graphe MIDI. Les appareils et applications MIDI ordinaires restent à l'extérieur. Depuis le menu contextuel du module, affecter leurs ports au bridge : chaque affectation expose un port interne, sans créer de périphérique Windows supplémentaire. Câbler ensuite ces ports internes entre eux. Les liens d'affectation matérialisent les passages de frontière ; ils ne sont pas des routes MIDI supplémentaires.

À l'entrée, le message et son horodatage Windows sont encapsulés avec une position en échantillons et la génération de la référence audio courante. À la sortie, le message est décapsulé et son émission MIDI ordinaire programmée avec la même référence. Les filtres, transpositions et changements de canal restent applicables aux connexions internes. Les événements déjà en retard partent immédiatement : aucun bloc audio d'attente n'est ajouté au jeu en direct.

Les connexions directes entre ports ordinaires restent indépendantes du bridge. Désactiver le module conserve ses affectations et ses connexions, mais suspend ses passages synchronisés. Sans référence audio en marche, il attend ; les événements entrants ne sont pas conservés pour une lecture ultérieure. Les connexions directes continuent. Une affectation utilisée par une connexion interne doit être déconnectée avant sa suppression.

La configuration optionnelle est `bridge: { enabled, ports: [{ id, name, portId }] }` ; son absence conserve les anciens routages directs. Les ports absents restent affectés et inactifs jusqu'à leur retour. La synchronisation ne garantit pas l'instant où un appareil externe produira du son : les latences USB/DIN et de synthèse restent à mesurer. Le module reste absent des builds configurés avec `TIMOX_ENABLE_WINDOWS_MIDI_SERVICES=OFF`.

## Ports

| Identifiant | Rôle |
|---|---|
| `midi:bridge:<id>` | Représentation interne d'un port ordinaire affecté au routeur virtuel. Son identifiant externe est indiqué par `endpointId` dans le statut. |
| `midi:virtual:<id>` | Port d'application créé par le moteur, un par application : « <nom> In » (l'appli envoie au patch bay) et « <nom> Out » (le patch bay envoie à l'appli), chacun activable séparément. |
| `midi:port:<groupe>:<id Windows>` | Un port d'un appareil MIDI 1.0 (interface USB ou pilote MIDI 1.0 existant). Les endpoints MIDI 2.0 natifs (appareils MIDI 2.0, réseau MIDI 2.0, ports virtuels d'autres applications) ne sont pas proposés. |

Windows MIDI Services représente chaque port MIDI 1.0 d'un appareil par un **groupe** (1 à 16) de son endpoint. Une interface à 4 ports donne donc `midi:port:1:…` à `midi:port:4:…`. L'API indique pour chaque port son nom (celui affiché aux applications MIDI 1.0), s'il peut servir de source (`source`, MIDI In) et de destination (`destination`, MIDI Out). Le sens vient des blocs de fonction de l'appareil, ou de ses blocs de terminaux de groupe USB.

Les ports d’application sont facultatifs. Chaque sens est un **Basic MIDI 1.0 Loopback** distinct de Windows MIDI Services, un vrai port MIDI 1.0. Le moteur ne crée jamais de port MIDI 2.0 (appareil virtuel UMP) : ces ports font planter certaines applications MIDI 1.0.

- « <nom> In » (`input`, activé par défaut) : l'application y envoie, le moteur ne fait que le lire. Le port peut alors servir de source.
- « <nom> Out » (`output`, activé par défaut) : le moteur y écrit, l'application le lit. Le port peut alors servir de destination.

Au moins un des deux doit être activé. Activer ou désactiver un sens ne touche pas l'autre : l'application garde le port resté ouvert. Les routes qui utilisent un sens désactivé restent configurées mais inactives.

Un loopback renvoie à ses lecteurs tout ce qu'on y écrit. Avec un seul sens par loopback, le moteur ne reçoit jamais ses propres messages. Le nom est limité à 24 caractères ASCII et l'identifiant à 24 caractères, car ils forment les identifiants uniques `tx-<id>-in` et `tx-<id>-out` (32 caractères au plus). Ces identifiants stables permettent aux applications de retrouver les ports après un redémarrage du moteur. Les loopbacks sont temporaires : ils disparaissent quand le service MIDI redémarre, et le moteur réutilise ceux qu'il a laissés s'il a été arrêté brutalement. La protection anti-boucle de Windows reste active : si une application renvoie « Out » vers « In », Windows coupe le loopback.

Le moteur n'ouvre un endpoint que si une route active utilise l'un de ses ports. Une seule connexion porte tous les ports de l'endpoint. Les autres applications peuvent l'utiliser en même temps : Windows MIDI Services est multiclient.

## Routes

Une route relie un port source à un port destination. Plusieurs routes peuvent partir d'une même source (duplication) ou arriver sur une même destination (fusion). Options, toutes facultatives :

- `channels` : canaux source acceptés (1 à 16, tous par défaut) ;
- `messages` : types acceptés par la connexion. Le menu du câble ouvre « MIDI connection properties », où choisir les canaux 1 à 16 et les messages séparément. La liste comprend Note Off, Note On, pression polyphonique, Control Change, Program Change, pression de canal, Pitch Bend, SysEx, MTC Quarter Frame, position et sélection de morceau, Tune Request, Clock, Start, Continue, Stop, Active Sensing, System Reset, RPN et NRPN ;
- `outputChannel` : réécrit le canal ;
- `transpose` : décalage en demi-tons. Une note qui sortirait de 0 à 127 est ignorée, à l'enclenchement comme au relâchement, pour qu'aucune note ne reste bloquée ;
- `enabled` : désactive la route sans la supprimer.

Une route reste inactive si sa source ne peut pas émettre, si sa destination ne peut pas recevoir, ou si l'un des ports est absent. Une route d'un port vers lui-même est refusée. Le moteur ne détecte pas les boucles qui passent par une application qui renvoie son entrée vers sa sortie (MIDI thru).

Seuls les messages MIDI 1.0 circulent. Tout autre message (MIDI 2.0, utilitaire, flux UMP, données flexibles) est ignoré ; il n'y a aucune conversion MIDI 2.0.

Le filtre de canal s’applique aux messages de canal. Les messages système sont filtrés selon leur type. Un Note On de vélocité zéro est classé avec Note Off et transmis avec son encodage d’origine. Pour un instrument qui joue des notes, conserver aussi Note Off évite de laisser des notes actives.

Les sélecteurs RPN et NRPN ainsi que les messages Data Entry, Data Increment et Data Decrement associés sont classés par port source et par canal. Les anciens filtres `notes`, `controlChange`, `systemCommon` et `systemRealtime` couvrent toujours leur groupe complet. « Connect », « Disconnect », « Receive » et « Send » décrivent des événements d’observation. [Table MIDI 1.0 des contrôleurs](https://midi.org/midi-1-0-control-change-messages)

Le routage s'exécute sur les threads de réception de Windows MIDI Services, jamais dans le callback audio. Il ne fait aucune allocation, et le graphe est remplacé d'un bloc à chaque changement de configuration.

## Observation et topologie

### Distribuer une horloge à plusieurs sorties MIDI

Les cartes MIDI et audio restent séparées. Seule la référence temporelle passe du moteur audio au MIDI. Démarrez ASIO sur la carte de votre choix. Dans MIDI, ouvrez **Detect MIDI clocks…** pour écouter les entrées MIDI 1.0 partagées ou déjà ouvertes. Choisissez une source active dont le tempo est mesuré, cochez les sorties puis cliquez sur **Route corrected clock**. Fermer la fenêtre libère l’écoute temporaire. Les routes et moniteurs déjà actifs sont conservés.

Chaque nouvelle liaison transporte uniquement MIDI Clock (F8, 24 ticks par noire). Vérifiez qu’une autre application n’envoie pas déjà son horloge à la sortie. Si une liaison existe, utilisez les propriétés du câble. La source conserve un seul historique temporel pour tous les participants. Chaque tick reçoit une position en échantillons et une échéance communes, y compris pour une sortie qui rejoint le groupe en cours de jeu. Un redémarrage de l’horloge réinitialise cet historique. La latence physique des appareils et des câbles peut encore varier.

Pour simuler une source, choisissez **Engine clock** en mode manuel puis **Route engine clock**. Réglez le tempo et commandez le démarrage ou l’arrêt depuis le bloc Engine clock. Le générateur suit la référence active et fonctionne aussi avec l’horloge logicielle. Ajouter une liaison ne démarre pas le générateur.

### Capture passive

Sur une source MIDI 1.0 existante, choisir **Monitor incoming MIDI…** dans le menu contextuel. Le moteur ouvre ou réutilise son entrée. Aucune route, aucun loopback ni aucune horloge audio ne sont nécessaires. Les autres applications peuvent continuer à utiliser le port s’il accepte le partage. Un lien de session indique l’ouverture du port. Il ne permet ni d’attribuer un paquet à un processus, ni de lire les envois privés vers une sortie.

**Show timing** affiche l’horodatage de Windows MIDI Services converti en nanosecondes monotones (`service`) ou, à défaut, l’heure monotone locale de réception (`arrival`). Lorsque la référence audio fonctionne, le moniteur et le bridge partagent la même position arrondie en échantillons et la même génération d’horloge. Comparer les positions au sein d’une même génération. Une ligne groupée affiche l’heure du dernier paquet.

Le moteur conserve 1 024 paquets par port surveillé. Control interroge le moteur toutes les 250 ms, même panneau replié. **Remove** arrête la surveillance. Le compteur de pertes signale les paquets écrasés entre deux lectures. Il ne détecte pas les pertes en amont du moteur. L’affichage conserve les 1 024 derniers paquets en mémoire et présente initialement 64 lignes.

Pour une lecture incrémentale, utiliser `GET /api/v1/midi?observe=1&monitor=midi:port:1:usb&after=42:midi:port:1:usb`. Répéter ces paramètres pour chaque source. Commencer à zéro puis reprendre au dernier numéro de séquence par port. Sans `after`, chaque port renvoie jusqu’à 64 paquets. La chaîne décimale `eventNs` préserve la précision. Les champs `frame` et `generation` valent `null` en l’absence de référence audio active.

### Topologie

- chaque port d'application devient un adhérent `application` avec un nœud `midiApplicationPort` ; chaque appareil MIDI 1.0 devient un adhérent `device` avec un nœud `midiDevice` ;
- chaque route devient un lien `medium=midi` entre deux nœuds, « appliqué » seulement quand la route est active ;
- le moteur compte, par port, les messages reçus et envoyés avec l'heure du dernier message, et par route les messages transmis et filtrés. Un message qui arrive sans route est quand même compté.

### Activité et horloge

Le moteur lui-même n'est pas dessiné comme une application reliée aux appareils : ce rattachement indiquait seulement qu'il avait ouvert leur endpoint, et pouvait être confondu avec une route. Des tags sur les ports indiquent les usages connus : `Timox · Monitor`, `Timox · Route source`, `Timox · Route destination`, `Timox · Clock route`, entrée de tempo/MIDI Learn, ou `Bridge assigned`. Source et destination sont affichées du côté correspondant du port. Une route inactive est indiquée comme configurée, et une affectation ne signifie pas que le bridge transmet des messages.

Si l'API signale seulement une ouverture sans permettre d'en préciser le motif, le tag reste `Timox · Port open`. On ne déduit jamais « Monitor » d'une simple ouverture. Les autres applications conservent leurs liens de session observés ; le survol d'un tag en explique la portée.

Une horloge MIDI envoie 24 ticks (F8) par noire, soit 48 messages par seconde à 120 BPM : compter tous les messages ferait croire qu'un port joue en permanence. Le moteur sépare donc, pour chaque port :

- `activity` : tous les messages MIDI 1.0 sauf les ticks d'horloge et l'active sensing (FE). Un témoin d'activité doit se baser sur `activity.lastUnixMs` ;
- `clock` : nombre de ticks, horloge en marche (un tick il y a moins d'une seconde), tempo mesuré (`bpm`, moyenne glissante sur les intervalles entre ticks), dernier transport reçu (start, continue, stop) ;
- `activeSensing` : messages de présence envoyés par certains appareils.

**Émetteur d'une horloge.** Une horloge MIDI 1.0 ne contient aucune adresse d'expéditeur : seul le port d'arrivée l'identifie. `engine.observations.midi.clockSources` liste ces ports avec leur tempo.

Un cas trompeur reste : le moteur transmet l'horloge d'un port A vers une application B, et B la renvoie sur son « In » (MIDI thru). B ressemble alors à une source. Quand le moteur envoie lui-même de l'horloge à un port qui en émet, il marque ce port `echoSuspected` : c'est probablement un écho, pas une vraie source.

Les compteurs apparaissent dans `engine.observations.midi`. Limite : un loopback ne révèle pas quel processus l'ouvre. L'adhérent est le port d'application configuré, pas un processus prouvé.

## Horloge de référence et dérive

L'**horloge de référence** est l'horloge qui cadence le graphe audio (`engine.clockSource`) : le pilote ASIO physique, la sortie WASAPI en l’absence de pilote ASIO externe ou l’horloge logicielle du moteur. Elle sert de base de temps à tout le MIDI du moteur. Il ne faut pas la confondre avec les rôles maître/esclave d'une horloge MIDI : ceux-ci disent qui envoie les ticks, alors que l'horloge de référence dit sur quelle échelle de temps ils sont placés.

Une carte a sa propre fréquence réelle, légèrement différente de sa valeur nominale (48 000 Hz) et des temporisateurs de Windows : quelques dizaines de ppm, soit environ 0,1 s par heure. Un MIDI cadencé par les temporisateurs Windows dériverait donc par rapport à l'audio. Le moteur ne s'y rabat jamais.

- **Mesure.** À chaque buffer, l'horloge de référence publie sa position d'échantillons :
  - en ASIO, la position fournie par le pilote (`samplePosition`), et non un compte de callbacks qui manquerait les buffers perdus ;
  - en WASAPI, la position de lecture et son horodatage fournis par `IAudioClock::GetPosition`,
  - avec l'horloge logicielle, l'échéancier du bloc.

  Chaque position est associée à l'instant du compteur de performance Windows (QPC). Une régression linéaire sur environ 30 s donne la fréquence réelle de l'horloge de référence (`referenceClock.measuredSampleRate`) et son écart en ppm. Le compteur sert uniquement à convertir un instant en échantillons en horodatage d'envoi. La mesure est disponible après environ 2 s. `referenceClock.source` vaut `asio`, `software`, ou `none` quand elle ne tourne pas.
- **Horloge du moteur** (`midi:clock:engine`).
  - Le moteur génère une horloge MIDI en comptant les échantillons de l'horloge de référence. Chaque tick (24 par noire) est placé à son instant en échantillons, converti en horodatage avec la fréquence mesurée, puis envoyé à l'avance. Windows MIDI Services l'émet à l'heure dite : cette horloge ne dérive jamais de l'audio.
  - On la route comme n'importe quelle source.
  - `PUT /api/v1/midi/clock` règle le tempo (`bpm`, enregistré) et le transport (`start`, `stop`, `continue`, envoyés aux destinations).
  - `start` et `continue` exigent une horloge de référence en marche (`409 NO_REFERENCE_CLOCK`).
  - Si l'horloge de référence s'arrête, l'horloge du moteur attend (`waitingForReferenceClock`) sans envoyer de tick, puis repart dès qu'elle revient.
- **Horloge entrante recalée** (`reclock: true` sur une route).
  - Les ticks reçus d'une appli ou d'un appareil ne sont plus transmis à leur arrivée : le patch bay les réémet sur une grille régulière en échantillons de l'horloge de référence.
  - Une régression sur les 48 derniers ticks (deux temps) prédit la place de chaque tick ; il est envoyé à cet instant plus 2 ms de marge.
  - Il y a exactement un tick en sortie par tick en entrée : le tempo et la position des temps de la source sont conservés, la correction vise à réduire la gigue USB et Windows.
  - Start, stop et continue passent tels quels et remettent la grille à zéro.
  - Sans horloge de référence en marche, les ticks sont transmis tels quels.
- **Mesure du tempo.** Le tempo affiché pour un port est mesuré en échantillons de l'horloge de référence, par régression sur les 48 derniers ticks : c'est le tempo que l'enregistrement audio montrera.

Une horloge entrante dont l'oscillateur est indépendant de l'horloge de référence (une boîte à rythmes avec son propre quartz) garde son propre tempo : le recalage supprime sa gigue, pas l'écart de fréquence entre les deux oscillateurs. L'horloge du moteur, elle, est construite sur l'horloge de référence et n'a pas cet écart.

## API

- `GET /api/v1/midi` relit la liste des ports MIDI 1.0 et rouvre les ports routés qui sont revenus (appareil rebranché). Il renvoie ensuite les ports, la configuration et, pour chaque route, `active`, `forwarded` et `filtered`.
- `GET /api/v1/midi?observe=1` est utilisé par le graphe pour détecter les changements. Il conserve les connexions et les compteurs si les endpoints et leurs directions restent identiques. Dans la barre MIDI, l’inventaire sert à placer les blocs. Les endpoints reliés et ceux où le moteur observe du trafic ou une horloge MIDI restent visibles.
- `PUT /api/v1/midi/configuration` remplace la configuration complète, l'applique et l'enregistre dans `%LOCALAPPDATA%\TimoxVasio\midi-patchbay.json`.

```json
{
  "virtualPorts": [{"id": "daw", "name": "Timox DAW"}, {"id": "seq", "name": "Sequenceur", "output": false}],
  "routes": [
    {"id": "clavier-vers-daw", "source": "midi:port:1:\\\\?\\swd#midisrv#...", "destination": "midi:virtual:daw"},
    {"id": "daw-vers-synth", "source": "midi:virtual:daw", "destination": "midi:port:2:\\\\?\\swd#midisrv#...",
     "channels": [1], "outputChannel": 10}
  ]
}
```

Les ports virtuels inchangés restent ouverts pour les applications ; un port renommé est recréé. Si un port virtuel ne peut pas être créé, l'ancienne configuration reste active. Si un endpoint ne peut pas être ouvert, seules les routes de ses ports restent inactives et l'erreur apparaît dans `ports[].error`.

Codes d'erreur : `INVALID_MIDI_CONFIGURATION` (400), `MIDI_CONFIGURATION_FAILED` (500), `MIDI_UNAVAILABLE` (503). Le moteur démarre normalement sans Windows MIDI Services ; seul le patch bay MIDI est alors indisponible.

## Prérequis et compilation

Exécution : Windows 11 avec le runtime Windows MIDI Services préversion 12 (Tools 0.99.94-preview.12, Transports 1.0.43-preview.12). Le transport « Basic MIDI 1.0 Loopback » doit être installé et activé (page Transports de l'outil MIDI Troubleshooting and Repair). Selon les notes de version, ce transport en préversion n'est pas signé et demande le mode développeur de Windows.

Sur un poste où Windows ne fournit pas encore la classe WinRT, le moteur charge le runtime fourni par le SDK à côté de son exécutable. CMake copie `Windows.Devices.Midi2.dll` et `Windows.Devices.Midi2.pri` depuis le même paquet NuGet que le `.winmd`. Si le paquet a été extrait dans une autre structure, renseigner `TIMOX_MIDI2_RUNTIME_DIR`. [Notes de Microsoft sur la distribution du runtime](https://github.com/microsoft/MIDI/releases/)

La préversion 12 n'apporte pas de nouveau paquet d'API. On compile avec les métadonnées du paquet NuGet `Windows.Devices.Midi2` **0.99.92-preview.11**. La compilation ne télécharge rien. Récupérez le paquet, puis :

```powershell
cmake -S . -B build -G "Visual Studio 18 2026" -A x64 `
  -DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON `
  -DTIMOX_MIDI2_WINMD="C:\chemin\vers\Windows.Devices.Midi2.winmd"
```

CMake génère la projection C++/WinRT avec le `cppwinrt.exe` du Windows SDK et utilise C++20 pour le moteur avec MIDI (coroutines standard). Sans cette option, le moteur se compile comme avant et `GET /api/v1/midi` indique `available: false`.

## Limites

- Les noms et le sens des ports viennent de la table de noms MIDI 1.0 et des blocs déclarés par l'appareil. Ce mapping n'a pas encore été vérifié avec de vrais appareils.
- Le format exact des identifiants d'endpoint des loopbacks n'est pas documenté. Le moteur retrouve ses loopbacks orphelins en y cherchant `tx-<id>-in` / `tx-<id>-out` ; à vérifier sous Windows.
