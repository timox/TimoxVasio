TimoxVasio est la console de contrôle d'un pilote ASIO virtuel et d'un moteur de routage audio pour Windows (Electron + React, graphe React Flow). L'interface est un outil d'exploitation : sobre, dense, lisible pendant que le son tourne. Le thème **clair** est le thème par défaut. Le thème **sombre** s'active avec la bascule lune/soleil de la barre supérieure. Les deux thèmes partagent les mêmes noms de tokens.

## Contenu et ton

- L'interface est en anglais, en casse de phrase : « Audio setup », « Apply configuration », « Reset physical driver ». Seul « À propos » reste en français. Un bouton commence par un verbe.
- Le ton est factuel et précis, sans enthousiasme : « Configuration applied — saved routes match the engine. Check active counts below. » Pas de point d'exclamation, pas d'emoji.
- Dis ce qu'une action va provoquer : « Briefly interrupts audio and reopens the last saved configuration; saved connections are kept. »
- Nomme les objets comme le système : `Renoise.exe · PID 28784`, `SSL ASIO Driver 1`, `SSL ASIO Driver 1 · Mon L`.
- Donne toujours l'unité, en chiffres tabulaires : `-9.7 dBFS`, `11.5 dB`, `48000 Hz`, `512 frames`, `Mean 9.77 ms · Worst 11.28 ms`.
- Sépare deux informations sur une ligne par ` · `. Mets les compteurs entre parenthèses dans le libellé : « All (24) », « Recent events (500) ».
- « Help » est toujours le dernier onglet d'une vue. Une aide contextuelle est un bouton `?` en haut à droite (« ? Reading these measurements »).

## Mise en page

- La structure ne change jamais : barre supérieure (44px, `surface-header`, nom « TimoxVasio » en `section-title`, bascule de thème, `StatusIndicator`), navigation « Sections » à gauche (176px, `surface-nav`), contenu à droite sur `surface-page` (padding 22px × 24px).
- Une vue commence par `workspace-title` et un sous-titre en `text-secondary` (« Devices and master clock »). Viennent ensuite, au besoin, une rangée d'onglets de panneau (`Tabs`) et un panneau blanc `surface-panel` (padding 24px).
- Dans un panneau : titre `panel-title`, description en `text-secondary` 13px, champs alignés sur 640px maximum, séparateurs `border-subtle`.
- Une vue qui modifie la configuration se termine par un pied collant `surface-nav` : « Apply configuration » à gauche, état (« Configuration applied ») à droite.
- Les cartes de mesure sont sur `surface-card` dans un groupe `surface-inset` ; les cartes SSL 12 sont sur `surface-raised`.

## Couleur

- Surfaces, de l'arrière vers l'avant : `surface-page` → `surface-nav` / `surface-header` → `surface-panel` → `surface-card`. Les zones en creux (barres d'onglets, graphiques, en-têtes de tableau) utilisent `surface-inset` ou `tabs-bar`.
- Texte : `text-primary` pour le contenu, `text-secondary` pour les descriptions, libellés, axes et onglets inactifs, `text-muted` pour le désactivé.
- `accent` (pétrole en clair, turquoise en sombre) sert à une seule action principale par vue, à l'onglet actif, au filtre actif et à la sélection. Sur un fond `accent`, le texte est `on-accent`. Les fonds de sélection et de survol sont en `accent-surface`.
- `focus` est volontairement orange-brun (clair) ou ambre (sombre), hors de la teinte accent, pour rester visible sur une sélection. Contour de 2px, décalé de 2px.
- États : `success`, `warning` et `danger` sur leurs fonds `-surface`. Un état est toujours écrit (« Configured », « Changes pending », « Connected ») ; la couleur le confirme.
- Graphe : une couleur par catégorie d'objet, utilisée pour le liseré gauche, le badge de type, la poignée de port et le câble. `routing-asio` = pilote physique, `routing-process` = application, `routing-wasapi` = périphérique Windows, `routing-copy` = copie d'application, `routing-scmixer` = mixeur SCMixer, `routing-test-signal` = générateur ; `routing-profile` et `routing-saved` sont en pointillés.
- Graphiques : une métrique, une couleur fixe (`chart-physical`, `chart-cpu`, `chart-callback`). Le seuil 100 % est en `chart-limit`, pointillé 4/3.

## Typographie

- Une seule famille, `sans` (Segoe UI Variable Text, Segoe UI, Arial) : pas de police embarquée. `mono` est réservée au code (JSON, console API, Swagger).
- Échelle : `workspace-title` 21px, `panel-title` 17px, `section-title` 16px, `card-title` 14px, `body` 14px, `control` 13px (boutons, onglets, nav, libellés, aides), `caption` 12px, `kicker` et `badge` 11px, `level` 11px.
- Les grandes valeurs (`metric` 22px, `readout` 32px) et tout nombre comparable sont en chiffres tabulaires (`font-variant-numeric: tabular-nums`) : les valeurs ne doivent pas bouger pendant la mise à jour.
- Les en-têtes INPUTS/OUTPUTS des nœuds et les sur-titres sont en capitales, `kicker`, avec un espacement de 0.03 à 0.05em.

## Formes et profondeur

- Rayons : `radius-control` 4px (boutons, champs, nav, badges de type, étiquettes de câble), `radius-surface` 5px (espace de travail, cartes, nœuds), `radius-card` 6px (sections, graphiques), `radius-pill` pour `setup-state`.
- Les panneaux se séparent par une bordure `border-subtle`, pas par une ombre. Seuls les nœuds du graphe et les contrôles flottants portent `shadow-node` ; l'encart vide et les dialogues portent `shadow-overlay`.
- Hauteurs : contrôles 34px, onglets de panneau 45px, entrées de nav 37px, lignes de port 34px, poignées de port 13px.

## Iconographie

- Icônes au trait, 18px dans la barre d'outils du graphe (trait `accent` de 1.6px, extrémités rondes), 24px dans les en-têtes de nœud. Elles accompagnent toujours un libellé, sauf zoom, ajustement et bascule de thème, qui portent un `aria-label`.
- Les icônes des maquettes sont des tracés de remplacement. Le dépôt contient les vraies icônes (`AudioFlowIcon.js`, icônes de type dans `RoutingPatchbay.js`) : copie-les telles quelles pour une maquette fidèle. Aucun logo n'est fourni : le nom se compose en texte.

## Améliorations proposées

Les tokens reprennent les valeurs exactes de `gui/src`, à quelques exceptions près, signalées dans leur note d'usage :

- `chart-cpu` en sombre : `#6f5bb4` n'atteint que 2.99:1 sur `surface-inset` ; il est éclairci en `#a796e6`.
- `level` passe de 10px à 11px : les niveaux dBFS/LUFS des ports et des vu-mètres SSL 12 sont sous le seuil de lisibilité.
- La pastille « Connected » (SSL 12) utilise `success` au lieu d'un vert sombre codé en dur (`#8fe0b5`), illisible en thème clair. Même problème pour le texte d'erreur SSL 12 (`#ff9696`).
- Le JSON de la console API et du flux d'événements passe en `code` (mono) dans une `surface-inset`, comme les exemples JSON.
- Swagger UI garde ses couleurs de verbe HTTP, mais devrait reprendre `sans`, les rayons et les bordures du système.
- La page « À propos » n'a jamais reçu le thème : elle garde les couleurs sombres codées en dur de l'ancienne interface (`App.css`, `.about-component`), donc cartes grises et versions cyan illisibles en clair. Maquette corrigée : `VersionCard`.
- Les bascules SSL 12 (Mute, Solo, Direct to…, contrôles moniteur) ne montrent leur état enclenché que par la couleur du contour. Maquette corrigée : `MixerStrip` (état écrit On/Off, contour 2px, Mute et Cut en `warning`).
- `text-muted` (`#344d5b`) est plus foncé que `text-secondary` (`#53616d`) en thème clair : l'ordre est inversé par rapport au sombre. Garde les deux noms, mais réserve `text-muted` au désactivé.

## Pages

- `Ssl12Console` : proposition de réorganisation complète de la vue SSL 12, en console. Barre d'appareil sur une ligne, un seul niveau d'onglets (Mixer, Outputs, Headphones, Device settings, Help), 8 tranches verticales avec vu-mètre collé au fader, départs aux bus via « Faders control » et section master Monitor à droite. Les bascules `MixerStrip` restent l'élément des onglets Headphones et Device settings.

## Propositions de réorganisation

Trois directions autour du graphe de routage. Le graphe garde exactement son dessin actuel (voir `GraphNode`). La matrice globale n'est pas proposée : elle est illisible, et on n'accède à une matrice de canaux que depuis une connexion (« Channel matrix… »). Les trois respectent la règle d'interface de `AGENTS.md`. Chaque fiche part des problèmes de l'écran actuel et liste ce qui **nécessite du code**, sans le fournir.

| Problème de l'écran actuel | A « Atelier » | B « Colonnes » | C « Studio » |
|---|---|---|---|
| Le graphe manque de place (bandes empilées, colonne de navigation) | **Résolu** : une seule barre, rail d'icônes | — | En partie : navigation en haut |
| Les câbles se croisent, pas de sens de lecture | Légende et minicarte seulement | **Résolu** : couloirs Sources → Processing → Destinations | — |
| Ajouter un objet se fait à plusieurs endroits | — | **Résolu** : menu de fond « Add to graph » avec recherche | — |
| Le stéréo se câble canal par canal | — | **Résolu** : mode Pairs | — |
| On ne peut pas annuler des changements en attente | — | **Résolu** : Discard | — |
| Il faut quitter le graphe pour voir la charge et les niveaux | — | — | **Résolu** : indicateurs dans l'en-tête, tiroir Meters, vu-mètre de bloc |
| Coût en code | Faible | Moyen à élevé (mise en page, paires) | Moyen (tiroir, abonnements) |

Les trois se combinent : A peut servir de base, avec les couloirs et Pairs de B, puis les indicateurs d'en-tête de C.

## MIDI · bridge temporel et domaine synchronisé

Trois maquettes d'agent (11 décembre 2026) décrivaient le bridge de trois façons. `MidiBridgeMap` et `MidiBridgeAssign` les remplacent et suivent la spécification `docs/superpowers/specs/2026-12-11-midi-virtual-router-design.md` :

| Problème dans les maquettes d'agent | Ce que font les maquettes du système |
|---|---|
| Trois métaphores (bridge à cheval, routeur central, deux passerelles) et des noms qui changent | Un cadre de domaine, un bloc de module permanent sur sa bordure, des ports internes à l'intérieur |
| Interface en français | Anglais, casse de phrase, noms système (`KeyStep 37`, `UM-ONE`, `SSL ASIO Driver 1`) |
| Flux vertical, accroches en haut et en bas des nœuds | Lecture de gauche à droite, accroches sur les bords comme `GraphNode` |
| Bouton « Affecter des ports… » dans un nœud | Menu contextuel du bloc, puis boîte modale (règle d'`AGENTS.md`) |
| Câbles qui entrent dans le domaine comme des routes | Liens d'affectation en tirets jusqu'à un repère de frontière : ce ne sont pas des routes |
| « Activé · SSL 12 · 48 kHz » | Quatre états écrits (`Enabled`, `Waiting for the reference`, `Disabled`, `Unavailable`) et la référence réelle |
| Horloge du moteur absente | Elle se connecte aux ports internes, dans le domaine |
| Légende dans une seule maquette | Légende des trois traits : connexion ordinaire, connexion synchronisée, affectation |

Nouveaux jetons : `routing-midi-device` et `routing-midi-loopback` (repris de l'app), puis, proposés, `routing-midi-clock`, `routing-midi-alias`, `midi-domain-surface`, `midi-domain-outline`, `cable-midi`, `cable-midi-timed`.

## Composants

Maquettes de référence, en CSS seul (`components/bundle.css`, classes `tv-`, sur un conteneur `.tv`), reprises des classes réelles de l'application : `Button`, `Badge`, `StatusIndicator`, `Banner`, `Tabs`, `SideNav`, `Select`, `FilterToggle`, `DataTable`, `Toolbar`, `ChartPanel`, `MetricCard`, `OutputMeter`, `MixerStrip`, `VersionCard`, `GraphNode`, et les maquettes MIDI `MidiBridgeMap` et `MidiBridgeAssign`. Chaque `components/<Nom>/README.md` donne la classe d'origine et ses règles.
