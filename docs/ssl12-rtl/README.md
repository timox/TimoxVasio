# SSL 12 · Latence physique aller-retour à 48 kHz

> **Mesures de référence.** Cette première campagne a été faite avec le Safe Mode de la SSL activé, ce qui ajoute de la latence. Pour comparer, utilisez la [campagne 1.5.18 sans Safe Mode](https://timox.github.io/timoxvasio/latency/fr.html). Cette page reste utile pour le protocole et le kit.

Le 20 décembre 2026, sur une SSL 12 sous Windows, le passage par TimoxVasio a ajouté **5,06 ms à 256 trames** et **10,65 ms à 512 trames**. Le supplément représente environ une période de tampon sur l'aller-retour complet. Une seule série par pilote a été mesurée sur ce poste.

![Aller-retour en millisecondes, vert pour SSL direct et orange pour le supplément mesuré](latence.svg)

| Tampon | A · SSL direct (trames / ms) | B · TimoxVasio (trames / ms) | B − A (trames / ms) | Supplément |
|---:|---:|---:|---:|---:|
| 512 | 1 803 / 37,5625 | 2 314 / 48,2083 | 511 / 10,6458 | 28,3 % |
| 256 | 1 151 / 23,9792 | 1 394 / 29,0417 | 243 / 5,0625 | 21,1 % |
| 128 | 621 / 12,9375 | 755 / 15,7292 | 134 / 2,7917 | 21,6 % |
| 64 | 370 / 7,7083 | 423 / 8,8125 | 53 / 1,1042 | 14,3 % |

Les 96 balayages des deux séries complètes ont été détectés. Dans chaque groupe de 12, minimum, médiane et maximum coïncident à la trame près. La corrélation minimale dépasse 0,9429. Le rapport B confirme la restauration du tampon initial.

Pour jouer avec un retour logiciel en direct, le délai cumulé compte. À 512 trames, 37,56 ms sont déjà présents en direct. Le test ne sépare pas entrée et sortie. On ne peut donc ni attribuer tout le supplément à la lecture, ni le diviser par deux pour prédire la latence de sortie. Il ne mesure pas non plus le coût CPU, la stabilité sur plusieurs heures, le MIDI ou le comportement sous charge multiclient.

## Trajets comparés

[Suivre 12 trames, les deux rings et le délai du moteur](pipeline.md) · [PDF](TimoxVasio-trames.pdf)

~~~text
A  ssl-rtl → SSL ASIO sortie 3 ───────────────────────────┐
B  ssl-rtl → TimoxVasio Out 1 → moteur → SSL ASIO 3 ─────┤
                                                         ↓
                    SSL 12 · conversion numérique/analogique
                           LINE OUT 3 → jack → LINE IN 2
                    SSL 12 · conversion analogique/numérique
                                                         ↓
A  ssl-rtl ← SSL ASIO entrée 2 ───────────────────────────┤
B  ssl-rtl ← TimoxVasio In 1 ← moteur ← SSL ASIO 2 ──────┘
~~~

A et B se jouent successivement. Le programme compare les positions des signaux émis et capturés. Il ne renvoie jamais l'entrée vers la sortie. Le chemin B utilise deux routes temporaires et le même pilote SSL physique.

## Reproduire sur la SSL 12

### C · VB-Audio Matrix

Télécharger **SSL12-ABC** dans les [exécutions du workflow Windows](https://github.com/timox/TimoxVasio/actions/workflows/ssl12-matrix.yml). Lire les [consignes](LIRE-MOI.txt) avant de brancher le câble. Le ZIP historique A/B ci-dessous ne propose pas Matrix.

~~~text
ssl-rtl → VASIO8 sortie 1 → Matrix → SSL ASIO sortie 3
                                              ↓ jack
ssl-rtl ← VASIO8 entrée 1 ← Matrix ← SSL ASIO entrée 2
~~~

Le [manuel Matrix](https://vb-audio.com/Matrix/VBMatrix_UserManual.pdf) précise que les pilotes ASIO virtuels suivent le maître. Sélectionner la SSL comme maître et mettre VASIO8 en ligne. La sonde ouvre uniquement « VB-Matrix VASIO-8 » à 48 kHz, mesure la taille courante et laisse le routage à l’opérateur. Vérifier les deux chemins à gain unitaire. Un essai sans câble doit échouer à détecter le retour. Débrancher avant tout changement. Sélectionner les rapports RTL-C avec RTL-A et RTL-B dans le comparateur. Les écarts exigent douze détections par trajet et par taille. Aucun résultat matériel Matrix n’est fourni.

Pour la cadence seule, utiliser Cadence-Matrix.cmd sans câble. Le rapport donne le tampon négocié et la fréquence à vérifier avant comparaison.

### Archive historique

[Télécharger le kit Windows x64 A/B](SSL12-RTL.zip?raw=1) · [Consignes](LIRE-MOI.txt) · [Lanceur](Test-Latence.cmd) · [Comparateur hors ligne](Comparer.html) · [Manuel SSL 12](https://support.solidstatelogic.com/hc/en-gb/articles/5568765809309-SSL-12-User-Manual-English-)

**Risque de boucle audio et de sortie à plein niveau.** Débrancher le jack avant chaque changement de mode, de profil ou de routage. Couper les enceintes et les casques. Déconnecter toute enceinte de la sortie 3. Le logiciel ne peut pas vérifier les boutons, le câblage ni les affectations matérielles.

1. Extraire le ZIP dans un dossier accessible en écriture. Fermer les autres applications audio. Réserver la sortie 3 et l'entrée 2. Régler la SSL 12 à 48 000 Hz, horloge interne. Dans SSL 360°, laisser I/O Mode désactivé et Loopback Source sur None.
2. Sur Analogue 2, activer LINE, désactiver 48 V, régler le gain matériel au minimum. Laisser INST 2 en façade libre car elle prend la priorité sur la prise arrière. Maintenir **l'envoi Analogue 2 vers LINE 3 sur MUTE rouge**, au minimum. Supprimer tout retour logiciel de 2 vers 3.
3. Noter les réglages initiaux. Sortie 3 physiquement libre, dans Settings → Monitor Control Assignment, décocher uniquement Line Output 3 pour soustraire la sortie au bouton de volume. Cela peut libérer le plein niveau. Dans Playback RTNS, activer DIR sur Playback 3-4 vers LINE 3-4. Sur le master Line 3 Bus, désactiver CUT et Follow Mix 1-2, placer le fader à 0 dB. Niveau de sortie 3-4 observé sur ce poste +24 dBu.
4. **A** — Quitter complètement TimoxVasio, moteur compris. Vérifier les réglages, puis relier LINE OUT 3 à LINE IN 2 arrière par un jack ligne. Lancer `Test-Latence.cmd`, confirmer avec O, choisir A. Laisser défiler 512, 256, 128 puis 64 trames. Débrancher le jack à la fin.
5. **B** — Démarrer TimoxVasio sur SSL ASIO Driver 1 à 48 kHz, horloge ASIO, API locale sur le port 52525, sans autre client ASIO. Vérifier à nouveau les affectations et les niveaux avant de rebrancher. Relancer le même programme et choisir B. Le moteur change de tampon entre les essais. Laisser la fenêtre ouverte jusqu'au terme.
6. Débrancher le jack, vérifier que les routes temporaires `rtl-` ont disparu et que le tampon initial a été rétabli. Restaurer les réglages de volume et de routage avant de reconnecter les écoutes. Ouvrir `Comparer.html` et sélectionner ensemble un JSON A et un JSON B.

Pour un contrôle négatif, répéter A sans câble et vérifier que la détection échoue. Ce contrôle supplémentaire reste à réaliser après réglage. Si le signal persiste, rechercher un chemin numérique parallèle. En cas d'absence de retour, vérifier successivement Playback 3-4, Line 3 Bus et Analogue 2. Ne pas ouvrir le renvoi 2 vers 3.

## Données et calcul

- [A · SSL direct](results/RTL-A-24717218.json) et [B · TimoxVasio](results/RTL-B-24767921.json) contiennent chaque détection, sans audio. Les suffixes numériques proviennent de GetTickCount64, pas de l'heure civile.
- [Cinq essais préliminaires](results/no-return/) ont échoué dès 512 trames avec 0/12 retour valide chacun, y compris en direct. Ils sont exclus des statistiques. Après modification de l'affectation du volume et du fader Line 3, les deux séries ont abouti. Les essais ne permettent pas d'isoler l'effet de chaque réglage.
- Le signal est un balayage fenêtré de 1 024 échantillons (21,33 ms), environ 500 Hz à 15,5 kHz, crête nominale −36 dBFS, répété toutes les 250 ms. La sonde recherche le maximum absolu du produit scalaire entre 0 et 4 800 trames, puis normalise la corrélation à ce décalage. Un retour valide exige un délai strictement entre 0 et 4 800 trames, une corrélation supérieure à 0,45 et une crête absolue de fenêtre supérieure à 0,00001. Le programme exige au moins 10 retours valides sur 12 pour calculer la médiane et poursuivre.
- À 48 kHz, le délai en ms vaut le nombre de trames divisé par 48. Les écarts sont calculés avant arrondi. Depuis ce dossier, `python verify.py` [recalcule les médianes et écarts](verify.py) et vérifie les 96 détections de cette série.

### Latences déclarées par ASIO

| Tampon | A déclarées / mesurées (trames) | B déclarées / mesurées (trames) |
|---:|---:|---:|
| 512 | 1 712 / 1 803 | 1 024 / 2 314 |
| 256 | 1 072 / 1 151 | 512 / 1 394 |
| 128 | 560 / 621 | 256 / 755 |
| 64 | 304 / 370 | 128 / 423 |

`reportedFrames` additionne les valeurs d'entrée et de sortie retournées par ASIO. Aucune compensation n'est soustraite de la mesure. À 256 trames, le pilote virtuel annonce 512 trames contre 1 394 mesurées sur le parcours physique. Cet écart de périmètre mérite une vérification de l'alignement des enregistrements dans un séquenceur. Il ne mesure pas le surcoût B − A.

Les fichiers ne précisent ni les versions exactes des pilotes, du moteur et du firmware, ni la charge CPU. Pour une nouvelle campagne, les relever avec la version de Windows, le contrôleur USB et les paramètres SSL. Répéter en alternant A et B pour évaluer la variabilité entre lancements.

## Programme de mesure

[Source C++](../../tools/vasio-probe/rtl.cpp) · [Gestion du moteur](../../tools/vasio-probe/series_engine.h) · [Build Windows d'origine](https://github.com/timox/TimoxVasio/actions/runs/50567418811) · [Licences](../LICENSING.md)

Le binaire du kit correspond à celui utilisé pour les essais, issu du commit `e69f2c6d1d3212f6f74b75b8de1c6f71b2d54b98`. Les consignes du lanceur et du guide ont été complétées après la mesure. Empreinte SHA-256 de `ssl-rtl.exe` : `9d1fcfbe218266a20cfaa9ac5c4badfc7a2a35bdcef1429670abd995fd7119ee`.

Depuis la racine du dépôt avec Visual Studio 2022 et CMake, pour compiler la cible facultative et vérifier le détecteur sur du silence et un délai synthétique de 137 trames sans ouvrir la carte :

~~~bat
cmake -S . -B build-rtl -A x64 -DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=OFF
cmake --build build-rtl --config Release --target ssl-rtl
build-rtl\Release\ssl-rtl.exe selftest
~~~

Pour utiliser cette compilation, placer l'exécutable dans une copie du dossier du lanceur. Ne pas lancer les autres outils de charge ou de test audio avec le câble en place.
