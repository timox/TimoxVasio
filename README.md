# TimoxVasio

**Français** · [English](README.en.md)

TimoxVasio est un pilote ASIO virtuel et un moteur de routage audio pour Windows x64. Plusieurs applications peuvent partager une même interface ASIO physique, tout en gardant leurs propres canaux. Le routage se règle canal par canal.

## Pourquoi ce projet ?

Je voulais envoyer le son de Mixxx et de Renoise dans SuperCollider sous Windows, chacun sur ses propres canaux. J’ai essayé plusieurs solutions :

- **JACK** était instable sur ma configuration.
- **ReaRoute** nécessite de laisser Reaper ouvert.
- Les outils **VB-Audio** ne me donnaient pas l’API de routage dont j’avais besoin.

J’ai donc écrit un pilote que chaque application reconnaît comme un périphérique ASIO classique, et un moteur dont je peux piloter les routes par API.
J'ai observé une croyance qui penser que le protocole ASIO est "exclusif". C'est vrai parce qu'un pilote asio commerciale gère pas plus de canaux qu'il n'en propose  et ceux ci sont effectivement en nombre limités. en virtualisant un pilote ASIO, donc en le détachant du matériel, le nombre de canaux asio gérables est limité par la mémoire.
Et faire circuler le son entre n'importe quelle application audio n'était faisable qu'à cette condition.

Le graph représente les circuits sonores, leur nature et les applications qui utilisent ces circuits. C'est ce qui permet de manipuler simplement la configuration du routage TimoxVasio. On peut également y apporter des "bridge WASAPI" depuis la version 1.3.0. LE Scsynth.exe de l"image ci-dessous est la représentation de  [**SCmixer**] (https://github.com/timox/SCMixer), un projet complémentaire qui gère le traitement des canaux sonores entrant en s'appuyant sur l'excellent Super Collider.
Ces application sont mon support d'apprentissage pour le traitement des signaux. Sous linux, il y a déjà Pipewire. Je m'en suis inspiré pour construire TimoxVasio et SCMixer.

<img width="1729" height="1043" alt="{66810DD5-1A14-4B94-86A6-934E5FD3E935}" src="https://github.com/user-attachments/assets/12fc4afe-6450-4907-98c4-0a6025620aaa" />


## Fonctionnement

```text
 Appli A ─┐                                     ┌─► sorties ASIO physiques
 Appli B ─┼─► TimoxVasio.dll ─► Moteur (routage) ┤
 Appli C ─┘   (ASIO virtuel)          ▲         └─◄ entrées ASIO physiques
                                      │ API REST locale
                              Timox VASIO Control
```

| Composant | Fichier ou application | Rôle |
|---|---|---|
| Pilote | `TimoxVasio.dll` | Présente le périphérique ASIO virtuel aux applications audio. |
| Moteur | `TimoxVirtualAsioEngine.exe` | Transfère les blocs audio entre les applications et le pilote ASIO physique, en appliquant les routes. |
| Interface | Timox VASIO Control (Electron) | Permet de choisir le périphérique maître, de configurer les routes et de consulter les niveaux, les diagnostics et les journaux. |

Quand un pilote ASIO physique sert d’horloge maître, le moteur utilise sa fréquence d’échantillonnage et sa taille de tampon pour toutes les applications.

## Fonctionnalités de la v1.3.1

- Jusqu’à **256 entrées et 256 sorties par application**, c'est déjà suffisant pour faire énormément de choses
- Chaque application dispose de ses propres canaux. Ses routes sont enregistrées par nom d’exécutable et restaurées à la reconnexion.
- Des vu-mètres indiquent le niveau des canaux actifs et routés. Un indicateur mesure la corrélation gauche/droite des paires stéréo.
- L’API REST est décrite par un contrat OpenAPI. Control intègre une page Swagger et une console API.
- Le graphe affiche un bloc par interface ASIO, en vue compacte ou dépliée, avec un thème clair ou sombre.
- Deux modules sont proposés en option : **SSL 12 Direct Control** et **PWAR**, un relais vers PipeWire sous Linux, en version alpha.
- Applications testées : **Ableton Live, Renoise et Mixxx**.
- [**SCmixer**] (https://github.com/timox/SCMixer) est une application de gestion des traitements sonores par Supercollider. Elle spécifiquement conçue pour travailler avec TimoxVasio. 

## Limites connues

- Le module **MIDI** existe, mais il est désactivé dans la distribution v1.3.1.
- L’installateur est **non signé**. Windows SmartScreen peut afficher un avertissement. Vérifiez le téléchargement à l’aide du fichier `SHA256SUMS.txt`.
- La matrice globale reste difficile à lire. Pour ouvrir la matrice détaillée des canaux, sélectionnez une connexion.
- Les essais matériels ASIO ont porté sur **une seule interface audio, la SSL 12**. La compatibilité avec d’autres interfaces reste à vérifier.
- Des essais ont été fait sur divers matériel sans pilotes ASIO en passant par des bridges wasapi
- Aucune mesure de latence n’a encore été publiée, j'utilise timoxvasio au quotidien sans rencontrer de problèmes mais je publierais des mesures de performance sous peu.

## Installation

### Prérequis

- **Windows 10 ou 11 x64** et des **applications ASIO 64 bits**. L’installation et l’enregistrement du pilote virtuel nécessitent des droits administrateur.
- **Microsoft Visual C++ Redistributable v14 (x64)**. Installez ou mettez à jour ce composant avant de lancer l’installateur. Lorsqu’une application ouvre le pilote v1.3.1, celui-ci charge `MSVCP140.dll`, `VCRUNTIME140.dll` et `VCRUNTIME140_1.dll`. [Télécharger le redistribuable x64 sur le site de Microsoft](https://aka.ms/vc14/vc_redist.x64.exe).
- Pour utiliser des **entrées ou sorties physiques**, installez le pilote ASIO x64 du fabricant de votre interface audio. Pour router le son entre applications uniquement, Control propose aussi une horloge logicielle.
- **SSL 12 Direct Control** nécessite une SSL 12 et le pilote FTDI D2XX 64 bits sous Windows. **PWAR** nécessite une machine Linux sur laquelle tournent PipeWire et le relais PWAR.

Téléchargez l’installateur Windows x64 et le fichier `SHA256SUMS.txt` depuis la [page de la dernière version](https://github.com/timox/TimoxVasio/releases/latest). L’installateur comprend Control, le moteur et le pilote ASIO. Le pilote est également disponible dans une archive séparée.

1. Fermez toutes les applications ASIO.
2. Si **Timox VASIO Control 1.2.7** est installé, désinstallez-le d’abord.
3. Vérifiez que l’empreinte SHA-256 de l’installateur correspond à celle indiquée dans `SHA256SUMS.txt`, puis lancez-le. Lors d’une mise à niveau, les modules déjà installés sont présélectionnés.
4. Démarrez Control et choisissez votre interface ASIO physique comme périphérique maître.
5. Dans chaque application audio, choisissez **TimoxVasio** comme périphérique ASIO, puis configurez les routes dans Control.

## API

L’API REST locale du moteur permet de consulter les clients connectés, les canaux attribués, les routes enregistrées et les routes actives. Un script ou une autre application peut s’en servir pour modifier le routage.

- [Prise en main avec des exemples PowerShell et Node.js](docs/API_QUICKSTART.md)
- [Référence de l’API](docs/API.md) et [contrat OpenAPI](api/openapi-v1.json)

## Compiler à partir des sources

Consultez le [guide de compilation sous Windows](docs/COMPILATION.md) et les [instructions de compilation du pilote ASIO](docs/BUILD_DRIVERS.md).

## Contribuer

Les **essais sur d’autres interfaces audio** sont particulièrement utiles. Si vous testez TimoxVasio, ouvrez un ticket pour décrire le résultat, même si tout fonctionne. Précisez :

- le modèle de l’interface et la version de son pilote ASIO ;
- la fréquence d’échantillonnage et la taille de tampon utilisées ;
- les applications que vous avez connectées.

Les rapports de bugs, les exemples de routage auxquels je n’ai pas pensé et les propositions de modification sont aussi les bienvenus.

## Licence

Le code original est distribué sous licence GPL-3.0-only. Le SDK ASIO et les dépendances tierces conservent leurs licences respectives. [Détails des licences](docs/LICENSING.md).
