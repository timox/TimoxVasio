# Système de design TimoxVasio : principes d'utilisation et de gestion

Ce document fixe comment on utilise le système de design de l'interface TimoxVasio et comment on le fait évoluer. Il s'adresse à toute personne ou tout agent qui modifie `gui/`. Il complète `AGENTS.md`, qui reste prioritaire en cas de conflit.

## 1. Ce que contient le système

| Élément | Où | Rôle |
|---|---|---|
| Tokens | `gui/src/theme/tokens.css` | Les **seules** valeurs visuelles de l'interface : couleurs (clair et sombre), ombres, espacements, rayons, tailles, polices, échelle typographique |
| Styles de base | `gui/src/theme/base.css` | Éléments HTML (`button`, `input`, `select`, focus, `body`), uniquement avec des tokens |
| Composants | un fichier CSS à côté de chaque composant | Mise en forme du composant, uniquement avec des tokens |
| Référence visuelle | artefact « TimoxVasio » (système de design Claude) | Brand book, maquettes de chaque composant et des pages, notes d'usage de chaque token |
| Règles d'interface | `AGENTS.md` | Organisation des écrans et des interactions, notamment autour du graphe de routage |

## 2. Principes d'utilisation

### 2.1 Aucun style codé en dur

- Aucune couleur, taille de police, interligne, graisse, espacement, rayon, ombre ou police littérale dans le CSS de composant, le JSX (`style={{…}}`) ou le JS.
- Exceptions admises : `0`, `100%`, `auto`, `inherit`, `currentColor`, `transparent`, et la mise en page structurelle (`flex: 1`, `minmax(0, 1fr)`, nombre de colonnes).
- Les coordonnées calculées du graphe (positions React Flow) sont des données, pas des styles.
- Une valeur qui manque devient un token (section 3). On n'écrit jamais « provisoirement » un littéral.

### 2.2 Un token se choisit par son rôle, pas par son apparence

- On choisit `--text-secondary` parce que c'est un texte secondaire, et non parce qu'on veut « un gris ».
- Chaque token a une note d'usage qui dit où il s'emploie et sur quels fonds. **On ne détourne pas un token** de son usage parce que sa valeur convient aujourd'hui : elle peut changer demain.
- Si aucun rôle existant ne correspond, on crée un token (section 3).

### 2.3 Deux thèmes, une seule source

- Le thème clair est le thème par défaut (`:root`) ; le sombre s'applique sur `:root[data-timox-dark]`.
- Le changement de thème se fait **uniquement par les valeurs des tokens**. Une règle `[data-timox-dark] .composant { … }` n'est admise que pour une proportion qui diffère entre thèmes (ex. teinte d'en-tête de nœud à 12 % en clair, 26 % en sombre), et elle s'écrit avec des tokens.
- Tout nouveau token a ses deux valeurs, vérifiées dans les deux thèmes.

### 2.4 Lisibilité et accessibilité

- Texte : 4.5:1 minimum sur chacun des fonds cités dans sa note d'usage, dans les deux thèmes (3:1 pour un texte de 24px et plus, ou gras de 19px et plus).
- Contours de contrôle, anneau de focus, accroches, câbles, icônes porteuses de sens : 3:1 minimum.
- Taille minimale de texte : 11px. Les niveaux dBFS et LUFS ne descendent plus à 10px.
- Focus clavier : contour plein de 2px `--focus`, décalé de 2px, sur tout élément focalisable. On ne retire jamais `outline` sans le remplacer.
- Un état ne repose jamais sur la couleur seule : il est toujours écrit (« Configured », « On », « Off », « Not set », « Engine: running »).

### 2.5 Ton et contenu

- Interface en anglais, en casse de phrase. Seul « À propos » reste en français.
- Un bouton commence par un verbe : « Apply configuration », « Reset physical driver ».
- Ton factuel et précis, sans point d'exclamation ni emoji. On dit ce que l'action va provoquer (« Briefly interrupts audio… »).
- Toujours l'unité, en chiffres tabulaires : `-9.7 dBFS`, `48000 Hz`, `512 frames`.
- Séparateur ` · ` entre deux informations ; compteur entre parenthèses dans le libellé (« All (24) »).

### 2.6 Organisation des écrans

- Une seule action principale par vue (bouton plein `--accent`), et seulement quand elle a un effet : « Apply configuration » n'apparaît que s'il y a des changements à appliquer.
- « Help » est toujours le dernier onglet ; l'aide contextuelle est un bouton `?` en haut à droite de la vue.
- Règle de `AGENTS.md` autour du graphe :
  - la navigation ne porte que les sections et l'état global ;
  - les actions sur les objets de routage partent des menus contextuels ;
  - les détails s'ouvrent en fenêtre modale ;
  - aucun panneau permanent de propriétés à côté du graphe ;
  - sélectionner un câble n'ouvre rien.
- Pas de matrice globale : la matrice de canaux ne s'ouvre que depuis une connexion (« Channel matrix… »).

### 2.7 Le graphe de routage a un dessin figé

Le graphe est la partie la plus aboutie de l'interface. Ses conventions ne changent que par une décision explicite (section 4) :

- **Nœud :** liseré gauche de 4px à la couleur de catégorie, en-tête teinté, ports de 34px.
- **Accroches :** 13px, à cheval sur le bord extérieur du nœud et centrées sur la ligne du port ; carrées (rayon 3px) pour un port ASIO physique, rondes sinon.
- **Câbles « circuit » :** coudes arrondis à 7px.
- **Épaisseur des câbles selon l'état :**

  | État | Épaisseur |
  |---|---|
  | Actif | 2.8px |
  | Sauvegardé | 2.2px |
  | WASAPI | 3.2px |
  | Sélectionné | 4px, avec halo |
  | Signal de test | 4.5px |

- **Pointillés :** 7/4 pour un câble en attente, 2/5 pour un câble coupé.
- **Une couleur de catégorie par type d'objet**, utilisée de la même façon pour le liseré, le badge, l'accroche et l'étiquette de câble.

## 3. Gérer les tokens

### 3.1 Ajouter un token

1. **Vérifier qu'aucun token existant ne couvre le rôle.** S'il en existe un, l'utiliser.
2. **Nommer par le rôle**, en kebab-case, préfixé par sa famille :
   - `surface-`, `text-`, `border-`, `accent-`, `success`, `warning` et `danger` (avec leurs `-surface`) ;
   - `routing-`, `cable-`, `meter-`, `chart-`, `palette-<id>-` ;
   - `space-`, `radius-`, `shadow-`, `font-`, `text-<rôle>-size|line|weight`.

   Jamais de nom de couleur (`--blue-500`) ni de nom de composant isolé.
3. **Donner les deux valeurs**, clair et sombre. Formats admis : hexadécimal, `rgb()`, `hsl()`, `oklch()`, sans `var()` ni `color-mix()` dans la valeur.
4. **Écrire la note d'usage** : où il s'emploie et, pour une couleur de texte, sur quels fonds.
5. **Vérifier les contrastes** de la section 2.4 dans les deux thèmes.
6. **Reporter le token** dans `tokens.css` et dans le système de design (section 5), puis noter l'ajout au journal (section 6).

### 3.2 Modifier une valeur

- Une modification de valeur touche tous les écrans qui utilisent le token : on vérifie chaque usage cité dans sa note et on refait les captures des vues concernées, dans les deux thèmes.
- Une valeur qui ne passe pas le contraste n'est pas corrigée localement : on corrige le token, ou on en crée un nouveau si le besoin est vraiment différent.
- Les valeurs issues du code d'origine sont gardées telles quelles, sauf écart volontaire documenté dans la note du token. Exemple actuel : `--chart-cpu` en sombre, éclairci parce que `#6f5bb4` n'atteignait que 2.99:1.

### 3.3 Renommer ou retirer un token

1. Marquer le token comme déprécié dans sa note d'usage (« Déprécié : utiliser `--…` »).
2. Remplacer tous ses usages dans la même modification.
3. Le supprimer de `tokens.css` et du système de design.
4. Noter le retrait au journal.

On ne garde pas d'alias « pour compatibilité » au-delà d'une version.

## 4. Gérer les composants et les écrans

- **Réutiliser avant de créer.** Un nouveau besoin se couvre d'abord par une variante d'un composant existant (bouton, badge, bascule, onglets, menu contextuel, tableau, carte de mesure…).
- **Créer un composant** seulement si aucun existant ne convient. Il a alors :
  - un fichier CSS qui n'utilise que des tokens ;
  - un nom accessible pour chaque élément interactif ;
  - des tests par rôle et par libellé, jamais par classe CSS ;
  - une fiche dans le système de design : maquette dans les deux thèmes, règles d'usage, ce que le consommateur fournit.
- **Modifier un composant** : on vérifie toutes les vues qui l'utilisent et on met à jour sa fiche.
- **Changer une convention figée** (dessin du graphe, règle de `AGENTS.md`, organisation de la proposition A) demande une décision explicite du responsable (section 7). Elle est notée au journal avec sa raison.
- **Les maquettes du système de design** décrivent l'intention ; **le code fait foi pour les valeurs** une fois une modification livrée. Tout écart constaté entre les deux est corrigé d'un côté ou de l'autre, jamais laissé en l'état.

## 5. Garder le code et le système de design alignés

- Le système de design contient les mêmes tokens que `tokens.css`, avec les mêmes noms, valeurs et notes d'usage.
- Toute modification de token ou de composant est reportée des deux côtés **dans la même livraison**.
- À chaque version de l'interface, un contrôle compare `tokens.css` à la liste du système de design : même nombre de tokens, mêmes noms, mêmes valeurs. Tout écart bloque la version.

**Nécessite du code** (non fourni) :
- un `tokens.json` versionné dans le dépôt, avec un script qui génère `tokens.css`, pour n'avoir qu'une seule saisie ;
- un test qui échoue si un littéral de style apparaît hors de `tokens.css` ;
- un test qui échoue si un couple texte/fond déclaré passe sous son seuil de contraste.

## 6. Journal des changements

Chaque modification du système s'inscrit dans `gui/src/theme/CHANGELOG.md` : la date, la version de l'interface, ce qui change (token ajouté, modifié, déprécié ou retiré ; composant ajouté ou modifié ; convention changée), la raison et les vues touchées. Le journal est la mémoire des décisions : un choix qui n'y figure pas n'est pas acquis.

## 7. Responsabilités

- **Responsable du système :** Johnny (Timothée Foucart). Il valide tout nouveau token de couleur, tout nouveau composant et tout changement de convention figée.
- **Contributeurs et agents :**
  - ils appliquent ce document sans exception ;
  - ils proposent les nouveaux tokens et composants avec leur justification et leurs contrôles de contraste ;
  - ils signalent tout écart entre le code, le système de design et ce document plutôt que de le contourner.
- **Un agent** vérifie chaque constat avant d'agir, et livre ses vérifications et ses captures avec ses modifications.

## 8. Liste de contrôle avant de livrer une modification d'interface

- [ ] Aucun littéral de style hors de `tokens.css` (recherche de couleurs, `px`, `rem` et `font-` dans le CSS et le JS modifiés).
- [ ] Chaque token utilisé l'est selon sa note d'usage.
- [ ] Nouveau token : nom par rôle, deux valeurs, note d'usage, contrastes vérifiés, report dans le système de design, entrée au journal.
- [ ] Rendu vérifié en clair et en sombre, captures jointes pour les vues touchées.
- [ ] Focus visible et parcours clavier complet sur les éléments touchés.
- [ ] États écrits en mots, pas seulement en couleur.
- [ ] Règle de `AGENTS.md` respectée ; pas de matrice globale ; dessin du graphe inchangé sauf décision notée.
- [ ] Tests par rôle et par libellé à jour, `npm run react-test` vert.
