# Exemple : utiliser le pilote TimoxVasio depuis SuperCollider

Français · [English](README.en.md)

## Un retour de grains dans Renoise

Vous voulez ajouter une traîne de grains à la caisse claire et la doser dans Renoise. À la fin du montage, vous entendrez la caisse claire sur le Master comme d’habitude. En montant un deuxième fader, vous ajouterez les grains après chaque frappe. En baissant ce fader, vous retrouverez le son sec.

Pour y arriver, Renoise envoie une copie de la caisse claire à SuperCollider, qui la transforme en grains. TimoxVasio transporte cette copie à l’aller, puis ramène le son traité sur une piste de Renoise. Seul le mix final part vers vos enceintes ou votre casque. Une sortie d’écoute stéréo suffit.

```mermaid
flowchart LR
    C["Caisse claire"] --> M["Master Renoise"]
    C -->|"Copie par un envoi"| E["Piste Vers SC"]
    E -->|"TimoxVasio"| SC["SuperCollider · effet de grains"]
    SC -->|"TimoxVasio"| R["Piste Grains SC · fader de retour"]
    R --> M
    M --> H["Enceintes ou casque"]
```

### 1. Choisir la sortie d’écoute dans TimoxVasio Control

1. Ouvrez **TimoxVasio Control → Audio setup → Clock**. Dans **Clock source**, sélectionnez **Physical ASIO driver**. L’interface fixe la cadence à laquelle le moteur traite les échantillons audio.
2. Dans l’onglet **ASIO**, ouvrez **Selected driver** et choisissez le pilote de l’interface sur laquelle vos enceintes ou votre casque sont branchés.
3. Revenez dans **Clock**. Gardez la fréquence et la taille de tampon de votre session. Le montage décrit ici a fonctionné à **48 000 Hz** avec **512 échantillons**.
4. Si **Changes pending** est affiché, cliquez sur **Apply configuration**. Si le moteur est arrêté, cliquez sur **Start audio engine**. Ouvrez **Routing** : le bloc de votre interface doit apparaître.

### 2. Faire entendre Renoise avant d’ajouter l’effet

Dans les préférences audio de Renoise, choisissez **ASIO → TimoxVasio**. Dans le mixeur, affectez le **Master** à la première paire de sorties **1–2**. Dans **Routing**, vous devez maintenant voir un bloc **Renoise.exe** en plus de celui de l’interface.

Prévoyez deux paires de sorties pour Renoise : **1–2** pour le Master et **3–4** pour l’envoi. Une paire d’entrées **1–2** suffira au retour. Si ces canaux manquent, faites un clic droit sur **Renoise.exe → Configure process…**. Réglez **Input channels** à au moins **2** et **Output channels** à au moins **4**. Cliquez sur **Assign profile to this process** (ou **Update assigned profile**), puis rouvrez le pilote dans les préférences audio de Renoise.

Dans **Routing**, faites un clic droit sur le fond du graphe et choisissez **Create a new connection**. Reliez **Renoise OUT 1** à la sortie d’écoute gauche de votre interface et **OUT 2** à la droite. Les prises de lecture de l’interface figurent sous **Inputs** dans son bloc : c’est là que le son entre pour être joué. Si ces connexions existent déjà, conservez-les. Cliquez sur **Apply configuration** et lancez un passage dans Renoise. **Vous devez entendre le morceau avant de continuer.**

### 3. Ouvrir SuperCollider et câbler l’aller-retour

Depuis la racine du dépôt, lancez le script dans PowerShell. Adaptez le chemin de SuperCollider à votre installation. Cette commande utilise la paire **1–2** de SuperCollider dans chaque sens ; utilisez-la si ces canaux sont libres dans votre graphe.

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' -D .\examples\supercollider\grains_renoise.scd
```

Attendez **SuperCollider 3 server ready**. Le bloc **scsynth.exe** apparaît dans **Routing** : c’est le serveur qui produit les grains. Par le même menu **Create a new connection**, ajoutez les deux liaisons ci-dessous, gauche vers gauche et droite vers droite. Cliquez sur **Apply configuration**.

| Trajet | Source | Destination |
|---|---|---|
| Copie de la caisse claire vers l’effet | Renoise OUT **3–4** | scsynth IN **1–2** |
| Grains vers le mixeur de Renoise | scsynth OUT **1–2** | Renoise IN **1–2** |

**Si vous reprenez le montage testé**, d’autres applications utilisaient déjà les premiers canaux de SuperCollider. L’envoi arrive donc sur **scsynth IN 11–12** et le retour part de **scsynth OUT 5–6**. Pour ce câblage, le profil de **scsynth.exe** doit offrir au moins **12 entrées et 6 sorties**. Il se règle par **Configure process…**, comme celui de Renoise. Relancez le script avec `11 5` à la fin de la commande. Les canaux de Renoise restent ceux du tableau.

### 4. Doser les grains dans Renoise

1. Créez une piste **Send** nommée **Vers SC** et choisissez **3–4** comme sortie dans le mixeur.
2. Sur la **caisse claire**, ajoutez un périphérique **#Send** dirigé vers **Vers SC** et sélectionnez **Keep Source**. Le son direct continue vers le Master.
3. Créez une piste ordinaire nommée **Grains SC**. Baissez son fader, ajoutez **#Line Input**, choisissez l’entrée **1–2** en stéréo **L+R** et dirigez la piste vers le Master.
4. Jouez quelques frappes espacées. Montez l’envoi sur la caisse claire, puis le fader **Grains SC**. Coupez cette piste : la traîne doit disparaître et la caisse claire rester audible.

### Doser la réinjection

Dans le morceau testé, **S02** sert d’envoi vers SC et **Track 04** reçoit les grains. Deux chemins les réinjectent dans l’effet : l’envoi multibande de **Track 04** passe par **S01 → S02**, et le `#Line Input` de **S03** reprend lui aussi l’entrée **1–2** pour la renvoyer en sortie **3–4**.

Pour entendre un seul passage, gardez le `#Line Input` de **Track 04** actif, désactivez son envoi multibande et coupez **S03**. Pour retrouver un feedback réglable, gardez l’envoi multibande de **Track 04** désactivé, baissez complètement le fader de **S03**, réactivez la piste et remontez-la doucement. **Track 04** règle alors le retour audible et **S03** la quantité réinjectée. Si les répétitions grossissent après la dernière frappe, baissez **S03**.

## Compresseur multibande

Pour traiter une seule piste du morceau depuis PowerShell, suivre le [guide Renoise → SuperCollider en ligne de commande](../../docs/RENOISE_SUPERCOLLIDER_CLI.md). Il contient le schéma stéréo, les trois routes à câbler et une vérification à l’écoute.

Cet exemple montre comment une application ASIO peut utiliser le pilote : un DAW
(Renoise, Mixxx, etc.) envoie sa sortie sur TimoxVasio, SuperCollider reçoit les
deux canaux ASIO, les traite, et renvoie le son. Le compresseur multibande sert de
traitement illustratif. Pour un exemple centré sur les commandes de l'API locale,
voir l'[interface web hors ligne](../api-web/README.md).

```
DAW ──► TimoxVasio (sortie 1-2) ──► SuperCollider (entrées 1-2)
                                        │  séparation 3 bandes (Linkwitz-Riley 4)
                                        │  compresseur par bande + volumes + limiteur
                                        ▼
                         SuperCollider (sortie 1-2) ──► sortie choisie
```

## Fichiers

| Fichier | Rôle |
|---|---|
| `timox_compresseur.scd` | Démarrage du serveur et interface graphique |
| `compresseur_def.scd` | SynthDef `\timoxCompresseur` commun aux deux modes |
| `render_wav.scd` | Rendu hors ligne d'un WAV stéréo |
| `pilotage/pilote.mjs` | Pilotage en Node.js de l'API TimoxVasio et du compresseur |
| `timox_chaine.scd` | Démo Renoise → SuperCollider → Ableton sur trois paires stéréo |
| `chaine_def.scd` | Saturation, variation du pitch et écho indépendants |
| `horloge_midi.scd` | MIDI Clock autonome corrigé par la fréquence audio mesurée |
| `render_chaine_wav.scd` | Rendu hors ligne de la chaîne à six canaux |

## Démo Renoise → SuperCollider → Ableton

La chaîne prend six entrées ASIO dans cet ordre : grave L/R, médium L/R,
aigu L/R. Elle renvoie six sorties dans le même ordre. Le grave reçoit une
saturation douce, le médium un changement de hauteur, l'aigu un écho. Ableton
reçoit les trois paires sur trois pistes et les mélange vers son Master. Les
numéros de canaux TimoxVasio employés par chaque application sont choisis dans
Control ; les noms des pistes Renoise et Ableton sont libres.

1. Dans Timox VASIO Control, choisir la SSL comme pilote physique, puis régler
   une fréquence et une taille de bloc communes aux trois applications.
2. Relier trois paires Renoise vers les entrées 1–6 de `scsynth.exe`, trois
   paires de ses sorties 1–6 vers Ableton, puis le Master Ableton vers la SSL.
   Vérifier que chaque route est appliquée avant de lancer le son.
3. Fermer tout serveur SuperCollider déjà ouvert. Ouvrir `timox_chaine.scd`
   dans l'IDE et exécuter le bloc entier avec Ctrl+Entrée. Le script démarre
   `TimoxVasio` avec six entrées et six sorties.
4. Choisir dans Renoise les trois sorties stéréo destinées à SC, et dans
   Ableton les trois entrées stéréo venant de SC. Éviter un retour Ableton
   vers une entrée Renoise dans cette démo pour ne pas créer de boucle.

Le nœud audio porte l'identifiant `2000`. Dans l'interpréteur SC :

```supercollider
s.sendMsg('/n_set', 2000, 'pitch', 7);      // médium : +7 demi-tons, de -12 à +12 conseillé
s.sendMsg('/n_set', 2000, 'drive', 3);      // grave : saturation, valeur >= 1
s.sendMsg('/n_set', 2000, 'echoDecay', 2);  // aigu : durée de la traîne en secondes
s.sendMsg('/n_set', 2000, 'midBypass', 1);  // court-circuite le pitch
```

### Horloge MIDI

Le même script charge `horloge_midi.scd`. Il mesure la progression des
échantillons de `scsynth` par rapport au temps système, estime l'écart de
fréquence sur dix secondes et ajuste progressivement le `TempoClock` qui émet
les ticks MIDI. Cette adaptation suit le principe de Mixette, sans dépendre
de Mixxx : le BPM est fixé dans `horloge_midi.scd` et l'écho
utilise une croche à ce tempo. La correction de fréquence vise la dérive
à long terme ; elle ne garantit pas l'absence de gigue à chaque tick.

Avec le [Tool Renoise](../renoise-tool/README.md), les ports Windows MIDI
Services sont créés et sélectionnés par le bouton **Préparer ports MIDI**.
Choisir ensuite l'extrémité d'entrée annoncée par le Tool dans chaque DAW.

Pour utiliser le script SC seul :

1. Dans l'interpréteur SC, exécuter `MIDIClient.init; MIDIClient.destinations.postln;`.
2. Dans l'interpréteur SC, renseigner `~timoxMidiTargets` avec les couples
   `[device, name]` des ports MIDI qui conduisent à Renoise et Ableton, par
   exemple `~timoxMidiTargets = [["Port A", "Port A"], ["Port B", "Port B"]];`.
3. Attendre quelques secondes après le démarrage du serveur, puis exécuter
   `~timoxClockStart.value;`. Configurer Renoise et Ableton en réception de
   MIDI Clock sur ces ports. Pour arrêter : `~timoxClockStop.value;`.
4. Changer le tempo avec `~timoxClockSetBpm.value(128);`. L'écho suit la
   croche correspondante. Le compteur de ticks envoyés est
   `~timoxClockTickCount` ; l'estimation de fréquence est `~timoxClockPpm`.

L'horloge n'émet rien tant qu'aucune destination MIDI n'a été configurée ou
que la référence audio n'a pas été calibrée. Si cette référence cesse de
progresser pendant plus de deux secondes, l'envoi s'arrête.

## Prérequis

- SuperCollider pour Windows avec le support ASIO (rendu testé avec 3.14.1).
- TimoxVasio installé et enregistré pour le mode interactif (voir [INSTALL.md](../../docs/INSTALL.md)).
- Node.js 22 ou plus pour les commandes API WebSocket ; Node.js 18 suffit pour les commandes OSC.

## Lancer le compresseur

1. Démarrer Timox VASIO Control et choisir le pilote ASIO physique.
2. Ouvrir `timox_compresseur.scd` dans SuperCollider.
3. Placer le curseur dans le bloc entre parenthèses et lancer avec Ctrl+Entrée.
4. Le serveur démarre sur le périphérique `TimoxVasio`, deux entrées et deux sorties,
   puis la fenêtre de réglages s'ouvre.

Côté DAW, la sortie stéréo doit être envoyée sur TimoxVasio. Côté routage, Timox VASIO
Control relie la sortie de l'application aux entrées de `scsynth.exe`, puis la sortie de
`scsynth.exe` vers la sortie physique voulue.

## Réglages

- **Entrée / Sortie** : gains en dB, lissés pour éviter les clics.
- **Coupures** : 200 Hz (bas/médium) et 2 kHz (médium/aigu).
- **Seuil et ratio** de chaque bande. Au-dessus du seuil, le gain baisse selon le ratio.
- **Bypass** : court-circuite la compression ; le gain de sortie et le limiteur restent actifs.

## Piloter depuis Node.js

```powershell
# API TimoxVasio : remplacer <port> par le port annoncé par le moteur
$env:TIMOX_API='http://127.0.0.1:<port>'
node pilotage/pilote.mjs etat        # état du moteur, clients, routes
node pilotage/pilote.mjs demarrer    # engine.start
node pilotage/pilote.mjs arreter     # engine.stop

# SuperCollider : scsynth sur 127.0.0.1:57110 par défaut (SC_HOTE, SC_PORT)
node pilotage/pilote.mjs sc-regler loThr -30  # règle un paramètre
node pilotage/pilote.mjs sc-bypass 1          # bypass activé
node pilotage/pilote.mjs sc-arreter           # libère le nœud
node pilotage/pilote.mjs sc-demarrer          # recrée le nœud après sc-arreter
```

Le script SuperCollider crée déjà le nœud 1000 au démarrage. N'utilisez
`sc-demarrer` qu'après `sc-arreter` : une seconde création pendant que le nœud
tourne serait refusée. Les commandes OSC vérifient que `scsynth` répond, mais
son protocole ne confirme pas l'exécution des commandes de réglage. Les curseurs
de la fenêtre ne se synchronisent pas automatiquement avec les changements faits
depuis Node.js ; les déplacer réécrit leur valeur dans le synthé.

## Vérifier le traitement avec un WAV

Le rendu hors ligne utilise le même SynthDef que l'interface et ne nécessite ni
DAW, ni TimoxVasio, ni carte ASIO. Choisissez un WAV stéréo et lancez depuis ce
dossier, dans PowerShell :

```powershell
& 'C:\Program Files\SuperCollider-3.14.1\sclang.exe' .\render_wav.scd 'C:\audio\entree.wav' 'C:\audio\sortie-compressee.wav'
```

Adaptez le chemin de `sclang.exe` à votre installation. La sortie est un WAV
stéréo PCM 16 bits à la fréquence de l'entrée. Le fichier d'origine est lu sans
être modifié.

Pour écouter un rendu PCM 16 bits sur la sortie Windows sans ouvrir de DAW :

```powershell
$player = New-Object System.Media.SoundPlayer('C:\audio\sortie-compressee.wav')
$player.PlaySync()
```

Le [Tool Renoise de démonstration](../renoise-tool/README.md) prépare les routes
Renoise → SuperCollider → Ableton et pilote l'horloge MIDI de cet exemple.

## Limites

- Démonstration, pas un outil de mastering : un seul compresseur par bande, sans
  réglage d'attaque ni de relâchement.
- Le traitement ajoute un bloc de latence, comme tout passage par un pilote ASIO.
- Testé hors ligne sur un signal synthétique et trois boucles WAV stéréo. Le
  démarrage interactif de SuperCollider et l'ouverture de l'interface ont été
  vérifiés avec TimoxVasio ; le routage audio complet depuis un DAW reste à tester.
- Le pilotage WebSocket de l'API n'a pas été testé contre un moteur réel.
