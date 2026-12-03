# OutputMeter

Carte de sortie SSL 12 : deux vu-mètres verticaux L/R de 120px (`meter-ssl` sur `surface-panel`), valeur dBFS sous chaque barre, curseur master sur `surface-panel` avec sa valeur en dB à droite.

Fond de carte `surface-raised` ; la plage de sorties (« Outputs 1–2 ») en 12px `text-secondary` à droite du titre ; une note décrit les routes actives ou « No active Timox route to this output pair ».

Au-dessus des sorties, le bloc « Device status » : titre de section, pastille `tv-pill--connected` à droite, puis des cartes de détail (`tv-details`) sur `surface-raised`, avec le libellé en 12px `text-secondary` et la valeur en semi-gras. La pastille utilise `success`, et non le vert `#8fe0b5` codé en dur dans `.ssl12-status.connected`, illisible en thème clair.
