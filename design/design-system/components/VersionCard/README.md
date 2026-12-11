# VersionCard

Carte de version d'un composant installé (page « À propos ») : nom, rôle, numéro de version.

Fournir le nom du composant (16px semi-gras), son rôle en une ligne (13px `text-secondary`) et la version en `accent` 18px, chiffres tabulaires. Les cartes sont sur `surface-inset`, en grille de 240px minimum ; sous la grille, la ligne de contrats (« Version GUI », « API requise ») sépare libellé `text-secondary` et valeur `text-primary` semi-gras.

Amélioration : la page actuelle utilise les styles sombres d'origine codés en dur dans `App.css` (fond `rgba(7,15,26,.55)`, version `#00d4ff`, libellés `#aab5c3`, valeurs `#f4f7fa`) et n'est pas couverte par `ProfessionalTheme.css` ni `DarkTheme.css`. En thème clair, les cartes deviennent grises, le cyan vif atteint à peine 1.5:1 et le pied de page disparaît presque. Cette maquette l'aligne sur les tokens, dans les deux thèmes.
