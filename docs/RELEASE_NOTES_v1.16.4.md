# TimoxVasio 1.16.4

Cette version reconstruit la [1.16.3](RELEASE_NOTES_v1.16.3.md) avec un nouveau numéro. Le code du moteur, du pilote et de l’interface est identique. Si la 1.16.3 est déjà installée, la mise à jour n’apporte aucun changement de fonctionnement.

Composants livrés : interface et moteur 1.16.4, pilote ASIO 1.2.9, SDK 1.3.0, API 2.0 et transport audio v10.

Depuis la 1.5.17, consultez le [changelog](../CHANGELOG.md). Fermez les applications ASIO avant l’installation. Le pilote garde le numéro 1.2.9 et le même dossier que dans la 1.5.17, mais son fichier a changé. Si une application garde l’ancienne DLL ouverte, le Setup ne peut pas la remplacer et s’interrompt. Sélectionnez le module MIDI si vous l’utilisez.

Binaires Windows non signés. Les empreintes figurent dans `SHA256SUMS.txt`.
