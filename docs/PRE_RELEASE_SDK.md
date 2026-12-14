# SDK client 1.1.0 et tests autonomes

Le [SDK 1.1.0 publié avec TimoxVasio 1.3.12](https://github.com/timox/TimoxVasio/releases/tag/v1.3.12) inclut les sources du banc de test. L’exécutable fourni dans le ZIP est [TimoxConsole](../examples/sdk-console/README.md). Le Setup propose séparément la console et les fichiers de développement. Windows MIDI Services est désactivé dans le moteur livré. Les essais MIDI ci-dessous nécessitent une compilation compatible.

## Banc de test

Le dépôt fournit deux clients console Windows x64 utilisant le SDK public, un émetteur de référence et un vérificateur qui renvoie les données reçues. Ils
permettent d'automatiser la vérification du routage audio et MIDI, sans VST ni DAW.
Une campagne produit un rapport JSON et un code de sortie utilisables en CI.

Le contrôle utilise l'API 2.0, l'audio le transport partagé v10, et le MIDI le
backend Windows MIDI Services exporté par le SDK. L'inventaire virtuel expose le
PID propriétaire des ports ; les schémas de publication sont alignés sur les
contraintes du serveur. Aucun nouveau protocole média n'est introduit.

## Distribution du SDK 1.1.0

Le workflow Client SDK Windows et le script `scripts/build-unified-preview.ps1 -Package` génèrent `TimoxVasio-SDK-1.1.0-win-x64.zip` séparément du Setup. Le workflow de livraison ajoute cette archive aux fichiers couverts par SHA256SUMS.txt. Le ZIP fournit TimoxConsole, ses sources, le SDK audio et de contrôle, les sources MIDI facultatives, les exemples et les contrats. Il ne contient pas les binaires du banc de test.

Pour produire uniquement le SDK depuis une révision propre, exécuter `./scripts/build-client-sdk.ps1 -Destination "$PWD/build/sdk-release"`. Ce script recompile les deux exemples à partir de l’archive extraite.

## Composants du dépôt

- `sdk/client/` : target audio `TimoxVasio::Client` et target facultatif
  `TimoxVasio::MidiClient`, avec staging du runtime MIDI pour les exécutables.
- `examples/sdk-proof/` : clients `proof_sender` / `proof_receiver`, tests ciblés,
  orchestrateur et [guide de construction](../examples/sdk-proof/README.md).
- `SdkProofEngineHarness` : banc isolé utilisant les vrais API, contrôleur, graphe
  et horloge logicielle. Il ne demande pas l'installation du pilote ASIO : un
  catalogue explicite est injecté dans le fixture, sans simuler l'horloge.
- Workflow [Client SDK Windows](../.github/workflows/client-sdk.yml) : construction
  externe du SDK, campagne logicielle et conservation des rapports.
- [Rapport d'audit](SDK_ROUTING_AUDIT.md) : résultats locaux de référence,
  corrections et limites de la preuve.

Le SDK reste consommé depuis un checkout Git épinglé à un commit. Ne pas publier
une archive contenant uniquement `sdk/client/` : son CMake utilise les sources,
headers et helpers canoniques du dépôt. Une archive SDK doit préserver cette
arborescence et être essayée sans dépendre d'un checkout de développement voisin.

Si des exécutables de diagnostic sont proposés en supplément, indiquer leur
architecture, commit, version API, version du transport et SHA-256. Pour la variante
MIDI, fournir les DLL/PRI correspondant aux métadonnées utilisées, conformément
aux licences du SDK. Leur ajout dans l'installeur standard n'est pas réalisé ici.

## Vérification avant publication

- [ ] Vérifier les révisions du SDK et du moteur utilisées pour la campagne.
- [ ] Fixer le commit candidat ; construire depuis un checkout propre de ce commit.
- [ ] Vérifier la CI Windows sur ce commit, avec ses rapports en artefacts.
- [ ] Exécuter `run.cjs ... --audio-only` : deux formats, intégrité aller-retour,
  commandes invalides refusées et nettoyage des connexions/processus.
- [ ] Exécuter `run.cjs ... --require-midi` sur une machine équipée de Windows MIDI
  Services et du transport Basic MIDI 1.0 Loopback. Une absence de service doit
  échouer dans ce mode ; elle ne vaut pas validation MIDI.
- [ ] Reconstruire et exécuter les suites pertinentes ASIO/WASAPI/MIDI.
- [ ] Vérifier les archives publiées, leurs dépendances et leurs hashes ; associer
  le lien de CI et les rapports au tag de prérelease retenu.
- [ ] Mentionner explicitement les essais matériels non exécutés.

Les commandes exactes sont dans le [guide des clients](../examples/sdk-proof/README.md).
Le banc utilise un port dynamique et le transport 299, sans découverte globale ni
modification de la configuration du moteur installé. La campagne logicielle peut
donc tourner sur une machine Windows sans interface audio physique ni pilote
TimoxVasio enregistré.

## Lecture des résultats

`passed: true` signifie que les contrôles exécutés ont réussi. Vérifier aussi
`midi.status` : `skipped` ne prouve aucun échange MIDI. Les hashes et chemins des
trois exécutables sont consignés dans `report.json`. Les fichiers `sender-*.log`,
`receiver-*.log` et `harness.log` expliquent les échecs.

La preuve audio exige que toutes les trames émises soient reçues, dans l'ordre et
sans corruption, puis retournées. Elle distingue le silence initial/final des
interruptions intérieures. Le délai exclut les buffers accumulés pendant la
préparation et ne comprend pas de périphérique physique. La preuve MIDI compare
98 messages et mesure les ticks d'horloge à 120 BPM.

Les résultats historiques ne valident pas automatiquement la prochaine prérelease :
il faut relancer la campagne après intégration des correctifs en cours. Les essais
matériels ASIO/WASAPI, la découverte globale et la synchronisation audio/MIDI à
l'échantillon près sont hors de la campagne logicielle actuelle.

## Évolutions prévues

Le banc est une base de non-régression à étendre avec le modèle : cas des clients
classiques/conscients de TimoxVasio, renommage des ports, changements de format en
activité, arrêt inattendu et reprise, horloge MIDI du moteur et essais matériels
sur un agent Windows dédié. Chaque nouveau comportement doit ajouter un scénario
et des critères mesurables, sans transformer un test non exécuté en réussite.
