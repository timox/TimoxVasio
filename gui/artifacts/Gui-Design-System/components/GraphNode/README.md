# GraphNode

Nœud et câbles du graphe de routage (React Flow), tels que l'application les dessine (`.patchbay-interface`, `.patchbay-port`, `.patchbay-flow-handle`).

**Nœud** — fond `surface-card`, contour `routing-outline`, liseré gauche de 4px à la couleur de catégorie, rayon `radius-surface`, ombre `shadow-node`. En-tête de 40px teinté à 12 % (26 % en sombre) de cette couleur, avec badge de type (« IN/OUT », « Generator »), nom tronqué et nombre de liens. Puis : ligne de capacité (« In 8/8 · Out 0/0 used ») sur `surface-inset`, en-têtes INPUTS/OUTPUTS, ports de 34px, pied (« +10 unused ports »). Un nœud à entrées et sorties a deux colonnes : entrées à gauche, sorties à droite.

**Accroches** — une par port, posée à cheval sur le bord extérieur du nœud (bord gauche pour une entrée, bord droit pour une sortie) et centrée sur la ligne du port : toutes les accroches d'un côté forment une colonne verticale régulière, au pas de 34px. 13px, contour 2px à la couleur de catégorie, fond `surface-card`. Forme : **carré arrondi (3px) pour un port de pilote ASIO physique**, rond pour tout le reste. Le port sélectionné et son accroche se remplissent en `routing-selection`. Le libellé garde 14px de marge pour ne jamais passer sous l'accroche.

**Câbles** — style « circuit » : départ horizontal depuis l'accroche, coude arrondi à 7px, segment vertical, arrivée horizontale dans l'accroche. Couleur `cable-default` (ou la couleur choisie pour la route), épaisseur 2.8px active, 2.2px sauvegardée, 3.2px WASAPI, 4px sélectionnée avec halo `cable-halo`, 4.5px pour le signal de test (`routing-test-signal`). Pointillé 7/4 : en attente d'application ; 2/5 en `cable-muted` : route coupée. Étiquette de câble (« ASIO L », « WASAPI », « Test signal ») centrée sur le segment vertical.

**Vu-mètre de port** — piste `meter-track` de 44px, remplissage `meter-present` quand un signal passe, niveau dBFS et LUFS court terme en chiffres tabulaires.
