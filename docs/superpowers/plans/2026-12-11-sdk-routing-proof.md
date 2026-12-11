# Plan d'exécution — clients de non-régression SDK

**Goal:** remplacer la preuve VST par deux clients console C++ et une campagne automatisée isolée.

**Architecture:** clients autonomes externes au moteur, SDK canonique audio/MIDI, contrôle WinHTTP ; orchestrateur Node et banc moteur isolé réutilisant API/contrôleur/graphe réels.

**Tech Stack:** Windows x64, C++17 (backend WinRT C++20), CMake 3.25+, Node 22+, API 2.0, mémoire partagée v10.

**Spec:** `docs/superpowers/specs/2026-12-11-sdk-routing-proof-design.md`.

## Tâches

- [x] Retirer le VST et son IPC ; tester les vérificateurs de signal et de séquence MIDI (pertes, doublons, inversion, NaN, messages inattendus et wrap).
- [x] Construire `proof_sender` et `proof_receiver` dans le projet CMake séparé ; utiliser seulement les headers/targets publics du SDK et le contrat API.
- [x] Terminer le target MIDI facultatif du SDK et sa distribution de runtime ; vérifier la construction avec et sans MIDI.
- [x] Rendre le banc sûr avec PID explicites et transport 299 ; ne jamais lancer la découverte globale. Annoncer port, PID et protocole du banc.
- [x] Orchestrer readiness, publication, câbles déclarés, déclenchement, mesure, fermeture et nettoyage ; produire JSON et code de sortie. Tester aussi le refus d'une commande invalide et l'impossibilité d'utiliser un moteur non lancé par le script.
- [x] Exécuter la campagne, les tests de contrat et les tests pertinents ASIO/WASAPI/MIDI reconstruits ; rapporter précisément les limites matérielles et les défauts confirmés.
- [x] Relire l'ensemble, documenter la commande CI et les résultats, supprimer seulement le prototype remplacé.

## Vérification finale

Campagnes audio et audio+MIDI obligatoire réussies, 2 tests C++ dans les deux
configurations, 15 tests Node et 9 suites d'algorithmes réussis. Revue indépendante :
silence intérieur et fermeture non bornée corrigés avec régressions ciblées.
Voir `docs/SDK_ROUTING_AUDIT.md` pour les mesures, preuves et limites.

## Décisions d'exécution

- Les changements restent dans l'arbre partagé actuel pour préserver les modifications déjà en cours ; aucun commit/push automatique.
- Le fixture d'attachement existant est réutilisé : aucun paramètre de découverte ou espace de noms ajouté au moteur produit. La découverte et la télémétrie ASIO sont explicitement hors preuve par défaut.
