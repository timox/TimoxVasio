# Diagnostic du mode ASIO synchrone expérimental

![Trajet des blocs entre la SSL 12, le moteur, la mémoire partagée et chaque application](asio-trajet.svg)

![Exemple de deux clients dont les réponses arrivent à 0,25 et 3 ms](asio-echeances.svg)

Le mode synchrone reste expérimental. À partir de l’alpha.7, une échéance commune part de l’entrée du callback ASIO physique. Le temps de préparation des entrées compte donc dans le délai. Le moteur vérifie chaque client à tour de rôle et passe au mixage dès que toutes les réponses sont disponibles. Il ne rejoue jamais une réponse expirée et ne rajoute aucun tampon.

À 48 kHz, le plafond est de 4 ms à 256 trames et 2 ms à 128 trames. Le moteur réserve au moins un quart de période pour finir. Il mesure le temps entre la dernière décision et la fin du callback physique, y compris le mixage, la conversion et l’appel éventuel à outputReady. Si le pic récent augmenté d’un huitième de période dépasse la réserve, celle-ci augmente immédiatement au cycle suivant. Le pic est borné aux trois quarts de la période et décroît de 1/128 par cycle. Un intervalle long entre deux callbacks peut provenir de livraisons groupées. Il réduit uniquement le supplément accordé au-delà du budget alpha.6. La préparation des entrées et la réserve de sortie mesurée peuvent toutefois réduire le temps disponible sous cette limite. Cette estimation ne garantit pas la date de livraison USB. Sans horloge physique exploitable, le moteur conserve la limite alpha.6.

Dans le rapport JSON, soustraire pour chaque client les compteurs de base.clients de ceux de last.clients. deadlineTurns compte les décisions adaptatives. deadlineTicks cumule le délai disponible à l’entrée du graphe en ticks QPC. Pour obtenir la moyenne en ms, diviser cette différence par le nombre de décisions et par qpcHz puis multiplier par 1000. shortenedTurns compte les délais inférieurs à la limite alpha.6. readyAfterReference compte les blocs acceptés à partir de cette ancienne limite. Ces compteurs ne mesurent pas la latence analogique.

```text
Entrée du graphe   Publication       DLL voit le bloc     Appel hôte
       │─ prepare ────▶│── dispatch ─────▶│── driver ─────────▶│
                      │─ signal ──▶                           │ host
Décision du moteur       Curseur de sortie               Retour hôte
       │◀── observe ─────────│◀──────────── return ────────────│
       └── render ──▶ sorties du graphe
```

Le moteur fait une attente active courte. Après 40 µs depuis la publication, tant que l’entrée du callback n’a pas été observée, il propose de céder le processeur logique avec [SwitchToThread](https://learn.microsoft.com/windows/win32/api/processthreadsapi/nf-processthreadsapi-switchtothread), à intervalles d’au moins 40 µs entre les contrôles qui déclenchent cet appel. La DLL peut répondre immédiatement. Windows décide quel thread prêt peut s’exécuter. Cette décision peut aussi retarder le moteur. L’affinité de production est inchangée. Le profil de priorité de la DLL reste MMCSS Pro Audio Critical si la demande réussit.

## Lecture des mesures

Dans /api/v1/state, consulter virtualDrivers[].clients[].activity.syncTurns. Pour chaque entrée de phases, soustraire les compteurs avant et après. La moyenne en µs vaut 1 000 000 × Δticks / (qpcHz × Δsamples) quand Δsamples est positif. Δcrossed compte les échéances franchies dans l’intervalle. Les horodatages QueryPerformanceCounter sont collectés sans allocation et sans journalisation dans la boucle. La collecte du bloc précédent se fait à la prise de possession du suivant, y compris si le retour était tardif. Un bloc toujours en vol ou une ancienne DLL peuvent laisser des données incomplètes.

- dispatch inclut la notification, l’ordonnancement et les premières vérifications de la DLL. Une trace ETW de changements de contexte est nécessaire pour isoler la part exacte de Windows.
- signal mesure en parallèle la publication du curseur et SetEvent. Ne pas l’ajouter aux autres durées.
- observe ne compte que les réponses publiées avant la décision. Le dernier horodatage de la DLL précède immédiatement l’écriture du curseur. render inclut l’attente des autres clients après la décision individuelle puis le mixage final, avant écriture des ponts. La réserve adaptative est chronométrée séparément après la dernière décision.
- Les moyennes par étape peuvent porter sur des nombres de blocs différents. Les instantanés ne sont pas atomiques entre compteurs.
- Ces mesures de calcul ne donnent pas la latence physique des convertisseurs. Le signal de test doit être reconnu avant toute conclusion sur l’aller-retour.

## Reproduction sous Windows

Voir .github/workflows/asio-sync.yml. AudioRoutingRuntimeTests.exe --sync contrôle les étiquettes des échantillons, le silence en cas de retard et les sorties indépendantes. --contention restreint uniquement le processus de test à un processeur logique et utilise un client synthétique de priorité inférieure. Le test compare TIMOX_ASIO_SPIN_ONLY=1 à la cession du processeur. DriverAudioProbe.exe --response charge la DLL dans un hôte de test et injecte des durées de traitement connues. Consulter le workflow pour les arguments de chargement.

Sur le [banc Windows du commit 6233a02e](https://github.com/timox/TimoxVasio/actions/runs/50632887082), le scénario de contention à 256 trames est passé de 256 sorties manquées sur 256 à zéro sur 256. La DLL réelle avec hôte synthétique et priorité MMCSS n’a pas reproduit cette panne dans ce test. Les relevés physiques alpha.3 ne distinguaient pas l’attente du réveil et les opérations précédant le callback. La cause sur le poste SSL reste à confirmer.

## Stabilisation après l’alpha.7

L’arrêt du morceau peut laisser le flux ASIO actif. Le scénario playbackStopRegression dans --multi envoie deux signaux vers la même paire stéréo, remplace le deuxième par du silence tout en maintenant ses callbacks, puis le rétablit. La période cible reste à 256 trames et 48 kHz. Les temps de calcul sont simulés par attente active. Chaque échantillon porte une signature de bloc et de canal. Un retard ne doit ni rejouer le bloc précédent ni supprimer la contribution prête de l’autre client. Les seuils de CI détectent de fortes régressions et ne constituent pas une qualification audio.

Les nouveaux exports du test intégré conservent les différences entre lectures successives dans intervals. elapsedMs est relatif au début du test. durationMs couvre le temps depuis la dernière lecture valide. Pour les compteurs de temps, utiliser qpcHz du client dans base.clients. hostCrossed compte les échéances franchies pendant l’appel à l’application, préemptions comprises. Les compteurs de phases sont consolidés au tour suivant et peuvent déborder d’un intervalle. skippedReads compte les lectures transitoirement incohérentes, sans remettre à zéro le délai maximal de cinq secondes. La première fenêtre physique publiée après le départ peut chevaucher le début du test. Le rapport n’enregistre ni les morceaux ni la commande de transport de chaque logiciel.

### Suivi Mixxx sur cinq minutes

À 48 kHz, 256 trames et en mode synchrone, ouvrir Renoise et Mixxx sur TimoxVasio et router les deux sorties vers la même paire physique. Lancer les deux lectures en boucle avant de cliquer sur **Démarrer le suivi Mixxx (5 min)** dans Diagnostic. Laisser Renoise jouer en continu. Arrêter la lecture de la platine Mixxx à 1 et 3 minutes, la relancer à 2 et 4 minutes. Garder les applications ouvertes. Le suivi se termine au premier relevé valide à partir de 5 minutes. Exporter le JSON. Les horaires de `plannedMixxxActions` indiquent les consignes, les actions réelles ne sont pas détectées.
