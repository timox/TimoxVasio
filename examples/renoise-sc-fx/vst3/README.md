# TimoxVasio SC FX · VST3

[VST3 Windows x64](TimoxVasio-SC-FX-1.0.0-win64.zip)

## Français

**Prérequis** — Windows x64, TimoxVasio 1.3.2 avec son moteur actif, SuperCollider installé dans `Program Files`. Renoise charge **TimoxVasio SC FX** depuis sa liste VST3. Le plug-in utilise directement le transport audio de TimoxVasio. Le tool XRNX est facultatif.

Copiez le dossier complet `TimoxVasio SC FX.vst3` de l’archive dans un répertoire VST3 analysé par Renoise, puis actualisez la liste des plug-ins. Insérez l’effet sur la piste et ouvrez son éditeur.

```text
Piste → VST3 → TimoxVasio → scsynth
         ↑                    │
         └──── TimoxVasio ←───┘
         ↓
      DSP suivant
```

**Start SC** démarre une session pour cet insert. **Évaluer le code** applique la fonction affichée. **Dry/Wet** règle le mix et accepte l’automation de l’hôte. **Stop** remet l’insert en son direct. L’aller-retour externe ajoute de la latence.

**Sauver** enregistre un preset local avec sa formule et ses notes. Sélectionnez son nom dans la liste puis cliquez sur **Charger**. Le morceau conserve également la formule, les notes et le mix par instance. Pour le lancement automatique, cochez **Lancer SC au chargement**, sauvegardez le preset local et le morceau. Le code rappelé automatiquement doit correspondre au preset local.

## English

**Requirements** — Windows x64, a running TimoxVasio 1.3.2 engine, and SuperCollider installed under `Program Files`. Extract the entire `TimoxVasio SC FX.vst3` folder into a scanned VST3 directory and refresh the host’s plug-in list. Insert **TimoxVasio SC FX** on the track. The VST3 handles its own session.

**Start SC** launches the instance. **Évaluer le code** applies the displayed function. Automate **Dry/Wet** from the host. **Stop** restores dry audio. **Sauver** saves the formula and notes in the local library. Select a name and click **Charger** to recall it. Song state retains each instance’s settings. Automatic startup requires **Lancer SC au chargement** and a matching locally saved formula.

## Build · Windows x64

Use CMake 3.25+, Visual Studio with Desktop C++, and the Steinberg VST3 SDK `v3.8.0_build_66` with its submodules. From the repository root:

```powershell
cmake -S examples/renoise-sc-fx/vst3 -B build/scfx -A x64 -DVST3_SDK_ROOT=C:/SDK/vst3sdk
cmake --build build/scfx --config Release --target TimoxScFx scfx_state_test scfx_editor_test
ctest --test-dir build/scfx -C Release -R scfx_ --output-on-failure
```

The VST3 bundle includes the session scripts under `Contents/Resources/session`. The Steinberg validator runs during the plug-in build.
