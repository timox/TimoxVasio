# Qualification partielle · Link 5.0b4

Essais sur un seul hôte Debian 13 amd64, PipeWire 1.4.2 (pilote virtuel), WirePlumber 0.5.8, sans priorité RT, GCC 14. Deux processus, même machine et même horloge. Aucun périphérique physique, branchement implicite ou pilote ASIO. Le binaire extrait du .deb a été comparé octet par octet au binaire construit. L’installation avec apt sur une machine propre, Ubuntu et le service systemd restent à vérifier.

## Mesures

Voir evidence/duplex.txt. Essai isolé de 8 s, deux périodes de 4 s à 256 puis 512 trames, 48 kHz, deux voies, 120 BPM, décalage demandé 80 ms. Les compteurs du relais et l’enregistrement externe commencent et finissent à des instants distincts.

| Sens | Valeurs PCM attendues | Reçues avant file | Rendues | Silence ajouté | Tardives | Rejets | Paires exactes dans la capture |
|---|---|---:|---:|---:|---:|---:|---:|
| A vers B | 400, −800 | 386262 | 369514 | 8854 | 11358 | 0 | 366186 / 382976 |
| B vers A | −300, 700 | 379903 | 365199 | 16753 | 9355 | 0 | 355092 / 379904 |

Signaux constants de test, jamais à envoyer aux enceintes. Le silence injecté inclut l’amorçage. Les paires entièrement nulles et les paires incomplètes sont comptées dans les traces. Les métriques ne s’additionnent pas toutes (ex. un bloc tardif peut coïncider avec un trou). Les deux sens présentent des discontinuités. Un premier essai à deux contextes a révélé des appels concurrents au SDK. Le relais partage désormais un contexte à une boucle de données. Sur un essai à sources courtes, A est passé en pause après 91 648 trames, B a rempli 282 483 trames par du silence. Cause non établie. Le tableau utilise deux sources longues sur un graphe initialement vide.

Voir evidence/probe.txt. Client indépendant probe.cpp compilé directement contre le SDK, sans audio.h. Deux publications homonymes, changement de nom du deuxième canal et du pair à ID stable. Retour câblé explicitement dans le graphe privé. Sur 20 s incluant la mise en place, 554 599 paires exactes (512, −1024) sur 569 445 reçues. 364 blocs rejetés côté relais, y compris pendant la mise en place sans sortie reliée. Le retrait du pair a mis la réception en défaut et le retour a continué. Voir evidence/incidents.txt pour le rejet d’un flux mono attendu en stéréo, le retrait explicite et l’arrêt de PipeWire.

## Reproduire

Dans une session privée sans autre participant ni matériel partagé, installer le paquet et utiliser Bash, Python 3 et pipewire-bin. Lancer `./duplex-lab.sh --private-lab` depuis link-audio avec un graphe neuf sans quantum forcé. Le script change temporairement le quantum du graphe, l’annule en sortie et vérifie la présence de chaque paire. Ce seuil est une preuve de passage uniquement.

Pour le client indépendant, lancer `make probe` et deux relais a et b, publier Retour sur b en stéréo. Lire son ID avec `timox-link a list`, arrêter a et lancer `./probe "$RETOUR_ID"`. Après 5 s, le deuxième Test devient Unused. Sur b, choisir l’ID du Test restant avec `timox-link b list`, puis `timox-link b subscribe "$TEST_ID" 2 80`. Uniquement pour cet essai sans autre liaison, relier `pw-link timox-b-receive:output_FL timox-b-send:input_FL` puis FR de même. Consulter status avant et après le retrait, puis arrêter b. Aucune sélection automatique dans le produit.

## Complément après ouverture des PR · aller-retour sur un seul hôte

Exécutable extrait du paquet reconstruit sur 0d7b75e (même SHA-256 binaire). Hôte virtuel AMD EPYC 9V74, quota de quatre cœurs, Debian 13, même graphe logiciel, PipeWire 1.4.2, 48 kHz, stéréo, 512 trames, 120 BPM. Le script mesure.sh --private-lab requiert un graphe privé vide et deux relais arrêtés. Il câble explicitement le retour sur B pour cet essai, puis termine les relais et annule le quantum forcé. Ne jamais le lancer sur un graphe partagé.

Sur 60 secondes, des impulsions de 48 trames numérotées sont émises à 1 Hz avec silence intentionnel entre les impulsions. Le canal gauche du générateur arrive directement sur la première voie de la capture. La seconde reçoit le même canal après A → B → A. La différence des indices de première apparition pour chaque valeur commune mesure le retard relatif à la liaison directe. Décalage demandé 80 ms par sens. Sur 58 identifiants enregistrés en référence, 57 retrouvés, un absent (509). Voir mesure.txt.

| Mesure locale | Résultat |
|---|---:|
| RTT médian et p95 par rang supérieur | 170,67 ms |
| Minimum et maximum | 149,33 et 170,77 ms |
| Écart type des RTT observés | 3,11 ms |
| CPU A et B, en % d’un cœur par processus | 6,73 et 6,70 |
| Trames remplacées par du silence sur A et B | 26 375 et 21 511 |
| Trames tardives sur A et B | 20 720 et 11 787 |
| Rejets, ruptures de séquence et blocs hors session | 0 |

Les compteurs de silence incluent le démarrage. Ils distinguent les trames manquantes du PCM nul réellement reçu. Pas de mesure de dérive matérielle avec une horloge partagée. Les deux sens utilisent des processus indépendants sur un hôte. Ces chiffres ne prédisent aucune latence réseau entre PC.

## Suite sur banc coordonné

Windows ↔ Linux, Windows ↔ Windows, deux hôtes Linux distincts, écoute directe, pair de tempo seul, variation de BPM, coupure physique du réseau, dérive et continuité de la route Traktor vers SSL non vérifiés. Sur machines physiques, comparaison PWAR, latences aller-retour médiane et p95, latences par sens, gigue, dérive, xruns et charge CPU **non mesurés**. Aucun résultat de parité.

1. Noter CPU, OS, cartes, interface réseau, pilotes, version, SHA, horloges, fréquences et quantum. Désactiver l’écoute physique. Commencer sans flux, puis chaque sens seul et en duplex. Vérifier les ID malgré les homonymes et la présence d’un pair sans canal.
2. Enregistrer des impulsions faibles distinctes par voie, séparées d’une seconde pendant 10 min. Retour explicite uniquement pour la mesure. Corréler départ et retour dans la même capture, consigner les absences séparément, médiane et p95 en trames puis ms. Mesurer chaque sens avec une référence commune indépendante. Ne pas diviser le RTT par deux.
3. Relever les compteurs avant/après, xruns de pw-top et ASIO, CPU par processus et pente des écarts en ppm. Intercaler du silence intentionnel horodaté. Comparer à PWAR dans les mêmes conditions sans modifier son contrat.
4. Varier BPM et quantum, modifier une seule branche en lecture et contrôler le trajet local. Arrêter un pair, puis couper le réseau de test, arrêter PipeWire et proposer une fréquence incompatible dans des essais distincts. Vérifier le silence et l’absence de reprise sans action explicite. Contrôler les ports après arrêt et désinstallation.

Identifiants des anciens artefacts mesurés (non redistribués dans cette PR) : paquet SHA256 b3bf786e046e95373b0d4ff625298e70124b15407fa17d3bb523aaac92697146 ; ancienne archive non reconstructible b7f13f864a165b1290805387c967e1432e90d14ab19a3ad43948d66b603412a5. La reconstruction CI actuelle reste distincte de ces mesures.
