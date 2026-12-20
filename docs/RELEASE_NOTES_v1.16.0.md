# TimoxVasio 1.16.0

Dans l’onglet MIDI, **Stop MIDI module…** permet d’arrêter le module même si la carte reste affichée pendant un blocage. Cette action interrompt les ports et les routes MIDI de TimoxVasio. Le moteur audio et le service MIDI de Windows restent actifs.

Après confirmation, le moteur attend la fin de la requête MIDI en cours, puis demande au module de quitter. Si le module ne répond toujours pas au bout de trois secondes, le moteur force la fermeture de sa propre instance de `TimoxMidiModule.exe` et consigne l’incident dans les journaux.

Pour reprendre, utilise **Restart MIDI module**. Réserve **Restart Windows MIDI Services…** aux blocages du service Windows, car cette opération interrompt le MIDI de toutes les applications.

Ferme les applications ASIO avant l’installation. Sélectionne le module MIDI dans le programme d’installation pour disposer de ces commandes.
