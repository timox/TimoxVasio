# Patch bay MIDI 1.0

[Français](MIDI_PATCHBAY.md) | [English](MIDI_PATCHBAY.en.md)

## Lire le graphe MIDI

Dans **Overview**, suivez les flèches de gauche à droite. Cliquez sur un bloc pour isoler ses trajets ou choisissez un filtre pour atténuer les autres câbles. Les blocs gardent leur position. Une étiquette ouvre le menu de la route. Utilisez **Map** pour tirer un nouveau câble.

**Expected signals** mémorise localement les besoins de chaque sortie. Une sortie alimentée par l’horloge Link attend par défaut Clock, Start et Stop. Pour une boîte à rythmes qui ne doit recevoir que le tempo, décochez Start et Stop. **Issues** signale en pointillés les messages filtrés, les trajets absents et les problèmes de disponibilité. Vérifiez la cause dans **Destination checks** avant de modifier le routage. *Forwarded* compte les messages par route, toutes catégories confondues. Il ne confirme pas la réception physique.

À gauche, **Ableton Link** partage le tempo et la phase. Au centre, **MIDI clock** convertit cette référence en horloge MIDI et messages de transport. **Mixxx follow** envoie les CC 20 à 24 sur le canal 16 pour le script Mixette Link Follow. Cliquez sur une passerelle pour isoler ses sorties. Les ports MIDI à droite ne permettent pas d’identifier les participants Link.

Le bouton **Link** ouvre le suivi de session décrit ci-dessous.

Dans **Expected signals**, cochez **Uses Link directly (manual)** si vous savez que la destination suit déjà Link. Cela suspend les besoins par défaut et conserve les choix personnalisés. **Check Link + MIDI clock** invite à vérifier une éventuelle double synchronisation. Aucune route n’est modifiée.

## Piloter Link sans MIDI

Dans la barre latérale de l’application locale, ouvrez **Ableton Link** et cochez **Standalone Link**. Le module MIDI peut rester arrêté. TimoxVasio rejoint le réseau local et ne crée aucune route MIDI. Le compteur exclut cette instance.

1. Saisissez de 20 à 300 BPM puis choisissez **Set BPM**, ou appuyez au moins deux fois sur **Tap Tempo**. Après une pause de plus de trois secondes, recommencez la série. Les autres participants peuvent changer le tempo.
2. **Start** et **Stop** partagent le transport avec les participants qui activent **Start Stop Sync**. La phase continue de défiler sur quatre temps même à l’arrêt. Ces boutons ne démarrent aucune application audio.
   Pour démarrer sur le premier temps de la prochaine mesure de quatre temps, arrêter le transport et choisir **Start on next bar**. Le décompte vient de Link. **Cancel start** annule le départ avant la mise en file du Start MIDI. Au-delà, attendre le départ puis utiliser **Stop**. **Start** reste immédiat. Pour Mixxx, cocher **Share Start/Stop** dans le mappage Mixette Link Peer et placer le morceau sur son premier temps. Le pont transmet la lecture à la première trame après l’échéance (intervalle nominal de 10 ms). Aucun repositionnement automatique du morceau.

   Dans [Traktor](https://docs.native-instruments.com/online-guides/traktor-pro-manual/en/advanced-operation-of-traktor#synchronizing-traktor-decks-to-the-link-timeline), activer LINK et BeatSync, puis aligner le premier temps du morceau avec le début de la barre bleue. Dans [Renoise](https://tutorials.renoise.com/ableton-link/), choisir Ableton Link puis **Sync Start/Stop with Ableton Link**. Le manuel garantit un alignement sur un temps sans préciser le premier temps de la mesure. Chaque application décide comment interpréter le transport partagé.
3. Pour une RD-3, configurez séparément la sortie dans **MIDI**. Une route depuis **Link clock** utilise la même session, même avec zéro pair distant. Pour régler le tempo à la main, libérez d’abord la source Link Lead ou Mixxx si elle publie vers Link.

Décochez **Standalone Link** pour libérer la commande locale. Les routes et sources qui utilisent Link maintiennent la session. Cette activation vaut pour la durée de vie du moteur. Lors d’un arrêt ou redémarrage manuel du module MIDI, le participant change de processus et rejoint de nouveau la session. Une interruption de phase est possible.

## Suivre la session Link

Dans **MIDI → Link session**, le tempo et le nombre d’autres pairs viennent du moteur. **TimoxVasio · local role** indique si le moteur suit la session, attend une entrée ou publie depuis une source. En Link Lead, il peut réimposer le tempo de la source. Ouvrir cette vue ne change aucun réglage.

**Session history** conserve en mémoire les 100 derniers changements observés tant que la section MIDI reste ouverte, y compris dans ses autres vues. L’heure est celle de l’observation sur la machine qui affiche le graphe. Des variations très brèves peuvent passer entre deux relevés. Trois sauts d’au moins 1 BPM qui alternent en cinq secondes déclenchent un avertissement. Une manipulation volontaire peut aussi provoquer cette alerte. Le suivi ne corrige jamais le tempo.

**Edit roles** permet d’indiquer un nom, un type et un rôle prévu pour chaque participant Link. Cette liste et les notes sont locales. Link ne donne ni l’identité des pairs ni l’auteur d’un changement. Aucun rôle saisi ne limite les droits des autres participants.

Revenez à **Overview** pour les passerelles, puis à **Signal paths** pour vérifier les sorties MIDI. Un appareil piloté uniquement en MIDI ne compte pas comme un pair Link.

## Connexions MIDI

Afficher un appareil ne crée aucune connexion. Si Ableton envoie directement à la SSL 12, TimoxVasio ne filtre ni ne recale ce trajet. Si vous ajoutez un trajet parallèle via TimoxVasio, seule cette copie suit les règles de la table. Pour éviter les doublons, choisissez un seul trajet.

Le moteur relie des ports MIDI 1.0 entre eux, comme un patch bay matériel. Il s'appuie sur **Windows MIDI Services** mais reste **exclusivement MIDI 1.0** : seuls les appareils MIDI 1.0 sont listés, les endpoints MIDI 2.0 sont ignorés, et seuls les messages MIDI 1.0 circulent. ASIO ne transporte pas le MIDI : ces ports sont distincts du pilote audio.

<a id="groups"></a>

## Quelle application envoie l’horloge ?

Dans **MIDI ports and groups…**, activez le périphérique virtuel, ajoutez un port nommé par émetteur et redémarrez le module MIDI. Un même périphérique peut exposer 16 groupes. Windows peut présenter chaque groupe comme un port MIDI 1.0 distinct. Si l’application omet le nom choisi, repérez le numéro du groupe.

| Sortie choisie dans l’application | Bloc dans TimoxVasio | Exemple de trajet |
| --- | --- | --- |
| Traktor → TimoxVasio Gr 2 | traktor · Group 2 | Surveillance seule |
| Renoise → TimoxVasio Gr 3 | renoise · Group 3 | From apps → TD-3 |

Chaque groupe dispose de 16 canaux. Un tick d’horloge (`F8`) ne porte ni canal ni identité de l’émetteur. Si deux logiciels partagent un groupe, leurs ticks se mélangent. La liste des clients connectés ne permet pas de les attribuer. Après une modification des groupes, revérifiez la sortie choisie dans chaque logiciel. Coupez une horloge à la fois pour vérifier la correspondance.

Comparez **Monitor incoming MIDI…** sur la source et **Monitor sent MIDI…** sur la destination. Ce dernier montre les envois acceptés par Windows, sans garantie de réception physique. Sur le bloc TD-3, le moniteur entrant affiche les messages **émis par la TD-3**, y compris les notes qu’elle peut renvoyer.

Une horloge à 24 ticks par noire peut donner le tempo sans lancer le motif. Vérifiez la présence de Start (`FA`), Continue (`FB`) et Stop (`FC`). La détection de tempo de SCMixer 0.2.28 envoie uniquement des ticks. Lancez la lecture sur l’appareil si nécessaire.

## Renoise → TimoxVasio → TD-3

Pour corriger le tempo reçu, faites un clic droit sur le câble **From apps → TD-3** et choisissez **Turn on clock correction**. **Turn off clock correction** rétablit les impulsions d’origine. La correction conserve les notes, le transport et la destination. Laissez **Clock out** déconnecté pour ce trajet.

1. Dans Renoise, envoyez l’horloge et le transport au port TimoxVasio. Dans **MIDI endpoints**, affichez la TD-3. Réglez-la sur la synchronisation externe correspondant au câble utilisé.
2. Si **From apps** est déjà relié à l’entrée de la TD-3, gardez ce câble. Clic droit, **Connection properties…**, puis **Clock + transport + position** pour envoyer les impulsions et les commandes de lecture uniquement. Ce préréglage remplace le filtre du câble. Si vous transmettez aussi des notes, conservez leurs cases cochées. Le générateur **MIDI clock** est indépendant.
3. Pour utiliser le générateur, retirez d’abord l’horloge du trajet direct. Reliez **From apps** à **Clock in**, confirmez, puis **Clock out** à l’entrée de la TD-3. Vérifiez le choix du transport. Relancez la lecture depuis Renoise. Aucun retour MIDI depuis la TD-3 n’est nécessaire.

**F8** donne la cadence à 24 impulsions par noire. **Start** (FA) demande un départ au début, **Continue** (FB) une reprise et **Stop** (FC) un arrêt. La lecture démarre à l’impulsion suivante. **Song Position** (F2) transmet une position par unités de six impulsions si le récepteur la prend en charge. Des BPM égaux ne garantissent pas le même pas.

### Mesurer un changement de tempo

Sur le câble, ouvrez **Measure BPM change…** par clic droit. Pour mesurer aussi le son, activez l’entrée physique 1 de la SSL et jouez une note courte par double croche, sans glissé. Chaque attaque doit dépasser environ −30 dBFS après 8 ms sous −40 dBFS. Lancez le test, restez trois secondes à 120 BPM puis passez à 128 BPM en une fois.

Les deux délais partent de la première impulsion dont l’intervalle a changé. La sortie MIDI indique l’heure programmée ou la soumission immédiate acceptée. Le retour audio inclut l’attente du pas, la synthèse et la capture. Un tiret indique une mesure indisponible. Le test ne mesure pas un décalage de phase constant.

## Isoler Mixxx sur un port dédié

1. Dans **MIDI**, clic droit sur le bloc **TimoxVasio**, puis **MIDI ports and groups…**. Saisissez `Mixxx` et cliquez sur **Add port**. Le groupe 1 conserve ses connexions. Chaque ajout crée un groupe avec une entrée et une sortie MIDI 1.0 sur le même périphérique, jusqu’à 16 groupes. Cliquez sur **Remove** pour supprimer un port nommé. Les autres groupes conservent leur numéro. Les anciennes applications MIDI peuvent tronquer les noms longs.
2. Lisez l’avertissement sur le risque de blocage de Windows MIDI Services puis cochez **Enable the TimoxVasio virtual device**. Fermez les applications MIDI, cliquez sur **Restart MIDI module**, puis rouvrez les applications. TimoxVasio mémorise ce choix. Décochez la case puis redémarrez le module pour retirer le périphérique.
3. Dans Mixxx, envoyez **MIDI for light** vers la sortie du groupe Mixxx et activez **Beat**. Réservez ce port à Mixxx. Dans TimoxVasio, clic droit sur son bloc puis **Monitor incoming MIDI…**. Lancez la lecture, puis arrêtez-la.
4. Le témoin **MIDI for light · Beat** signale un Note On 50 de vélocité 100 reçu dans les 3,5 dernières secondes. Une horloge **F8** peut rester absente. Si seuls les autres messages arrivent, vérifiez le réglage Beat du script. Le témoin identifie le message et son groupe. Une autre application peut envoyer la même note sur ce port.

## TimoxVasio dans Windows

Le module MIDI optionnel publie un seul périphérique bidirectionnel **TimoxVasio** via le transport Virtual Device de Windows MIDI Services. Les cartes audio et MIDI partagent une horloge de référence. Le périphérique reste enregistré tant que le module fonctionne, même sans route. La visibilité dans chaque application reste à vérifier sous Windows.

- Pour envoyer depuis Live, sélectionner TimoxVasio en sortie MIDI dans Live. Relier **From apps** à l’entrée de l’instrument.
- Pour jouer dans Live, relier la sortie du contrôleur à **To apps**. Sélectionner TimoxVasio en entrée MIDI dans Live.
- **MIDI endpoints** modifie uniquement la visibilité. **MIDI routing table…** donne accès à toutes les routes, même masquées. La carte montre les notes, contrôleurs et autres messages. L’horloge a sa propre vue, **Clock**. Survolez un bloc ou un câble pour estomper les autres liaisons. **Auto-arrange** replace les blocs pour réduire les croisements.
- Une route directe fonctionne indépendamment de l’audio. Activer la synchronisation audio l’applique aux nouveaux câbles et réactive les routes synchronisées quand la référence tourne. Les routes directes existantes restent directes.

**MIDI routing table…** permet aussi de créer une route sans câble. Choisir **Source**, **Destination**, puis **Route options…**, **Set message filter…** et **Save**. Un port masqué sur la carte reste disponible dans la table.

### Vue Clock

Ouvrez **MIDI → Clock**. Chaque flèche se lit de gauche à droite.

| Colonne | Contenu |
|---|---|
| **Sends** | Ports qui envoient une horloge, avec leur tempo et le dernier transport reçu |
| **MIDI clock** ou **Internal clock** | Générateur : source suivie à gauche, tempo produit à droite |
| **Receives** | Sorties qui reçoivent une horloge. **2 clocks at once** signale deux horloges sur la même sortie |

Un câble qui contourne le générateur transmet directement l’horloge de la source, avec ou sans correction. Une route sans filtre apparaît ici dès que sa source envoie des F8. Si elle transporte aussi des notes, elle reste visible dans **Map**. Pour les séparer, choisissez **Allow all except clock** en créant le câble de notes.

Tirez un câble d’un émetteur vers **Clock in** pour que le générateur le suive, ou vers une sortie pour une transmission directe. Un clic droit sur le générateur donne la source, le tempo et le transport.

### Tempo double ou moitié

Un F8 vaut toujours 1/24 de noire. Il ne dit pas si l’émetteur ou l’appareil compte en croches ou en blanches. Un morceau à 87 BPM analysé à 174 produit donc une horloge valide, mais deux fois trop rapide.

Dans **Clock source… → External MIDI Clock (F8)**, **Generated tempo** corrige l’horloge produite :

- **Half** envoie un tick sur deux, en gardant les ticks pairs depuis Start. La position (F2) est divisée par deux.
- **Double** ajoute un tick entre deux ticks reçus. La position est multipliée par deux.

Le réglage s’applique sans arrêter l’horloge et concerne toutes les sorties du générateur. Changer de source le remet à 1. Avec **Half**, une position impaire est arrondie à l’unité suivante et la sortie attend ce point pour repartir. Un câble direct n’est pas modifié.

### Réglages de Traktor

| Traktor reçoit l’horloge | Traktor envoie l’horloge |
|---|---|
| **Preferences → Controller Manager → Add… → Generic MIDI**, puis **In-Port** : le groupe TimoxVasio | Même page, puis **Out-Port** : le groupe TimoxVasio |
| **Preferences → External Sync → External Clock Source → EXT** | **Preferences → External Sync → Enable MIDI Clock** |
| Panneau **Master Clock** : **EXT**, puis démarrer l’horloge dans TimoxVasio | Panneau **Master Clock** : **Start/Stop**. **SYNC** envoie Stop puis Start |

Si le panneau est absent, cochez **Preferences → Global Settings → Show Global Section**. Traktor ignore l’horloge MIDI reçue quand Link est actif. Ces étapes sont rappelées dans les fenêtres de source et de destination. Source : [manuel de Traktor Pro](https://docs.native-instruments.com/online-guides/traktor-pro-manual/en/advanced-operation-of-traktor).

### Sources d’horloge

**Clock source…** choisit ce qui pilote **Clock out**. La vue **Clock** sépare cette sortie des entrées F8 routées directement. Les flèches indiquent les destinations configurées, y compris les périphériques masqués. Une route active ne garantit pas la réception. Si plusieurs routes autorisent F8 vers une même sortie, ouvrez **MIDI routing table…** et retirez le type **Clock** des routes en trop.

- **Ableton Link** partage le tempo et la phase musicale entre applications du réseau local. Chaque participant peut changer le tempo. En mode autonome ou avec au moins un autre participant, TimoxVasio produit 24 ticks F8 par noire. Pour les distribuer, ouvrez **Detect MIDI clocks…**, choisissez **Clock out · Ableton Link**, cochez les sorties puis validez.
  - **Start et Stop** : quand une application qui partage Start/Stop lance la lecture, les appareils reçoivent Start au début de la mesure suivante. Ils reçoivent Stop quand elle s’arrête ou quand le dernier participant disparaît hors mode autonome. Dans Ableton Live, activez **Start Stop Sync** dans les préférences Link.
  - **Applications qui ne partagent pas Start/Stop** : clic droit sur **MIDI clock**, puis **Start devices on the next bar**. **Restart** recale un appareil sur la mesure et **Stop devices** l’arrête. Les autres applications Link ne sont ni lancées ni arrêtées.
  - **Mesure** : toujours quatre temps. Le premier temps doit être bien placé dans l’application source. Dans un logiciel de DJ, vérifiez la grille du morceau.
  - **Routes déjà créées** : elles ne transmettent que F8. Ajoutez **Start** et **Stop** dans leurs propriétés.
- **Link clock** est une seconde horloge, toujours pilotée par Link. Elle fonctionne en même temps que n’importe quelle source de **Clock out**. Une machine peut ainsi suivre Link pendant qu’une autre suit l’horloge interne.
  - **Activer** : dans la vue **Clock**, tirez un câble depuis le bloc **Link clock** vers un appareil. TimoxVasio rejoint alors la session Link. Il la quitte quand plus aucune connexion ne part de ce bloc, sauf si le mode autonome ou une autre source utilise aussi Link.
  - **Lancer ou arrêter les machines** : mêmes règles et mêmes commandes que ci-dessus, par clic droit sur **Link clock**.
  - **Une seule horloge par appareil** : ne reliez pas **Clock out** et **Link clock** à la même sortie.
- **External MIDI Clock (F8)** suit les ticks du port sélectionné. Choisissez TimoxVasio si Traktor y envoie ses ticks. Pour transmettre directement ces ticks, choisissez ce port dans **Detect MIDI clocks…**.
- **Internal** utilise le tempo manuel. La référence audio cadence le générateur.

**Mixxx · MIDI for light** fournit une horloge MIDI sans participant Link. Dans Mixxx, envoyez la sortie du script à TimoxVasio et activez **Beat**. Démarrez ASIO. Dans **Clock source…**, choisissez **Mixxx · MIDI for light** puis l’entrée TimoxVasio. Dans **Detect MIDI clocks…**, sélectionnez **Clock out · Mixxx**, cochez les destinations et validez. La carte affiche le tempo après deux battements. L’option **Also share tempo and beat phase with Ableton Link** est désactivée par défaut.

Sur une nouvelle sortie Mixxx, laissez **Send Start** coché pour lancer le séquenceur externe. Pour une route existante, ouvrez **Connection properties… → Allow only selected messages → Clock + Start + Stop**. Un filtre limité à F8 reste limité à F8. Choisissez une seule source d’horloge par destination.

Le deuxième battement valide déclenche Start, puis le premier F8 est demandé 1 ms plus tard. Chaque noire contient 24 ticks, soit six par double croche et huit par triolet de croches. Après une noire et demie sans battement ou une perte de la référence ASIO, le générateur émet Stop une fois. Le signal Beat ne donne ni position ni numéro de mesure. Ce départ et cet arrêt sont déduits des battements, avec un délai de détection. Aucun Continue ni Song Position Pointer n’est inventé.

Pour une sortie ajoutée pendant la lecture ou pour recaler le premier pas, clic droit sur le bloc d’horloge puis **Restart patterns on next Mixxx beat** juste avant le temps choisi. Au battement suivant, la commande envoie Stop puis Start à toutes les sorties autorisant ces messages. Vérifiez la séquence avec **Monitor sent MIDI…**. Le motif doit être lancé par un seul séquenceur. Si la TD-3 joue son propre motif, désactivez la préécoute des notes dans Renoise.

Le mode historique **Compatibility → Mixxx MIDI for light → Ableton Link** publie uniquement vers Link avec Beat et BPM. Il laisse **Clock out** arrêté. [Détails sur les horloges](MIDI_REALTIME.md).

**Incoming MIDI Clock (F8)** affiche les ports qui reçoivent des ticks, leur tempo et les applications que Windows signale comme connectées. Un PID identifie un processus connecté. Il ne prouve pas que ce processus émet les ticks. Pour isoler la source, désactiver la sortie Sync d’une seule application à la fois et vérifier si les ticks cessent. Cette manipulation interrompt l’horloge concernée. La faire hors session. **Detect MIDI clocks…** écoute aussi les entrées partagées pendant le diagnostic.

Avec un seul groupe TimoxVasio, **Likely F8 source** indique la seule application externe identifiée quand les sessions sont renseignées et qu’aucun écho n’est signalé. Le gestionnaire de protocole de Windows est exclu. Cette indication reste une hypothèse.

## Routes et filtres

Tracer un câble, puis choisir **Set message filter…** ou **Allow all messages**. Aucun message ne passe sur le nouveau câble avant validation. **MIDI routing table…** présente les règles, y compris celles des appareils masqués. Ouvrir le menu de la ligne puis **Connection properties…** pour modifier la règle.

Une règle relie une source à une destination et sélectionne des types de messages et des canaux. Chaque câble est indépendant. Un refus sur un câble ne bloque pas une autre route. Sans route, aucun envoi.

- `action: "allow"` laisse passer uniquement la sélection. C’est le comportement par défaut des routes existantes.
- `action: "deny"` bloque la sélection et laisse passer les autres messages pris en charge.
- `channels` sélectionne les canaux 1 à 16. L’horloge, le transport et les SysEx ignorent ce champ.
- `messages` sélectionne les types. Son absence sélectionne tous les types. `notes` regroupe le début et la fin des notes. `controlChange` regroupe les CC ordinaires, RPN et NRPN. Les ticks sont filtrés avant toute correction.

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

Vérifiez le choix entre F8 seul et F8 avec transport. Vérifiez qu’une autre application n’envoie pas déjà son horloge à la sortie. Si une liaison existe, utilisez les propriétés du câble. La source conserve un seul historique temporel pour tous les participants. Chaque tick reçoit une position en échantillons et une échéance communes, y compris pour une sortie qui rejoint le groupe en cours de jeu. Un redémarrage de l’horloge réinitialise cet historique. La latence physique des appareils et des câbles peut encore varier.

Pour simuler une source, choisissez **Clock out · Internal** en mode manuel puis **Route engine clock**. Dans la vue **Clock**, faites un clic droit sur **Internal clock** pour régler le tempo, démarrer ou arrêter la génération. Les ticks entrants restent visibles sur leur port. Le générateur suit la référence active et fonctionne aussi avec l’horloge logicielle. Ajouter une liaison ne démarre pas le générateur.

### Capture passive

Chaque groupe TimoxVasio a son propre bloc sur la carte et conserve son numéro de port Windows. Le nom est celui que vous avez choisi. Il ne prouve pas quelle application envoie les messages. Par exemple, reliez **Traktor · Group 2 → From apps** à l’entrée de la TD-3 et à **Renoise · Group 3 → To apps**. Les flèches indiquent la direction et chaque câble indique son filtre.

Sur la TD-3, ouvrez **Monitor sent MIDI…** pour voir les paquets après filtrage, transformation et sélection du groupe de destination. **Sent to** affiche uniquement les envois acceptés par l’API MIDI, y compris les envois programmés. L’heure monotone indique la soumission (`submission`) ou l’échéance demandée (`scheduled`). Le périphérique ne confirme pas la réception. Le compteur de refus est distinct des lacunes de l’affichage. Ouvrez aussi **Monitor incoming MIDI…** pour comparer avec les notes émises ou relayées par la TD-3.

Pour synchroniser un séquenceur externe sur une route existante, clic droit sur le câble puis **Connection properties… → Allow only selected messages → Clock + transport + position → Save**. Les ticks F8 donnent la cadence. Start repart du début, Stop arrête, Continue reprend. Pour un déplacement, Song Position Pointer (F2) indique la position par unités de six ticks. La route transmet ces messages si la source les émet. Le récepteur doit les prendre en charge.

`message!=clock` masque les ticks dans ce moniteur uniquement. Start, Continue, Stop et les autres messages restent visibles. Le filtre d’affichage ne change aucune route.

L’API accepte `monitor=sent:<portId>` et `after=<séquence>:sent:<portId>` pour lire `recentSentMessages`. Cette sélection seule n’ouvre aucune entrée. Les deux sens ont leurs propres numéros de séquence.

Sur une source MIDI 1.0 existante, choisir **Monitor incoming MIDI…** dans le menu contextuel. Le moteur ouvre ou réutilise son entrée. Aucune route, aucun loopback ni aucune horloge audio ne sont nécessaires. Les autres applications peuvent continuer à utiliser le port s’il accepte le partage. Un lien de session indique l’ouverture du port. Il ne permet ni d’attribuer un paquet à un processus, ni de lire les envois privés vers une sortie.

### Conversations et filtres

Ouvrez les moniteurs avec le menu contextuel des blocs. Le panneau **Monitors** regroupe les flux par bloc, puis par sens. **IN** désigne les messages du périphérique vers TimoxVasio. **SEND** correspond aux envois acceptés par Windows vers la destination. Cliquez sur le badge du port pour déplier sa trace.

Le bloc **Trace** apparaît avec le premier moniteur. Dans **Conversation**, cochez les flux à comparer. Les liaisons pointillées copient uniquement les observations et ne modifient aucune route. La chronologie contient les paquets retenus, y compris ceux capturés avant le début de l’enregistrement.

**Exemple · Suivre un échange SysEx entre deux groupes**

```mermaid
flowchart LR
    A["codexcontrol · Group 5"] -. IN .-> T["Trace · 4 streams"]
    A -. SEND .-> T
    B["TimoxVasio · Group 1"] -. IN .-> T
    B -. SEND .-> T
    T --> C["Conversation"]
```

Cochez **IN** et **SEND** pour les deux groupes. Sur chaque port virtuel, **IN** vient des applications et **SEND** va vers les applications. Les quatre pointillés permettent de suivre les deux sens sans modifier le routage.

Saisissez `message=sysex` pour voir les deux sens ou `message=sysex sens=send` pour isoler les envois. Voici les deux derniers paquets du groupe 1.

| Time | Stream | Message | Data | Raw UMP |
| --- | --- | --- | --- | --- |
| 02:00:05,431 | SEND · TimoxVasio | System exclusive | Continue · 6 data bytes | `30262263 75657322` |
| 02:00:05,431 | SEND · TimoxVasio | System exclusive | End · 6 data bytes | `30363A5B 5D7D5D7D` |

Ici, **Continue** indique la suite du même message SysEx et **End** sa fin. Les deux fragments peuvent arriver dans la même milliseconde. Avec `all`, **2256 / 2256** indique que tous les paquets conservés correspondent au filtre. **Ready** signifie que l’enregistrement n’a pas commencé. Pour sauvegarder l’historique déjà en mémoire, cliquez sur **Export all CSV**.

**Record CSV…** demande un nouveau fichier et écrit les nouveaux paquets observés après le démarrage. **Pause** suspend l’écriture et **Resume** reprend sans rattraper la pause. **Stop** ferme le fichier et permet de modifier la sélection. Les lignes sont ordonnées par heure dans chaque lot reçu. Le fichier se ferme avant de dépasser 5 000 000 octets UTF-8, en-tête compris. Aucun fichier existant ne sera écrasé. Les sauts de séquence détectés sont signalés pendant la capture. Un message manqué par le moniteur ne peut pas être reconstitué.

Le champ de chaque flux et celui de la conversation sont indépendants. Les espaces cumulent les conditions. La copie suit la vue, les exports CSV et l’enregistrement ignorent les filtres.

| Expression | Affichage |
| --- | --- |
| `all` ou champ vide | Tous les messages |
| `message=cc data=74 valeur=96` | Contrôleur 74 de valeur 96 |
| `message=note canal=1` | Note On et Note Off du canal 1 |
| `message!=clock` | Masquer les ticks F8 |
| `code=0xF8` | Octet de statut F8 |
| `sens=send` ou `sens=in` | Un sens de la conversation |

Pour les messages courts MIDI 1.0, `data` et `valeur` désignent respectivement les premier et second octets de données lorsqu’ils existent. Les nombres sont décimaux ou précédés de `0x`.

**Display & statistics → Show timing** affiche l’horodatage de Windows MIDI Services converti en nanosecondes monotones (`service`) ou, à défaut, l’heure monotone locale de réception (`arrival`). Lorsque la référence audio fonctionne, le moniteur et le bridge partagent la même position arrondie en échantillons et la même génération d’horloge. Comparer les positions au sein d’une même génération. Une ligne groupée affiche l’heure du dernier paquet.

Une fois la surveillance activée, cliquez sur **↙ IN** (réception) ou **↗ SEND** (envoi accepté) sur la carte pour ouvrir et surligner la trace correspondante. Glissez le séparateur vers la gauche ou utilisez les flèches du clavier pour élargir le panneau. Un double-clic rétablit la largeur automatique.

La capture continue dans les autres onglets de TimoxVasio. **Copy displayed rows** copie les lignes affichées avec les filtres et regroupements en cours, séparées par des tabulations. **Export all CSV** enregistre tous les paquets encore en mémoire pour ce flux, du plus ancien au plus récent, y compris les ticks masqués, les mots UMP et les horodatages. Importez la colonne `Event ns` comme texte pour conserver tous les chiffres dans un tableur. Exportez avant de retirer le moniteur, de relancer le module ou de quitter TimoxVasio.

Le moteur conserve 1 024 paquets par port et par sens surveillé. La carte demande un abonnement WebSocket à son ouverture. Le moteur regroupe les messages entrants et envoie les mises à jour par événements, même panneau replié. Le changement de sélection du moniteur ouvre ou ferme les ports concernés. **Remove** arrête la surveillance. Le compteur de pertes signale les paquets écrasés entre deux lectures. Il ne détecte pas les pertes en amont du moteur. L’affichage conserve les 1 024 derniers paquets en mémoire et présente initialement 64 lignes.

Pour une lecture incrémentale, utiliser `GET /api/v1/midi?observe=1&monitor=midi:port:1:usb&after=42:midi:port:1:usb`. Répéter ces paramètres pour chaque source. Commencer à zéro puis reprendre au dernier numéro de séquence par port. Sans `after`, chaque port renvoie jusqu’à 64 paquets. La chaîne décimale `eventNs` préserve la précision. Les champs `frame` et `generation` valent `null` en l’absence de référence audio active.

### Activité et horloge

Les étiquettes distinguent la surveillance, l’horloge et le routage. Une session signalée par l’API indique seulement qu’un client a ouvert le port. Elle ne crée aucun câble à l’écran. Un moniteur occupé peut manquer des messages sans affecter le routage.

Une horloge MIDI envoie 24 ticks (F8) par noire, soit 48 messages par seconde à 120 BPM : compter tous les messages ferait croire qu'un port joue en permanence. Le moteur sépare donc, pour chaque port :

- `activity` : tous les messages MIDI 1.0 sauf les ticks d'horloge et l'active sensing (FE). Un témoin d'activité doit se baser sur `activity.lastUnixMs` ;
- `clock` : nombre de ticks, horloge en marche (un tick il y a moins d'une seconde), tempo mesuré (`bpm`, moyenne glissante sur les intervalles entre ticks), dernier transport reçu (start, continue, stop) ;
- `activeSensing` : messages de présence envoyés par certains appareils.

**Émetteur d'une horloge.** Une horloge MIDI 1.0 ne contient aucune adresse d'expéditeur : seul le port d'arrivée l'identifie. `engine.observations.midi.clockSources` liste ces ports avec leur tempo.

Un cas trompeur reste : le moteur transmet l'horloge d'un port A vers une application B, et B la renvoie sur son « In » (MIDI thru). B ressemble alors à une source. Quand le moteur envoie lui-même de l'horloge à un port qui en émet, il marque ce port `echoSuspected`. Cet avertissement laisse passer les messages entrants. Une perte de ticks F8 suspend la génération d’horloge et conserve le transport. Seul FC indique un Stop MIDI.

**MIDI routing table** indique où les routes sont enregistrées automatiquement. Après 10 secondes sans réponse, consultez les identifiants du module et de MidiSrv, l’étape atteinte et les journaux exportés. **Restart MIDI module** demande une fermeture normale. Si le module ne quitte pas sous trois secondes, le moteur force uniquement la fermeture de son processus MIDI. Il attend la confirmation de sortie pendant trois secondes supplémentaires. Sans confirmation, il refuse de créer une seconde instance. MidiSrv et le moteur audio restent en place. Les notes tenues et les messages en cours peuvent être perdus. Les journaux indiquent la dernière étape atteinte et signalent toute fermeture forcée.

Au démarrage, l’onglet **MIDI** affiche la durée depuis le lancement du module et la dernière étape signalée, même sans trafic MIDI. Si la progression se fige, utilisez **Diagnostic → Export logs** avant de redémarrer. Dans `midi/engine.log`, suivez le même PID. `CreateVirtualDevice` demande la création du périphérique, `CreateEndpointConnection` prépare sa connexion et `Open` l’ouvre. La ligne `Virtual MIDI device opened` confirme la réussite de cette ouverture. `MidiEndpointDeviceWatcher::Start` concerne ensuite la surveillance des périphériques. La dernière étape enregistrée situe l’attente sans en établir la cause. Après 90 secondes, le délai est signalé et le module peut toujours terminer son démarrage.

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
- **Générateur en mode External MIDI Clock.**
  - Les ticks reçus sont numérotés depuis Start ou Continue. Chaque tick produit est placé sur le tick de même rang, à l’instant estimé par régression sur 48 ticks au maximum. La phase reste donc calée après un changement de tempo ou un tick perdu.
  - Les 8 premiers ticks suivent l’arrivée des ticks reçus. Trois ticks de suite décalés du même côté de plus d’un quart d’intervalle signalent un nouveau tempo et relancent la mesure.
  - Sans Start ni Continue, le générateur reste arrêté.
  - `ratio` (0,5, 1 ou 2) dans `PUT /api/v1/midi/clock` règle le tempo produit par rapport au tempo reçu.
- **Horloge entrante recalée** (`reclock: true` sur une route).
  - La correction facultative estime la période sur 48 ticks au maximum et prévoit une marge de 2 ms. Les premiers ticks directs partent immédiatement. Windows envoie immédiatement un message déjà échu, y compris Stop et Note Off. Un tick perdu reste perdu.
  - Start, stop et continue réinitialisent l’estimation. Sans référence audio, les routes directes transmettent les ticks et les routes synchronisées attendent la reprise de l’audio.
- **Mesure du tempo.** Le tempo affiché pour un port est mesuré en échantillons de l'horloge de référence, par régression sur les 48 derniers ticks : c'est le tempo que l'enregistrement audio montrera.

Une horloge entrante dont l'oscillateur est indépendant de l'horloge de référence (une boîte à rythmes avec son propre quartz) garde son propre tempo : le recalage vise à réduire la gigue et conserve l’écart de fréquence entre les deux oscillateurs. L'horloge du moteur, elle, est construite sur l'horloge de référence et n'a pas cet écart.

## API

- `GET /api/v1/midi` relit la liste des ports MIDI 1.0 et rouvre les ports routés qui sont revenus (appareil rebranché). Il renvoie ensuite les ports, la configuration et, pour chaque route, `active`, `forwarded` et `filtered`.
- `GET /api/v1/midi?observe=1` est utilisé par le graphe pour détecter les changements. Il conserve les connexions et les compteurs si les endpoints et leurs directions restent identiques. Dans la barre MIDI, l’inventaire sert à placer les blocs. Les endpoints reliés et ceux où le moteur observe du trafic ou une horloge MIDI restent visibles.
- `PUT /api/v1/midi/configuration` remplace la configuration complète, l'applique et l'enregistre dans `%LOCALAPPDATA%\TimoxVasio\midi-patchbay.json`.

Utiliser `midi:port:1:timox-bridge` dans les deux sens. L’identifiant client Windows apparaît dans `inputEndpointId` et `outputEndpointId` dès qu’il est disponible. Les liaisons internes `midi:bridge:<id>` servent à synchroniser les routes. La carte les ramène au périphérique correspondant. Le champ de compatibilité `virtualPorts` doit rester vide. À la migration, le module sauvegarde la configuration avant de retirer les anciens ports d’application et leurs dépendances. Les périphériques Windows sont conservés. Remplacer les identifiants d’exemple des appareils par ceux renvoyés par GET.

```json
{
  "virtualPorts": [],
  "routes": [
    {"id": "keys-to-live", "source": "midi:port:1:keys", "destination": "midi:port:1:timox-bridge",
     "action": "deny", "channels": [4], "messages": ["controlChange", "clock"]},
    {"id": "keys-to-synth", "source": "midi:port:1:keys", "destination": "midi:port:1:synth",
     "action": "allow", "messages": ["clock"], "reclock": true}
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

## Repérer un écart d’horloge

Dans **MIDI → Measure clocks…** ou **Performance → Audio & MIDI clocks**, choisir le trajet puis **Start measurement**. La mesure dure au maximum deux minutes. **Stop measurement** conserve les courbes à l’écran pour déplacer le curseur commun. Quitter l’onglet efface le relevé en cours.

Après l’arrêt, **Save local reference** conserve un seul relevé sur ce poste avec le trajet, la date et les valeurs des courbes. Aucun paquet MIDI brut n’est enregistré. Relancer la mesure sur le même trajet pour comparer les courbes sur les mêmes axes. Les pointillés et les cercles vides indiquent la référence, le trait plein indique la nouvelle mesure. **Replace local reference** remplace ce relevé et **Remove reference** l’efface.

Chaque connexion de sortie dispose de son propre tampon. **Longest time to output worker** mesure le temps avant la prise en charge par le thread de sortie. Le compteur **refused** sur le port indique les refus depuis le démarrage du module. **Slowest MIDI send call** indique le temps maximal passé à soumettre un tick à la sortie choisie, refus compris. Comparer cette durée à la marge de programmation et aux incidents audio.

- Comparer la variation des intervalles en entrée et en sortie. Chaque point retient le plus grand écart absolu entre deux intervalles successifs. Un changement de tempo crée aussi un pic. Pour Mixxx, l’entrée est le battement (note 50) et la sortie compte 24 F8 par noire. Les échelles sont alors indépendantes.
- Sur une route directe, le décalage signé compare l’horodatage de sortie à celui de l’entrée. Pour les envois programmés, une marge négative indique une échéance déjà dépassée au moment de la soumission. Pour les envois immédiats, seule l’heure de soumission est connue.
- Examiner en regard la dérive de la référence audio par rapport à Windows et les incidents audio. Les fenêtres audio sont placées à leur réception. Un pic simultané ne démontre pas de lien causal.

Un trou dans le relevé peut provenir du diagnostic. Le compteur de mesures manquées couvre tous les ports. Les refus comptent les échecs signalés par le backend sur le trajet choisi. Une soumission acceptée ne confirme ni l’heure de sortie physique ni la réception par l’appareil. Pour les vérifier, capturer séparément la sortie.

## Lire la carte et les trajets

**Map** permet de choisir les périphériques dans **MIDI endpoints**, de rechercher un nom et de tirer les câbles. **Signal paths** présente chaque route configurée sur une ligne, même si le périphérique est masqué sur la carte. Cliquer sur le bloc central puis sur **Connection properties…** pour modifier le filtre, le canal de sortie, la transposition ou le traitement des ticks. « Active » indique une route active et ne prouve pas qu’un appareil reçoit les messages.

Un groupe UMP correspond ici à un port logique. Un périphérique peut exposer jusqu’à 16 groupes de 16 canaux chacun. Sur un périphérique multigroupe, **Group 2** désigne le deuxième groupe, et **Ch 2** le deuxième canal du groupe choisi. Les ticks F8 et les commandes de transport sont indépendants du canal. Le port virtuel TimoxVasio utilise un seul groupe. La référence audio sert à positionner les événements dans le temps sans ajouter de données privées au message MIDI envoyé.

### Relancer un motif sur un câble

Avec [Mixette MIDI Clock](https://github.com/timox/k3/tree/main/mixxx_midi_clock), choisir le groupe de sortie dans Mixxx et le relier à la destination. Ce mapping émet déjà FA, F8 et FC. Pour piloter aussi le générateur, choisir **External MIDI Clock (F8)**. Réserver **Mixxx · MIDI for light** aux notes Beat du mapping de lumière. Ne pas doubler une route directe par une route du générateur vers le même port.

Clic droit sur le câble → **Add pattern restart…**. Autoriser Clock, Start et Stop. Le préréglage **Clock + Start + Stop** en mode autorisation exclut notamment les notes. Le bloc ne crée aucun port. Pour le retirer, ouvrir **Edit pattern restart…**, décocher **Pattern restart on this cable** puis enregistrer.

- **Received Start** commence le comptage au premier F8 suivant FA. À 96 ticks, les ticks 1 à 96 passent, puis FC et FA précèdent le tick 97. La séquence se répète toutes les quatre noires.
- **First tick** ajoute FA devant le premier F8. Ce départ local peut se produire même à l’arrêt du logiciel si son horloge tourne en continu. Un vrai Stop suspend les relances jusqu’au prochain Start. Un silence ne donne aucune position.
- **Start only** ajoute uniquement FA aux limites suivantes. Avec 8 ticks, la période vaut un tiers de noire. Un séquenceur déjà en lecture peut ignorer FA. Les commandes précèdent le tick dans l’ordre d’envoi, sans délai artificiel ni garantie de réaction matérielle.

L’API utilise `restartTicks` (1 à 65535, absent pour désactiver), `startOnFirstTick` et `startOnly` (faux par défaut). Le compteur suit les ticks de cette route après filtrage, avant remise au pilote. Aucune retransmission en cas de refus.

### Si la création du périphérique virtuel reste bloquée

Dans **MIDI ports and groups…** ou sur l’écran d’erreur MIDI, **Restart MIDI module** relance uniquement le module TimoxVasio. Si cela ne suffit pas, enregistrez votre travail. **Restart Windows MIDI Services…** interrompt le MIDI de toutes les applications. Confirmez puis acceptez la demande administrateur Windows. Le moteur audio reste lancé.

TimoxVasio arrête son module puis demande à Windows de redémarrer MidiSrv. Si l’arrêt reste en attente pendant dix secondes, une seconde confirmation autorise la fermeture forcée par `taskkill.exe`, même si l’arrêt était déjà en cours. TimoxVasio vérifie le PID, la session système et le chemin de MidiSrv.exe avant et après confirmation. Par défaut, la réponse est non. Si le processus est partagé, a changé ou ne peut pas être vérifié, aucune fermeture forcée n’est proposée.

Vérifiez ensuite le périphérique virtuel et les routes dans la carte. Il peut être nécessaire de rouvrir les ports dans les autres applications. En cas de récidive, exportez les journaux dans **Diagnostic** et vérifiez les mises à jour Windows et le [suivi Microsoft MIDI](https://github.com/microsoft/MIDI/issues/1047). Cette opération de dépannage reste manuelle.

## Link Lead et suivi Mixxx

Dans **MIDI → Clock**, lire le graphe de gauche à droite. Les sources sont à gauche, le bloc Link au centre, les destinations à droite. Les réglages de source sont enregistrés avec le routage. Garder des groupes séparés pour l’envoi et le retour. Ne jamais renvoyer le signal sur la platine qui l’émet.

### Publier une horloge MIDI sur le réseau

1. Dans Mixxx, activer **Mixette MIDI Clock** sur un groupe dédié. Utiliser une seule platine leader avec grille analysée. Pour une autre source MIDI, activer Start et Clock.
2. Relier la source à **F8 in** du bloc Link et choisir **Use as Link Lead…**, ou faire un clic droit sur le bloc puis **Link Lead…**. Sélectionner l’entrée et enregistrer. Démarrer ensuite la source.
3. Activer Link dans les autres applications du réseau local. Le partage de transport dépend de leur réglage Start Stop Sync. Un appareil MIDI seul peut aussi utiliser la sortie locale sans autre pair Link.
4. Pour arrêter de publier, choisir une autre source dans **Clock source…**. Le bloc Link reste en écoute si une sortie Link est câblée.

L’entrée accepte Start (FA), Continue (FB), Clock (F8) et Stop (FC). La publication commence après huit ticks exploitables et s’arrête après une seconde sans horloge. La première impulsion après départ sert d’origine à un cycle de quatre temps. Le premier temps réel de la mesure et la position du morceau ne sont pas transmis par Mixette. Un Continue réarme la mesure locale. Le calcul ajuste jusqu’à 48 horodatages et réévalue la phase tous les 12 ticks. Le tempo est lissé en régime stable. Le seuil de recalage est de 0,005 temps. Une autre source qui impose sa phase sur Link peut entrer en conflit. Seul le générateur MIDI traditionnel nécessite encore une référence audio pour ses ticks.

### Link vers une boîte à rythmes

Relier **MIDI Clock** du bloc Link au port de la machine, par exemple une TD-3. Choisir **Route clock to device…** et inclure Start et Stop. Sur la machine, sélectionner l’horloge externe USB ou DIN. Retirer toute route F8 parallèle. Les anciennes routes peuvent filtrer le transport. Le démarrage attend la prochaine mesure de quatre temps. Pour une application sans partage du transport, utiliser le menu du bloc Link quand une sortie MIDI Clock est raccordée.

### Mixxx comme participant Link délégué

La session locale et le participant Mixxx hébergé par TimoxVasio utilisent le [SDK officiel Link 5.0b4](https://github.com/Ableton/link/blob/fd3cc12552995f16dd91109b4122fd02d8594f9f/include/ableton/LinkAudio.hpp). La découverte Link Audio est activée sans créer de source ni de destination audio. Le tempo et la phase utilisent la session Link habituelle. Le compteur SDK inclut les autres participants même sans canal. La liste `channelProviders` expose les publications disponibles par `peerId`, avec le nom annoncé et les noms de canaux. Un nom ne prouve ni l’identité du processus ni l’auteur d’un changement de tempo.

Dans **Ableton Link → Connect Mixxx**, sélectionner un groupe TimoxVasio bidirectionnel dédié et cliquer sur **Connect**. Aucun câblage manuel. Si des routes utilisent déjà le groupe ou la sortie Link vers Mixxx, vérifier les routes énumérées avant de confirmer leur désactivation. **Disconnect Mixxx** désactive la liaison et laisse ces routes désactivées.

**Received** est la cible Link reçue par le script, **Mixxx** la valeur de la commande `bpm` sur la platine. **Following tempo** exige une platine en suivi actif, une cible à 0,01 BPM ou moins du tempo de session et une mesure à 0,10 BPM ou moins de la cible. Une mesure peut être temporairement différente pendant le recalage. Les [CC40–46 du script](https://github.com/timox/k3/tree/main/mixxx_midi_clock) suivent la présence sur le canal 15. Cette observation expire après 800 ms et ne publie jamais de tempo. Le champ facultatif `mixxxPeer.report` de `GET /api/v1/link` contient `target`, `measured` (0 si indisponible) et `state`. Les anciens scripts restent détectables sans mesure.

**Deck phase** affiche `mixxxPeer.report.phaseErrorMs` à chaque relevé du script (400 ms). Positif = Mixxx en retard, négatif = en avance. La platine compare la phase reçue à sa grille à la réception, avant compensation et lissage. La mesure porte sur la noire la plus proche et exclut le délai des sorties audio. Après stabilisation, un écart constant peut donc subsister à l’écoute. En suivi actif, CC47 et CC48 complètent CC46 dans la même fenêtre de 100 ms. L’écart en noires vaut (128 × CC47 + CC48 − 8192) / 16384. Une paire incomplète ou absente laisse le champ absent. CC46 = 8 signale une plage ±50 % refusée ou modifiée.

Autre accès par le graphe MIDI. Dans **MIDI → Clock**, relier **Mixxx · BPM + phase** au groupe bidirectionnel de Mixxx et choisir **Mixxx Link Peer · bidirectional**. Sur un câble existant, ouvrir **Connection properties…**, cocher **Mixxx Link Peer** puis **Save**. Ce choix réserve le groupe en direct, sans synchronisation audio sur ce câble. Les canaux du script sont imposés. Si une autre route occupe le groupe ou la sortie Link vers Mixxx, la désactiver explicitement avant d’enregistrer. Ne pas utiliser Link Lead, Mixxx Link ou Mixxx Sync en même temps.

Dans **Ableton Link**, vérifier le rôle de TimoxVasio et la présence de **Mixxx via TimoxVasio**. Une platine connectée confirme la présence du script et d’un pair Link, sans mesurer le calage audio. Pour Traktor, le nom du processus et son PID indiquent uniquement une connexion ASIO au moteur. Le SDK Link ne donne pas l’identité des autres pairs.

Installer `MixetteFollow.js` et `MixettePeer.midi.xml` du [projet k3](https://github.com/timox/k3/tree/main/mixxx_midi_clock). Activer seulement **Mixette Link Peer** sur ce groupe, SYNC désactivé sur la platine choisie. Le canal 16 transporte le tempo, la phase à la noire et le transport (CC 20–25). Le canal 15 transporte les commandes de tempo, le transport facultatif et la présence (CC 26–30). Ne pas câbler de retour supplémentaire.

La vue **Ableton Link** distingue la platine déléguée du participant local. La route `mixxxPeer: true` conserve le participant du moteur. Le script active un deuxième participant à sa présence, retiré à la fermeture ou après 1,5 s de silence. La lecture reste manuelle sauf si `shareTransport` est activé dans le script. Les autres pairs voient un participant supplémentaire, sans garantie de nom. Le réglage du pitch pendant la lecture propose un tempo. Le recalage de la platine ne change pas la phase du réseau.

Sur réseau isolé, `MidiPatchbayTests --mixxx-peer` vérifie la découverte, les deux sens et la perte de présence avec le [SDK Link](https://github.com/Ableton/link/tree/fd3cc12552995f16dd91109b4122fd02d8594f9f). Ce test change le tempo et la lecture.

### Link vers Mixxx

Relier **Mixxx · BPM + phase** au groupe de retour et choisir **Send tempo and phase**. Dans Mixxx, activer **Mixette Link Follow** sur ce groupe. Désactiver SYNC sur la platine suivie et lancer la lecture manuellement. Sans platine leader locale, il faut au moins un autre participant Link. Utiliser une seule direction pour une même platine.

### API

Pour publier, envoyer à `PUT /api/v1/midi/clock` un objet tel que `{"source":"link-lead:midi:port:1:timox-bridge"}`. Pour revenir à la source interne, envoyer `{"source":""}`. Les sorties indépendantes du graphe sont `midi:clock:link` (F8 et transport) et `midi:clock:link-mixxx` (CC canal 16). Cette dernière envoie toutes les 10 ms environ les CC 20 à 22 pour le BPM en centièmes puis 23 et 24 pour la phase de noire sur 14 bits, poids fort en premier. Ces messages sont réservés au mapping. Les supprimer des routes destinées aux synthés.

Avant retour à une ancienne version, supprimer les routes Link vers Mixxx et quitter Link Lead.
