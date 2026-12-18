## Windows x64 · Horloge MIDI et ports par application

Installez `TimoxVasio-1.5.5-Setup.exe` en gardant le module MIDI sélectionné. Le pilote ASIO reste en version 1.2.9.

Le SDK fourni inclut les en-têtes de démarrage et de protection du service MIDI manquants dans la 1.5.4. La CI Windows a compilé le client MIDI depuis l’archive extraite.

- **Renoise et TD-3** — Sur le câble entre **From apps** et la TD-3, activez ou désactivez la correction d’horloge par clic droit. Dans **Connection properties…**, choisissez **Clock + transport** pour transmettre aussi les commandes de lecture.
- **Mesure** — Ouvrez **Measure BPM change…** sur le câble. Pour mesurer la réponse sonore, branchez la TD-3 sur l’entrée 1 de la SSL et jouez une note courte par double croche.
- **Ports dédiés** — Clic droit sur le bloc **TimoxVasio**, puis **MIDI ports and groups…** et **Add port**. Les groupes ajoutés sont permanents dans cette interface. Fermez les applications MIDI, redémarrez le moteur puis rouvrez les applications.
- **Mixxx** — Affectez la sortie du script **MIDI for light** au groupe dédié et activez **Beat**. Le témoin distingue cette note des ticks F8. Il identifie le groupe et le message sans certifier le processus émetteur.

### Compatibilité Windows MIDI Services

La protection de la version 1.5.3 reste active. Sur les builds 26100, 26200 et 26300 de révision 8875 à 10074 ou si la version est illisible, TimoxVasio suspend le périphérique virtuel et ses groupes pour éviter un [blocage de MidiSrv](https://github.com/microsoft/MIDI/issues/1047). Les routes restent enregistrées. Vérifiez Windows Update et **Audio setup > Diagnostic > Diagnose MIDI**.

Binaires Windows non signés. Vérifiez les empreintes avec `SHA256SUMS.txt`.
