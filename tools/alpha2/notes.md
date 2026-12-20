## Essai de latence ASIO sur SSL 12

Cette alpha reprend la [PR 112](https://github.com/timox/TimoxVasio/pull/112) au commit 178ba1af. Le mode synchrone reste expérimental et désactivé au lancement normal. Le moteur attend le retour du client jusqu’à un tiers du cycle, avec un plafond de 1,5 ms. Il récupère la réponse dès qu’elle est disponible et ne rejoue aucun bloc tardif. Une attente active prolongée peut augmenter la charge du processeur.

### Deux téléchargements suffisent

1. Débrancher le câble de boucle et fermer TimoxVasio ainsi que les applications ASIO. Installer **TimoxVasio-1.5.19-alpha.2-Setup.exe**. Le programme installe le moteur et la DLL ensemble. Le ZIP du pilote et le SDK sont facultatifs.
2. Extraire **SSL12-Sync-256-alpha2.zip** dans un nouveau dossier. Lire **LIRE-MOI.txt** avant tout branchement. Garder les enceintes et casques coupés. Ne jamais renvoyer l’entrée 2 vers la sortie 3.
3. Lancer **Mesure.cmd** en mode A, puis débrancher le câble et quitter complètement TimoxVasio. Relancer en mode S. Conserver 48 kHz, 256 trames et le même réglage Safe Mode. Brancher uniquement après vérification, à l’invite de la sonde.
4. Après le dernier essai, débrancher le câble avant de rétablir les écoutes. Ouvrir **Comparer.html** et sélectionner les deux JSON. Les fichiers restent locaux.

### Critères de lecture

Comparer la médiane seulement avec le nombre d’impulsions valides et les blocs manqués. L’objectif est de conserver le gain avec 12 impulsions valides sur 12 et aucune entrée ni sortie manquée. La première alpha a mesuré un gain de 4,96 ms sur les impulsions valides avec 240 sorties manquées. Les [tests de cette révision sous Windows](https://github.com/timox/TimoxVasio/actions/runs/50583291044) ont vérifié le traitement dans le cycle courant sur un banc simulé. Le résultat physique de cette alpha reste à mesurer.

Le rapport inclut le résultat de la demande de priorité du thread de la DLL et deux instantanés des compteurs. Ces lectures encadrent la capture et peuvent inclure quelques cycles supplémentaires. Le fichier **Response.cmd** de l’archive TimoxVasio-DLL-response est un essai séparé sans carte, moteur fermé. Il utilise sa propre DLL locale. Ne pas l’enregistrer.
