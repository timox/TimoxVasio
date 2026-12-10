# TimoxVasio 1.4.0 — profils-graphes, plus aucun rapprochement par nom

TimoxVasio ne choisit plus jamais une application, une connexion ou un nombre de canaux d'après un nom d'exécutable. Un client ASIO est identifié par son PID et l'heure de création de son processus (`processStart`). Une connexion enregistrée appartient à ce processus ; quand il se termine, le moteur la détruit et l'écrit au journal.

Sans profil appliqué, le pilote annonce à chaque application une valeur globale d'entrées et de sorties, réglée dans **Audio setup → ASIO → ASIO client channels** (8/8 par défaut). Les nombres viennent du moteur, plus d'un fichier lu par la DLL.

Un profil est un graphe enregistré à la main depuis le patchbay : nœuds (application ciblée, nombres de canaux, entrées et sorties physiques) et connexions. Le catalogue se cherche par texte. Pour appliquer un profil, l'utilisateur lie chaque nœud à un processus en cours ou à un pilote physique. Le moteur vérifie le nom de l'exécutable lié, les nombres de canaux et la disponibilité de chaque extrémité, et refuse en donnant la raison par nœud. Si seuls les nombres de canaux diffèrent, il propose les nombres à imposer ; après validation, l'application est réinitialisée et les connexions sont créées dès que ses canaux sont ouverts. Aucun profil n'est créé ni appliqué automatiquement.

L'API signale l'état du graphe sans rien bloquer : points de connexion disponibles ou non, connexions mortes, orphelines, en doublon ou inutilisables, nœuds morts, boucles avec ou sans sortie, et connexions créées puis détruites de façon répétée par plusieurs programmes. Le patchbay les liste dans l'encart **Graph health**. Un client TimoxVasio peut déclarer des câbles dans sa publication ; ils deviennent des connexions ordinaires, sans propriétaire.

## Rupture du contrat API 2.0

Les chemins `/api/v1` et le sous-protocole `vasio.api.v1` ne changent pas, mais le contrat passe en 2.0.0 (`apiVersion: "2.0"`). Retirés : `application-profiles`, `application-instances`, `routingInstance` et les identifiants `virtual:TimoxVasio:app:<exe>…`. `routingProcessStart` devient `processStart`. Les ports virtuels sont enregistrés sous `<pid>@<processStart>`. La liste complète est dans [API.md](API.md#contrat-20). Timox VASIO Control exige un moteur 2.0.

Clients à porter : le relais des plug-ins SC-VST doit être reconstruit pour la mémoire partagée v10 et le contrat 2.0 (identifiants de PID, plus de réécriture complète de la configuration, câbles déclarés). Ce portage est à venir ; d'ici là, le relais d'une version précédente n'est pas vu par ce moteur.

## Migration

Au premier démarrage, `application-profiles.json` est renommé `application-profiles.json.pre-profile-graphs.bak` et n'est plus lu. Les routes enregistrées sous un nom d'exécutable ne sont pas reprises : le moteur copie d'abord `configuration.json` sous `configuration.json.pre-profile-graphs.bak`, puis les ignore. Refaites ces connexions dans le patchbay, puis enregistrez-les comme profil pour les réappliquer.

## À venir

- Pilote ASIO 1.2.9, construit pour la mémoire partagée v10 de ce moteur. Le pilote 1.2.8 n'est pas compatible avec ce moteur : pilote et moteur doivent être livrés ensemble.
- Ponts Windows « copie d'une application » : ils peuvent encore choisir un processus par nom d'exécutable (`processName`) ; ils seront liés à la main à un processus (`processId` + `processCreationTime`).
