# Mixer les sources de TimoxVasio dans SCMixer

Dans [SCMixer](https://github.com/timox/SCMixer), affectez les paires d’entrée aux tranches de la console. Reliez ensuite les applications à ces entrées dans le graphe TimoxVasio. Envoyez le Master vers vos enceintes et, si vous utilisez la préécoute, Cue vers votre casque.

SCMixer accepte **64 paires d’entrée par session**. La limite de **256 sources** de l’[API TimoxVasio](../../API.md) concerne la déclaration du graphe.

## Ce que montre le graphe

SCMixer publie les noms, les canaux, le produit du gain d’entrée et du fader, les coupures et les volumes Master et Cue. Le départ Cue suit le fader et la coupure de la tranche. Les effets et la balance sont traités dans SCMixer.

Les changements de nom ou de niveau apparaissent après confirmation du moteur audio et enregistrement de la session. À la reconnexion, SCMixer republie la dernière configuration confirmée. Voir la [documentation de la console](https://github.com/timox/SCMixer/blob/main/docs/timoxvasio-console-publication.md).
