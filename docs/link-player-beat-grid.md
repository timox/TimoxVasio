# Lecteur commun : grille graphique et Link Audio

Demande du 29 décembre 2026 : rendre le lecteur disponible dans SCMixer et
TimoxVasio, avec lecture indépendante par défaut et synchronisation musicale
sur demande. La fenêtre Qt dédiée commune a été explicitement validée par
l'utilisateur. Son implémentation est dans [SCMixer #370](https://github.com/timox/SCMixer/pull/370),
encore en brouillon ; aucun nouveau binaire n'est installé ou livré ici.

## Comportement demandé

- Charger un fichier fourni par l'utilisateur et afficher sa forme d'onde.
- Placer graphiquement le repère du premier beat et ajuster le BPM de la grille.
- Afficher les beats du morceau, la position de lecture et les observations de
  la timeline Link. La grille du morceau et la timeline de session sont deux
  objets distincts ; déplacer la grille ne doit pas modifier la session Link.
- En lecture indépendante, conserver la vitesse et les commandes locales.
- Sur activation explicite de la synchronisation, utiliser la grille corrigée
  pour programmer la lecture et suivre la session avec le moteur existant.
- Conserver séparément le délai de réception, les compteurs d'erreur et le
  transport musical. Une compensation réseau ne constitue pas un calage de beat.

Le lancement quantifié ne garantit pas à lui seul un maintien de phase pendant
tout le morceau. Le lecteur existant suit le rapport de tempos mais indique
explicitement l'absence d'asservissement continu de phase. Ce point doit être
qualifié avant de promettre une synchronisation musicale durable.

## Existant vérifié

SCMixer, checkout `tmp/studio-link-file-player`, commit
`da547d063525978973edccc7af45e5ba51840444` ; les fichiers ci-dessous étaient
propres lors de la lecture :

- `engine/faust/file-player.lib` : grille propre au fichier (`gridBpm`,
  `gridOffset`, `gridFrozen`), observations `gridTempo`, `gridOrigin`,
  `gridPhase`. Le curseur et la grille restent détenus par Faust.
- `experiments/qt-faust/portable/FilePlayer.h` : choix du fichier, lecture,
  pause, boucle et seek dans un widget Qt existant.
- `FileTimeStretch.h` : lecture Faust et étirement Signalsmith déjà intégrés.
- `LinkFilePlayer.h::applyRequests/process` : rapport de tempos et transitions
  de transport programmées au sein du bloc ; publication via `timox_link::Send`.
- `LinkPlayer.h` : interface de publication et de transport partagé. Son mode
  Follower initial ne correspond pas au nouveau défaut autonome demandé.
  La forme d'onde et l'éditeur de grille graphique manquent dans ce widget.

Ableton/link `fd3cc12552995f16dd91109b4122fd02d8594f9f`,
`include/ableton/Link.hpp::SessionState` : `timeAtBeat`, `beatAtTime`,
`requestBeatAtTime` et `setIsPlayingAndRequestBeatAtTime` fournissent les
conversions et le lancement quantifié. Ces fonctions ne détectent pas les beats
d'un fichier et ne déplacent pas sa tête de lecture.

Mixxx `9e81814bbfa7926c88f89eafcbf2bf8162cae199`,
`src/track/beats.h` : `tryTranslate`, `tryTranslateBeats`, `trySetBpm` et
`tryScale` distinguent translation de grille et modification de sa période.
Cette référence ne justifie pas la copie du moteur Mixxx ni l'ajout d'un second
modèle de grille à côté de celui de Faust.

Le composant `desktop/src/WaveformView` de SCMixer est une observation du signal
en flux, pas un éditeur de fichier complet. Il ne faut pas le présenter comme
une forme d'onde de fichier déjà disponible.

## Intégration retenue

Le lecteur Qt existant fournit l'éditeur de grille et ses gestes de déplacement
du premier beat et d'ajustement du BPM avec Maj + glisser. SCMixer y accède depuis
le lecteur Link de sa console. Dans TimoxVasio, cliquer sur **Lecteur** dans
**Link Audio** ouvre directement la fenêtre du lecteur avec sa grille.

L’installeur construit le paquet Qt complet avec la révision SCMixer épinglée
dans `gui/artifacts.lock.json`. Le script `scripts/link-player-model.mjs` utilise
le générateur SCMixer pour exporter une seule source fichier stéréo Link.
Le job `link-player` exécute la compilation et les tests natifs de SCMixer
(`experiments/qt-faust/portable/build.py`). Pour le développement local,
extraire l’artefact `scmixer-link-player` dans `gui/artifacts/link-player/`
avant de lancer Electron ou de construire le Setup localement.

Electron embarque le paquet, ses sources et licences dans `resources/link-player/`.
Le lanceur vérifie la révision, le SHA-256 de l’exécutable et des DLL DSP
puis lance `--beat-grid` sans demander de fichier à l’utilisateur.
Le chemin, la date et l’empreinte du programme lancé sont retournés par l’IPC.
L'ouverture ne démarre pas l'audio et ne
modifie pas le routage. La fenêtre contient le choix du fichier, la lecture et
la grille ; le pilote et les sorties sont configurés dans la console du lecteur.

L'intégration TimoxVasio dépend de la qualification puis de la fusion de
SCMixer #370. Aucun changement de lecteur installé n'a été effectué pendant les
mesures. Le lancement quantifié réutilise `Phase.hpp::nextPhaseMatch` et
`SessionState::timeAtBeat` du SDK épinglé, avec la grille réellement appliquée
dans Faust. Modifier la grille ou le seek en mode synchronisé suspend la lecture
et exige une nouvelle demande explicite ; l'interface indique l'attente de phase.

## Qualification attendue

Un déplacement graphique doit changer le repère réellement consommé par le
lecteur, sans modifier la session ; un réglage de BPM doit changer la période
de la grille. Vérifier la conservation de ce calage après rechargement, le
maintien de la lecture autonome malgré les événements Link et le lancement
quantifié sur le rendu audio. Un affichage animé seul ne prouve aucun de ces
comportements. La latence physique et la tenue de phase restent à mesurer.
