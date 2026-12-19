## TimoxVasio 1.5.7 pour Windows x64

Le pilote ASIO reste en version 1.2.9. Le module MIDI est facultatif à l’installation.

### Horloge MIDI

Quand le générateur interne ou asservi à une horloge MIDI reprend après une pause, il saute les ticks F8 échus en conservant la phase. Aucun renvoi des ticks perdus.

### Comparer deux mesures

1. Dans **Performance → Audio & MIDI clocks**, sélectionnez le trajet à vérifier et lancez **Start measurement**.
2. Arrêtez la mesure puis cliquez sur **Save local reference**.
3. Recommencez sur le même trajet. Les pointillés indiquent la référence locale. Comparez les pics de **Slowest MIDI send call** avec la marge de programmation et les incidents audio.

Les appels refusés comptent aussi dans la durée d’envoi. Une sortie lente peut retarder les suivantes. La réception physique nécessite une capture indépendante.

Pour utiliser les ports virtuels, activez **Enable the TimoxVasio virtual device** dans **MIDI → MIDI ports and groups…** après lecture de l’avertissement. La création du périphérique peut bloquer Windows MIDI Services.
