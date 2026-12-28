# Choisir sa sortie et relier ses applications

TimoxVasio relie les canaux des applications et du matériel. **Le pilote virtuel** est sélectionné dans les logiciels ASIO ; **le moteur** ouvre la carte physique ou le pont principal ; **l’interface** permet de configurer ces choix. La [version 1.17.2](https://github.com/timox/TimoxVasio/releases/tag/v1.17.2) associe l’interface et le moteur 1.17.2 au pilote ASIO 1.2.10 et au SDK 1.4.0.

Les captures ont été réalisées sous Windows le 15 décembre 2026 avec l’interface et le moteur **1.3.12**, le pilote **1.2.8**, une SSL et une boucle Renoise reçue dans SCMixer. Elles sont réelles, sans signal simulé. Cliquez sur une image pour ouvrir sa pleine résolution.

L’outil a fourni des acquisitions JPEG de 1920 × 1032 pixels. Les copies de ce guide sont converties en PNG sans nouvelle compression avec perte, sans retoucher les données affichées. Ce ne sont pas des acquisitions PNG natives.

Pour la **1.17.2**, consultez aussi [le routage du son Windows et le monitoring direct](FONCTIONS.md#carte-son-virtuelle-et-monitoring-direct). Les captures ci-dessous précèdent ces ajouts.

Pour les échanges entre Windows et Linux, consultez le [schéma interactif Link Audio](horloges.html). Téléchargez le fichier HTML et ouvrez-le dans un navigateur. Vous pouvez inverser le sens du flux et calculer la marge de lecture.

## Première utilisation

Il faut une carte son ou une sortie Windows fonctionnelle et des applications compatibles. Ouvrez **Audio setup → Setup assistant** pour retrouver l’assistant sans réinitialiser les préférences.

[![Assistant proposant la sortie Windows et les pilotes ASIO réellement détectés](images/timoxvasio-assistant-demarrage.png)](images/timoxvasio-assistant-demarrage.png)

*23 pilotes sont déclarés sur ce poste. Cette capture illustre le choix entre plusieurs pilotes, pas un ordinateur dépourvu de pilote ASIO. Un pilote déclaré ne garantit pas que son matériel soit branché.*

1. Identifiez la sortie reliée à votre casque ou à vos enceintes.
2. Choisissez le pilote ASIO du fabricant, ou le parcours de sortie Windows si vous utilisez WASAPI.
3. Vérifiez le format et les conséquences avant d’appliquer : changer d’horloge peut interrompre l’audio.
4. Dans votre logiciel audio, choisissez ensuite le pilote ASIO virtuel **TimoxVasio**.

## Avec une carte ASIO

[![Pilote matériel SSL sélectionné et huit canaux virtuels par défaut](images/timoxvasio-configuration-asio.png)](images/timoxvasio-configuration-asio.png)

*Les huit entrées et sorties sont les canaux virtuels ouverts par défaut par les clients. Leur nombre ne crée pas de prises physiques.*

[![Horloge matérielle ASIO, fréquence 48 kHz et buffer 512 trames](images/timoxvasio-horloge-asio.png)](images/timoxvasio-horloge-asio.png)

*48 kHz et 512 trames sont les réglages de cette session. Le tampon ne représente pas à lui seul la latence totale.*

1. Dans **ASIO**, sélectionnez le pilote matériel.
2. Dans **Clock**, vérifiez la source d’horloge, la fréquence et le tampon proposés par ce pilote.
3. Appliquez pendant une pause de travail appropriée, puis vérifiez l’état du moteur.
4. Dans **Routing**, connectez les clients aux ports souhaités. Les modifications de connexions prennent effet immédiatement.

## Avec une carte Windows sans ASIO matériel

L’utilisateur peut utiliser une sortie Windows via un **pont WASAPI principal**, sans installer ASIO4ALL ou un pilote ASIO tiers de substitution. Une sortie physique fonctionnelle reste indispensable. Ce parcours est disponible depuis la 1.3.12, mais son application n’a pas été testée pendant cette campagne, afin de préserver la session ASIO.

[![Inventaire WASAPI des périphériques Windows disponibles](images/timoxvasio-wasapi-peripheriques.png)](images/timoxvasio-wasapi-peripheriques.png)

*L’inventaire contient des périphériques utilisables sur le poste. Aucun pont Windows n’était configuré dans la vue capturée.*

1. Dans l’assistant, choisissez **Find my Windows output**, ou l’entrée **TimoxVasio · WASAPI primary bridge** depuis le parcours ASIO.
2. Choisissez explicitement le périphérique. Le périphérique Windows par défaut est un repère, pas une preuve d’écoute au bon endroit.
3. À faible volume, utilisez **Test sound** et confirmez seulement si les deux notes sont entendues sur la sortie voulue.
4. Vérifiez le récapitulatif puis appliquez. Le test utilise le mode partagé ; sa réussite ne valide pas le mode exclusif.
5. Connectez les applications ASIO au pont principal dans le graphe. N’ajoutez pas un second pont de lecture pour cette même sortie.

Pour un pont supplémentaire, ouvrez le menu contextuel du fond du graphe et choisissez **Add Windows audio bridge…**. Une copie par processus crée une source à partir du son partagé d’une application ; elle ne supprime pas sa lecture d’origine. Évitez de réécouter deux fois le même son. [Guide détaillé des fonctions](FONCTIONS.md).

## Relier plusieurs applications

```mermaid
flowchart LR
    R["Renoise · Out 1/2"] -->|TimoxVasio| S["SCMixer · In 1/2"]
    S --> E[Traitements SC / VST3]
    E --> M["Master · Out 1/2"]
    M -->|TimoxVasio| C["SSL · Mon L/R"]
```

Ce trajet a été observé en fonctionnement. Le Cue SCMixer reste silencieux ; aucune écoute casque indépendante n’a été validée. Pour ajouter Mixxx, réservez d’autres entrées SCMixer et contrôlez chaque source séparément. [Parcours Renoise](https://github.com/timox/SCMixer/blob/docs/scmixer-0.2.14/docs/renoise-timoxvasio-scmixer.md).

1. Repérez les blocs des clients réellement actifs et leurs canaux ouverts.
2. Créez une connexion depuis le contexte du fond ou du processus concerné.
3. Ouvrez le menu contextuel du câble pour modifier sa matrice de canaux. Sélectionner un câble seul n’ouvre pas ses propriétés.
4. Observez les niveaux à l’émission puis à la réception. Un vumètre actif ne prouve pas que le son arrive sur la bonne sortie physique.

Si le son est doublé, cherchez un trajet direct vers la carte en parallèle de SCMixer. Si une route reste inactive après relance d’un client, réassociez son processus dans le profil : les identités incluent le PID et l’heure de démarrage.

## Diagnostic et PWAR

[![Onglet Diagnostic situé à côté de WASAPI et fonctions de diagnostic du pilote](images/timoxvasio-diagnostic.png)](images/timoxvasio-diagnostic.png)

*L’écran a été consulté sans déclencher le diagnostic actif ni la réinitialisation. Réinitialiser le pilote interrompt brièvement l’audio.*

Vérifiez d’abord l’état du moteur, le pilote et le format. Consultez ensuite les niveaux, les connexions et Performance avant toute réinitialisation.

Chaque module **PWAR est à la fois client et serveur**. Il peut relier deux PC Windows, ou communiquer avec un correspondant PipeWire Linux. Les échanges Windows–Windows et Windows–Linux ont été validés par l’utilisateur ; cette campagne n’a pas vérifié de réception distante. Un client PWAR actif est présent sur le poste, mais sa capture avec une adresse privée n’est pas publiée. [Configurer PWAR](FONCTIONS.md#pwar-entre-deux-pc-windows) · [Modules](MODULES.md).

## SDK et client console

Le SDK optionnel installé se trouve dans `C:\Program Files\TimoxVasio\SDK` et la console dans `C:\Program Files\TimoxVasio\bin\TimoxConsole.exe`. Le manifeste installé annonce SDK 1.1.0, API 2.0 et transport 10.

Depuis le dossier d’installation, ces commandes consultent le moteur sans modifier sa configuration :

```powershell
.\bin\TimoxConsole.exe --help
.\bin\TimoxConsole.exe show devices
.\bin\TimoxConsole.exe show state
.\bin\TimoxConsole.exe show routes
```

L’aide interactive a été exécutée sur cette installation. Lancez la console sans argument, puis `?`. Entrez dans `asio` ou `wasapi`, puis `?` pour l’aide du contexte. `back` abandonne le brouillon et `exit` quitte. Les commandes ASIO proposées sont `list`, `select N`, `rate Hz|default`, `buffer N|default`, `review` et `apply`. Le contexte WASAPI propose `list`, `select N`, `test`, `mode shared|exclusive`, `review` et `apply`.

Le guide `setup`, les sélections et les tests sonores n’ont pas été appliqués pendant cette campagne. [Parcours complet de la console et compilation des exemples](../examples/sdk-console/README.md) · [SDK C++](../sdk/client/README.md) · [API](API_QUICKSTART.md).
