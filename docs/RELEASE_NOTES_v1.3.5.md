# TimoxVasio 1.3.5 — profils de graphe manuels et diagnostic

Les profils enregistrent un graphe de routage avec ses nombres de canaux. Chargez un profil depuis le catalogue puis choisissez explicitement les processus actifs et les pilotes physiques correspondant à ses nœuds. Si une adaptation des canaux est nécessaire, validez la proposition ; l’application ASIO peut devoir réinitialiser ses canaux avant que les connexions soient actives.

**Migration :** les routes ne sont plus restaurées par nom d’exécutable. Les connexions appartiennent à une instance de processus, identifiée par son PID et `processStart`. Les anciennes configurations fondées sur le nom sont conservées à part, sans application automatique. Recréez-les comme profils de graphe et appliquez-les manuellement. Le nombre de canaux par défaut est global ; un profil appliqué peut en imposer d’autres.

Le contrat API passe à **2.0** ; les URL restent sous `/api/v1`. Les intégrations doivent utiliser les associations explicites des profils et l’identité des processus. Voir la [prise en main API](API_QUICKSTART.md).

Le profileur de graphe compare l’horloge maître aux clients : coût du callback, attente, format négocié et pertes de transport. Les mesures écartées ne sont pas comptées comme pertes audio. Les diagnostics de routage signalent notamment les points indisponibles, connexions orphelines, doublons et boucles.

Le client réseau propose **PWAR ou RTP L24**, avec une commande PipeWire dans l’interface. RTP permet de joindre un correspondant PipeWire sans installer le relais PWAR. Le module reste optionnel et en alpha.

Les changements de routage restent immédiats. Le tracé des câbles et les vu-mètres ont été améliorés. Le workflow récupère les commits distants avant de pousser le changement de version et la compilation du profileur React est corrigée.

Interface et moteur : **1.3.5** ; pilote ASIO : **1.2.8** ; PWAR : **0.1.0-alpha.1**. Windows x64, MIDI exclu de la distribution, binaires non signés. Vérifiez les téléchargements avec `SHA256SUMS.txt`.

Les livrables sont dans **Actions > exécution réussie > Summary > Artifacts**, archive `TimoxVasio-1.3.5-<sha>`. Si la création d’une release en brouillon a été cochée, ils sont aussi joints à ce brouillon ; publiez-le pour les rendre publics. Voir le [guide de build](BUILD_UNIFIED_PREVIEW.md#build-on-github-actions).
