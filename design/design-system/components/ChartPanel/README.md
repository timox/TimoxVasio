# ChartPanel

Carte de graphique temporel (Analysis › Timeline) : fond `surface-inset`, titre 14px, valeur courante à droite en chiffres tabulaires, ou « No sample yet ».

Axe 0–100 %, ligne de base `border-control`, seuil 100 % en `chart-limit` pointillé 4/3, courbe 2.5px. Couleur fixe par métrique : `chart-physical`, `chart-cpu`, `chart-callback`. Une interruption reste un trou, jamais interpolée. Les incidents de transport ajoutent une légende carrée (Underruns `chart-limit`, Overruns `chart-cpu`) et un total en gras.
