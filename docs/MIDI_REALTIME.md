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
