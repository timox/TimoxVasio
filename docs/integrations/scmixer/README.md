# SCMixer comme mixer de TimoxVasio

Décision validée : réutiliser la Console et les SynthDefs SCMixer, sans mixer DSP supplémentaire dans TimoxVasio. Les sources existantes définissent N tranches, leurs canaux, niveaux, coupures et bus Master/Cue.

Publier chaque source réelle : ID stable, nom, canaux exacts, gain d'entrée × fader et mute. Les sorties portent Master/Cue et leur volume. Les liens source→Master et source→Cue portent respectivement 1 et le départ Cue : le code existant applique ce départ après le fader/mute. Les autres traitements et la balance restent du ressort de SCMixer ; ces coefficients ne décrivent pas toute sa réponse DSP.

Actualiser après une mutation confirmée et enregistrée, sans attendre de nouveaux callbacks audio ni retarder la commande. Après refus DSP, conserver la déclaration précédente. Les reconnexions réémettent la dernière session confirmée. Ne modifier aucune connexion externe TimoxVasio.

N n'est pas fixé à quatre : le contrat TimoxVasio est aligné sur les 256 canaux SCMixer, soit jusqu'à 128 tranches stéréo. Ne changer aucun défaut de gain, traitement, limiteur, normalisation ou dimensionnement de scsynth.

L'activation structurelle initiale conserve son protocole existant : déclarer les ports avant d'attendre leur ouverture et restaurer la déclaration précédente en cas d'échec. Les actualisations simples des noms et niveaux suivent la confirmation DSP.

## Code intégré dans SCMixer

L'adaptation est intégrée et publiée dans le dépôt SCMixer au commit [`9d36389`](https://github.com/timox/SCMixer/commit/9d36389610ec16d8dcc45dcc44c86047d7e9f478). Sa [documentation](https://github.com/timox/SCMixer/blob/9d36389610ec16d8dcc45dcc44c86047d7e9f478/docs/timoxvasio-console-publication.md) décrit le comportement et sa validation.

Le code se trouve dans `engine/src/runtime/timoxvasio-client.js` et `engine/src/runtime/engine-process.js`, avec leurs tests dans `engine/tests/`. La validation ciblée se lance depuis `SCMixer/engine/` : `node --test tests/timoxvasio-client.test.js tests/engine-process.test.js`.

Aucune application manuelle d'un correctif n'est nécessaire. Les fichiers intermédiaires ont été retirés de TimoxVasio. Aucun nouveau DSP ni composant Qt n'est ajouté par cette adaptation.
