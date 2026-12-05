# Horloge MIDI de SuperCollider

Français · [English](MIDI_CLOCK.en.md)

La [chaîne trois bandes Renoise → SuperCollider → Ableton](timox_chaine.scd) charge [horloge_midi.scd](horloge_midi.scd). Ce script génère une horloge MIDI à 24 impulsions par noire. Le tempo initial est de 120 BPM. Le retour granulaire fonctionne indépendamment.

Le script estime la dérive de l’horloge audio à partir de la position en échantillons transmise par scsynth sur une fenêtre de dix secondes. La correction du tempo est limitée à ±50 ppm. Un changement de BPM règle aussi le délai de la bande aiguë sur une croche, entre 50 ms et 1 s.

Au chargement du script, l’émission MIDI est arrêtée. Elle démarre sur commande une fois la destination MIDI configurée et la dérive estimée. Elle s’arrête si la dernière mesure audio remonte à plus de deux secondes.
