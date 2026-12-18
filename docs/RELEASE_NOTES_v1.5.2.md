## Diagnostic MIDI sous Windows

Installez `TimoxVasio-1.5.2-Setup.exe` avec le module MIDI sélectionné. Le pilote ASIO reste en version 1.2.9.

- L’onglet MIDI indique l’étape de démarrage et le temps écoulé si le module se fait attendre.
- Dans **Audio setup > Diagnostic**, cliquez sur **Diagnose MIDI** pour contrôler le service Windows, les fichiers installés et l’état du module. Ce contrôle fonctionne sans réponse du module et sans la console facultative.
- **Export logs…** enregistre un ZIP local avec le bilan MIDI et les journaux disponibles. Vérifiez leur contenu avant partage, ils peuvent contenir des chemins locaux ou des noms de périphériques.

Cette version facilite la localisation des blocages. Elle ne modifie pas les routes MIDI enregistrées lors du diagnostic. Les binaires Windows sont non signés. Vérifiez leurs empreintes avec `SHA256SUMS.txt`.
