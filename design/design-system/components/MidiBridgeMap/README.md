# MidiBridgeMap

Graphe MIDI avec le bridge temporel et le domaine synchronisé, dessiné d'après `docs/superpowers/specs/2026-12-11-midi-virtual-router-design.md` et `docs/MIDI_PATCHBAY.md` (section « Bridge temporel audio–MIDI »). Synthèse des trois maquettes d'agent du 11 décembre 2026.

## Lecture
- **Ports ordinaires** à l'extérieur (périphériques, ports d'application `midi:virtual:`), dessinés comme aujourd'hui (`GraphNode` : liseré, en-tête teinté, accroches sur le bord extérieur, au pas de 34px). Le liseré suit la catégorie : `routing-midi-device` ou `routing-midi-loopback`.
- **Cadre du domaine** (`midi-domain-surface`, contour `midi-domain-outline`), étiqueté « Synchronized MIDI domain ». À l'intérieur, les **ports internes** du bridge (`midi:bridge:<id>`, badge « Bridge », `routing-midi-alias`), avec la même capacité que le port lié (source ou destination) et la mention « Bound to <port> ». L'**horloge du moteur** y figure quand elle est affichée.
- **Bloc de module** « MIDI bridge », unique et permanent, posé sur le bord haut du cadre. Il porte l'état écrit (`Enabled`, `Waiting for the reference`, `Disabled`, `Unavailable`) et la référence audio (`SSL ASIO Driver 1 · 48000 Hz`). Ses actions passent par son menu contextuel (voir `MidiBridgeAssign`).
- **Liens d'affectation** en tirets `routing-midi-alias`, non éditables. Ils partent de l'accroche du port ordinaire et s'arrêtent sur un repère en losange posé sur la frontière. Ce ne sont pas des routes, et il n'y a pas d'accroche fictive côté intérieur.
- **Connexions internes** (`cable-midi-timed`) entre ports internes et horloge du moteur. Filtres, transposition et canal restent réglables depuis le menu du câble.
- **Connexion directe** (`cable-midi`) entre ports ordinaires, hors du cadre : « Direct · not synchronized ». Elle ne change pas quand on affecte un port.

## Règles
- Interface en anglais, casse de phrase, comme le reste de TimoxVasio.
- Aucun câble ne traverse la frontière : on refuse de relier un port ordinaire à un port interne. Le passage se fait par l'affectation.
- Un bridge désactivé, en attente ou indisponible n'est jamais affiché actif : l'état du bloc l'écrit, et les connexions internes passent en pointillé `cable-muted` (route coupée, voir `GraphNode`).
- Aucun panneau latéral, aucun bouton d'action dans un nœud (règle d'interface d'`AGENTS.md`).
- Aucun réglage technique de minutage n'est exposé : il reste automatique.

## Nécessite du code (non fourni)
Le rendu du cadre comme groupe React Flow, le bloc de module ancré sur sa bordure, les repères de frontière, le refus des câbles qui traversent et l'affichage des quatre états à partir du statut `bridge` de l'API.
