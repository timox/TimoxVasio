## TimoxVasio 1.5.8 pour Windows x64

Le pilote ASIO reste en version 1.2.9. Le module MIDI est facultatif.

### Sorties MIDI indépendantes

Les appels Windows de chaque connexion de sortie sont exécutés séparément. Les groupes du même endpoint partagent cette connexion. Le routeur tente le dépôt immédiatement, sans attendre de place et sans renvoyer les refus. Une saturation peut perdre des messages, y compris des Note Off. Windows traite immédiatement les messages dont l’échéance est passée, y compris Stop et Note Off.

### Diagnostic

- La destination affiche **refused** si des messages ont été rejetés depuis le démarrage du module.
- Dans **Performance → Audio & MIDI clocks**, **Longest time to output worker** montre le temps de routage et de réveil. **Slowest MIDI send call** montre la durée passée dans l’appel d’envoi. La capture physique reste nécessaire pour vérifier la réception.
- Comparer une route seule puis deux routes en parallèle à source et tempo identiques. Vérifier les variations, la marge avant échéance et les refus sur chaque trajet.

Le module utilise aussi les notifications de changement d’appareils et le suivi de l’activité MIDI de la PR #89. La publication du périphérique virtuel reste facultative. Windows MIDI Services peut se bloquer pendant la création du périphérique.
