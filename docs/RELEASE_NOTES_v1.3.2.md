# TimoxVasio 1.3.2 — routage multi-instance

Deux clients ASIO portant le même nom disposent de routes distinctes. Fermer un client conserve l’index des clients encore connectés. Les anciennes routes par nom utilisent la première instance ordinaire. Le pilote ASIO reste en version 1.2.7.

Un lanceur peut réserver un index logique pour son serveur. Après ouverture du pilote, il lit le PID et `routingProcessStart` dans `GET /api/v1/state`, puis envoie `PUT /api/v1/application-instances` avec `{"pid":1234,"processStart":"<valeur lue>","index":2}`. Il applique ensuite ses routes aux ports de ce PID. Une réservation identique est réutilisable ; un index déjà pris pour le même exécutable ou un processus disparu renvoie HTTP 409.

Les réservations en mémoire durent jusqu’à la déconnexion du client ou au redémarrage du moteur. Le lanceur redemande le même index après reconnexion. La route enregistrée attend cette réservation. Les index automatiques décrivent l’ordre d’attachement, indépendamment des index réservés.

Version Windows x64 issue de la branche stable 1.3.1, sans le candidat MIDI. Setup non signé.
