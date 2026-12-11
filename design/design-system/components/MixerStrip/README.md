# MixerStrip

Tranche de mixage SSL 12, contrôles moniteur et départs auxiliaires (`.ssl12-preamp-channel`, `.ssl12-preamp-toggle`).

Une tranche sur `surface-raised` (grille de 215px minimum) contient : son nom, un curseur « Main level » (carte `surface-panel`, libellé à gauche, valeur en dB semi-gras à droite), le panoramique avec sa position écrite (« Center », « L 1 », « R 3 »), puis les bascules Mute, Solo et, pour les retours de lecture, « Direct to … ». Contrôles moniteur : la même bascule en grille. Départs : un curseur par bus, suivi d'une note 12px `text-secondary` (« Muted; last sent: none »).

Bascule (`tv-toggle`, 38px) : libellé à gauche, état écrit à droite (« On » / « Off », « Waiting… » pendant l'envoi). Le stock « −∞ dB » s'écrit avec le signe moins typographique.

Amélioration : dans l'appli, une bascule enclenchée ne change que la couleur de son contour (`border-color: var(--accent)`), presque invisible, et Mute/Solo n'affichent pas d'état écrit. La maquette ajoute « On/Off » partout. Enclenchée, la bascule prend un contour de 2px `accent` sur `accent-surface`. Mute et Cut enclenchés passent en `warning` sur `warning-surface`, pour qu'une coupure se repère d'un coup d'œil.
