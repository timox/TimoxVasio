const { ssl360Processes } = require('./ssl360-processes');

function createSsl12Ownership({ getSsl12State, enableSsl12, confirmStop, log, runProcesses = ssl360Processes }) {
    let ssl360Checked = false;
    let actionInProgress = false;

    const changeOwner = async operation => {
        if (actionInProgress) throw new Error('An SSL 12 action is already in progress');
        actionInProgress = true;
        try { return await operation(); }
        finally { actionInProgress = false; }
    };

    const check = async () => {
        const { processes } = await runProcesses();
        ssl360Checked = true;
        return processes;
    };

    const setEnabled = enabled => changeOwner(async () => {
        if (enabled) {
            if (!ssl360Checked) throw new Error('Check for SSL 360° processes first');
            const { processes } = await runProcesses();
            if (processes.length) throw new Error(`Stop SSL 360° first: ${processes.join(', ')}`);
        }
        return enableSsl12(enabled);
    });

    const setSsl360Running = action => changeOwner(async () => {
        if (!ssl360Checked || !['start', 'stop'].includes(action)) throw new Error('Check for SSL 360° processes first');
        const starting = action === 'start';
        const title = starting ? 'Start SSL 360°' : 'Stop SSL 360°';
        await log('info', `${title} requested.`);
        try {
            if (starting) {
                const module = await getSsl12State();
                if (module.status !== 200 || module.body.enabled !== false) throw new Error('Disable SSL 12 Direct Control before starting SSL 360°');
            }
            const { processes } = await runProcesses();
            if ((starting && processes.length) || (!starting && !processes.length)) {
                await log('info', `SSL 360° was already ${starting ? 'running' : 'closed'}.`);
                return { canceled: false, started: false, processes };
            }
            if (!starting) {
                if (!await confirmStop(processes)) {
                    await log('info', `${title} cancelled.`);
                    return { canceled: true, processes };
                }
            }
            const result = await runProcesses(action);
            for (const { level, message } of result.events) await log(level, message);
            if (result.error) throw new Error(result.error);
            const complete = starting ? result.started && result.processes.length === 2 : !result.processes.length;
            await log(complete ? 'info' : 'warning',
                `${title} ${complete ? 'completed' : 'incomplete'}. Processes detected: ${result.processes.join(', ') || 'none'}.`);
            return { canceled: false, started: result.started, processes: result.processes };
        } catch (error) {
            await log('error', `${title} failed. ${error.message}`);
            throw error;
        }
    });

    return { check, setEnabled, setSsl360Running };
}

module.exports = { createSsl12Ownership };
