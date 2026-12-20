# Mixer les sources de TimoxVasio dans SCMixer

Dans [SCMixer](https://github.com/timox/SCMixer), affectez les paires d’entrée aux tranches de la console. Reliez ensuite les applications à ces entrées dans le graphe TimoxVasio. Envoyez le Master vers vos enceintes et, si vous utilisez la préécoute, Cue vers votre casque.

SCMixer accepte **64 paires d’entrée par session**. La limite de **256 sources** de l’[API TimoxVasio](../../API.md) concerne la déclaration du graphe.

## Passer de 8 à 16 entrées

Avec les versions qui prennent en charge `client.routing.prepare`, SCMixer demande la capacité avant chaque lancement de scsynth. SCMixer réserve 256 entrées et 8 sorties au lancement. Les paires ajoutées ou retirées ensuite changent la publication sans relancer scsynth. Les autres applications gardent leurs propres réglages.

Pour les versions antérieures, dans TimoxVasio, ouvrez **Configure ASIO channels** sur le bloc SCMixer (`scsynth.exe`). Réglez **Inputs** sur 16 et conservez le nombre de sorties voulu. Appliquez puis validez. Ce réglage concerne aussi les autres usages de `scsynth.exe`. Les anciens câbles ne reviennent pas au lancement suivant.

Dans SCMixer, affectez les paires 9–10 à 15–16 aux sources et enregistrez. Si les entrées restent fermées, faites rouvrir le pilote ASIO par le moteur de SCMixer. Une fois les deux canaux ouverts, reliez les sorties 1–2 de Mixxx aux entrées 9–10 dans TimoxVasio.

## Ce que montre le graphe

SCMixer publie les noms, les canaux, le produit du gain d’entrée et du fader, les coupures et les volumes Master et Cue. Le départ Cue suit le fader et la coupure de la tranche. Les effets et la balance sont traités dans SCMixer.

Les changements de nom ou de niveau apparaissent après confirmation du moteur audio et enregistrement de la session. À la reconnexion, SCMixer republie la dernière configuration confirmée. Voir la [documentation de la console](https://github.com/timox/SCMixer/blob/main/docs/timoxvasio-console-publication.md).
