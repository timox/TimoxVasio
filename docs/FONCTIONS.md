# Utiliser TimoxVasio

**Français** | [English](FONCTIONS.en.md)

Cette page décrit l'interface de [TimoxVasio 1.17.2](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) (voir le [changelog](../CHANGELOG.md)). L'interface est en anglais. Le rail d'icônes à gauche donne accès aux vues :

| Vue | Usage principal |
| --- | --- |
| Routage | Relier les canaux, ouvrir les menus contextuels des objets et charger les profils. |
| MIDI | Relier et surveiller les ports MIDI, si le [module](MIDI_PATCHBAY.md) est installé. |
| Analysis | Contrôler la qualité d’un câble, les incidents de transport et la corrélation stéréo. |
| Performance | Consulter les mesures du moteur et le profileur de graphe par client. |
| Audio setup | Choisir le périphérique maître, l’horloge et les nombres de canaux par défaut. |
| Logs | Consulter les journaux du moteur et des commandes de routage. |

## Canaux ASIO et groupes MIDI

**Configure ASIO channels** mémorise le nombre d’entrées et de sorties pour toutes les instances du même nom d’exécutable. L’application doit encore ouvrir ces canaux. Les câbles restent liés au processus courant. [Exemple avec SCMixer](integrations/scmixer/README.md). Les [groupes MIDI](MIDI_PATCHBAY.md#groups) séparent les flux des applications indépendamment des canaux audio.

## Choisir la sortie et ajouter des ponts

1. Dans **Audio setup → Setup assistant**, validez l’unique pilote ASIO proposé ou choisissez le bon pilote parmi ceux détectés. Pour utiliser la carte son via Windows, choisissez **Find my Windows output**.
2. En WASAPI, sélectionnez une sortie. Baissez le volume, lancez **Test sound** et confirmez avec **I heard both notes here** uniquement si les deux notes sortent au bon endroit. Sinon, choisissez **Silent or wrong device** et essayez une autre sortie. Le test se fait en mode partagé.
3. Validez avec **Apply configuration**. Le pont principal fournit l’horloge et la lecture. Évitez de créer un second pont de lecture pour cette même sortie.
4. Dans **Routing**, connectez les sorties 1 et 2 de l’application aux canaux gauche et droit choisis. Pour ajouter un micro, ouvrez le menu du fond du graphe et choisissez **Add Windows audio bridge…**. Une capture par processus copie le flux. Si vous entendez un doublon, vérifiez aussi la sortie d’origine.

En cas d’échec, vérifiez le branchement et utilisez **Refresh Windows endpoints**. Le moteur conserve la sortie choisie. **Audio setup → Diagnostic** permet de vérifier les pilotes ASIO et de réinitialiser le moteur.

**Changer de carte** supprime toutes les connexions, y compris celles entre applications. L’interface en indique le nombre avant **Apply configuration**. Si la nouvelle carte refuse de s’ouvrir, la configuration et les connexions enregistrées sont gardées. Pour retrouver un graphe plus tard, enregistrez-le d’abord dans un profil.

## Carte son virtuelle et monitoring direct

La carte son virtuelle Windows est une option stable de TimoxVasio. Elle utilise USB/IP.

Pour écouter le mix sur les haut-parleurs du PC, utilisez le pont WASAPI principal décrit plus haut. Pour échanger du son avec une application qui utilise les périphériques de lecture ou d’enregistrement de Windows, cochez **Virtual sound card** dans le [Setup](INSTALL.md).

1. Dans **Routing**, faites un clic droit sur le fond du graphe et ouvrez **TimoxVasio virtual sound card**. Vérifiez l’état **Card** et cliquez sur **Enable the card** si nécessaire.
2. **Écouter une application.** Sélectionnez les haut-parleurs TimoxVasio dans cette application. Reliez les sorties du bloc **Windows** aux sorties de votre interface audio.
3. **Enregistrer un mix.** Reliez les sources choisies aux entrées micro du bloc **Windows**. Dans OBS, par exemple, sélectionnez le microphone TimoxVasio et vérifiez son vu-mètre avant d’enregistrer.

Ces deux périphériques communiquent directement avec le graphe, sans pont WASAPI supplémentaire. Pour éviter une boucle, le sélecteur WASAPI masque la carte TimoxVasio. L’ancienne sortie « Retour micro » a été supprimée. Le graphe regroupe les canaux de chaque périphérique Windows dans un seul bloc.

**Monitoring direct.** Baissez d’abord le volume du casque. Dans **Routing**, reliez une entrée physique aux sorties physiques voulues. Le moteur traite ce trajet sans application intermédiaire. Évitez de renvoyer une sortie vers sa propre entrée via le loopback. En cas d’écho, vérifiez si la carte assure déjà une écoute directe de cette entrée.

## Profils de graphe

Enregistrez le graphe depuis son menu contextuel. Le profil conserve les nœuds, leurs canaux annoncés et les connexions. Le catalogue permet de rechercher, charger et supprimer les profils. Au chargement, choisissez les processus actifs et les pilotes physiques associés aux nœuds, puis appliquez le profil. Validez les adaptations de canaux proposées ; une réinitialisation ASIO par l’application peut être nécessaire.

Les connexions identifient un processus par son PID et son instant de démarrage. Elles ne sont pas restaurées au lancement d’un autre processus portant le même nom. Les anciennes configurations fondées sur le nom sont conservées à part ; recréez-les comme profils manuels. Les types de nœuds non pris en charge sont signalés lors de l’application.

## Vérifier un câble avec Signal quality

Ouvrez **Analysis → Signal quality**, choisissez un câble actif non muet dans **Audio route**, puis cliquez sur **Run test · 10 s**. Pour une paire stéréo, mesurez chaque canal séparément.

| Choix dans Signal | Effet sur le son | Résultats |
| --- | --- | --- |
| **Current audio** | Aucun. Le test observe la lecture en cours. | Crêtes de la source et de la destination, échantillons à pleine échelle, incidents de sortie du client. |
| **Test signal** | Remplace le son de ce câble pendant dix secondes, après confirmation. | Délai, écart de gain, distorsion harmonique (H2 à H5) et bruit RMS. |

**Avant Test signal, baissez les enceintes et le casque.** Vérifiez qu’aucun retour ne repart vers la sortie testée. La destination ne doit recevoir qu’une seule source, avec un gain de route inférieur ou égal à 0 dB.

Par défaut, la mesure exclut les convertisseurs de la carte. Pour les inclure, reliez la sortie à une entrée ligne déjà routée et choisissez cette entrée dans **Measure at**. **Export report** enregistre les mesures en JSON, sans le son. [Détail des mesures et commande WebSocket](API.md#mesurer-un-câble-dans-analysis--signal-quality).

## Accès distant

Chaque musicien peut voir la configuration en direct depuis son téléphone, sa tablette ou son ordinateur, dans une page web. Rien à installer. Le son ne passe pas par ces appareils.

1. Dans **Audio setup → Remote access**, cochez **Remote access**. Si Windows le demande, autorisez TimoxVasio sur les réseaux privés.
2. Sur l’appareil, relié au même réseau, scannez le QR code ou ouvrez l’adresse affichée, puis entrez votre nom et le code.

Sur téléphone, la page montre les liaisons audio, la configuration MIDI et les mix casque de la SSL 12. Sur un écran plus large, elle montre les vues **Routing**, **MIDI** et **SSL 12** de l’application.

**Un seul poste modifie à la fois.** C’est le PC TimoxVasio au départ ; tous les autres sont en lecture seule. Un musicien touche **Ask to edit** ; rien ne change tant que personne n’a cliqué sur **Allow** sur le PC. Le PC passe alors en lecture seule. Il reprend la main à tout moment avec **Take back control**, et la retrouve seul si l’appareil se déconnecte.

L’onglet liste les appareils connectés et leurs droits. **Disconnect** en retire un, qui devra entrer de nouveau le code ; **New code** change le code sans couper les appareils connectés. Connexions, demandes et modifications sont notées avec leur auteur dans **Logs**.

La page est en HTTP, sans chiffrement : activez l’accès distant sur un réseau de confiance.

## Performance et réseau

Le profileur présente l’horloge maître et les clients, le coût de leurs callbacks, l’attente et les écarts de format négocié. L’attente ne compte pas comme charge du callback. Les pertes de transport et les échantillons de mesure écartés sont affichés séparément.

### Link Audio

[**Télécharger le schéma interactif des horloges et des latences**](horloges.html). Dans GitHub, utilisez **Download raw file** puis ouvrez le fichier HTML dans un navigateur. Il fonctionne hors ligne. Sélectionnez le sens du flux et réglez les trois curseurs pour estimer la marge de lecture.

```mermaid
flowchart LR
    W["Windows · AudioTimebase"] -->|Blocs datés| A["Link Audio"]
    A -->|Débit adapté à la sortie| L["Linux · pilote PipeWire"]
    P["Linux · tampons PipeWire"] -->|Blocs datés| B["Link Audio"]
    B -->|Débit adapté à la sortie| T["Windows · horloge du moteur"]
```

Dans TimoxVasio 1.18.13 avec Link Audio 0.1.4, **la sortie locale donne la cadence**. Le récepteur corrige les petits écarts de fréquence entre les cartes sans suivre le BPM. Le décalage d’écoute inclut le délai du filtre de 1 ms. Les curseurs simulent un budget de temps. La latence analogique de bout en bout reste à mesurer.

Consultez les guides du [client Windows](../link-audio/WINDOWS.md) et du [relais PipeWire](../link-audio/README.md) pour le routage et les commandes.

### PWAR entre deux PC Windows

Chaque module PWAR est à la fois client et serveur. Il envoie et reçoit le son. Aucun relais Linux ni serveur supplémentaire n’est nécessaire.

1. Installez le module **PWAR** sur les deux PC et réglez chaque moteur sur 48 kHz.
2. Sur chaque PC, faites un clic droit sur le fond de **Routing**, puis choisissez **Manage PWAR client…**. Gardez le protocole **PWAR** et saisissez l’adresse IPv4 de l’autre PC dans **Remote IPv4 address**. Les deux ports UDP valent 8321 par défaut.
3. Cliquez sur **Start client** des deux côtés. Dans **Routing**, reliez la source aux entrées 1 et 2 de PWAR sur le premier PC, puis les sorties 1 et 2 de PWAR aux enceintes sur le second. Pour le retour, faites le même câblage dans l’autre sens.

Si vous personnalisez les ports, le port d’envoi de chaque PC doit correspondre au port d’écoute de l’autre. Vérifiez aussi que le pare-feu autorise le trafic UDP entre les deux machines.

### Avec PipeWire sous Linux

Le relais PWAR reçoit le son du PC Windows et le présente dans PipeWire. Il peut aussi renvoyer du son vers Windows.

**1. Installer le relais.** [Ajoutez le dépôt APT de Timox](https://timox.github.io/apt/), puis installez le paquet. Le paquet `timoxvasio-pwar` convient à Debian 12 et 13 et à Ubuntu 24.04 et 26.04, sur PC 64 bits (amd64) :

```sh
sudo apt install timoxvasio-pwar
```

Le fichier `.deb` est aussi joint aux [versions publiées](https://github.com/timox/TimoxVasio/releases). Pour un autre système, [compilez le relais](../pwar/RELEASE.md#build-and-provenance).

**2. Le lancer** avec l’adresse IPv4 du PC Windows :

```sh
pwar_stream_cli --ip 192.168.1.20 --receive_name "PC studio"
```

Il écoute sur le port UDP 8321, que le pare-feu de la machine Linux doit laisser entrer. `--receive_name` choisit le nom sous lequel le son de Windows apparaît dans PipeWire ; sans cet argument, c’est `pwar-receive`.

**3. Envoyer le son depuis Windows.** Démarrez le client PWAR avec l’adresse de la machine Linux dans **Remote IPv4 address**, en gardant le protocole **PWAR**. Dans **Routing**, reliez la source aux entrées 1 et 2 de PWAR.

**4. Relier le récepteur dans PipeWire.** Le relais ne se relie à rien tout seul : sans cette étape, on n’entend rien. `pw-link -i` affiche les entrées disponibles. Pour écouter sur une carte son :

```sh
pw-link "PC studio:output_FL" <carte>:playback_FL
pw-link "PC studio:output_FR" <carte>:playback_FR
```

Un outil graphique comme qpwgraph permet de tirer les mêmes liens à la souris.

**Pour le retour vers Windows**, reliez une source aux entrées `pwar-send:input_FL` et `pwar-send:input_FR`. Le son arrive sur les sorties 1 et 2 de PWAR dans **Routing**.

Le relais écrit ses compteurs chaque seconde. Si `rx_packets` reste à 0, rien n’arrive de Windows : vérifiez l’adresse et le pare-feu.

Sans relais, le protocole **RTP L24** s’adresse directement à PipeWire : la configuration à copier s’affiche dans la fenêtre du client.

[Installation](INSTALL.md) · [API](API_QUICKSTART.md) · [SDK et console](../examples/sdk-console/README.md)
