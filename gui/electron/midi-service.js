const path = require('node:path');
const exec = require('node:util').promisify(require('node:child_process').execFile);
const { setTimeout: delay } = require('node:timers/promises');

async function restartService() {
    const helper = require('electron').app.isPackaged
        ? path.join(process.resourcesPath, 'TimoxWindows.exe')
        : path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    await exec(helper, ['restart-midisrv'], { windowsHide: true });
}

const restartModule = client => client.updateMidi('module/restart', { restart: true });

const stopModule = client => client.updateMidi('module/stop', { stop: true });

async function confirmStopModule(getClient, ask) {
    const { response } = await ask({
        type: 'warning', message: 'Stop the TimoxVasio MIDI module?',
        detail: 'This interrupts TimoxVasio MIDI ports and routes. If TimoxMidiModule.exe does not respond within 3 seconds of the shutdown request, the engine will force it to exit. Audio and Windows MIDI Services keep running. Use Restart MIDI module to resume.',
        buttons: ['Cancel', 'Stop MIDI module'], defaultId: 0, cancelId: 0
    });
    if (response !== 1) return false;
    const result = await stopModule(await getClient());
    if (result?.status !== 'stopped') throw new Error('Could not confirm MIDI module shutdown.');
    return true;
}

async function recover(client, enabled, run = restartService, sleep = delay) {
    await stopModule(client);
    let issue;
    try {
        await run();
    } catch (error) {
        issue = ({
            1223: 'Administrator approval cancelled.',
            995: 'Force declined. Windows MIDI Services was still stopping.',
            6: 'Could not verify the MIDI service process. No forced stop.',
            1067: 'Taskkill could not stop MidiSrv.exe.',
            1460: 'Windows MIDI Services did not finish restarting in time.',
            1060: 'Windows MIDI Services is not installed.',
            5: 'Windows denied access to MIDI Services.'
        })[error.code] || 'Windows MIDI Services restart failed (' + error.code + ').';
    }
    // The engine checks MidiSrv before launching. Restore the module even on UAC cancellation.
    try {
        await restartModule(client);
        let status;
        for (let i = 0; i < 40; ++i) {
            status = await client.getDrivers();
            if (status.midiModule !== 'starting') break;
            await sleep(500);
        }
        if (status.midiModule !== 'running')
            throw new Error('MIDI module ' + status.midiModule + ' · ' + status.midiDetail);
        const midi = await client.getMidi(true);
        if (!midi.available) throw new Error(midi.error || 'MIDI unavailable.');
        if (enabled && !midi.ports?.some(p => p.online && (p.endpointId === 'timox-bridge' || p.id === 'midi:port:1:timox-bridge')))
            throw new Error('TimoxVasio virtual device unavailable. Check Diagnostic.');
        const active = new Set(midi.routes?.filter(r => r.active).map(r => r.id));
        const inactive = midi.configuration?.routes?.filter(r => r.enabled !== false && !active.has(r.id)).length;
        if (inactive) throw new Error('MIDI module running. Inactive routes · ' + inactive + '. Check the routing table.');
    } catch (error) {
        // A stopped companion has no PID. Show the service state without its stale startup stage.
        const service = error.message.match(/MidiSrv STOP_PENDING[^\n]*/)?.[0];
        if (issue && service) throw new Error(issue + '\n' + service);
        throw new Error((issue || 'Windows MIDI Services running.') + ' ' + error.message);
    }
    if (issue) throw new Error(issue + ' MIDI module restored.');
}

module.exports = { recover, restartModule, confirmStopModule };
