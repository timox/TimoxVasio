# Feuille de route

**Français** | [English](ROADMAP.en.md)

Pistes à examiner après la version stable et pendant les essais de la préversion. L’ordre ne reflète pas une priorité et aucune date n’est annoncée.

- **Valider la compatibilité avec ASIO4ALL.** ASIO4ALL peut être sélectionné comme pilote physique, mais aucune version de TimoxVasio n'a été validée avec lui. Tester l'ouverture, la reconfiguration et le routage avec un périphérique WDM derrière ASIO4ALL, et documenter les limites.
- **Corriger la dérive d'une horloge MIDI à partir de l'horloge de la carte son.** Utiliser la position d'échantillons du pilote physique, qui sert déjà d'horloge maître, comme référence de temps pour une horloge MIDI, afin que celle-ci ne dérive pas par rapport à l'audio.
- **Fiabiliser l'exemple SuperCollider et ses tests audio.** Diagnostiquer les échecs observés lors des rendus WAV : un canal de la chaîne à six canaux peut être silencieux et le test du compresseur peut mesurer un niveau de sortie supérieur à celui attendu. Vérifier le routage des canaux, le gain du traitement et les assertions avant de considérer l'exemple comme validé.
- **Décliner TimoxVasio pour Linux en s'appuyant sur PipeWire.** Étudier une version où PipeWire remplace le pilote ASIO virtuel et la carte physique, en conservant le moteur de routage, l'API locale et Control.
- **Faciliter les retours de test par un dump à transmettre.** Produire en un geste, depuis Control ou l'API, une archive de diagnostic (versions et empreintes de la DLL et du moteur, configuration, profils, routes, état, dernières mesures de performance, journaux) que l'utilisateur peut joindre à un rapport de bug, sans données audio ni informations personnelles inutiles.
- **Qualifier les ponts WASAPI de la préversion.** Vérifier les ponts de capture, de copie et de rendu sur des matériels réels. Le [guide ASIO/WASAPI](ASIO_WASAPI_GUIDE.md) décrit les chemins audio et la [spécification](WASAPI_BRIDGE_SPEC.md) documente leur conception.
