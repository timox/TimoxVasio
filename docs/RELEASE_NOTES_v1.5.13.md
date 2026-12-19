## TimoxVasio 1.5.13 pour Windows x64

Lors du redémarrage du module MIDI, TimoxVasio retire le plugin du périphérique virtuel et déconnecte son port avant de fermer la session Windows MIDI Services. Les journaux distinguent maintenant ces étapes. Les groupes et les routes restent configurés. Le pilote ASIO reste en version 1.2.9.

Cette version vise le blocage observé lors de la fermeture de session suivie d’une nouvelle création du périphérique. La récupération d’un service Windows déjà bloqué reste à vérifier sur la machine concernée.

Pour contrôler le correctif, conserver la création des ports activée. Après **Restart MIDI module**, vérifier dans **Diagnostic → Diagnose MIDI** que le module revient à l’état **running** et que les groupes réapparaissent dans l’application MIDI. Si le redémarrage reste en attente, exporter les journaux avant de réessayer.
