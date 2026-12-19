# Diffusion MIDI en temps réel

## Ce qui peut saturer le système

Un seul message suffit à entretenir une boucle si une application renvoie chaque événement à sa source. Un retour par plusieurs chemins peut multiplier les événements à chaque tour. Autre cas indépendant, une sortie consomme les messages moins vite qu'ils ne lui arrivent. Toute mémoire intermédiaire finit alors par se remplir. Une moyenne de débit élevée ne garantit donc pas un temps de réponse régulier.

Dans Live, activer Sync dans les deux sens sur le même périphérique peut créer une boucle. Choisir une seule source de tempo. Quand TimoxVasio pilote Live, activer Sync sur l'entrée TimoxVasio de Live et laisser Sync désactivé sur sa sortie. Inverser ces choix si Live pilote TimoxVasio. Les notes et contrôleurs relèvent du réglage Track. Vérifier aussi les renvois MIDI Thru de l'application et du matériel.

Un périphérique bidirectionnel ne doit jamais recopier automatiquement son entrée sur sa sortie. Les routes utiles sont explicites. Une route de retour peut être légitime, par exemple pour les voyants d'un contrôleur. Un programme ne peut pas distinguer de façon fiable deux frappes identiques d'un écho externe sur la seule base de leurs octets.

## Chemin de diffusion

- Une connexion par endpoint. Lire les mots UMP directement avec FillWords. Émettre avec SendSingleMessageWords. Préparer les routes quand la configuration change.
- Pour une route directe, envoyer immédiatement avec un timestamp nul si l'échéance est passée. Une erreur d'envoi termine cette tentative. Aucun rejeu, rattrapage, filtrage des répétitions ou accusé de réception applicatif.
- Garder l'observation facultative. Une lecture lente peut faire perdre des lignes au moniteur. Elle ne doit pas faire attendre l'envoi. Le nombre de messages acceptés par le service ne prouve pas leur réception matérielle.
- L'horloge MIDI F8 donne 24 impulsions par noire, soit 48 par seconde à 120 BPM. L'horloge audio fournit une position en échantillons. PipeWire exprime un événement par son décalage dans le cycle audio sur un port de contrôle distinct. TimoxVasio dispose d'une position et d'une génération d'horloge. Les messages ordinaires ne requièrent aucune quantification musicale.
- Le réglage explicite de régularisation des ticks utilise une marge de 2 ms après estimation du tempo. Une échéance de sortie dépassée se traduit par un envoi immédiat. La génération d'horloge constitue une fonction distincte.

## Filtres

Le [mélangeur de contrôles de PipeWire](https://github.com/PipeWire/pipewire/blob/faa770f32ab6a405ebc850c4299a019b49cf816c/spa/plugins/control/mixer.c#L696-L702) teste les types par masque. Il [conserve la position des événements](https://github.com/PipeWire/pipewire/blob/faa770f32ab6a405ebc850c4299a019b49cf816c/spa/plugins/control/mixer.c#L815-L848) pendant les conversions MIDI et UMP.

TimoxVasio prépare deux masques par route lors de la configuration, pour les canaux sélectionnés et les autres. Le moteur consulte uniquement les routes de la source. Les messages système utilisent le premier masque indépendamment du canal. Le même masque détermine si une sortie reçoit les ticks corrigés. Un message accepté sans transformation conserve ses mots UMP et son horodatage. Ces règles de filtrage sont propres à TimoxVasio.

## Limites à vérifier sous Windows

Le SDK désactive par défaut WaitForEndpointReceiptOnSend. Dans le code Microsoft inbox-preview-11, MidiXProc peut cependant attendre de la place dans le tampon partagé. La constante de délai d'une attente vaut 1 000 ms. Ce chiffre ne prédit ni le délai courant ni une borne globale sur la durée d'un appel. La version effective du service installé intervient aussi.

Le graphe appelle les destinations successivement. Un test local avec une première sortie simulée qui attend 10 ms puis refuse l'envoi a donné 10,12 ms par entrée en moyenne sur 100 messages à deux destinations. La deuxième sortie a reçu les 100 messages. Ce test isole le couplage des sorties, sans mesurer Windows. Les verrous de connexion et de publication du graphe restent aussi à examiner sous charge.

Pour qualifier une version, relever les latences médiane, p99, p99,9 et maximale par destination, les pertes, les doublons, l'ordre, la charge CPU et les décrochages ASIO. Comparer un accès direct et le passage par TimoxVasio à matériel identique. Faire durer chaque essai à débit stable, avec puis sans observation. Utiliser des messages répétés légitimes, des contrôleurs continus, des notes et leurs relâchements, du SysEx et des ticks simultanés. Ralentir ensuite une seule sortie et surveiller les autres. Couper la source et vérifier que le trafic cesse, horloge générée et Active Sensing identifiés séparément.

## Sources primaires

- [Microsoft, recommandations pour Windows MIDI Services](https://microsoft.github.io/MIDI/kb/best-practices/) et [paramètres de connexion](https://github.com/microsoft/MIDI/blob/inbox-preview-11/docs/sdk-reference/MidiEndpointConnectionSettings.md)
- [Microsoft, chemin d'envoi](https://github.com/microsoft/MIDI/blob/inbox-preview-11/src/in-box/Client/WinRT/core/MidiEndpointConnection_SendInfrastructure.cpp#L126-L136) et [attente dans le transport](https://github.com/microsoft/MIDI/blob/inbox-preview-11/src/in-box/Libs/MidiXProc/MidiXProc.cpp#L776-L791)
- [MIDI Association, messages MIDI 1.0](https://midi.org/summary-of-midi-1-0-messages)
- [Ableton, réglages MIDI et boucles de synchronisation](https://help.ableton.com/hc/en-us/articles/209774205-Live-s-MIDI-Preferences)
- [PipeWire, implémentation MIDI](https://docs.pipewire.org/page_midi.html) et [séquenceur ALSA](https://github.com/PipeWire/pipewire/blob/faa770f32ab6a405ebc850c4299a019b49cf816c/spa/plugins/alsa/alsa-seq.c#L685-L739)
- [JACK, contraintes des callbacks](https://jackaudio.org/api/group__ClientCallbacks.html), [ordre et dépassement de capacité](https://jackaudio.org/api/group__MIDIAPI.html) et [JUCE, réception MIDI](https://docs.juce.com/master/classMidiInputCallback.html)

## Choisir une source de tempo

| Signal disponible | Source dans TimoxVasio | Résultat |
| --- | --- | --- |
| Session Link avec un autre participant | Ableton Link → MIDI Clock | Relier Clock out aux sorties souhaitées pour distribuer les ticks F8. |
| Timing Clock (F8) reçu depuis une application | Port TimoxVasio dans la liste des sources MIDI | Le moteur suit l’horloge MIDI externe. Pour une simple transmission, relier From apps à la destination. |
| Battements du script MIDI for light | Mixxx · MIDI for light | Clock out produit les F8 avec ASIO. Partage Link facultatif. |
| Ancien mode Link seul | Mixxx MIDI for light → Ableton Link | Les battements et le tempo alimentent Link. La sortie du générateur F8 reste inactive. |

En mode `mixxx`, seule la note 50 de vélocité 100 du port choisi marque le début de la noire. L’intervalle entre deux événements horodatés donne le tempo estimé, sensible à la régularité des battements reçus. Chaque noire est subdivisée en 24 positions arrondies à l’échantillon ASIO. Les échéances passées sont sautées. Sans nouveau battement le moteur termine cette noire puis cesse de produire des ticks. Après une interruption supérieure à une noire et demie il faut deux nouveaux battements. Un redémarrage ASIO abandonne la subdivision en cours. Les messages déjà remis au service MIDI restent programmés. En mode `mixxx-sync`, le même tempo et la même phase sont aussi publiés sur Link, sans condition de présence de pairs.

Pour la passerelle historique `mixxx-link`, dans [Mixxx 2.5.6](https://github.com/mixxxdj/mixxx/blob/2.5.6/res/controllers/Midi_for_light-scripts.js#L481-L504), activer Beat et BPM. Le script émet une note 50 de vélocité 100 à chaque battement de la platine retenue. La note 52 code le tempo entier entre 50 et 177 BPM. Un tempo de 129,8 devient 129. Un flux composé uniquement de F8 ne commande pas cette passerelle. Éviter de mélanger des notes musicales identiques sur cette entrée. Le [travail d’intégration native de Link dans Mixxx](https://github.com/mixxxdj/mixxx/pull/10999) est distinct de ce script.

Le [commit initial](https://github.com/timox/TimoxVasio/commit/1673276) a introduit deux modes exclusifs. Le compteur de participants désigne les autres membres de la session Link. Zéro participant explique l’absence de ticks en mode Link vers MIDI. En mode Mixxx vers Link, le tempo affiché en tête est celui de la session et le badge de From apps indique le tempo F8 mesuré séparément.

## De Link à la carte audio

[Link sous Windows](https://github.com/Ableton/link/blob/45931b8bd2a7066f1950f2a0beab81a0c51f28fe/include/ableton/platforms/windows/Clock.hpp) utilise QueryPerformanceCounter, comme Windows MIDI Services. Pour chaque 1/24 de noire, TimoxVasio convertit l’échéance absolue de Link de microsecondes en nanosecondes. La fenêtre de 20 ms permet de soumettre les ticks futurs à l’avance. Un changement de tempo ou la disparition du dernier participant ne retire pas les ticks déjà confiés au service.

Une route directe conserve cette échéance. Une route synchronisée la projette sur la position audio avec la fréquence mesurée, arrondit à l’échantillon le plus proche puis retrouve l’échéance Windows. À 48 kHz, le seul arrondi vaut au plus environ 10,4 µs. Cette borne exclut les erreurs de mesure, le service MIDI, les pilotes et le matériel. Aucune attente du prochain bloc audio n’est ajoutée. Link fixe le tempo et la phase. La carte fournit la relation entre temps et échantillons.

Dans PipeWire, le [séquenceur ALSA en entrée](https://github.com/PipeWire/pipewire/blob/faa770f32ab6a405ebc850c4299a019b49cf816c/spa/plugins/alsa/alsa-seq.c#L692-L739) traduit l’âge de l’événement en décalage dans le cycle. [En sortie](https://github.com/PipeWire/pipewire/blob/faa770f32ab6a405ebc850c4299a019b49cf816c/spa/plugins/alsa/alsa-seq.c#L855-L868), il ajoute le décalage converti en nanosecondes à la référence de la file ALSA. C’est cette relation temporelle qui est comparable. Le séquenceur ALSA ne définit pas la politique de synchronisation Link de TimoxVasio.

Pour mesurer le résultat, comparer les mêmes ticks Link sur deux sorties, directe et synchronisée, avec une capture horodatée indépendante. Faire varier la taille du tampon ASIO, le tempo et l’activité du moniteur. Mesurer l’écart de phase, la dispersion et les ticks absents à la sortie. Les lignes manquées par le moniteur seul ne mesurent pas les pertes de transmission.

## Mesure facultative du trajet

Le client Electron envoie sur le WebSocket existant un message de souscription `{"command":"midi.stream","map":true,"trace":false,"input1":false,"tempo":false}`. La carte reçoit un premier état puis des événements `midi.snapshot`. Un changement de port Windows déclenche un inventaire. Les notifications de trafic sont regroupées hors du rappel MIDI. Seule une mesure explicitement lancée active `midi.trace` (500 ms pour le diagnostic ou 200 ms pour le test de tempo, avec ou sans l’entrée 1). La fermeture de la vue retire son abonnement. Une reconnexion rétablit les abonnements actifs et fournit un nouvel état initial.

Pour les clients HTTP, le premier GET /api/v1/midi?observe=1&clockAfter=0 arme le relevé et donne la référence de départ. Reprendre ensuite clockTrace.cursor dans clockAfter à chaque lecture. Le relevé expire après deux secondes sans lecture. Les 512 dernières observations sont partagées entre lecteurs. Une nouvelle session ou génération audio coupe la continuité des intervalles.

Les indices source et destination désignent clockTrace.ports. Des indices identiques indiquent une entrée. eventNs contient son horodatage ou, en sortie, l’échéance demandée ou l’instant de soumission immédiate. observedNs est l’instant local d’observation. originNs conserve l’horodatage initial pour les routes directes. Les nanosecondes sont des chaînes décimales pour conserver leur précision.

Le lecteur alloue la mémoire. En cas de contention, le chemin MIDI abandonne la mesure et incrémente missed. Les observations écrasées se déduisent de la progression du curseur et du nombre de points reçus. Le relevé ne rejoue aucun message et ne touche pas au callback ASIO.

Chaque sortie porte le routeId de la règle appliquée, même si plusieurs règles partagent les mêmes ports. Le champ windowEndMs de bufferHealth identifie la fenêtre audio déjà comptée quand une mise à jour des autres mesures la renvoie.

## Repérer une sortie lente

Sur un trajet sélectionné, **Slowest MIDI send call** montre la durée maximale des appels d’envoi de F8 par relevé, refus inclus. La sonde lit l’heure au retour de l’appel uniquement pendant la mesure. Le champ facultatif `sendDurationNs` est nul (`null`) à l’entrée. Un pic sur une première sortie peut expliquer une baisse de la marge de programmation sur la suivante. La durée inclut une éventuelle suspension du thread et ne mesure pas le délai jusqu’au matériel.

Le test de routage injecte 100 000 notes et ticks en alternance. Une sortie refuse chaque envoi, l’autre accepte les 100 000 messages. Les 200 000 tentatives vérifient l’absence de renvoi. Ce test fonctionnel ne mesure pas le débit de Windows MIDI Services.
