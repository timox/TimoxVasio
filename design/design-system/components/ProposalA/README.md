# ProposalA

**Proposition A — « Atelier » : plus de place pour le graphe.** Même écran, mêmes fonctions, rangé autrement. C'est la moins coûteuse.

**Ce qui gêne aujourd'hui → ce que A change**

| Aujourd'hui (vue Routing) | Avec A |
|---|---|
| Au-dessus du graphe s'empilent quatre bandes : bannière « Configuration applied », onglets Graph/Help, barre d'outils, cadre du graphe. Le graphe n'a qu'environ 60 % de la hauteur. | Une seule barre : Graph/Help, Search, Expand, Profiles, zoom, Auto-arrange et l'état « Configuration applied ». Le bouton « Apply configuration » n'y apparaît que s'il y a des changements à appliquer. Le graphe gagne environ 150px de hauteur. |
| La colonne « Sections » prend 176px de large, alors qu'on ne s'en sert que pour changer de vue. | Un rail d'icônes de 56px (libellé en infobulle) : 120px de plus en largeur pour le graphe. |
| Le menu du câble propose des actions, mais pas de raccourcis, et la matrice de canaux est difficile à trouver. | Menu du câble : en-tête source → destination, Modify connection… (Entrée), Mute (M), Appearance…, **Channel matrix…** (la matrice de cette connexion seulement), Remove connection (Suppr). |
| Sur un grand graphe, on se perd et on ne sait plus ce que signifient les formes d'accroche. | Légende repliable (carré = ASIO physique, rond = application…) et minicarte en bas à droite. |

Rien ne change dans le graphe lui-même. Règle de `AGENTS.md` respectée : aucun panneau à côté du graphe, actions par menu contextuel, détails en fenêtre modale.

**Nécessite du code** (non fourni)
- Rail d'icônes : un jeu d'icônes par section, état replié mémorisé, infobulles accessibles.
- Fusion bannière + onglets + barre d'outils en une barre, et bouton Apply affiché selon l'état.
- Raccourcis clavier du menu de câble et entrée « Channel matrix… » directe (la matrice par connexion existe déjà).
- Minicarte : composant `MiniMap` de React Flow, non utilisé aujourd'hui.
