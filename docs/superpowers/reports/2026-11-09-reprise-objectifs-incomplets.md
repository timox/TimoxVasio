# Reprise — objectifs incomplets

**Date :** 2026-11-09
**Dépôt :** TimoxVasio, branche `main`
**Statut :** travail en cours ; un installateur de test est assemblé et contrôlé. Aucune qualification matérielle n'a été faite.

**Dernière mise à jour : 2026-11-10.** Le module SSL optionnel, le journal des échanges TX/RX et un paquet de test ont été produits ; voir les preuves ci-dessous.

## État Git à la reprise

- État vérifié le 2026-11-10 : `main` est en avance de 31 commits sur `origin/main`. La seule modification locale après cet audit est la présente correction de suivi.
- `gui/artifacts.lock.json` est propre dans ce worktree. Les candidats de test utilisent un staging isolé avec leur verrou dédié; le fichier du dépôt principal n'a pas été modifié.
- Le build de prévisualisation/packaging utilise le code racine `src/`. `engine/src/` est un arbre extrait divergent et ne prouve pas le contenu du binaire livré.

## Objectifs et état observé

**Principes ajoutés à la reprise :** s'appuyer autant que possible sur le code déjà présent dans Timox et sur les implémentations existantes, notamment Douze pour la SSL 12 ; ne pas réinventer une fonction déjà implémentée ailleurs. Pour le mixeur SSL, la provenance du code Douze est indiquée dans `include/ssl12_protocol.h`. Le contrôle SSL 12 est un module greffable et optionnel : il peut être inclus ou omis à la compilation (`TIMOX_ENABLE_SSL12`), puis laissé désactivé à l'exécution. Ni le module ni la carte ne doivent être nécessaires au démarrage, à l'audio ou au routage Timox ; désactivé, le module ne sonde pas la carte. L'API conserve une réponse d'indisponibilité si le module est omis.

### 1. Pont audio sélectionné par nom de processus

**Implémenté dans le code racine ; vérifications ciblées passées, qualification système encore ouverte.** La configuration accepte un nom d'exécutable, conserve l'ancien format PID pour compatibilité, maintient un pont logique stable sans instance active et regroupe les processus homonymes. Les bindings de capture sont additionnés au runtime. Les tests ciblés de `WasapiRoutingRuntimeTests.exe`, `AudioControllerWasapiTests.exe`, `WasapiBridgeApiTests.exe` et `AudioConfigurationStoreTests.exe` passent. Le comportement avec des applications audio réelles après arrêt/redémarrage Windows reste à qualifier.

Choix confirmé : une règle persistante par nom d'exécutable regroupe toutes les instances actives homonymes sous un seul pont logique. Quand aucun processus ne correspond, le pont logique silencieux conserve les routes et les canaux demandés par celles-ci.

### 2. Injection d'un signal

**Implémentée dans le code racine et validée par tests ciblés.** `test-signal:source` est une source mono du graphe ordinaire. Les commandes start/stop et l'état API ne dépendent pas de SCMixer. Les tests runtime confirment le passage vers une sortie physique et une sortie WASAPI avec le gain de route ; le test API confirme l'acceptation d'une route normale vers une entrée applicative et le start/stop. Le patchbay ciblé passe (19/19) ; un polyfill jsdom minimal fournit `DOMMatrixReadOnly`.

Choix confirmé pour la reprise : le générateur reste un sinus fixe de 1 kHz à −30 dBFS et devient une source ordinaire du graphe, routable vers toute entrée compatible. Il ne doit plus dépendre d'une publication SCMixer ni contourner les routes normales.

### 3. Routes internes SCmix par ConAPI

**Partiellement intégré ; publication réelle SCmix non vérifiée.** `client.routing.publish` valide un instantané complet, impose un client ASIO Timox attaché et son nom de processus, rejette une révision non croissante sur la même connexion, expose l'état HTTP/WebSocket et retire le rapport à la déconnexion. Le rendu GUI construit le sous-graphe interne en lecture seule. Ses identifiants synthétiques sont des poignées d'affichage ; les routes audio Timox utilisent les ports ASIO réels du processus. Le test API ouvre maintenant un vrai mapping partagé pour un processus temporaire attaché, publie une topologie avec canaux cohérents, et couvre acceptation, événement, conservation d'état, doublons, révision obsolète et retrait à la déconnexion. Ce fixture vérifie le contrat Timox, pas une publication émise par SCmix.

Le sérialiseur du dépôt SCMixer voisin (`engine/src/runtime/timoxvasio-client.js`) a été relu au HEAD `335979bafbb7d96c2efe4d01d38d2056b786b8a3`; le fichier est propre à cette révision (SHA-256 `df145a5f3a12c6ded85359ffc8694120f23de5c4cae457d4b2e982422530bc7b7`). Il publie `scsynth.exe`, les sources avec leurs canaux d'entrée, les bus `master` et `cue`, puis une route de chaque source vers ces deux bus. Le dépôt SCMixer lui-même contient d'autres modifications locales non liées à ce fichier. `timoxvasio-client.test.js` ne teste pas `publishRouting` ni le payload ConAPI; le test C++ Timox reproduit cette forme et ses numéros de canaux, et le test GUI vérifie le rendu des deux liens internes et le retrait des ports à la déconnexion. Aucune session SCmix réelle n'a encore été observée avec Timox.

Le test GUI utilise désormais un rapport conforme au format ConAPI décrit dans `docs/API.md` : il vérifie le calcul des liens internes, les poignées affichées et leur retrait à la déconnexion. C'est un fixture Timox, pas une capture émise par SCmix. L'affichage de câbles React Flow n'est pas validé par le DOM jsdom de ce test ; la publication live reste à vérifier.

Les tests et l'inspection locale ne prouvent pas qu'un payload ConAPI réel de SCmix respecte ce contrat ni que tous ses nœuds et routes sont correctement représentés et pris en compte. Il faut vérifier la publication réelle de bout en bout avant de déclarer cette intégration fonctionnelle.

### 4. Contrôle SSL 12

**Surface partielle ; qualification matérielle non faite.** Le module est greffable, peut être exclu à la compilation (`TIMOX_ENABLE_SSL12=OFF`) ou rester inactif une fois inclus. Le moteur et le stub passent leur build/test sans SSL ; les tests vérifient que l'API reste disponible en mode stub et qu'un module intégré mais inactif n'ouvre pas le transport. Le journal Debug capture les octets D2XX TX/RX et son test passe. L'API/UI exposent maintenant fader, pan, mute et solo pour les huit tranches principales, plus les trois sends auxiliaires par tranche. Les demandes compilent et écrivent la matrice principale entière (16 cellules) ou les deux cellules d'un send sur le worker de contrôle. La commande historique de niveau d'entrée est un adaptateur vers l'état de la tranche afin de ne pas écraser les autres gains. Les sends restent indépendants du mute/solo, conformément au comportement repris de Douze.

Le mélangeur logique décrit par Douze reste partiel. La provenance est indiquée dans `include/ssl12_protocol.h`; les états de tranches/sends sont sauvegardés atomiquement dans `%LOCALAPPDATA%\TimoxVasio\ssl12-mixer.json`, puis la matrice et les sends sont réémis à la connexion ou reconnexion. Le loopback accepte maintenant les neuf sources et utilise l'énumération Douze (None, Playback 1–8, Monitor, Line 3–4, Headphones A/B) ; la dernière valeur envoyée est exposée sans la présenter comme un retour matériel. Le contrôle DIR Douze est maintenant raccordé a l API et a l interface : Playback 1–2 vers Monitor, 3–4 vers Line 3–4, 5–6 vers Headphones A et 7–8 vers Headphones B, activation a 0 dB et désactivation a mute; il réutilise l état fader/send persistant. Les retours de lecture de matrice, la cohérence entre bus maîtres et matrice, ainsi que les autres fonctions de monitoring de Douze non exposées par Timox restent a intégrer. La qualification sur la carte reste également à faire.

Vérification directe des sources Douze le 2026-11-10 au commit `37149828f12f53a39e67c1290c052300db70b5a2` : [`PROTOCOL.md`](https://github.com/xenicle/douze/blob/37149828f12f53a39e67c1290c052300db70b5a2/PROTOCOL.md) décrit SENDS POST comme une recompilation des cellules de send par l'hôte, mais [`sslctl.py`](https://github.com/xenicle/douze/blob/37149828f12f53a39e67c1290c052300db70b5a2/tools/sslctl.py), [`douze.py`](https://github.com/xenicle/douze/blob/37149828f12f53a39e67c1290c052300db70b5a2/tools/douze.py) et [`douze.html`](https://github.com/xenicle/douze/blob/37149828f12f53a39e67c1290c052300db70b5a2/tools/douze.html) n'exposent aucun état ou contrôle SENDS POST ; les écritures de send observées dans `sslctl.py` et `douze.py` appellent `send_cells()` avec le niveau de send seul. Je n'ai donc pas de code Douze à reprendre pour cette fonction ; sa seule description disponible ici est l'effet de recompilation côté hôte. Le même examen trouve dans `sslctl.py` les sends par canal et les routages DIR documentés ci-dessus, mais pas de routage générique entre retours de bus. Les slots 26/27 sont identifiés comme Headphones A pour AFL ; les autres retours 24–28 ne sont pas tous cartographiés dans la documentation.

Les tests existants couvrent quelques chemins ciblés ; ils ne démontrent pas le fonctionnement de la surface complète. Aucune qualification de commandes Timox sur la SSL 12 n'est enregistrée comme terminée.

## Avancement et preuves ciblées

- `AudioRoutingRuntimeTests.exe` (Debug, `build_codex_110`) passe après ajout de la source sine ; le test cible une route physique et vérifie start, stop et mute.
- `ApplicationProfilesApiTests.exe` (Debug, recompilé le 2026-11-10) passe ; en plus de l'état du signal, des routes enregistrées et du rejet d'un PID non attaché, il vérifie la publication ConAPI valide par un client temporaire attaché, la conservation des canaux 9 et 1–2, le rejet des doublons/révisions périmées et le nettoyage à la déconnexion. Ce n'est pas un test live de SCmix.
- `npm run react-test -- --watchAll=false --runInBand src/RoutingPatchbay.test.js` passe : 18 tests.
- `npm run contract-test` passe : 7 tests.
- `Ssl12ProtocolTests.exe` et `Ssl12ControlTests.exe` passent ; les tests couvrent pan/mute/solo, la matrice 16 cellules, la compatibilité du niveau analogique avec l'état logique, les trois bus auxiliaires, un send Playback et la sauvegarde/réémission après redémarrage simulé.
- `Ssl12Workspace.test.js` passe : 3 tests, dont les commandes fader/sends de tranche, l'affichage des trois sends auxiliaires sans send Monitor et l'activation explicite du module optionnel.
- `Ssl12ControlTests.exe` passe avec les cas du module inactif (aucun appel au transport), activation/désactivation, arrêt du worker en attente, et capture des octets D2XX TX/RX par le journal Debug. `ApplicationProfilesApiTests.exe` passe et confirme que l'API reste disponible avec SSL désactivée, après la correction de réveil du worker dans `Stop()`.
- Le build Debug de `TimoxVirtualAsioEngine` et de `ApplicationProfilesApiTests` passe.
- Le 2026-11-10, après les changements récents, `WasapiRoutingRuntimeTests.exe`, `AudioControllerWasapiTests.exe`, `WasapiBridgeApiTests.exe` et `AudioConfigurationStoreTests.exe` passent.
- Le 2026-11-10, les tests Debug `WasapiRoutingRuntimeTests.exe`, `AudioControllerWasapiTests.exe`, `WasapiBridgeApiTests.exe`, `AudioConfigurationStoreTests.exe`, `AudioRoutingRuntimeTests.exe`, `Ssl12ProtocolTests.exe` et `Ssl12ControlTests.exe` ont été recompilés puis exécutés avec succès. `TimoxVirtualAsioEngine.exe` Debug a également été recompilé avec le module SSL inclus. Ces preuves couvrent les composants ciblés, pas la qualification de la version complète.
- Le 2026-11-10, `TimoxVirtualAsioEngine` et `Ssl12ControlStubTests.exe` compilent dans `build_ssl12_omitted` avec `TIMOX_ENABLE_SSL12=OFF` ; le test du stub passe.
- Le 2026-11-10, ce build sans SSL a révélé que le stub ne définissait pas la nouvelle méthode `SetHeadphoneBusMode`. Le stub et son test ont été complétés ; le moteur sans SSL et `Ssl12ControlStubTests.exe` recompilent, et le test du stub passe. Le module reste omissible sans rendre l’API de contrôle SSL indéfinie au linkage.
- Le 2026-11-10, le moteur standard `TimoxVirtualAsioEngine` compile aussi avec l'extension SSL incluse par défaut.
- Le 2026-11-10, le moteur Release canonique `build_codex_110/Release/TimoxVirtualAsioEngine.exe` a été recompilé depuis le commit propre `1d0867989321d56e755e9b24c8d1e6331bd18462` : taille 1 647 616 octets, SHA-256 `16d493da0adf191ce37652241f4bb04bf0ad16655965506f9a1ac887075f40ea`, reçu `dirty: false`.
- Le 2026-11-10, le pilote Release canonique `build_driver_110/Release/TimoxVasio.dll` a été recompilé depuis le dépôt racine : taille 162 816 octets, SHA-256 `9381b110f8940ddf24fe9e72e39a6dce6c6bca68ae73d822b3612bbe3ff278f1`. `ApplicationProfileStoreTests.exe` a été recompilé en Release et passe.
- Le 2026-11-10, un staging isolé sous `build_codex_110/ssl12-test-preview-gui` a servi à épingler le moteur et le pilote fraîchement reconstruits au manifeste de test sans modifier `gui/artifacts.lock.json`. Préflight, build React, paquet NSIS et postflight passent. Le moteur inclus correspond au build canonique (`16d493da…075f40ea`) ; le pilote extrait du setup correspond à `build_driver_110/Release/TimoxVasio.dll` (`9381b110…e3ff278f1`). Installateur : `build_codex_110/ssl12-test-preview-gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, 80 027 965 octets, SHA-256 `c1d184163c55c9724853141fb1454da9b40908495103769305d9e63fbcef4a34`. Le paquet est explicitement `testOnly`; il n'a pas été lancé ni installé.
- Le 2026-11-10, le dossier portable vérifié a été archivé en `build_codex_110/ssl12-test-preview-gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview-portable.zip` (116 612 352 octets, SHA-256 `6e6eb81d434a2c3e8d7182840773e6c28fd4d7bc2e7470310f7b47af4ce8f512`). Le moteur extrait correspond au build canonique ; le DLL du pilote est absent, donc ce ZIP conserve la configuration actuelle du pilote.
- Le 2026-11-10, alignement des valeurs par défaut sur Douze : Playback 3–4, 5–6 et 7–8 démarrent à off et restent fermés après le premier changement de tranche. Le test `Ssl12ControlTests.exe` passe en Debug et Release.
- Le 2026-11-10, `Ssl12ProtocolTests.exe` et `Ssl12ControlTests.exe` recompilés dans `build_codex_110` passent.
- Le 2026-11-10, `RoutingPatchbay.test.js` passe : 19 tests, dont le fixture ConAPI des routes internes SCMixer.
- Le 2026-11-10, le fixture C++ ConAPI a été aligné sur le sérialiseur SCMixer actuel (deux bus Master/Cue, canaux 9–10 et sorties 1–4) ; `ApplicationProfilesApiTests.exe` repasse et couvre aussi canaux hors plage et nom de processus non correspondant. `RoutingPatchbay.test.js` passe (19/19) avec le graphe source→Master/Cue→sorties, actualisation de révision et retrait à la déconnexion.
- Le 2026-11-10, la suite React complète passe : 24 suites et 170 tests. Les attentes obsolètes de navigation, de commandes PWAR et de libellés WASAPI ont été réalignées sur l'interface actuelle.
- Le 2026-11-10, le test de contrat GUI/API passe : 7/7. Il confirme notamment la conservation des routes applicatives déconnectées dans l'éditeur.
- Le 2026-11-10, correction dans `gui/src/App.js` : une route ASIO persistante dont le port n'existe plus dans l'inventaire live reste représentée dans le graphe, même sans profil actif. Le test `routing graph retains saved application ports outside the live channel inventory` le vérifie.
- Le 2026-11-10, le contrôle C++ SSL 12, l'interface React SSL 12 (3/3), le contrat API (7/7), le test Electron (33/33) et le build React de production passent après extension du loopback à toutes les sources Douze.
- Le 2026-11-10, `release-preflight` passe pour les artefacts actuellement épinglés. Il vérifie l'ancien engine `06f0e2c` ; il ne prouve donc pas que l'exécutable contient les changements audio en cours et ne constitue pas une version de test livrable.
- Ces preuves ne couvrent pas une vraie publication SCmix, le mixeur logique SSL 12 complet ni une qualification matérielle SSL. Le paquet de test Windows est disponible, mais ces écarts empêchent encore de conclure à une version stable.

## Reprise

1. Vérifier les ponts par nom et le sinus sur une exécution système de bout en bout.
2. Tester une publication valide selon le contrat, vérifier le sous-graphe interne dans l'interface puis confirmer avec un client SCmix réel ; garder les connexions Timox sur les ports ASIO réels.
3. Compléter l'état logique, les contrôles et les routes du mixeur SSL 12 en réutilisant le code Douze, puis qualifier les commandes avec la carte.
4. Exécuter le paquet de test avec coordination utilisateur, sans remplacer le driver stable ; vérifier ponts, sinus, publication SCmix réelle et SSL12 physique.
5. Compléter et qualifier le mixeur SSL12 en reprenant Douze, puis tenir ce rapport à jour ; compilation seule ne vaut pas validation.

## Garde-fous

- Ne pas écraser le changement local de `gui/artifacts.lock.json`.
- Ne pas choisir un binaire par son nom seul : vérifier chemin, date et SHA-256 avant assemblage.
- Ne pas installer, remplacer ou réenregistrer le driver ASIO stable.
- Pour les commandes et comportements du mixeur, reprendre l'implémentation Douze lorsqu'elle existe et adapter son transport à Timox ; ne pas remplacer cette base par des restrictions inventées à partir du seul historique de captures.
- Ne pas traiter les anciens plans marqués comme terminés comme preuve d'acceptation fonctionnelle ; confronter leurs cases à l'implémentation, aux tests ciblés et au comportement réel.

## Suivi du 2026-11-10 — modes casque Douze

Les modes Mono, Cut et Follow Mix 1–2 des sorties Headphones A/B sont raccordés à l'encodeur de mode `0x6b/0x07`, au worker SSL12, à l'API et à l'interface. Comme ces commandes sont sans ACK, l'état indique uniquement la dernière valeur envoyée. `Ssl12ControlTests.exe`, `ApplicationProfilesApiTests.exe`, le test React SSL12 (3/3), le contrat GUI/API (7/7) et la suite React (24 suites, 170 tests) passent. Cette preuve reste hors carte réelle.

## Actualisation du 2026-11-10 — rebuild après correction des défauts SSL12

- Commit candidat : `d06b721e374651c1b83c8208720bb7c19916273b`. Le test de régression des valeurs par défaut a échoué avant correction puis passe en Debug et Release.
- Le moteur Release canonique `build_codex_110/Release/TimoxVirtualAsioEngine.exe` a le SHA-256 `273d24205cb811265a4a2e40e314c053115b0e28666aa27fc538f7255761b3c4`; son reçu indique `dirty: false` et la révision `d06b721e374651c1b83c8208720bb7c19916273b`.
- Le pilote Release canonique `build_driver_110/Release/TimoxVasio.dll` a le SHA-256 `9381b110f8940ddf24fe9e72e39a6dce6c6bca68ae73d822b3612bbe3ff278f1`.
- Les nouveaux paquets du staging basé sur le vrai clone Git `build_codex_110/ssl12-test-preview-revision-d06b721/gui` remplacent ceux du staging précédent. Préflight et postflight réussis; moteur du ZIP et pilote extrait du Setup comparés aux binaires canoniques.
- Setup : `dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, 80 027 637 octets, SHA-256 `90f1143d3e5e36f209a380cbd0f3efa3b4e7cdac1b986c61bf35be36b707be1`.
- ZIP portable sans pilote : `dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview-portable.zip`, 116 612 257 octets, SHA-256 `49703a3ef160acbb4e883bef763f678368be5e0284fe831529f7f1909686e102`; `7z t` réussit et le moteur extrait correspond au build.
- `gui/artifacts.lock.json` du dépôt principal reste inchangé. Ces paquets sont `testOnly`; aucun n’a été lancé ni installé.
## Actualisation du 2026-11-10 — candidate test 26c401a

- Le correctif Follow Mix reprend la valeur Douze par défaut (HP-A off), mémorise les préférences HP-A/HP-B et les renvoie après reconnexion. Le test de persistance/rejeu `Ssl12ControlTests.exe` passe en Debug et Release.
- Commit moteur : `26c401ad46332722b353c85febbc0940c1f7dc93`. Le reçu `engine-build.json` confirme `dirty: false`, API 1.1, MIDI Services désactivé et SHA-256 moteur `f421d32227f8b68835e73ddc2c273e22504cce0e6bc4e603a9655c4b366affd3`.
- Le nouveau staging isolé `build_codex_110/ssl12-test-preview-revision-26c401a-copy/gui` conserve le verrou de test dédié. Le verrou `gui/artifacts.lock.json` du dépôt principal n’a pas été modifié. Préflight, build React, postflight et test ZIP 7-Zip réussis.
- Installateur test : `build_codex_110/ssl12-test-preview-revision-26c401a-copy/gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, 80 028 095 octets, SHA-256 `3db53ffa0d4c89d8dbc299f139cbacc7883f50753c8551349e07ff4bdbf78d87`.
- Portable : `build_codex_110/ssl12-test-preview-revision-26c401a-copy/gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview-portable.zip`, 116 612 881 octets, SHA-256 `b279adfa0f9967a98d1409c26db683fc60d88bd33808cf295f54026b09c6e221`. Aucun pilote n’est inclus dans ce ZIP.
- Le moteur extrait du Setup et du ZIP correspond au moteur canonique (`f421d322…6affd3`). Le pilote extrait du Setup correspond au pilote canonique (`9381b110…278f1`).
- Ces paquets restent `testOnly`; ils n’ont pas été lancés ni installés. La publication SCmix réelle et la qualification sur SSL12 physique restent ouvertes. La journalisation TX/RX hexadécimale est raccordée à `EngineDiagnostics` au niveau Debug, mais son observation sur carte reste à faire.


## Vérifications WASAPI supplémentaires — 2026-11-10

- `AudioControllerWasapiTests.exe` reconstruit en Release passe. Son test crée deux processus portant le même nom d’image, confirme qu’ils rejoignent une même entrée de pont, en arrête un puis le redémarre; l’identifiant logique persiste et la liste des PID suit les instances actives. Le backend WASAPI reste simulé.
- Nouveau test `TestGroupedProcessLoopbackMix` dans `audio_routing_runtime_tests.cpp` : deux flux capturés pour le même pont sont additionnés avant routage vers les sorties physiques. `AudioRoutingRuntimeTests.exe` reconstruit en Release passe.
- `ApplicationProfilesApiTests.exe` reconstruit en Release passe, y compris le fixture de publication ConAPI SCMixer et la vérification du sous-graphe Master/Cue. Ce test utilise un client attaché simulé; il ne remplace pas une publication depuis SCmix réel.

## Candidate test SSL12 27a20ff — 2026-11-10

- Le commit `27a20ff564063605c82029d9e2453777a23da16d` étend les préférences SSL12 existantes aux quatre masters, aux assignations USER et au réglage ALT speaker. À la reconnexion, Timox renvoie les valeurs enregistrées avec les encodages déjà utilisés par Douze. Les champs sont facultatifs à la lecture pour garder la compatibilité avec les anciens fichiers; l’écriture reste atomique.
- Garde-fou préférences : un fichier existant illisible reste intact; le module SSL12 peut se connecter, expose l’erreur et refuse les commandes qui réécriraient ces préférences. Le test couvre aussi le rejeu master, USER, ALT (3 trames), Follow Mix, tranches et sends.
- `Ssl12ControlTests.exe` Release passe, y compris le cas de fichier malformé. `ApplicationProfilesApiTests.exe` Release passe avec le moteur SSL12 intégré.
- Reçu moteur Release : `dirty: false`, révision `27a20ff564063605c82029d9e2453777a23da16d`, MIDI Services désactivé pour cette candidate de test, SHA-256 `eed46d89251e1ebdae0d6812d13440964286df08971f0275ac4a9d351757eab3`.
- Le staging isolé `build_codex_110/ssl12-test-preview-revision-27a20ff/gui` conserve le verrou spécifique à la candidate et laisse `gui/artifacts.lock.json` du dépôt principal inchangé. Préflight, build React, postflight et `7z t` du ZIP réussis.
- Setup : `build_codex_110/ssl12-test-preview-revision-27a20ff/gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, 80 030 298 octets, SHA-256 `42e7919802a60e05c686cd43253cd7380d433844098f7c94df26cf40e271b9a7`.
- Portable : `build_codex_110/ssl12-test-preview-revision-27a20ff/gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview-portable.zip`, 116 616 151 octets, SHA-256 `48458482fd6dc3fad59c3aa806f0ec278794e0172878d1406fe151488930042a`; aucun DLL pilote n’est inclus.
- Les moteurs extraits du Setup et du portable sont identiques au moteur canonique (`eed46d89…57eab3`). Le pilote du Setup correspond au pilote Release canonique (`9381b110…278f1`). Le Setup n’a pas été exécuté; il installerait/enregistrerait son pilote.
- Candidate `testOnly`; aucune exécution de l’interface, de SCmix réel ou de qualification SSL12 physique. La stabilité globale reste non validée tant que ces essais ne sont pas concluants.

## Mise à jour 2026-11-10 — DIR Douze

- La commande DIR des retours Playback est implémentée via les setters fader/send existants; son état est conservé dans les préférences de matrice existantes. L API et l interface exposent Playback 1–2 → Monitor, 3–4 → Line 3–4, 5–6 → Headphones A, 7–8 → Headphones B. Ce contrôle ne crée pas de routage arbitraire entre bus.
- `Ssl12ControlTests.exe` Release passe avec vérification des cellules envoyées et des tranches hors plage; `Ssl12Workspace.test.js` passe (3/3); `ApplicationProfilesApiTests.exe` Release passe avec une requête DIR valide lorsque le module optionnel est désactivé; `npm run contract-test` passe (7/7).
- Les schémas JSON et OpenAPI se parsèment correctement. Aucune qualification SSL12 physique ou publication SCmix live n’a été faite; la candidate précédente ne contient pas cette modification.

## Candidate DIR SSL12 ee0b4b5 — 2026-11-10

- Commit source : `ee0b4b5a621d4beb0ab8fa35ecc14b60cb2deb3d`. Le moteur Release est construit proprement (`dirty: false`), SHA-256 `99987316f2537b1394d55b53b93cc1de14b5eb1f6daebdcde0a16f043e52e4ff`.
- Le staging isolé `build_codex_110/ssl12-dir-preview-ee0b4b5/gui` passe le préflight et le postflight de packaging. `npm run dist` a compilé React et assemblé l’installateur; `7z t` passe sur le ZIP portable.
- Installateur : `dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, SHA-256 `6c9c1f74775e9d2feea61bbcaa8a8913875c5e2b6f83a4ef685c4cb940c6e1c7`. Le pilote extrait correspond au pilote Release canonique (`9381b110…278f1`).
- Portable sans pilote : `dist/TimoxVasio-1.3.0-alpha.2-ssl12-dir-test-preview-portable.zip`, SHA-256 `e567500181c01a3b89aa147fd76ec058321c09f6e1a4c44430f6c8fe0150cb0d`. Le moteur embarqué a le même hash que le moteur canonique; aucune DLL de pilote n’est présente.
- Les tests SSL12 contrôleur et interface (3/3), le test API Release isolé et le contrat API (7/7) passent. L’exécution parallèle du test API avec un autre exécutable C++ a produit trois échecs ConAPI; relancé seul, le test API passe.
- Candidate `testOnly`; aucune interface, session SCmix réelle ou carte SSL12 n’a été lancée. La stabilité globale reste à qualifier.

## Nettoyage et installateur unique de test — 2026-11-10

- À la demande de l’utilisateur, les quatre anciens stages SSL12 ont été supprimés. Le stage `build_codex_110/ssl12-dir-preview-ee0b4b5` est conservé comme provenance du paquet de test. Le ZIP portable et son `.blockmap` ont été supprimés : il ne reste qu’un Setup comme livrable dans son dossier `dist`.
- Le Setup conservé est `TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe`, SHA-256 `6c9c1f74775e9d2feea61bbcaa8a8913875c5e2b6f83a4ef685c4cb940c6e1c7`. C’est un installateur NSIS par machine avec désinstallation ; son script désinstalle aussi le pilote ASIO enregistré par cette installation. L’utilisateur a confirmé qu’il n’est pas nécessaire de préserver la version actuellement installée sur ce poste.
- Installateur stable de retour arrière présent localement : `tests/results/release-1.2.7/gui/dist/Timox VASIO Control Setup 1.2.7.exe`, SHA-256 `05d258b4e4736a0c18941ef9756fd23b8ba82be1b88717531c79e849f0896c59`.
- `node --test scripts/installer.test.cjs` passe dans le stage conservé (1/1) : vérification statique du paquet driver et de la garde d’enregistrement du désinstallateur. Ce n’est pas une exécution réelle de l’installation/désinstallation Windows.
- Aucun de ces installateurs n’a été exécuté. L’installation, la désinstallation et le retour à la stable restent à vérifier sur le poste; aucune release stable n’est déclarée.

## État d’installation sur le poste — 2026-11-10

- L’inventaire Windows montrait simultanément TimoxVasio 1.3.0-alpha.2 et Timox VASIO Control 1.2.7. À la demande de l’utilisateur de ne pas faire coexister les versions, le désinstalleur 1.2.7 a été exécuté ; l’entrée de désinstallation stable a disparu et l’installeur 1.2.7 de retour arrière reste dans `tests/results/release-1.2.7/gui/dist`.
- La désinstallation stable a retiré la registration ASIO partagée. Le Setup test existant a ensuite été relancé en silencieux (code de sortie 0). L’inventaire final ne montre plus que TimoxVasio 1.3.0-alpha.2 ; le CLSID ASIO est enregistré et `C:\Program Files\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll` correspond au DLL Release (`9381b110…278f1`). Aucun moteur ni Control GUI n’était en cours d’exécution lors de la vérification.
- L’installation du candidat est vérifiée sur ce poste. Sa désinstallation réelle, le lancement du moteur, la publication depuis SCmix et le contrôle de la carte SSL 12 n’ont pas encore été qualifiés.

## Vérification locale de la candidate — 2026-11-10

- Exécutés depuis l’état courant : suite React Release (24 suites, 170 tests), contrat API (7/7), tests natifs Release `Ssl12ProtocolTests`, `Ssl12ControlTests`, `WasapiRoutingRuntimeTests`, `AudioControllerWasapiTests`, `AudioRoutingRuntimeTests` et `ApplicationProfilesApiTests` ; tous réussissent. `WasapiBridgeApiTests` réussit en Debug ; son exécutable Release n’est pas présent. `ctest -N` n’énumère aucun test dans `build_codex_110`.
- `node --test scripts/installer.test.cjs` dans le stage du Setup réussit (1/1) ; il vérifie statiquement la garde de désinstallation/enregistrement, pas l’exécution de l’installeur Windows.
- Empreintes relues : moteur Release `99987316f2537b1394d55b53b93cc1de14b5eb1f6daebdcde0a16f043e52e4ff`, pilote Release `9381b110f8940ddf24fe9e72e39a6dce6c6bca68ae73d822b3612bbe3ff278f1`, Setup test `6c9c1f74775e9d2feea61bbcaa8a8913875c5e2b6f83a4ef685c4cb940c6e1c7`, Setup stable 1.2.7 `05d258b4e4736a0c18941ef9756fd23b8ba82be1b88717531c79e849f0896c59`.
- Vérification de provenance de l’installation candidate : `C:\Program Files\TimoxVasio\resources\backend\TimoxVirtualAsioEngine.exe` (1 657 856 octets) a le même SHA-256 que le moteur Release canonique (`99987316…e52e4ff`) ; `C:\Program Files\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll` (162 816 octets) a le même SHA-256 que le pilote Release canonique (`9381b110…e3ff278f1`).
- Aucun changement de code produit par ces tests. Depuis, le Setup test a été installé sur le poste ; les publications SCMixer réelles, la SSL 12 physique, la désinstallation réelle de la candidate et le retour à la stable restent à vérifier avant de déclarer une version stable.

## Reprise SSL12 depuis Douze — I/O Mode

- `sslctl.py` de Douze n’assujettit pas les commandes de matrice (`cmd_channel`, `cmd_master`, `cmd_sync`, `send_cells`) à l’état I/O Mode. Timox conserve son transport Windows D2XX et la provenance du compilateur de matrice dans `include/ssl12_protocol.h`; les quatre refus locaux fondés uniquement sur `snapshot_.ioMode` ont été supprimés. Les commandes restent affichées comme dernières valeurs envoyées, pas comme lecture matérielle.
- Le texte de `docs/API.md` et `docs/API.en.md` qui présentait ce refus comme une règle a été corrigé. Le SSL 12 I/O Mode conserve son état visible, décrit comme routage direct fixe; il ne conditionne plus les contrôles de matrice Timox.
- `Ssl12ControlTests.exe` Release passe après ajout du cas I/O Mode actif couvrant fader, sends, master et loopback. `Ssl12Workspace.test.js` passe (3/3) et vérifie qu’un changement de fader déclenche bien le PUT quand I/O Mode est actif.
- Test de signal sur l’installation candidate : deux routes temporaires du sinus 1 kHz / −30 dBFS vers Monitor L/R ont été acceptées; le signal était actif et le moteur a continué ses callbacks. Les niveaux mesurés par Timox et le module SSL sont restés à −120 dBFS. Les routes d’origine ont été restaurées. Le passage réel du son n’est donc pas qualifié et requiert un diagnostic séparé.
- Le moteur Release canonique a été reconstruit depuis `cdf2d607c7edbef859096021c55474e31015ce44`; SHA-256 `dfbdb8aaf3851258d71d47ef2d90ce95ca37feacb625ad61ce91a6e82be3d1fd`.
- Le seul livrable assemblé est le Setup NSIS `build_codex_110/ssl12-dir-preview-ee0b4b5/gui/dist/TimoxVasio-1.3.0-alpha.2-ssl12-test-preview.exe` (80 032 230 octets), SHA-256 `0fa59485a8da20c33b5be80caa4957727a2f0a2e1df585310c3e09b58051602c`. Préflight, postflight, build React et test statique du Setup passent. Aucun ZIP portable n’a été produit.
- L’exécutable moteur du dossier décompressé du Setup correspond au moteur Release canonique (`dfbdb8aa…be3d1fd`); le pilote extrait du Setup correspond au pilote Release canonique (`9381b110…278f1`).
- Le Setup n’a pas été exécuté : Mixxx est en cours d’exécution et charge `C:\Program Files\Steinberg\VirtualASIO\1.2.7\TimoxVasio.dll`. Le script du Setup terminerait de force tout processus qui charge ce pilote. Le candidat installé n’a donc pas été remplacé afin de ne pas couper Mixxx.

## Suivi live SSL12 — topologie et libellés des contrôles (2026-11-10)

- Le Setup de test a depuis été installé après fermeture de Mixxx. La vérification actuelle du routage est faite sur cette installation.
- En I/O Mode, les sorties du `SSL ASIO Driver 1` sont nommées : 1–2 `Mon L/R`, 3–4 `Line 3/4`, 5–6 `Headphone A L/R`, 7–8 `Headphone B L/R`.
- Un relevé API récent a montré 8 routes actives : Mixxx 1, 3, 5, 7 vers `Mon L`, et Mixxx 2, 4, 6, 8 vers `Mon R`. Les 32 routes configurées ne sont pas équivalentes aux routes actives ; un relevé intermédiaire a même rendu 0 routes actives, donc l’interface doit distinguer état configuré et état actif sans les confondre.
- L’utilisateur a confirmé à l’écoute que les faders Playback influencent le volume selon les routes : avec seulement Mixxx 1–2 vers Monitor 1–2, seul Playback 1–2 agit sur Monitor. Le graphe qui somme plusieurs paires vers la même cible fait agir plusieurs faders sur cette sortie.
- **Exigence UI à traiter :** présenter les contrôles SSL12 en fonction des routes réellement actives. Pour chaque paire Playback, indiquer ses destinations actives (ou aucune), les sorties physiques concernées et le bus affecté ; distinguer clairement le gain de la paire Playback, le master de bus et le niveau physique Monitor. Afficher séparément les routes configurées et actives.
- **Critère de validation :** avec seulement Mixxx 1–2 routé vers Monitor L/R, Playback 1–2 est indiqué comme contrôle de cette sortie ; Playback 3–4, 5–6 et 7–8 sont indiqués comme non connectés à Monitor et leur action ne doit pas être présentée comme un réglage global. Si plusieurs paires sont actives vers Monitor, l’interface doit nommer ces contributions.
- **Observation meters à investiguer :** à une lecture API ultérieure, seules deux routes étaient actives (Mixxx 1 → SSL ASIO 1 / Mon L ; Mixxx 2 → SSL ASIO 2 / Mon R). Aucun flux Timox n’était routé vers les sorties SSL ASIO 3–4. Pourtant le meter matériel `line34Dbfs` indiquait environ L −120 / R −43,6 dBFS ; les meters Headphones A/B indiquaient aussi un niveau plus faible, et Monitor L/R environ −10 dBFS. Les masters Line 3–4 et sends étaient affichés par Timox à −∞ (dernière valeur envoyée, non lue en retour). L’utilisateur a observé que couper Monitor Right faisait disparaître le niveau Line 3–4 Right.
- **Interprétation limitée :** la documentation de protocole Douze distingue les index bruts 14/15 (meter bus Line 3–4) des index 20/21 (meter Monitor, post-master). Cela exclut une simple réutilisation volontaire du même index dans le mappage Timox, mais ne permet pas de déterminer si le signal corrélé est un miroir interne de meter ou atteint réellement la sortie analogique Line 4. Garder ce cas comme test d’acceptation pour le diagnostic des meters et l’affichage route-aware.
