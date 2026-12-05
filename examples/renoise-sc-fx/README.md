# TimoxVasio SC FX pour Renoise

[English](README.en.md) · [Tool XRNX](com.timoxvasio.scfx.xrnx)

Le tool lance un serveur SuperCollider dédié à un départ stéréo. La fonction SC se modifie depuis Renoise pendant la lecture. Le premier patch est un délai stéréo de 120 et 185 ms.

```mermaid
flowchart LR
    P["Piste · #Send"] --> D["Départ Renoise · OUT 3–4"]
    D -->|TimoxVasio| S["scsynth · IN 1–2 → effet → OUT 1–2"]
    S -->|TimoxVasio| R["Retour Renoise · #Line Input 1–2"]
    R --> M["Master · OUT 1–2"]
```

### Prérequis

Windows x64, Renoise API 6.2, TimoxVasio 1.3.2 stable avec le moteur actif, Node.js 22+ sur le PATH et SuperCollider installé dans `Program Files\SuperCollider-<version>`.

Réservez une paire de sorties pour le départ et une paire d’entrées libre pour le retour. Si IN 1–2 est occupée, activez quatre entrées dans le profil Renoise et sélectionnez **3–4** dans **Return IN** et **#Line Input**.

### Configuration

1. Dans TimoxVasio Control, sélectionnez l’horloge et la sortie de monitoring de la session.
2. Sélectionnez **ASIO → TimoxVasio** dans Renoise. Dans **Routing → Configure process…**, le profil de Renoise doit ouvrir au moins **4 sorties / 2 entrées**, celui de scsynth **2 sorties / 2 entrées**. Une modification du profil prend effet à la prochaine ouverture du pilote par le processus.
3. Affectez le Master à **OUT 1–2** et reliez cette paire au monitoring dans Control. Affectez une piste de départ à **OUT 3–4**. Placez un **#Send** sur la piste source. Sur une piste distincte routée au Master, insérez **#Line Input** sur la paire de retour choisie. Un renvoi de cette piste vers le départ refermerait la boucle.
4. Ouvrez le XRNX dans Renoise. Dans **Tools → TimoxVasio → SC FX**, **Start** lance SC et câble les deux paires. **Send OUT** et **Return IN** sélectionnent les paires stéréo. Le port API par défaut est **52525**.

**Evaluate** remplace l’effet par la fonction affichée. Son argument contient les deux canaux d’entrée. La fonction renvoie le signal traité. **Stop** retire les quatre câbles du tool et ferme ses processus SC. Fermer la fenêtre laisse l’effet actif. Un conflit sur une entrée interrompt le câblage.

Le lanceur retrouve son index logique après un changement de PID et le redemande après reconnexion au moteur. L’index dérive de l’identité de routage de l’instance Renoise. Avec plusieurs Renoise identifiés automatiquement, leur ordre d’ouverture détermine cette identité.

Remplacez la fonction active par une des sept variantes en commentaire, retirez son préfixe `//`, puis cliquez sur **Evaluate**. Après le passe-bas, la saturation et la réverbération stéréo, quatre exemples combinent plusieurs opérations.

| Effet | Traitement |
|---|---|
| Trémolo stéréo | Un oscillateur à 4 Hz module les gains gauche et droit en opposition de phase. |
| Wah à enveloppe | L’amplitude de chaque canal pilote la coupure de son filtre résonant entre 300 Hz et 3,6 kHz. |
| Écho modulé | Deux oscillateurs font varier les délais entre 180 et 190 ms. Un passe-bas à 3,8 kHz filtre le retour d’effet. |
| Shimmer | Un passe-haut à 200 Hz précède la transposition à l’octave. Deux filtres passe-tout diffusent le signal avant la réverbération stéréo. |

### Vérification

Tests hors ligne du contrat API, du routage et des conflits de configuration. Le test Lua simule l’hôte Renoise. Avec un serveur OSC simulé, sclang 3.14.1 compile l’effet, crée le synthé, le remplace à chaud et signale une fonction invalide. L’intégration dans Renoise et l’aller-retour ASIO sur matériel restent à valider.
