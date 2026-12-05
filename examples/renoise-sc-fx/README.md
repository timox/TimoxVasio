# TimoxVasio SC FX pour Renoise

[English](README.en.md) · [Tool XRNX](com.timoxvasio.scfx.xrnx)

Le tool lance un serveur SuperCollider dédié à un départ stéréo. La fonction SC se modifie depuis Renoise pendant la lecture. Le premier patch est un délai stéréo de 120 et 185 ms.

```mermaid
flowchart LR
    P["Piste · #Send"] --> D["Départ Renoise · OUT 3–4"]
    D -->|TimoxVasio| S["scsynth · IN 1–2 → effet → OUT 1–2"]
    H["*Hydra · Input"] -. "OSC · dry/wet" .-> S
    S -->|TimoxVasio| R["Retour Renoise · #Line Input 3–4"]
    R --> M["Même piste · DSP suivant"]
```

### Prérequis

Windows x64, Renoise API 6.2, TimoxVasio 1.3.2 stable avec le moteur actif, et SuperCollider installé dans `Program Files\SuperCollider-<version>`.

Réservez une paire de sorties pour le départ et une paire d’entrées libre pour le retour. Si IN 1–2 est occupée, activez quatre entrées dans le profil Renoise et sélectionnez **3–4** dans **Return IN** et **#Line Input**.

Le schéma du tool affiche le départ et le retour ASIO de la session sélectionnée. Une flèche turquoise animée indique que TimoxVasio rapporte les deux canaux de cette liaison actifs et non muets. Une impulsion ambre signale l’envoi OSC de **Évaluer le code** à sclang sur localhost. Les flèches indiquent le routage, indépendamment du niveau sonore. Windows PowerShell lance les processus et gère les routes TimoxVasio en arrière-plan. Fermer puis rouvrir la fenêtre rappelle la session et son brouillon.

### Insert sur la piste

Sélectionnez le DSP qui précède l’insert. Dans **Tools → TimoxVasio → SC FX**, choisissez le preset et ses paires ASIO, puis **Insérer sur la piste** et **Start SC**. Réservez une paire de départ et une paire de retour par insert.

| Chaîne DSP de la piste | Fonction |
|---|---|
| **#Send** | Envoie le signal sur la sortie TimoxVasio dédiée. |
| **\*Hydra** | **Input** règle la proportion de signal traité dans SC. À 0 %, le signal est sec. À 100 %, seul l’effet revient. L’interrupteur du Hydra commande le bypass. |
| **#Line Input** | Réinjecte la sortie SC avant le DSP suivant. |

Le menu contextuel **TimoxVasio → Éditer SC FX…** sur l’insert rappelle son preset et sa session. L’aller-retour ajoute la latence des buffers ASIO.

### Départ parallèle avec piste de retour

Cet exemple utilise **OUT 3–4** pour le départ, **IN 3–4** pour le retour et **OUT 1–2** pour le Master. Dans TimoxVasio Control, activez quatre entrées et quatre sorties dans le profil Renoise et au moins deux de chaque dans le profil scsynth. Sélectionnez TimoxVasio comme pilote ASIO dans Renoise. Un changement de profil prend effet à la prochaine ouverture du pilote.

| Piste | Device | Routage du mixeur |
|---|---|---|
| Source | Insérez **#Send** dans Track Effects. Sélectionnez **SC Send** comme **Receiver** et **Keep Source** pour un traitement parallèle. | Master |
| SC Send | Créez une **Send Track** et nommez-la **SC Send**. | TimoxVasio OUT 3–4 |
| SC Return | Créez une piste ordinaire. Insérez **#Line Input**, sélectionnez la paire IN 3–4 et activez les deux canaux. | Master |
| Master | | TimoxVasio OUT 1–2, reliée au monitoring dans Control |

Créez **SC Send** avant de la sélectionner comme Receiver. La piste de retour alimente directement le Master. Dans **Tools → TimoxVasio → SC FX**, sélectionnez **Send OUT 3–4** et **Return IN 3–4**, puis **Start SC**. Le paramètre **Amount** du #Send règle le niveau du départ. Le fader **SC Return** règle le niveau de l’effet. [Devices de routage Renoise](https://tutorials.renoise.com/wiki/Routing_Devices)

### Presets et ouverture du morceau

Nommez l’effet, saisissez la fonction SC et ajoutez vos indications dans **Notes**. **Save** met à jour le preset sélectionné. **Save as new** conserve une variante distincte. La bibliothèque locale enregistre le code, les notes, les paires stéréo et le port API de chaque preset.

Pour rappeler une sauvegarde, cliquez sur **Charger…** et choisissez son nom dans la liste. Le code, les notes et les réglages enregistrés remplacent le brouillon affiché. **Évaluer le code** applique ensuite la formule au serveur actif.

Cochez **Lancer SC au chargement du morceau** pour chaque preset voulu, puis enregistrez le XRNS. À la réouverture, SC FX lance un serveur dédié par preset coché. Prévoyez une paire d’entrées et une piste de retour distinctes par effet simultané. Par exemple, un second retour sur IN 5–6 demande six entrées dans le profil Renoise. Fermer le morceau arrête ses serveurs. Décochez la case et enregistrez le XRNS pour désactiver le lancement automatique de ce preset. Le XRNS référence la bibliothèque locale. Pour transférer le morceau sur une autre machine, copiez également la bibliothèque enregistrée dans le fichier preferences.xml du tool.

**Évaluer le code** remplace l’effet par la fonction affichée. Son argument contient les deux canaux d’entrée. La fonction renvoie le signal traité. **Stop** retire les quatre câbles du tool et ferme ses processus SC. Fermer la fenêtre laisse l’effet actif. Un conflit sur une entrée interrompt le câblage.

Le lanceur retrouve son index logique après un changement de PID et le redemande après reconnexion au moteur. L’index dépend du preset et de l’instance Renoise. Avec plusieurs Renoise identifiés automatiquement, leur ordre d’ouverture détermine cette identité.

Remplacez la fonction active par une des sept variantes en commentaire, retirez son préfixe `//`, puis cliquez sur **Évaluer le code**. Après le passe-bas, la saturation et la réverbération stéréo, quatre exemples combinent plusieurs opérations.

| Effet | Traitement |
|---|---|
| Trémolo stéréo | Un oscillateur à 4 Hz module les gains gauche et droit en opposition de phase. |
| Wah à enveloppe | L’amplitude de chaque canal pilote la coupure de son filtre résonant entre 300 Hz et 3,6 kHz. |
| Écho modulé | Deux oscillateurs font varier les délais entre 180 et 190 ms. Un passe-bas à 3,8 kHz filtre le retour d’effet. |
| Shimmer | Un passe-haut à 200 Hz précède la transposition à l’octave. Deux filtres passe-tout diffusent le signal avant la réverbération stéréo. |

### Vérification

Tests hors ligne du contrat API, du routage et des conflits de configuration. Le test Lua simule l’hôte Renoise. Avec un serveur OSC simulé, sclang 3.14.1 compile l’effet, crée le synthé, le remplace à chaud et signale une fonction invalide. L’intégration dans Renoise et l’aller-retour ASIO sur matériel restent à valider.
