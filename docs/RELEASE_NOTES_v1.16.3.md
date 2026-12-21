# TimoxVasio 1.16.3

**Analysis → Signal quality** permet de vérifier un câble audio actif pendant dix secondes, canal par canal. Choisissez **Current audio** pour observer la lecture sans la modifier. **Export report** enregistre les résultats en JSON.

**Test signal** remplace temporairement le son du câble choisi après confirmation. Baissez les écoutes et évitez tout retour de l’entrée vers la sortie testée. Le délai interne exclut les convertisseurs. Pour les inclure, sélectionnez une entrée ligne déjà routée dans **Measure at** et utilisez un câble de retour. [Détails des mesures](https://github.com/timox/TimoxVasio/blob/v1.16.3/docs/API.md#mesurer-un-câble-dans-analysis--signal-quality).

**Audio setup → Diagnostic** se concentre sur le pilote. Pour le mixage et les liaisons entre applications, laissez **Try lower latency** décoché dans **ASIO → Advanced**. Le bouton **When should I use this?** explique quand essayer cette option.

Les moniteurs MIDI et l’enregistrement des conversations en CSV restent disponibles. Fermez les applications ASIO avant l’installation. Sélectionnez le module MIDI si vous l’utilisez.

Binaires Windows non signés. Les empreintes figurent dans `SHA256SUMS.txt`.
