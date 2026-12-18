## Mise à jour du pilote ASIO

TimoxVasio 1.5.1 installe le pilote 1.2.9 dans son propre dossier, sous `C:\Program Files\Steinberg\VirtualASIO\1.2.9`. Une application qui utilise encore la DLL 1.2.8 peut la conserver pendant l’installation. Relancez vos applications audio après la mise à jour pour charger le nouveau pilote.

Exécutez `TimoxVasio-1.5.1-Setup.exe` pour installer l’interface, le moteur et le pilote. L’archive séparée `TimoxVasio-Driver-1.2.9.zip` contient le même pilote pour une installation manuelle. Les binaires Windows ne sont pas signés. Vérifiez leurs empreintes avec `SHA256SUMS.txt`.
