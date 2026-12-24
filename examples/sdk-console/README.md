# TimoxConsole · SDK client TimoxVasio 1.4.0

## Démarrage sous Windows x64

Avec Setup, sélectionnez TimoxConsole pour obtenir le raccourci du menu Démarrer. Le SDK est une option séparée. Copiez le dossier `SDK` dans votre espace de travail pour compiler les exemples. Les chemins ci-dessous sont relatifs au dossier d’installation pour la console ou à la racine du ZIP pour la distribution autonome.

Si vous utilisez le ZIP, décompressez l’archive complète. Démarrez le moteur TimoxVasio de la même révision, puis ouvrez PowerShell dans le dossier décompressé et tapez `.\bin\TimoxConsole.exe setup`. La console utilise WinHTTP sur 127.0.0.1, port 52525. Elle fonctionne sans Electron si le moteur tourne déjà. Le ZIP ne contient ni le moteur ni le pilote.

Le guide propose ASIO ou WASAPI si les deux sont disponibles. Il présélectionne un pilote ASIO unique. Si plusieurs sont détectés, choisissez son numéro. Pour WASAPI, choisissez toujours une sortie, baissez le volume puis autorisez le test. Confirmez que vous avez entendu les deux notes au bon endroit. Un dernier **oui** enregistre le choix. Sans réponse affirmative, aucun réglage n’est enregistré.

Le test nécessite un moteur avec la commande `wasapi.output.test`. Un ancien moteur peut annoncer la même API 2.0 sans cette commande. La console refusera alors de valider la nouvelle sortie Windows.

## Sous Linux

Le paquet `timoxvasio-sdk` installe la commande `TimoxConsole`. Le moteur n’accepte que les connexions locales : ouvrez d’abord [un tunnel SSH vers le PC Windows](../../sdk/client/README.md#linux). Les commandes sont les mêmes.

## Console interactive

Lancez `.\bin\TimoxConsole.exe` puis tapez `?` dans chaque contexte. Exemple avec une interface ASIO, en remplaçant le numéro et le format par les valeurs de votre carte.

```text
timox> show state
timox> asio
timox asio> list
timox asio> select 2
timox asio> rate 48000
timox asio> buffer 256
timox asio> review
timox asio> apply
```

`rate default` et `buffer default` redonnent la main au pilote. Dans le contexte `wasapi`, utilisez `select N`, `test`, `mode shared` ou `mode exclusive`, puis `review` et `apply`. Le test utilise toujours le mode partagé. Le mode exclusif peut être refusé à l’ouverture. `back` abandonne le brouillon, `exit` quitte et `setup` relance le guide. Entrer dans un autre contexte remplace le brouillon. Une nouvelle sélection invalide l’écoute précédente.

## MIDI

Sélectionnez le module MIDI à l’installation de TimoxVasio. Les deux consoles acceptent ces commandes de lecture, même si le moteur audio est arrêté.

| Commande | Résultat |
| --- | --- |
| `show midi` | Disponibilité du module, noms, identifiants et sens des ports |
| `show midi-routes` | Filtres par liaison et compteurs associés par identifiant |
| `show midi-clock` | Horloge MIDI et référence temporelle audio |
| `show midi-config` | Configuration complète réutilisable |

Pour générer les F8 depuis Mixxx avec ASIO, utilisez `midi clock {"source":"mixxx:midi:port:1:timox-bridge"}` puis routez `midi:clock:engine` vers les sorties voulues. Le préfixe `mixxx-sync:` active aussi la publication Link. Ces mêmes objets JSON sont acceptés par la commande d’horloge du SDK et par `/api/v1/midi/clock`.

Ces lectures ne démarrent aucune capture. Dans **TimoxConsole**, vous pouvez aussi modifier le tempo avec `midi clock {"bpm":125}`, lancer ou arrêter le générateur avec `midi clock {"transport":"start"}` ou `midi clock {"transport":"stop"}`, et gérer l’apprentissage avec `midi learn {"slot":"start","action":"cancel"}`.

En mode non interactif, transmettez le JSON sur l’entrée standard. Exemple PowerShell pour changer le tempo et exporter la configuration en UTF-8.

```powershell
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
'{"bpm":125}' | .\bin\TimoxConsole.exe midi clock
.\bin\TimoxConsole.exe show midi-config | Set-Content -Encoding utf8 midi.json
```

**`midi apply` remplace toute la configuration MIDI.** Après avoir vérifié les routes et les réglages d’horloge du fichier, utilisez `Get-Content -Raw -Encoding utf8 midi.json | .\bin\TimoxConsole.exe midi apply`. Un tableau `routes` vide supprime toutes les routes. Les règles suivent le [guide MIDI](../../docs/MIDI_PATCHBAY.md) (dans le ZIP, ouvrez `docs/MIDI_PATCHBAY.md`).

## Requêtes audio

Pour interroger le moteur sans invite, utilisez `TimoxConsole.exe show devices`, `show state` ou `show routes`. Les deux dernières commandes produisent du JSON. Exemple sur un port local différent : `TimoxConsole.exe --port 52526 show state`.

Le changement de carte peut interrompre le son. La console conserve les routes enregistrées, les ponts supplémentaires et les canaux par défaut. Les routes de l’ancienne carte peuvent rester inactives. Connectez les canaux à la nouvelle carte dans Routing. Si la révision change pendant le choix, recommencez avec `setup`. En cas de perte de connexion après validation, vérifiez `show state` avant tout nouvel essai.

## Recompiler et réutiliser le SDK

Depuis la racine du ZIP ou du dépôt avec Visual Studio C++ et CMake 3.25 ou supérieur :

```powershell
cmake -S examples/sdk-console -B build/console -A x64
cmake --build build/console --config Release
ctest --test-dir build/console -C Release --output-on-failure
.\build\console\Release\TimoxConsole.exe
```

Le client de configuration utilise `TimoxVasio::Control`. Pour échanger des blocs audio avec le moteur, voir `TimoxVasio::Client` et les exemples émetteur/récepteur dans `examples/sdk-proof`. Le transport audio reste en version 10. Les sources MIDI sont facultatives et nécessitent Windows MIDI Services. Voir `sdk/client/README.md`, `api/openapi-v1.json` et `docs/API.md`.

Licence du code TimoxVasio : GPL-3.0-only. Le fichier `vendor/nlohmann/LICENSE.MIT` couvre la bibliothèque JSON. Le manifeste du ZIP indique la révision et le SHA-256 de la console.

### Vérifier les canaux ASIO

`TimoxConsole.exe show clients` affiche les processus, leur configuration, leurs buffers, les canaux manquants et l’activité. Une configuration `configured` peut avoir `buffersReady: false` quand l’application est arrêtée. Un compteur de callbacks isolé ne prouve pas une activité en cours. Les champs absents sur un ancien moteur restent omis.
