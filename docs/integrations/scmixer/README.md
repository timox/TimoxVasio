# SCMixer comme mixer de TimoxVasio

Décision validée : réutiliser la Console et les SynthDefs SCMixer, sans mixer DSP supplémentaire dans TimoxVasio. Les sources existantes définissent N tranches, leurs canaux, niveaux, coupures et bus Master/Cue.

Publier chaque source réelle : ID stable, nom, canaux exacts, gain d'entrée × fader et mute. Les sorties portent Master/Cue et leur volume. Les liens source→Master et source→Cue portent respectivement 1 et le départ Cue : le code existant applique ce départ après le fader/mute. Les autres traitements et la balance restent du ressort de SCMixer ; ces coefficients ne décrivent pas toute sa réponse DSP.

Actualiser après une mutation confirmée et enregistrée, sans attendre de nouveaux callbacks audio ni retarder la commande. Après refus DSP, conserver la déclaration précédente. Les reconnexions réémettent la dernière session confirmée. Ne modifier aucune connexion externe TimoxVasio.

N n'est pas fixé à quatre : le contrat TimoxVasio est aligné sur les 256 canaux SCMixer, soit jusqu'à 128 tranches stéréo. Ne changer aucun défaut de gain, traitement, limiteur, normalisation ou dimensionnement de scsynth.

L'activation structurelle initiale conserve son protocole existant : déclarer les ports avant d'attendre leur ouverture et restaurer la déclaration précédente en cas d'échec. Les actualisations simples des noms et niveaux suivent la confirmation DSP.

## Correctif SCMixer

Le fichier `console-publication.patch` contient uniquement l'adaptation et ses tests, préparés contre les fichiers de travail SCMixer existants le 11 décembre 2026. `console-publication-files.json` fournit leurs empreintes avant/après. Ne pas remplacer un fichier dont l'empreinte initiale a changé ; réconcilier le patch avec ses modifications.

Vérifier puis appliquer depuis le dépôt SCMixer avec `git apply --check <chemin-du-patch>` puis `git apply <chemin-du-patch>`. Exécuter dans `engine/` : `node --test tests/timoxvasio-client.test.js tests/engine-process.test.js` (62 tests).

Le correctif ne constitue pas un installateur SCMixer. La copie actuellement installée diffère des sources utilisées : sa mise à jour nécessite une validation séparée. Aucun nouveau DSP ni composant Qt n'est ajouté.
