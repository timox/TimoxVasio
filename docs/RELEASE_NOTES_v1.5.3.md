## Protection MIDI et diagnostic

Installez `TimoxVasio-1.5.3-Setup.exe` en conservant le module MIDI sélectionné. Le pilote ASIO reste en version 1.2.9.

- L’application vérifie le service Windows MidiSrv au lancement. Si le service est en cours d’arrêt, elle évite de s’y connecter. Si le service s’arrête ou change de processus pendant la session, vérifiez son état avant de relancer TimoxVasio.
- Sur les builds 26100, 26200 et 26300 de révision 8875 à 10074 ou si la version est illisible, la publication du port virtuel TimoxVasio est suspendue. Ses routes restent enregistrées mais ne transmettent plus de MIDI. Les autres ports restent utilisables si le service fonctionne.
- La version de Windows ne permet pas de confirmer l’activation du correctif progressif de Microsoft. Consultez [le signalement du blocage](https://github.com/microsoft/MIDI/issues/1047) et [le calendrier des correctifs](https://github.com/microsoft/MIDI/issues/1386).

Ouvrez **Audio setup > Diagnostic > Diagnose MIDI** pour contrôler le service, le module et les fichiers. **Export logs…** enregistre un ZIP local avec le bilan et les journaux disponibles. Vérifiez le contenu avant de le partager.

Binaires Windows non signés. Vérifiez leurs empreintes avec `SHA256SUMS.txt`.
