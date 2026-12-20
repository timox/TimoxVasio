# Diagnostic du mode ASIO synchrone expérimental

Le mode S est optionnel. À 48 kHz et 256 trames, une période dure 5,333 ms. Le moteur accepte la réponse dans le cycle courant jusqu’à la plus petite valeur entre une demi-période et 2,5 ms, à compter de l’entrée du graphe. Le moteur vérifie à tour de rôle toutes les réponses en attente avant de céder le processeur. Les clients partagent une seule échéance. Ce délai limite l’acceptation d’une réponse. Windows peut suspendre le moteur plus longtemps. Une réponse arrivée hors délai ne sera pas rejouée.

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
- observe ne compte que les réponses publiées avant la décision. Le dernier horodatage de la DLL précède immédiatement l’écriture du curseur. render couvre le mixage final après la décision, avant écriture des ponts.
- Les moyennes par étape peuvent porter sur des nombres de blocs différents. Les instantanés ne sont pas atomiques entre compteurs.
- Ces mesures de calcul ne donnent pas la latence physique des convertisseurs. Le signal de test doit être reconnu avant toute conclusion sur l’aller-retour.

## Reproduction sous Windows

Voir .github/workflows/asio-sync.yml. AudioRoutingRuntimeTests.exe --sync contrôle les étiquettes des échantillons, le silence en cas de retard et les sorties indépendantes. --contention restreint uniquement le processus de test à un processeur logique et utilise un client synthétique de priorité inférieure. Le test compare TIMOX_ASIO_SPIN_ONLY=1 à la cession du processeur. DriverAudioProbe.exe --response charge la DLL dans un hôte de test et injecte des durées de traitement connues. Consulter le workflow pour les arguments de chargement.

Sur le [banc Windows du commit 6233a02e](https://github.com/timox/TimoxVasio/actions/runs/50632887082), le scénario de contention à 256 trames est passé de 256 sorties manquées sur 256 à zéro sur 256. La DLL réelle avec hôte synthétique et priorité MMCSS n’a pas reproduit cette panne dans ce test. Les relevés physiques alpha.3 ne distinguaient pas l’attente du réveil et les opérations précédant le callback. La cause sur le poste SSL reste à confirmer.
