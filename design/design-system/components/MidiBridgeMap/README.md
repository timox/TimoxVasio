# MidiBridgeMap

Le bloc permanent **TimoxVasio** regroupe les ports **To apps**, **From apps** et la sortie **Clock out**. En cas d’indisponibilité du port Windows, le bloc l’indique et conserve les commandes d’horloge disponibles.

- **MIDI endpoints** sélectionne les appareils à afficher. Le trafic et les sessions ouvertes ne changent jamais la sélection.
- Une route visible produit un câble entre deux ports. Utiliser les couleurs existantes `cable-midi` pour le direct et `cable-midi-timed` pour la synchronisation audio. Les liaisons internes restent dans la configuration.
- Les routes inactives gardent le style atténué. **Connections…** permet aussi de gérer celles dont un bloc est masqué.
- Les commandes restent dans la barre d’outils et les menus contextuels. Les données de session sont accessibles par l’API.

[Guide de la carte MIDI](../../../../docs/MIDI_PATCHBAY.md)
