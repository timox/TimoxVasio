import packageInfo from '../package.json';
import lock from './release-pins.generated.json';

const { version } = packageInfo;

const releaseInfo = {
    product: { name: 'TimoxVasio', version },
    apiVersion: lock.requiredApiVersion,
    components: [
        { id: 'gui', label: 'Interface GUI', version, revision: null, description: 'Interface Electron/React' },
        { id: 'engine', label: 'Moteur audio', version: lock.release.engine.version, revision: null, description: 'Moteur et API' },
        { id: 'driver', label: 'Driver ASIO', version: lock.release.driver.version, revision: null, description: 'Pilote TimoxVasio' },
        { id: 'pwar', label: 'Pont PWAR', version: lock.release.pwar.version, revision: null, description: 'Client audio réseau Windows' }
    ]
};

export default releaseInfo;
