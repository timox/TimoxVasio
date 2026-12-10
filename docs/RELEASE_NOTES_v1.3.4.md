# TimoxVasio 1.3.4 — routage appliqué immédiatement

Les changements de routage s'appliquent dès qu'on les fait : créer, modifier, reconnecter ou supprimer une connexion, ajouter un pont WASAPI ou transférer les connexions d'un processus. Il n'y a plus de brouillon ni de bouton **Apply configuration** pour le routage ; les réglages de périphérique et d'horloge restent dans **Audio setup**. La barre d'outils indique si le changement est en cours, appliqué ou en échec. Après chaque commande, l'interface vérifie dans l'état du moteur que les liens touchés existent. Le **Routing journal**, dans **Logs**, garde la trace des commandes.

Le client PWAR se règle dans une seule boîte de dialogue : adresse IPv4 et port locaux, port distant (UDP, 8321 par défaut), état, compteurs et journal. Chaque échec de démarrage donne sa cause et le moteur journalise le lancement et la sortie du client.

`vasio-probe cadence` signale un `systemTime` de pilote qui recule, cause de dérive pour certains hôtes.

Le pilote ASIO reste en version 1.2.8. Version Windows x64, Setup non signé ; vérifier le téléchargement avec `SHA256SUMS.txt`.
