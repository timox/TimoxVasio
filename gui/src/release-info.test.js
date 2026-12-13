import releaseInfo from './release-info';
import packageInfo from '../package.json';
import lock from '../artifacts.lock.json';

test('about information matches the packaged release pins', () => {
    expect(releaseInfo.product.version).toBe(packageInfo.version);
    expect(releaseInfo.apiVersion).toBe(lock.requiredApiVersion);
    expect(releaseInfo.components.find(item => item.id === 'engine').version).toBe(lock.release.engine.version);
    expect(releaseInfo.components.find(item => item.id === 'driver').version).toBe(lock.release.driver.version);
    expect(releaseInfo.components.find(item => item.id === 'pwar').version).toBe(lock.release.pwar.version);
});

test('about information follows a new release without editing the component list', () => {
    jest.isolateModules(() => {
        jest.doMock('./release-pins.generated.json', () => ({
            requiredApiVersion: '3.0',
            release: {
                engine: { version: '2.0.1' },
                driver: { version: '2.0.2' },
                pwar: { version: '2.0.3' }
            }
        }));
        const info = require('./release-info').default;
        expect(info.apiVersion).toBe('3.0');
        expect(Object.fromEntries(info.components.map(({ id, version }) => [id, version]))).toEqual({
            gui: packageInfo.version, engine: '2.0.1', driver: '2.0.2', pwar: '2.0.3'
        });
    });
    jest.dontMock('./release-pins.generated.json');
});
