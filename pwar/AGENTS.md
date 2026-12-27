# PWAR — consignes

- Confirmer la racine avec `git rev-parse --show-toplevel` et lire `git status` avant tout build ou installation.
- Ce dossier possède le transport PWAR, le relais Linux, le client Windows et le contrat de contrôle v1. Le moteur (`src/pwar_client_supervisor.cpp`) possède la supervision, l'API et les observations.
- Dépendances locales et épinglées. Ne pas reprendre de binaire d'un ancien dossier de build ni déduire sa provenance de son nom.
- Ne pas manipuler matériel audio partagé, ports UDP, routes du moteur, hôtes distants ou graphes PipeWire sans coordination.
- Les tests unitaires n'établissent pas la continuité audio. Échec documenté : 70 871 trames nulles sur 480 000 ; Linux a rejeté 116 992 trames.
- Garder le protocole v1 et les champs latence/dérive à `null` tant qu'un changement testé et autorisé n'établit pas un nouveau contrat.

- Appliquer la règle impérative du `AGENTS.md` racine : une incohérence arrête l’opération et produit une erreur identifiable ; aucune nouvelle tentative, réplique, relecture ou substitution automatique. Ne pas confondre traitement d’un événement du transport avec répétition d’une opération en échec.
