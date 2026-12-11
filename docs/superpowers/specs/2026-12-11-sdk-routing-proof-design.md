# Preuve automatisée du SDK

Périmètre approuvé : deux clients console Windows x64/C++, sans VST. La vocation principale est la non-régression automatisée du modèle, de son API et des échanges audio/MIDI.

## Architecture

Un émetteur génère deux canaux déterministes et une séquence MIDI connue ; un vérificateur contrôle et renvoie les données. Le premier vérifie le retour et mesure le délai en échantillons. Les deux programmes ne dépendent que du SDK public, de WinHTTP et du JSON public. HTTP lit l'état ; WebSocket publie les clients et les connexions ; la mémoire partagée v10 transporte l'audio ; Windows MIDI Services transporte du MIDI 1.0 encodé en UMP.

Un script Node orchestre les deux processus et écrit un rapport JSON avec codes de sortie, versions, hashes, pertes, ordre, délai et régularité des horloges. Le protocole est explicite : version/API, attachement, génération confirmée, publication, état confirmé, démarrage sur commande, mesure, fermeture et vérification du nettoyage. Aucun port de contrôle implicite.

## Isolation

La campagne par défaut utilise les vraies classes API/contrôleur/graphe avec l'horloge logicielle, dans un banc d'intégration distinct. Ce banc ne démarre jamais la découverte globale ASIO. Le fixture `IsolatedAsioClients` déjà utilisé par les tests du dépôt attache seulement les PID demandés, sur le driver partagé de test 299, présenté comme TimoxVasio dans le graphe. Le moteur installé ne découvre donc pas ces transports. Le port HTTP est dynamique, annoncé par le processus enfant attendu. Les fichiers sont dans un répertoire unique de la campagne ; les ports MIDI portent un identifiant unique. Aucun repli vers le moteur installé.

Cette campagne couvre le vrai transport, les transactions API, le graphe, le logiciel d'horloge et, si disponible, le vrai service MIDI. La découverte globale et la télémétrie ASIO liée au driver 1 ne sont pas prouvées par ce fixture : les tests matériels doivent se faire dans une session dédiée. L'absence de MIDI est un résultat « non exécuté », jamais une réussite MIDI. Les tests de conversion/PI/SRC ASIO et WASAPI sont distingués des essais physiques.

## Approches

- VST : abandonné à la demande de l'utilisateur ; contraintes du DAW inutiles pour cette campagne.
- Deux processus autonomes : retenu pour une preuve reproductible du SDK public.
- Simulation de tout le moteur : écartée. Seule la découverte est injectée pour isoler les processus ; les traitements API/audio restent réels.

## Critères

Vérifier identité PID+création, canaux et inversion, intégrité séquentielle, silence initial distinct des pertes en cours de mesure, notes/CC/start/clock/stop, ordre, messages manquants, temporalité mesurée, refus des commandes invalides, retrait des publications au départ et retrait des connexions à la fin du processus. Éprouver le changement de génération, l'arrêt et le redémarrage par des tests ciblés. Ne supprimer du code produit que si son inutilité est démontrée.
