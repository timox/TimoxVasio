# Buffers ASIO partagés et délai du graphe

Le moteur et la DLL ouvrent deux vues du même bloc de mémoire Windows. Chaque canal actif dispose de deux zones A et B pour chaque sens. Les adresses virtuelles peuvent différer entre processus. Aucun pointeur ne traverse la frontière entre eux.

Le moteur propose ce mode expérimental si la variable d’environnement `TIMOX_ASIO_PLANES` vaut `1` au lancement. La DLL négocie le mode à la création des buffers. Sans annonce compatible ou au-delà de 8 192 trames, elle conserve les rings interlacés. Pour revenir au comportement initial, enlever la variable et relancer moteur et applications. Une génération existante garde son format.

## Qui déclenche quoi

Exemple à 48 kHz avec des blocs de 256 trames. Le schéma représente les échantillons des callbacks logiciels, avant la latence des convertisseurs et de l’USB.

```text
Appel du pilote SSL           0             1             2             3
Début du cycle             0,00 ms       5,33 ms      10,67 ms      16,00 ms
Entrée physique           [  0…255]     [256…511]     [512…767]     [768…1023]
Route physique directe    [  0…255]     [256…511]     [512…767]     [768…1023]
Sortie via application    [silence]     [  0…255]     [256…511]     [512…767]
Moteur → DLL                 A ↓           B ↓           A ↓           B ↓
Application                 traite A      traite B      traite A      traite B
DLL → moteur                 A prêt        B prêt        A prêt        B prêt
```

1. Le pilote physique appelle le moteur. Le graphe peut utiliser la dernière sortie publiée et remplir directement les entrées de l’autre moitié.
2. Après la dernière lecture des indicateurs de niveau, le moteur publie `engineWriteFrame` puis réveille la DLL. L’événement sert à réveiller le thread. Le curseur indique si des données sont disponibles.
3. La DLL appelle l’hôte avec `directProcess = ASIOTrue`. Le mode suppose que l’hôte a terminé d’écrire au retour du callback. Ce paramètre reste une indication ASIO. Les hôtes qui délèguent le traitement doivent être qualifiés avant généralisation.
4. La DLL publie `clientWriteFrame` par opération atomique. Au prochain appel physique, le moteur vérifie l’égalité avec le curseur émis, la génération et le respect de l’échéance. Le premier bloc d’un démarrage repart sur A.

Un seul appel peut rester en cours par client. Si la réponse manque, ce client ne contribue plus au mix pendant le retard. Le moteur ne réécrit pas les zones détenues par l’hôte. La réponse tardive est écartée. La prochaine demande utilise l’entrée courante. Une FIFO plus profonde garderait l’ordre, mais pourrait accumuler du retard. Les compteurs de sous-alimentation et débordement signalent les cycles manqués. Les métriques de copie et d’attente des rings ne s’appliquent pas aux plans partagés.

## Peut-on supprimer le cycle ?

Une route physique locale peut se terminer pendant le même appel. Pour traiter l’entrée courante dans une application externe, il faudrait publier cette entrée avant le mix de sortie et récupérer la réponse avant la restitution du buffer physique. Le temps de réveil et de traitement de l’hôte reste inconnu. Alterner entre les blocs N et N−1 selon la vitesse du client ferait sauter ou répéter des échantillons. Le mode partagé conserve donc une période fixe pour ce trajet et la déclaration ASIO reste inchangée.

Depuis la 1.16.3, l’option expérimentale **Try lower latency** suit l’autre voie : le moteur publie l’entrée courante, attend la réponse dans une limite de temps et retire une période de la latence annoncée. Une réponse en retard est remplacée par du silence. [Fonctionnement et limites](../ASIO_SYNC_DIAGNOSTIC.md).

- [JACK2](https://github.com/jackaudio/jack2/blob/17959465a722225a36a8b612aed26764036f258e/common/JackAudioDriver.cpp#L210-L343) écrit la sortie précédente en mode asynchrone. En mode synchrone, il attend la fin du graphe avant l’écriture.
- [PipeWire](https://github.com/PipeWire/pipewire/blob/6c5a49dd148c47013a8943d0b5b7fa2773d022d3/src/pipewire/impl-node.c#L184-L205) réveille les dépendants du nœud. Cette organisation permettrait de déclencher plus tôt les clients dont les entrées sont déjà prêtes.
- [PortAudio](https://github.com/PortAudio/portaudio/blob/628552cae0e9fefc3d035cc86ad93fa7574928cf/src/hostapi/asio/pa_asio.cpp#L2982-L2986) signale la fin du rendu au pilote compatible. [TimoxVasio](../../src/physical_asio_host.cpp#L233-L250) le fait déjà. Le [SDK ASIO](../../asiosdk/common/asio.h#L1031-L1067) réserve cette optimisation aux pilotes qui peuvent en profiter.

## Mesure Windows

Construire en Release x64 la cible `AudioRoutingRuntimeTests` et exécuter `AudioRoutingRuntimeTests.exe --planes`. Le test ouvre deux vues de la mémoire dans le même processus, exécute le graphe réel et simule un client qui recopie chaque canal. Il inclut les conversions de disposition, les indicateurs de niveau et les mises à jour de statut. Le chronométrage exclut la génération et la vérification des signaux. Les essais de la DLL avec `DriverAudioProbe` sont distincts.

Chaque configuration alterne l’ordre des deux transports sur quatre passages de 4 096 blocs après 32 blocs de chauffe. Chaque échantillon est comparé au bloc attendu. Le test retient aussi une réponse pendant trois périodes et vérifie la continuité de la route physique, la protection de la mémoire et le redémarrage.

[Exécution Windows Server 2022 du code 82447f68](https://github.com/timox/TimoxVasio/actions/runs/50573355953) · [Données par passage](plans-partages.csv)

Les temps en microsecondes sont les médianes des quatre mesures de chaque percentile. Le gain est calculé sur le p50 avant arrondi.

| Trames | Canaux par sens | Ring p50 | Partagé p50 | Gain | Ring p99 | Partagé p99 |
|---:|---:|---:|---:|---:|---:|---:|
| 128 | 2 | 7,60 | 7,25 | 4,6 % | 9,35 | 8,75 |
| 128 | 8 | 27,50 | 25,45 | 7,5 % | 31,35 | 27,20 |
| 256 | 2 | 14,80 | 14,00 | 5,4 % | 16,65 | 14,90 |
| 256 | 8 | 54,05 | 50,40 | 6,8 % | 62,35 | 54,10 |
| 512 | 2 | 29,40 | 27,50 | 6,5 % | 32,10 | 28,85 |
| 512 | 8 | 107,80 | 100,20 | 7,1 % | 131,25 | 119,10 |

Les deux transports donnent le même décalage d’un bloc. Le test mesure le travail logiciel sur une machine virtuelle. Il ne couvre ni le réveil d’un processus externe, ni la marge sous charge, ni le trajet analogique de la SSL 12. En mode partagé, la publication après les indicateurs de niveau laisse moins de temps au client pour finir son bloc. Il faut mesurer les échéances manquées en charge avant de changer le réglage par défaut.
