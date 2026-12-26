# Architecture de TimoxVasio

**Français** | [English](ARCHITECTURE.en.md)

Pour choisir la sortie, consultez le [guide des fonctions](FONCTIONS.md). Le [schéma exploratoire ASIO/WASAPI](ASIO_WASAPI_GUIDE.md) documente aussi des composants envisagés.

## Objectif

Le pilote virtuel ASIO 1.2.10 présente des canaux aux applications Windows x64. Le moteur 1.17.2 transporte les blocs audio et les route vers les autres clients et les périphériques. Un pilote ASIO physique peut imposer sa fréquence et sa taille de bloc au graphe. Un pont WASAPI principal peut aussi assurer la lecture et fournir l’horloge. Une seule source cadence le graphe à la fois.

## Écosystème

TimoxVasio fait partie d’un ensemble de projets audio. SCMixer et TimoxVasio SC FX échangent du son avec le moteur. SC-DSP et SCMixer-Builder interviennent avant l’exécution et ne traitent aucun flux de TimoxVasio.

![Écosystème TimoxVasio : SC-DSP alimente SC-VST et SCMixer, SCMixer-Builder compile une application autonome, TimoxVasio relie les logiciels, la carte son, Windows et Linux](images/timoxvasio-ecosysteme-fr.svg)

## Vue d'ensemble

```mermaid
flowchart LR
    A[Application ASIO A] -->|IASIO / buffers| D[TimoxVasio.dll]
    B[Application ASIO B] -->|IASIO / buffers| D
    D <-->|mémoire partagée<br/>jusqu'à 256 canaux par direction| E[TimoxVirtualAsioEngine.exe]
    E -->|callback et buffers ASIO| P[Pilote ASIO physique]
    E <-->|Ponts WASAPI| W[Périphériques audio Windows]
    S[Client SDK C++] <-->|Transport v10| E
    C[Interface de contrôle] <-->|HTTP / WebSocket| API[API locale documentée]
    API <--> E
    E -->|profils-graphes enregistrés à la main| F[(profile-graphs.json)]
    E -->|nombre de canaux annoncé| D
```

La DLL et le moteur sont des composants séparés. L'API est le contrat de
configuration et d'inventaire; l'interface ne lit pas directement la mémoire
partagée ou les fichiers privés du moteur. Voir [API.md](API.md) et les
[séquences détaillées](DRIVER_SEQUENCES.md).

## Capacité et canaux actifs

La capacité standard est de 256 entrées et 256 sorties. Avant de signaler au pilote que le moteur est prêt, celui-ci annonce les nombres de canaux
appliqués au processus courant, à défaut ceux mémorisés pour le nom de l'exécutable,
puis le réglage global (`defaultClientChannels`, 8/8 par défaut) si aucun des deux n'existe.
Le moteur charge ces préférences avant la découverte des clients. Les câbles restent liés au processus. Pour contourner le compteur 8 bits de la version stable de Mixxx
visée, il faut annoncer 255 canaux au plus à Mixxx, par la valeur globale ou
par un profil appliqué. Cette limite concerne l'interface ASIO de
l'application : le transport demeure dimensionné à 256 slots par direction.

Chaque hôte choisit ses canaux lors de `createBuffers`. L'inventaire ne
présente ensuite que les canaux réellement alloués. Les canaux API sont
numérotés à partir de 1; les indices ASIO `channelNum` commencent à 0. Ainsi,
un compte de 255 correspond aux indices 0 à 254, et un compte de 256 aux
indices 0 à 255.

## Routage

Le moteur applique les routes validées par l'API dans un graphe audio commun :

1. sortie virtuelle d'un processus vers entrée virtuelle d'un autre;
2. sortie virtuelle vers sortie du pilote physique;
3. entrée du pilote physique vers entrée virtuelle.
4. entrée physique vers sortie physique via le moteur.

La carte USB/IP facultative échange un flux stéréo PCM32 à 48 kHz avec le bloc Windows. Le moteur compense la dérive entre les horloges.

Une connexion désigne un processus par son PID et son heure de création
(`processStart`), jamais par son nom d'exécutable. Quand ce processus se
termine, le moteur détruit ses connexions. Un profil-graphe enregistré
s'applique à la main, nœud par nœud, à des processus que l'utilisateur
désigne ; le moteur contrôle la concordance et refuse en disant pourquoi.

La fréquence et la taille de bloc du moteur suivent l’horloge principale choisie.
Une application virtuelle qui demande d'autres valeurs est refusée; aucune
conversion implicite de fréquence n'est effectuée.

## Mixxx et portée de la documentation

La solution de compatibilité 255 canaux se règle côté TimoxVasio; la
correction générique de la représentation de compte de canaux appartient à
Mixxx. Les constats, le patch local et les limites de validation sont décrits
dans [la note de compatibilité Mixxx](mixxx-256-channel-compatibility.md).
Les séquences donnent les éléments reproductibles pour expliquer le contrat à
un mainteneur Mixxx; elles ne prétendent pas qu'une PR Mixxx a déjà été publiée.

## Licence et identité

Le code original est distribué sous GPL-3.0-only, sous réserve des licences
propres au SDK ASIO et aux dépendances tierces. Le nom COM reste
`TimoxVasio`. Voir [LICENSING.md](LICENSING.md).
