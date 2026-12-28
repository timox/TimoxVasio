// Exercise the packaged control channel on Windows without a driver or MIDI installation.
const assert = require('node:assert/strict');
const { createLinkAudio } = require('../electron/link-audio');
async function check(executable) {
    let state;
    const client = createLinkAudio(executable, value => { state = value; });
    try {
        await client.request({ op: 'open', frames: 256, revision: 0 });
        assert.ok(state.audio.pid > 0);
        assert.equal(state.audio.frames, 256);
        await client.request({ op: 'status' });
        assert.equal(state.audioRevision, 1);
        await client.request({ op: 'close', revision: 1 });
        assert.equal(state.audio, null);
    } finally { client.dispose(); }
}
check(process.argv[2]).catch(error => { console.error(error); process.exitCode = 1; });
