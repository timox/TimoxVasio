# TimoxVasio

**Français** · [English](README.en.md)

**TimoxVasio vous permet de brancher des logiciels audio entre eux sous Windows, comme avec des câbles, sans ajouter de prises à votre carte son.**

### Sans TimoxVasio · écouter deux applications

Vous écoutez une vidéo dans Firefox et de la musique dans un lecteur. Dans cette configuration, Windows mélange les deux sons avant de les envoyer au casque.

```mermaid
flowchart LR
    F["Firefox"] --> W["Mixage Windows"]
    M["Lecteur de musique"] --> W
    W --> H["Casque"]
```

### Avec TimoxVasio · traiter la voix sans toucher à la musique

Vous voulez rendre la voix de la vidéo plus claire. TimoxVasio envoie une copie du son de chaque application vers une entrée distincte de **SCMixer**. Vous pouvez alors corriger la voix et baisser la musique séparément.

```mermaid
flowchart LR
    F["Firefox"] --> T["TimoxVasio"]
    M["Lecteur de musique"] --> T
    T -->|Vidéo| A["SCMixer · égaliseur"]
    T -->|Musique| B["SCMixer · volume"]
    A --> S["Mix final"]
    B --> S
    S --> H["Casque"]
```

Pour écouter seulement le mix final, évitez d’envoyer aussi le son d’origine au même casque. Les [ponts WASAPI](docs/ASIO_WASAPI_GUIDE.md) capturent le son des applications Windows. Les logiciels ASIO peuvent choisir directement le pilote virtuel TimoxVasio.

## [TimoxVasio 1.3.10](https://github.com/timox/TimoxVasio/releases/tag/v1.3.10)

Les connexions enregistrées restent modifiables quand une application libère le pilote sans se fermer. La page **À propos** affiche les versions livrées avec l’installateur, dont le moteur **1.3.10** et le pilote ASIO **1.2.8**.

[Télécharger l’installateur Windows x64](https://github.com/timox/TimoxVasio/releases/download/v1.3.10/TimoxVasio-1.3.10-Setup.exe) · [Prérequis et installation](#installation)

### Applications compatibles et facultatives

| Projet | Usage | Compatibilité |
|---|---|---|
| [SCMixer 0.2.7](https://github.com/timox/SCMixer/releases/tag/v0.2.7) | Mixer plusieurs sources, régler leurs niveaux et appliquer des traitements SuperCollider. | TimoxVasio 1.3.5 minimum avec l’API 2.0 et Node.js 22 ou supérieur. SuperCollider est inclus. |
| [SC-VST 1.2.4](https://github.com/timox/SC-VST/releases/tag/v1.2.4) | Insérer un effet SuperCollider sur une piste de Renoise ou de Live. | **Timox SC FX Direct** fonctionne sans TimoxVasio. Pour le routage entre applications, **TimoxVasio SC FX** requiert TimoxVasio 1.3.5 minimum avec l’API 2.0 et le transport v10. |

Nous recommandons **TimoxVasio 1.3.10** pour ces deux projets. Les deux effets SC-VST nécessitent une installation séparée de SuperCollider 3.14.1 x64.

## Pourquoi ce projet ?

Je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. J’ai essayé plusieurs solutions :

- **JACK** était instable sur ma configuration.
- **ReaRoute** nécessite de laisser Reaper ouvert.
- Les outils **VB-Audio** ne me donnaient pas l’API de routage dont j’avais besoin.

J’ai donc écrit un pilote que chaque application reconnaît comme un périphérique ASIO classique, et un moteur dont je peux piloter les routes par API.

On dit souvent qu’ASIO est « exclusif ». En pratique, c’est le pilote de l’interface qui détermine si plusieurs applications peuvent l’ouvrir en même temps. Avec TimoxVasio, seul le moteur ouvre le pilote physique. Chaque application ouvre le pilote virtuel et dispose de ses propres canaux. Je peux ainsi envoyer Mixxx et Renoise vers des entrées distinctes de SuperCollider, même si mon interface n’a que quelques prises. [Fonctionnement du moteur et du pilote](docs/ARCHITECTURE.md).

Le graphe montre quelles applications envoient du son, sur quels canaux et vers quelles destinations. Depuis la v1.3.0, les [ponts WASAPI](docs/ASIO_WASAPI_GUIDE.md) permettent aussi d’y connecter des entrées et sorties audio Windows.

Dans la capture ci-dessous, le bloc `scsynth.exe` correspond au serveur audio de [SuperCollider](https://supercollider.github.io/). Je l’utilise avec [SCMixer](https://github.com/timox/SCMixer), l’application que j’ai conçue pour traiter les signaux que lui envoie TimoxVasio. Ces deux projets me servent à apprendre le traitement du signal. Pour leur conception, je me suis inspiré du routage audio de [PipeWire](https://pipewire.org/) sous Linux.

![Graphe de routage de TimoxVasio avec le serveur audio scsynth.exe utilisé par SCMixer](https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa)

## Utiliser une carte son Windows sans pilote ASIO dédié

1. Au premier démarrage sans configuration, l’assistant propose directement le seul pilote ASIO détecté. S’il en détecte plusieurs, choisissez celui de la carte qui alimente votre casque ou vos enceintes. Validez avec **Apply configuration**. Pour la lecture Windows, choisissez **Find my Windows output**. Pour le rouvrir, cliquez sur **Audio setup → Setup assistant**.
2. Choisissez **Find my Windows output** ou **ASIO → TimoxVasio · WASAPI primary bridge**. Dans **WASAPI**, sélectionnez un casque ou des haut-parleurs. La mention *Windows multimedia default* est un repère. Si la sortie manque, reconnectez la carte et cliquez sur **Refresh Windows endpoints**.
3. Baissez le volume puis cliquez sur **Test sound**. Deux notes douces sont jouées sur cette seule sortie en mode partagé. Si vous les entendez au bon endroit, cliquez sur **I heard both notes here**. Sinon, choisissez **Silent or wrong device**, vérifiez le mélangeur de volume de Windows ou essayez une autre sortie. Le test ne modifie aucun routage et ne garantit pas la disponibilité du mode exclusif.
4. Cliquez sur **Apply configuration**. Si des connexions doivent changer de carte, vérifiez l’avertissement et utilisez **Back up and apply driver configuration**. Le pont principal fournit l’horloge et la sortie. Inutile de créer un second pont de lecture pour cette sortie.
5. Sélectionnez **TimoxVasio** dans votre application ASIO. Dans **Routing**, reliez ses canaux aux sorties voulues. Pour ajouter un micro, faites un clic droit sur le fond du graphe et choisissez **Add Windows audio bridge…**.

Au premier lancement, le moteur attend votre choix. Il conserve ensuite l’identifiant de la sortie, même si le périphérique par défaut de Windows change. Si l’ouverture échoue, aucune autre sortie n’est choisie automatiquement. **Audio setup → Diagnostic** regroupe la réinitialisation du moteur audio et le diagnostic des pilotes ASIO physiques.

## Fonctionnement

```text
 Appli A ─┐                                     ┌─► sorties ASIO physiques
 Appli B ─┼─► TimoxVasio.dll ─► Moteur (routage) ┤
 Appli C ─┘   (ASIO virtuel)          ▲         └─◄ entrées ASIO physiques
                                      │ API REST locale
                            Interface TimoxVasio
```

| Composant | Fichier ou application | Rôle |
|---|---|---|
| Pilote | `TimoxVasio.dll` | Présente le périphérique ASIO virtuel aux applications audio. |
| Moteur | `TimoxVirtualAsioEngine.exe` | Transfère les blocs audio entre les applications et le pilote ASIO physique, en appliquant les routes. |
| Interface | TimoxVasio (Electron) | Permet de choisir le périphérique maître, de configurer les routes et de consulter les niveaux, les diagnostics et les journaux. |

Quand un pilote ASIO physique sert d’horloge maître, le moteur utilise sa fréquence d’échantillonnage et sa taille de tampon pour toutes les applications.

## Fonctionnalités

- Jusqu’à **256 entrées et 256 sorties par application**. Ces canaux virtuels peuvent relier les applications entre elles avant l’envoi vers une sortie physique.
- Chaque processus dispose de ses propres canaux et connexions. Les profils enregistrent un graphe et ses nombres de canaux ; leur application est manuelle, avec choix explicite des processus et des périphériques. Les routes ne sont plus restaurées par nom d’exécutable.
- Moteur piloté par événements : le pilote 1.2.8 signale chaque changement d’état ASIO, et le moteur, les ponts WASAPI et l’interface réagissent aux événements au lieu de scruter.
- Les plug-ins insérés dans une application hôte, comme les effets [SC-VST](https://github.com/timox/SC-VST), apparaissent comme des cartes **RELAI** rattachées au bloc de l’hôte.
- Des ponts **WASAPI** relient au graphe les entrées et sorties audio Windows et le son d’un processus. Un générateur de signal et l’enregistrement WAV stéréo float32 servent aux vérifications.
- Des vu-mètres indiquent le niveau des canaux actifs et routés. Un indicateur mesure la corrélation gauche/droite des paires stéréo. La vue **Performance** mesure le budget du callback et chaque étape du trajet audio. Le profileur de graphe compare l’horloge maître et les clients : charge du callback, attente, formats négociés et pertes de transport.
- L’API REST et WebSocket est décrite par un contrat OpenAPI. L’interface intègre une page Swagger et une console API.
- Deux modules sont proposés en option : **SSL 12 Direct Control** et **PWAR**, un relais vers PipeWire sous Linux, en version alpha.
- Applications testées : **Ableton Live, Renoise et Mixxx**.

Depuis la 1.3.4, les changements de routage s’appliquent immédiatement, sans bouton **Apply configuration**, et le client PWAR est paramétrable. La 1.3.5 ajoute les profils de graphe manuels, le contrat API 2.0 et le choix PWAR/RTP pour le client réseau. Voir le [changelog](CHANGELOG.md) et le [guide des fonctions](docs/FONCTIONS.md).

## Limites connues

- La vue **MIDI** est disponible lorsque le moteur expose la fonction de routage MIDI.
- L’installateur est **non signé**. Windows SmartScreen peut afficher un avertissement. Vérifiez le téléchargement à l’aide du fichier `SHA256SUMS.txt`.
- La matrice globale reste difficile à lire. Pour ouvrir la matrice détaillée des canaux, ouvrez le menu contextuel de la connexion.
- J’ai testé le routage ASIO sur **une seule interface audio, la SSL 12**. La compatibilité avec d’autres interfaces ASIO reste à vérifier.
- J’ai aussi testé plusieurs périphériques sans pilote ASIO en les reliant au graphe par des ponts WASAPI.
- J’utilise TimoxVasio au quotidien sans rencontrer de problème sur ma configuration. L’outil [`vasio-bench`](tools/vasio-bench/README.md) mesure la latence et les performances ; je n’ai pas encore publié de résultats.

## Installation

### Prérequis

- **Windows 10 ou 11 x64** et des **applications ASIO 64 bits**. L’installation et l’enregistrement du pilote virtuel nécessitent des droits administrateur.
- **Microsoft Visual C++ Redistributable v14 (x64)**. Installez ou mettez à jour ce composant avant de lancer l’installateur. Lorsqu’une application ouvre le pilote 1.2.8, celui-ci charge `MSVCP140.dll`, `VCRUNTIME140.dll` et `VCRUNTIME140_1.dll`. [Télécharger le redistribuable x64 sur le site de Microsoft](https://aka.ms/vc14/vc_redist.x64.exe).
- Pour utiliser les **ports ASIO physiques**, installez le pilote ASIO x64 du fabricant de votre interface audio. Pour router le son entre applications uniquement, TimoxVasio propose aussi une horloge logicielle.
- **SSL 12 Direct Control** nécessite une SSL 12 et le pilote FTDI D2XX 64 bits sous Windows. **PWAR** nécessite une machine Linux sur laquelle tournent PipeWire et le relais PWAR.

Téléchargez l’installateur Windows x64 et le fichier `SHA256SUMS.txt` depuis la [page de la dernière version](https://github.com/timox/TimoxVasio/releases/latest). L’installateur comprend l’interface, le moteur et le pilote ASIO. Le pilote est également disponible dans une archive séparée.

[Guide d’installation](docs/INSTALL.md) · [Notes de version 1.3.10](https://github.com/timox/TimoxVasio/releases/tag/v1.3.10) · [Changelog](CHANGELOG.md)

1. Fermez toutes les applications ASIO.
2. Si **Timox VASIO Control 1.2.7** est installé, désinstallez-le d’abord.
3. Vérifiez que l’empreinte SHA-256 de l’installateur correspond à celle indiquée dans `SHA256SUMS.txt`, puis lancez-le. Lors d’une mise à niveau, les modules déjà installés sont présélectionnés.
4. Démarrez TimoxVasio et choisissez votre interface ASIO physique comme périphérique maître.
5. Dans chaque application audio, choisissez **TimoxVasio** comme périphérique ASIO, puis configurez les routes dans l’interface.

## API

[SC-VST — effets SuperCollider et routage inter-applications pour hôtes VST3 Windows x64](https://github.com/timox/SC-VST)

L’API REST locale du moteur permet de consulter les clients connectés, les canaux attribués, les routes enregistrées et les routes actives. Un script ou une autre application peut s’en servir pour modifier le routage.

- [Prise en main avec des exemples PowerShell et Node.js](docs/API_QUICKSTART.md)
- [Référence de l’API](docs/API.md) et [contrat OpenAPI](api/openapi-v1.json)
- [SDK client 1.1 et console guidée](examples/sdk-console/README.md) — archive Windows x64 séparée avec TimoxConsole, contrôle HTTP/WebSocket et transport audio partagé.

## Compiler à partir des sources

Consultez le [guide de compilation sous Windows](docs/COMPILATION.md) et les [instructions de compilation du pilote ASIO](docs/BUILD_DRIVERS.md).

Le [build unifié](docs/BUILD_UNIFIED_PREVIEW.md) produit l’installeur, en local ou avec le workflow GitHub Actions manuel **Installeur Windows (manuel)**. Pour mesurer la latence et les performances du pilote, compilez l’outil [`vasio-bench`](tools/vasio-bench/README.md).

## Contribuer

Les **essais sur d’autres interfaces audio** sont particulièrement utiles. Si vous testez TimoxVasio, [ouvrez un ticket](https://github.com/timox/TimoxVasio/issues/new) pour décrire le résultat, même si tout fonctionne. Précisez :

- le modèle de l’interface et la version de son pilote ASIO ;
- la fréquence d’échantillonnage et la taille de tampon utilisées ;
- les applications que vous avez connectées.

Les rapports de bugs, les exemples de routage auxquels je n’ai pas pensé et les propositions de modification sont aussi les bienvenus.

## Licence

Le code original est distribué sous licence GPL-3.0-only. Le SDK ASIO et les dépendances tierces conservent leurs licences respectives. [Détails des licences](docs/LICENSING.md).
