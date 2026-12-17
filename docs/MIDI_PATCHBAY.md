# Patch bay MIDI 1.0

[Français](MIDI_PATCHBAY.md) | [English](MIDI_PATCHBAY.en.md)

Le moteur relie des ports MIDI 1.0 entre eux, comme un patch bay matériel. Il s'appuie sur **Windows MIDI Services** (préversion 12) mais reste **exclusivement MIDI 1.0** : seuls les appareils MIDI 1.0 sont listés, les endpoints MIDI 2.0 sont ignorés, et seuls les messages MIDI 1.0 circulent. ASIO ne transporte pas le MIDI : ces ports sont distincts du pilote audio.

## TimoxVasio dans Windows

Le module MIDI optionnel publie un seul périphérique bidirectionnel **TimoxVasio** via le transport Virtual Device de Windows MIDI Services. Les cartes audio et MIDI partagent une horloge de référence. Le périphérique reste enregistré tant que le module fonctionne, même sans route. La visibilité dans chaque application reste à vérifier sous Windows.

- Pour envoyer depuis Live, sélectionner TimoxVasio en sortie MIDI dans Live. Relier **From apps** à l’entrée de l’instrument.
- Pour jouer dans Live, relier la sortie du contrôleur à **To apps**. Sélectionner TimoxVasio en entrée MIDI dans Live.
- **MIDI endpoints** modifie uniquement la visibilité. **Connections…** donne accès à toutes les routes, même masquées. Le clic droit sur TimoxVasio ouvre les commandes d’horloge. Les câbles représentent uniquement les routes.
- Une route directe fonctionne indépendamment de l’audio. Activer la synchronisation audio l’applique aux nouveaux câbles et réactive les routes synchronisées quand la référence tourne. Les routes directes existantes restent directes.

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

Pour simuler une source, choisissez **Engine clock** en mode manuel puis **Route engine clock**. Réglez le tempo et commandez le démarrage ou l’arrêt depuis le bloc TimoxVasio. Le générateur suit la référence active et fonctionne aussi avec l’horloge logicielle. Ajouter une liaison ne démarre pas le générateur.

### Capture passive

Sur une source MIDI 1.0 existante, choisir **Monitor incoming MIDI…** dans le menu contextuel. Le moteur ouvre ou réutilise son entrée. Aucune route, aucun loopback ni aucune horloge audio ne sont nécessaires. Les autres applications peuvent continuer à utiliser le port s’il accepte le partage. Un lien de session indique l’ouverture du port. Il ne permet ni d’attribuer un paquet à un processus, ni de lire les envois privés vers une sortie.

**Show timing** affiche l’horodatage de Windows MIDI Services converti en nanosecondes monotones (`service`) ou, à défaut, l’heure monotone locale de réception (`arrival`). Lorsque la référence audio fonctionne, le moniteur et le bridge partagent la même position arrondie en échantillons et la même génération d’horloge. Comparer les positions au sein d’une même génération. Une ligne groupée affiche l’heure du dernier paquet.

Le moteur conserve 1 024 paquets par port surveillé. Control interroge le moteur toutes les 250 ms, même panneau replié. **Remove** arrête la surveillance. Le compteur de pertes signale les paquets écrasés entre deux lectures. Il ne détecte pas les pertes en amont du moteur. L’affichage conserve les 1 024 derniers paquets en mémoire et présente initialement 64 lignes.

Pour une lecture incrémentale, utiliser `GET /api/v1/midi?observe=1&monitor=midi:port:1:usb&after=42:midi:port:1:usb`. Répéter ces paramètres pour chaque source. Commencer à zéro puis reprendre au dernier numéro de séquence par port. Sans `after`, chaque port renvoie jusqu’à 64 paquets. La chaîne décimale `eventNs` préserve la précision. Les champs `frame` et `generation` valent `null` en l’absence de référence audio active.

### Activité et horloge

Le moteur lui-même n'est pas dessiné comme une application reliée aux appareils : ce rattachement indiquait seulement qu'il avait ouvert leur endpoint, et pouvait être confondu avec une route. Des tags sur les ports indiquent les usages connus : `Timox · Monitor`, `Timox · Route source`, `Timox · Route destination`, `Timox · Clock route`, entrée de tempo/MIDI Learn, ou `Bridge assigned`. Source et destination sont affichées du côté correspondant du port. Une route inactive est indiquée comme configurée, et une affectation ne signifie pas que le bridge transmet des messages.

Si l'API signale seulement une ouverture sans permettre d'en préciser le motif, le tag reste `Timox · Port open`. On ne déduit jamais « Monitor » d'une simple ouverture. Les autres applications conservent leurs liens de session observés ; le survol d'un tag en explique la portée.

Une horloge MIDI envoie 24 ticks (F8) par noire, soit 48 messages par seconde à 120 BPM : compter tous les messages ferait croire qu'un port joue en permanence. Le moteur sépare donc, pour chaque port :

- `activity` : tous les messages MIDI 1.0 sauf les ticks d'horloge et l'active sensing (FE). Un témoin d'activité doit se baser sur `activity.lastUnixMs` ;
- `clock` : nombre de ticks, horloge en marche (un tick il y a moins d'une seconde), tempo mesuré (`bpm`, moyenne glissante sur les intervalles entre ticks), dernier transport reçu (start, continue, stop) ;
- `activeSensing` : messages de présence envoyés par certains appareils.

**Émetteur d'une horloge.** Une horloge MIDI 1.0 ne contient aucune adresse d'expéditeur : seul le port d'arrivée l'identifie. `engine.observations.midi.clockSources` liste ces ports avec leur tempo.

Un cas trompeur reste : le moteur transmet l'horloge d'un port A vers une application B, et B la renvoie sur son « In » (MIDI thru). B ressemble alors à une source. Quand le moteur envoie lui-même de l'horloge à un port qui en émet, il marque ce port `echoSuspected` : c'est probablement un écho, pas une vraie source.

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

Utiliser `midi:port:1:timox-bridge` dans les deux sens. L’identifiant client Windows apparaît dans `inputEndpointId` et `outputEndpointId` dès qu’il est disponible. Les liaisons internes `midi:bridge:<id>` servent à synchroniser les routes. La carte les ramène au périphérique correspondant. Le champ de compatibilité `virtualPorts` doit rester vide. À la migration, le module sauvegarde la configuration avant de retirer les anciens ports d’application et leurs dépendances. Les périphériques Windows sont conservés. Remplacer les identifiants d’exemple des appareils par ceux renvoyés par GET.

```json
{
  "virtualPorts": [],
  "routes": [
    {"id": "keys-to-live", "source": "midi:port:1:keys", "destination": "midi:port:1:timox-bridge"},
    {"id": "live-to-synth", "source": "midi:port:1:timox-bridge", "destination": "midi:port:1:synth"}
  ]
}
```

Codes d'erreur : `INVALID_MIDI_CONFIGURATION` (400), `MIDI_CONFIGURATION_FAILED` (500), `MIDI_UNAVAILABLE` (503). Le moteur démarre normalement sans Windows MIDI Services ; seul le patch bay MIDI est alors indisponible.

## Prérequis et compilation

Windows 11 avec Windows MIDI Services préversion 12 et le transport Virtual Device. Voir [Diffusion MIDI en temps réel](MIDI_REALTIME.md).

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
