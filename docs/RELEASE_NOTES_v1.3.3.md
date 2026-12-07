# TimoxVasio 1.3.3 — moteur piloté par événements et relais de plug-ins

Le pilote ASIO passe en version 1.2.8. Il signale chaque changement d'état ASIO au moteur, qui ne balaie plus les clients. Le moteur, les ponts WASAPI et l'interface réagissent aux événements Windows et du moteur au lieu de boucles et de reprises temporisées.

Le pilote 1.2.8 s'installe dans `C:\Program Files\Steinberg\VirtualASIO\1.2.8\TimoxVasio.dll`. Le Setup retire l'enregistrement 1.2.7 d'une installation 1.3 précédente. Redémarrez toute application audio qui garde l'ancienne DLL ouverte.

Dans le patchbay, chaque plug-in rattaché à une application hôte est une carte RELAI, dans une zone translucide qui entoure le bloc de l'hôte. L'entrée et la sortie du plug-in sont routées par TimoxVasio ou restent sur la piste de l'hôte, indépendamment.

Le client réseau PWAR démarre de nouveau depuis une version installée : le moteur refusait à tort son empreinte SHA-256.

Version Windows x64. Setup non signé.
