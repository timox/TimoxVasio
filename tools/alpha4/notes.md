## Essai de latence ASIO sur SSL 12

Cette alpha reprend la [PR 112](https://github.com/timox/TimoxVasio/pull/112) au commit 6233a02e. Le mode synchrone reste expérimental et désactivé au lancement normal. Le moteur attend le retour du client jusqu’à un tiers du cycle, avec un plafond de 1,5 ms. Il récupère la réponse dès qu’elle est disponible et ne rejoue aucun bloc tardif. Une attente active prolongée peut augmenter la charge du processeur.

### Diagnostic sans câble

Commencer par **Test-S.cmd** dans le dossier extrait. Le moteur vérifie les échéances pendant quatre secondes, en silence. Si une sortie manque, le test s’arrête sans demander de câble. Le fichier RTL-sync contient les temps moyens en microsecondes et le nombre d’échéances franchies à chaque étape dans `diagnostic.silent.phases`. Ouvrir **Diagnostic.html** et y charger ce fichier pour afficher le détail.

Le moteur peut céder le processeur si la DLL tarde à commencer. Cette opération peut aussi retarder le moteur. Le délai d’acceptation reste inchangé et un bloc en retard est rejeté. Aucun gain de stabilité sur une SSL 12 réelle n’est encore établi.

### Carte son virtuelle Windows

La carte native et les ponts WASAPI peuvent rester actifs pendant les deux essais. Le clic droit sur le bloc Windows ou sur le fond du graphe donne accès à **TimoxVasio virtual sound card…**. Les câbles enregistrés restent disponibles après réactivation. Les autres clients ASIO doivent être fermés. Une liaison virtuelle entre clients reste incompatible avec ce mode expérimental.

### Deux téléchargements suffisent

1. Débrancher le câble de boucle et fermer TimoxVasio ainsi que les applications ASIO. Installer **TimoxVasio-1.5.19-alpha.4-Setup.exe**. Le programme installe le moteur et la DLL ensemble. Le ZIP du pilote et le SDK sont facultatifs.
2. Extraire **SSL12-Sync-256-alpha4.zip** dans un nouveau dossier. Lire **LIRE-MOI.txt** avant tout branchement. Garder les enceintes et casques coupés. Ne jamais renvoyer l’entrée 2 vers la sortie 3.
3. Lancer **Test-S.cmd**, jack débranché. Pour une comparaison physique, utiliser ensuite **Mesure.cmd** en mode A avec les mêmes réglages. Si le moteur précédent reste actif, arrêter les enregistrements et utiliser **Audio setup → Diagnostic → Restart engine → Confirm restart** dans la fenêtre ouverte par le lanceur. Conserver 48 kHz, 256 trames et le même réglage Safe Mode. Confirmer une première fois câble débranché. Attendre « Mode valide » avant de brancher Line Out 3 sur Line In 2 et de confirmer la mesure par O puis Entrée.
4. Après le dernier essai, débrancher le câble avant de rétablir les écoutes. Ouvrir **Comparer.html** et sélectionner les deux JSON. Les fichiers restent locaux. Pour revenir au fonctionnement normal, fermer la fenêtre, ouvrir TimoxVasio sans le lanceur et redémarrer le moteur dans Diagnostic.

### Critères de lecture

Comparer la médiane seulement avec le nombre d’impulsions valides et les blocs manqués. L’objectif est de conserver le gain avec 12 impulsions valides sur 12 et aucune entrée ni sortie manquée. La première alpha a mesuré un gain de 4,96 ms sur les impulsions valides avec 240 sorties manquées. Les [tests de cette révision sous Windows](https://github.com/timox/TimoxVasio/actions/runs/50632887082) ont vérifié le traitement dans le cycle courant sur un banc simulé. Le résultat physique de cette alpha reste à mesurer.

Le rapport inclut le résultat de la demande de priorité du thread de la DLL et deux instantanés des compteurs. Ces lectures encadrent la capture et peuvent inclure quelques cycles supplémentaires. Le fichier **Response.cmd** de l’archive TimoxVasio-DLL-response est un essai séparé sans carte, moteur fermé. Il utilise sa propre DLL locale. Ne pas l’enregistrer.
