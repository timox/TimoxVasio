# TimoxVasio 1.16.2

Le panneau MIDI regroupe les moniteurs par périphérique et par sens. Cliquez sur **IN** ou **SEND** pour retrouver un flux. Chaque flux conserve son filtre, même en changeant d’onglet.

Dans **Conversation**, cochez les flux à réunir, puis choisissez **Record CSV…** et un nouveau nom de fichier. Le bloc Trace reçoit une copie des messages surveillés sans créer de route MIDI. L’enregistrement s’arrête à 5 Mo et ne remplace jamais un fichier existant.

Les filtres tels que `message=cc data=74` et `message!=clock` agissent uniquement sur l’affichage et la copie. Utilisez `all` pour tout revoir. Les paquets manqués par le moniteur ne peuvent pas être enregistrés.

Fermez vos clients ASIO avant l’installation et sélectionnez le module MIDI.
