# MidiBridgeAssign

Affectation des ports au bridge MIDI : clic droit sur le bloc de module, puis boîte modale « Assign ports to the MIDI bridge ».

- **Menu du bloc** (`tv-ctx`) : « Assign ports… », « Disable bridge » (ou « Enable bridge »), puis l'aide. L'activation est réelle et enregistrée par l'API MIDI.
- **États du bloc** : `Enabled` (`success`), `Waiting for the reference` (`warning`, pas de référence audio en marche), `Disabled` (neutre, affectations conservées, passages suspendus), `Unavailable` (`danger`, service ou build sans MIDI).
- **Boîte modale** : une ligne par port ordinaire, appareil ou application. Elle montre la pastille de catégorie, le nom système · port, la capacité recopiée (`Source`, `Destination`), le **nom interne** (court, modifiable) et la case « Assigned ». Une affectation utilisée par une connexion interne est verrouillée (« In use by 2 connections »). Pied : rappel qu'il faut d'abord déconnecter, puis « Cancel » et « Apply » (seule action principale).

Remplace le bouton « Affecter des ports… » placé dans le nœud de la maquette « Routeur central », contraire à la règle d'interface.

Correspond au contrat `bridge: { enabled, ports: [{ id, name, portId }] }` : `name` est le nom interne, `portId` le port ordinaire.
