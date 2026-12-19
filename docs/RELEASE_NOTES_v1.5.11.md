## TimoxVasio 1.5.11 pour Windows x64

L’onglet **MIDI** suit le démarrage du module même sans trafic MIDI. Après un redémarrage, la durée repart du nouveau lancement. La création du périphérique virtuel, l’ouverture de sa connexion et la surveillance des périphériques Windows ont chacune leur propre indication.

Si le démarrage se fige, ouvrez **Diagnostic → Export logs** avant de relancer le module. Dans `midi/engine.log`, les étapes horodatées portent le numéro du processus. Cette version permet de localiser l’attente. Elle conserve le réglage du périphérique virtuel, les groupes et les routes. Le pilote ASIO reste en version 1.2.9.
