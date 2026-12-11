# Ssl12Console

Proposition de réorganisation de la vue SSL 12, en console : maquette de page, pas un composant isolé.

**Structure :**
1. Titre de vue et bouton « ? Help ».
2. Barre d'appareil sur une ligne : pastille Connected, numéro de série, fréquence, état SSL 360°, actions. Elle remplace les deux grands panneaux « SSL 12 Direct Control » et « Device status ».
3. Un seul niveau d'onglets, en haut : **Mixer** · **Outputs** (les 4 paires, vu-mètres, masters, routes Timox) · **Headphones** (A/B : master, Mono, Cut, Follow Mix) · **Device settings** (assignation des boutons CUT/ALT/TALK, source loopback, observations) · **Help**.
4. Onglet Mixer : 8 tranches verticales côte à côte, comme sur la console. Chaque tranche a son nom, sa source ou destination, un vu-mètre stéréo collé à un fader vertical, la valeur en dB, le panoramique avec sa position écrite, et les touches M (Mute, `warning`) et S (Solo, `accent`). Les retours de lecture portent un liseré `routing-process` qui les distingue des entrées.
5. **Sends on faders** : un sélecteur segmenté « Faders control: Main mix / Line 3–4 send / Phones A send / Phones B send » bascule ce que pilotent les mêmes faders. Il supprime la section « Mixer auxiliary sends » et ses 24 curseurs répétés.
6. Section master à droite, sur `surface-inset` : fader et vu-mètre du Monitor, touches Dim, Cut, Mono, Ø L, ALT on, ALT (ALT désactivé tant que ALT on est éteint), puis un résumé des autres sorties avec niveau et dernière valeur envoyée.

**Règles :**
- Une touche enclenchée est pleine (fond `accent`, ou `warning` pour Mute et Cut), pas seulement contournée.
- Les valeurs non confirmées par l'appareil se disent une fois, dans la section master (« last sent by Timox »), au lieu d'être répétées sous chaque curseur.
