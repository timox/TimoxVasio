# Carte son virtuelle via usbip-win2 : étape 1

Ce dossier teste si Windows peut voir une carte son USB émulée en mode utilisateur, sans que TimoxVasio signe de pilote. Le test passe par usbip-win2, dont les pilotes sont signés par Microsoft, et par le pilote audio USB intégré à Windows (`usbaudio.sys`).

Le plan complet est dans le document [Carte son virtuelle TimoxVasio via usbip-win2](https://claude.ai/artifact/RRsoi69MKuNzpH5tbHTsEV).

## Lancer le test

Dans un PowerShell ouvert en tant qu'administrateur, à la racine du dépôt :

```powershell
powershell -ExecutionPolicy Bypass -File .\tools\usbip-audio\etape1-test-usbip-audio.ps1
```

Le rapport est écrit dans `%USERPROFILE%\source\vasio-uac-test\rapport-etape1.txt`.

## Ce que fait le script

1. Il télécharge usbip-win2 `v.0.9.8.1` et vérifie la signature de l'installeur. Il l'installe en silence, sans redémarrage (`/NORESTART`), avec les composants `main` et `client`. Le composant `client` contient le filtre `usbip2_filter`.
2. Il vérifie que `usbip2_ude.sys` et `usbip2_filter.sys` sont signés par Microsoft. Sinon, il s'arrête. Il signale aussi le mode test-signing et un éventuel certificat de test USBip dans les racines de confiance.
3. Il lance [VIIPER](https://github.com/Alia5/VIIPER), crée une manette `dualsense_full` (une carte son UAC1 avec haut-parleur et micro), et garde ouvert son flux de contrôle. VIIPER l'attache automatiquement au PC.
4. Il liste les points de terminaison audio que Windows voit, avec leur statut et leur service.
5. Il envoie une tonalité de 440 Hz dans le micro virtuel. Si `ffmpeg` est installé, il l'enregistre 10 s et mesure la durée et le volume, ce qui détecte le bug « enregistrement de 0 s ». Il compte aussi les octets que Windows envoie au haut-parleur virtuel. Ce compteur reste à 0 si aucune application ne joue dessus, par exemple avec le bouton « Tester » du panneau Son.
6. Il débranche l'appareil et arrête VIIPER. usbip-win2 reste installé pour les étapes suivantes.

## Résultat attendu

- Deux points de terminaison DualSense présents, statut `OK`, service `usbaudio`.
- Un enregistrement d'environ 10 s, volume moyen autour de -15 dB.
- Un nombre d'octets reçus supérieur à 0 si le bouton « Tester » a été utilisé.

## Licences

usbip-win2 est sous licence BSD 2 clauses depuis la 0.9.7.0. VIIPER est sous GPL-3.0 : il ne sert qu'à ce test et n'est pas destiné à être distribué avec TimoxVasio.
