# Guide d’utilisation de TimoxVasio

**Français** | [English](GUI_GUIDE.en.md)

## Configuration audio

L’interface présente les pilotes ASIO physiques découverts par le moteur et l’unique pilote virtuel `TimoxVasio`. Sélectionner le pilote physique, puis choisir une fréquence et une taille de buffer parmi les capacités qu’il annonce. La même fréquence et la même taille sont utilisées par le moteur et les clients TimoxVasio.

L’inventaire API présente les applications connectées avec leur PID, leur nom et les canaux réellement alloués par chacune. Les endpoints virtuels disponibles correspondent à ces canaux actifs. Les ports physiques sont ceux retournés par le pilote après application de la fréquence.

## Canaux annoncés et profils-graphes

**Audio setup → ASIO → ASIO client channels** règle le nombre d’entrées et de sorties que le pilote annonce à toute application ASIO sans profil appliqué (8/8 par défaut, 1 à 256). Il est enregistré par `configuration.apply` (`defaultClientChannels`). Une application déjà ouverte reçoit une demande de reset quand son nombre change. Aucun nombre n’est choisi d’après le nom d’exécutable.

Un profil est un graphe enregistré à la main : nœuds (application ciblée, nombres de canaux, entrées et sorties physiques) et connexions. Dans **Routing**, le menu contextuel du fond propose **Save graph as profile…** et **Load a profile…**. Le catalogue cherche par texte dans les noms et les applications ciblées, et permet de supprimer un profil. Pour appliquer un profil, lier chaque nœud à un processus en cours (PID affiché) ou à un pilote physique. Le moteur vérifie que l’exécutable lié correspond à l’application ciblée, que les nombres de canaux concordent et que chaque extrémité est disponible ; il refuse sinon, avec la raison par nœud. Si seuls les nombres de canaux diffèrent, la boîte de dialogue montre les nombres actuels et imposés ; **Validate** les impose et les connexions sont créées après le reset de l’application. Les profils ne sont jamais créés ni appliqués automatiquement.

Les profils par nom d’exécutable des versions précédentes ne sont plus lus ; le moteur conserve l’ancien fichier sous `application-profiles.json.pre-profile-graphs.bak`.

## Sélection dans une application audio

Dans un hôte ASIO, choisir l’API son ASIO puis le périphérique `TimoxVasio`. Après l’installation du pilote, fermer puis relancer l’hôte pour renouveler sa liste. Mixxx 2.6 beta x64 retire ce pilote de sa liste s’il annonce 256 entrées ou sorties ; garder la valeur globale ou le profil appliqué à Mixxx à 255 au plus; voir [l’analyse de compatibilité Mixxx](../docs/mixxx-256-channel-compatibility.md). `TimoxVasio` reste visible pour la découverte même si le moteur n’est pas prêt; pour ouvrir un flux audio, lancer TimoxVasio et appliquer la configuration audio.

## Routage

Dans **Routing**, les blocs et les ports du graphe représentent les canaux publiés par le moteur. Relier une sortie à une entrée ou utiliser **Create a new connection** dans le menu contextuel du fond. Les recherches **Sources** et **Destinations** proposent les canaux disponibles. **Apply configuration** envoie la configuration audio au moteur.

Quand le moteur signale des problèmes, un encart repliable **Graph health** les liste dans le graphe : connexions mortes (processus terminé), orphelines, en doublon ou inutilisables, nœuds morts, boucles (avec ou sans sortie) et connexions disputées. Rien n’est bloqué. Les connexions d’un processus terminé sont détruites par le moteur.

Un clic droit sur un câble ouvre **Edit this connection…** pour modifier son gain, son mute, son libellé et son apparence. Un clic droit sur un bloc ouvre **Appearance…** pour choisir sa palette et le style de ses câbles sortants. Un câble peut adopter une des douze nuances de cette palette. Sa nuance suit les changements de palette. Les pastilles **VU meter** indiquent le niveau LUFS estimé après gain et montrent un libellé court. Le libellé complet reste accessible dans l’éditeur de connexion.

Le style **Circuit** utilise des angles arrondis pour contourner les blocs quand l’espace le permet. La flèche du titre replie le bloc ou le rouvre sur les ports connectés. **+N unused ports** affiche aussi les ports inutilisés du bloc. **Expand all** ouvre tous les blocs et affiche tous leurs ports.

La barre d’outils au-dessus du graphe réunit la recherche, les commandes de zoom, de recentrage et de disposition automatique. Le menu **Graph view** regroupe les actions sur les blocs et les connexions. L’icône soleil ou lune dans l’en-tête change le thème de l’application. Chaque palette de bloc et ses variantes de câble s’adaptent au thème choisi.

Le voyant d’un bloc ASIO s’allume lorsque des callbacks récents sont observés. Clique sur le voyant pour ouvrir **Performance → Applications** sur ce processus. Les compteurs cumulés et les débits de callbacks et de trames sur la dernière minute sont affichés ensemble. Un trait ambre plus fin relie les mesures connues de part et d’autre d’une absence de données.

Pour vérifier une route, ajouter **Add signal generator** depuis le fond du graphe, relier la sortie du générateur et appliquer la configuration. Démarrer le signal depuis son bloc. Il suit les routes actives et leurs réglages de gain et de mute.

## Audio Windows et SSL 12

Configurer les ponts dans **Audio setup → WASAPI**. Les options de capture et de copie d’un mix ou d’un processus dépendent des endpoints disponibles. Le [guide ASIO/WASAPI](../docs/ASIO_WASAPI_GUIDE.md) décrit les chemins audio.

Si le module facultatif SSL 12 a été installé, ouvrir **SSL 12**, puis **Check for SSL 360° processes**. Arrêter les processus affichés avant d’activer **SSL 12 Direct Control**. Pour relancer SSL 360°, désactiver d’abord le contrôle direct.

![Contrôle direct SSL 12 avec les vu-mètres et volumes des quatre paires de sorties](../docs/images/ssl12-direct-control-1.3.0.png)

Le patchbay MIDI est exclu de la version 1.3.0.

## Enregistrement WAV

Dans **Recording**, choisir deux canaux présents dans les routes actives et un chemin de fichier WAV. Cliquer sur **Start recording**, puis sur **Stop recording** pour finaliser le fichier stéréo float32 à la fréquence du moteur.

## Performance

La vue « Performance » lit `bufferHealth` dans `GET /api/v1/state` : callback physique le plus lent, temps disponible pour un bloc, marge ou dépassement, démarrages retardés, dépassements de traitement et callbacks observés sur la dernière fenêtre de cinq secondes. La case « Enable stage measurements » envoie `performance.measurements.set` ; la collecte, désactivée au démarrage du moteur, échantillonne au plus un callback sur seize et publie la moyenne, le maximum et le nombre d’échantillons de chaque étape (appel de l’application, écriture dans l’anneau, attente, lecture des clients, routage, copie physique). Rien n’est ajusté automatiquement. Le [guide des fonctions](../docs/FONCTIONS.md) détaille la lecture de ces valeurs.

## API, journaux et cycle de vie du moteur

La navigation « API et Swagger » affiche la spécification OpenAPI et les commandes/événements WebSocket. Swagger UI, son style et les schémas OpenAPI sont empaquetés dans l’application; l’affichage ne dépend d’aucun CDN. Le descriptif WebSocket provient du champ `x-websocket` de `openapi-v1.json`.

La vue « Journaux » permet de choisir le niveau standard (`info`) ou détaillé (`debug`) et d’actualiser les entrées. Le mode détaillé enregistre davantage d’événements de contrôle. Les entrées sont consultées par `GET /api/v1/diagnostics` et le niveau est enregistré par `PUT /api/v1/diagnostics`. Le journal se trouve dans `%LOCALAPPDATA%\TimoxVasio\logs\engine.log`, avec quatre archives au plus. Le niveau choisi est conservé dans `%LOCALAPPDATA%\TimoxVasio\diagnostics.json`.

Les boutons **Start audio engine** et **Stop audio engine** sont dans l’en-tête. L’arrêt passe par la commande WebSocket `engine.stop` et est refusé tant qu’un client ASIO est connecté. Quand Electron se ferme, le moteur reste actif et peut continuer de servir les applications audio.

## Lancement et développement

Voir le [README de l’interface](README.md) pour le démarrage Electron et les commandes de développement. Le contrat de contrôle se trouve dans [le schéma JSON](../api/schemas/api-v1.json) et [OpenAPI](../api/openapi-v1.json).
