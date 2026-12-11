# ProposalB

**Proposition B — « Colonnes » : un graphe qui se lit et se construit plus vite.** Elle touche à la façon de poser les objets et les câbles, pas à la place disponible.

**Ce qui gêne aujourd'hui → ce que B change**

| Aujourd'hui | Avec B |
|---|---|
| Les blocs sont posés librement. Avec plusieurs applications et sorties, les câbles se croisent et partent dans tous les sens. | Trois couloirs fixes sur la toile : **Sources** (applications, générateur, entrées physiques) → **Processing** (SCMixer) → **Destinations** (sorties physiques, WASAPI). Auto-arrange range chaque bloc dans son couloir : les câbles vont toujours de gauche à droite. |
| Ajouter quelque chose se fait à plusieurs endroits : pont Windows dans Audio setup › WASAPI (« Open Routing for Windows audio », « Create bridge »), générateur par le menu du graphe. | Un seul point d'entrée, le clic droit sur le fond : « Add to graph », avec une recherche et la liste groupée de ce qui existe (applications en cours, périphériques Windows, ports SSL 12). Ce qui est déjà dans le graphe est grisé. L'objet choisi est posé dans le bon couloir. |
| Le stéréo se câble canal par canal : deux câbles, deux gestes, et le risque d'inverser L et R. | Mode **Pairs** : « Out 1–2 · L / R » forment un couple de lignes serrées. Un geste pose les deux câbles L→L et R→R. Le mode Channels garde le câblage canal par canal. |
| L'état « changes pending » est une bannière en haut, loin de l'endroit où l'on travaille, et l'on ne peut pas annuler. | Une barre en bas, visible seulement quand des changements attendent. Elle dit ce qui va se passer (« the bridge will start when applied ») et propose **Discard** et Apply. |

Règle de `AGENTS.md` respectée : l'ajout passe par le menu de fond, aucun panneau latéral.

**Nécessite du code** (non fourni)
- Mise en page par couloirs pour Auto-arrange (`patchbay-layout.js` ne connaît pas de colonnes).
- Recherche et liste des objets disponibles dans le menu de fond, avec création du nœud ou du pont WASAPI dans le bon couloir.
- Mode Pairs : regrouper les ports par paire stéréo et créer deux routes en un geste. Les paires existent côté API (`audio.stereoPairs.changed`), mais l'interface ne s'en sert pas pour les ports.
- Bouton Discard : abandonner le brouillon de configuration sans recharger.
