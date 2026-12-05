# Traiter une piste Renoise avec SuperCollider en ligne de commande

Français · [English](RENOISE_SUPERCOLLIDER_CLI.en.md)

Dans cet exemple, seule la piste **Basse** quitte le mixeur de Renoise. Un serveur SuperCollider lui applique le compresseur trois bandes du dépôt. Les autres pistes continuent de jouer par le Master de Renoise. Le mix des deux arrive sur la même paire d’écoute de la SSL 12.

## Schéma du signal

```mermaid
flowchart LR
    B["Renoise · Basse<br/>sorties 3–4"] -->|TimoxVasio| I["scsynth.exe<br/>entrées 1–2"]
    I --> FX["Compresseur trois bandes"]
    FX --> O["scsynth.exe<br/>sorties 1–2"]
    O -->|TimoxVasio| SSL["SSL 12<br/>sorties 1–2"]
    M["Renoise · autres pistes<br/>Master sur sorties 1–2"] -->|TimoxVasio| SSL
    P["PowerShell · pilote.mjs"] -. "OSC local · réglages" .-> FX
```

Les numéros de canaux sont **propres à chaque application**. Renoise peut envoyer sur 3–4 et SuperCollider recevoir le même signal sur 1–2. TimoxVasio relie ces paires. Le son circule en ASIO ; les commandes de réglage circulent en OSC. Aucune horloge MIDI ou Link à configurer pour cet effet.

## 1. Isoler la piste dans Renoise

1. Préparez d’abord l’écoute. Suivez les [étapes 1 et 2 de la configuration de TimoxVasio](../examples/supercollider/README.md#1-choisir-la-sortie-découte-dans-timoxvasio-control) pour choisir votre interface, démarrer le moteur, configurer Renoise et relier son Master. Dans cet exemple, l’écoute passe par la SSL 12.
2. Jouez le morceau avec la basse encore sur le Master. Vérifiez que vous entendez le mix sur les sorties **1–2** et que Renoise propose une deuxième paire **3–4**. Vous pouvez maintenant envoyer la basse au compresseur.
3. Dans **Mix**, repérez la tranche **Basse**. Dans son sélecteur de routage de sortie, choisissez la deuxième paire matérielle **3–4**. Laissez les autres pistes sur **Master**, affecté à la première paire **1–2**. Une piste affectée à une sortie dédiée contourne les effets du Master Renoise. [Manuel du mixeur Renoise](https://tutorials.renoise.com/wiki/Mixer)

## 2. Démarrer le serveur depuis PowerShell

Il faut SuperCollider pour Windows avec ASIO et Node.js 18 ou ultérieur. Les deux terminaux ci-dessous partent de la racine du dépôt. Le port UDP **57120** doit être libre. Si vous utilisez déjà un serveur de scène, par exemple SCMixer, vérifiez dans Control que vous câblez bien l’instance de cet exemple avant de lancer la lecture.

**Terminal 1 — compiler l’effet et ouvrir le serveur.** Adaptez le chemin de SuperCollider à votre installation. Le dossier temporaire contient uniquement la définition compilée de cet exemple.

```powershell
$sc = 'C:\Program Files\SuperCollider-3.14.1'
$defs = New-Item -ItemType Directory -Force (Join-Path $env:TEMP 'timox-renoise-synthdefs')
& "$sc\sclang.exe" -D .\examples\supercollider\compiler_compresseur.scd $defs.FullName
if ($LASTEXITCODE -ne 0) { throw 'Échec de compilation du compresseur' }
Get-Item (Join-Path $defs.FullName 'timoxCompresseur.scsyndef')

$env:SC_SYNTHDEF_PATH = $defs.FullName
& "$sc\scsynth.exe" -B 127.0.0.1 -u 57120 -H 'ASIO : TimoxVasio' -i 2 -o 2
```

Attendez le message **SuperCollider 3 server ready** et gardez ce terminal ouvert. Si le périphérique est refusé, reprenez son nom exact dans la liste affichée par SuperCollider au démarrage. Sur Windows, le nom peut inclure le préfixe de l’API audio. [Sélection du périphérique dans SuperCollider](https://doc.sccode.org/Reference/AudioDeviceSelection.html)

**Terminal 2 — mettre l’effet en service.** Le serveur ouvre le pilote dès son démarrage. Cette commande crée ensuite le nœud de traitement stéréo, une seule fois.

```powershell
$env:SC_PORT = '57120'
$pilote = '.\examples\supercollider\pilotage\pilote.mjs'
node $pilote sc-demarrer
```

## 3. Câbler les deux trajets dans Control

Ouvrez le **graphe audio**. Pour chaque ligne, reliez la sortie du premier bloc à l’entrée du second, gauche vers gauche et droite vers droite. Pour modifier la correspondance des canaux, ouvrez les propriétés de la connexion par clic droit sur son câble.

| Source | Destination | Signal |
|---|---|---|
| Renoise OUT **3–4** | scsynth IN **1–2** | Basse seule, avant compression |
| scsynth OUT **1–2** | SSL 12 OUT **1–2** | Basse traitée |
| Renoise OUT **1–2** | SSL 12 OUT **1–2** | Reste du morceau |

Vérifiez les routes déjà présentes. Une liaison supplémentaire **Renoise 3–4 → SSL 1–2** doublerait la basse avec du son direct. Lancez un motif court avec la basse seule et suivez les niveaux dans l’ordre du tableau. Réactivez ensuite les autres pistes.

## 4. Entendre et régler l’effet

Dans le **terminal 2**, baissez d’abord la sortie de 12 dB. Si seule la basse devient moins forte, vous traitez bien la bonne piste. Remettez ensuite le gain à zéro et comparez la compression sur un passage régulier.

```powershell
node $pilote sc-regler outDb -12
node $pilote sc-regler outDb 0
node $pilote sc-regler loThr -30
node $pilote sc-regler loRatio 6
node $pilote sc-bypass 1
node $pilote sc-bypass 0
```

Le bypass conserve le gain de sortie et le limiteur. Si le Master entier change de niveau, vérifiez la paire envoyée à scsynth. Si son entrée bouge mais que sa sortie reste muette, regardez le terminal 1 après `sc-demarrer` : une erreur *SynthDef not found* indique que le serveur n’a pas chargé le fichier compilé. [Paramètres du compresseur](../examples/supercollider/compresseur_def.scd)

## Revenir au mix initial

Arrêtez la lecture, puis remettez la sortie de **Basse** sur **Master** dans Renoise. Dans le terminal 2, lancez `node $pilote sc-arreter` pour libérer le nœud. Dans le terminal 1, **Ctrl+C** ferme le serveur de cet exemple. Le moteur TimoxVasio et les autres routes peuvent rester actifs.
