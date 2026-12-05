import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const sc = process.env.TEST_SCLANG;
const align = size => (size + 3) & ~3;
function str(text) {
  const b = Buffer.alloc(align(Buffer.byteLength(text) + 1));
  b.write(text);
  return b;
}
function msg(address, tags, args) {
  return Buffer.concat([str(address), str(',' + tags), ...args.map((v, i) => {
    if (tags[i] === 's') return str(v);
    const b = Buffer.alloc(4);
    if (tags[i] === 'i') b.writeInt32BE(v); else b.writeFloatBE(v);
    return b;
  })]);
}
function packets(b, handle) {
  if (b[0] !== 35) return handle(b);
  for (let pos = 16; pos < b.length;) {
    const size = b.readUInt32BE(pos);
    packets(b.subarray(pos + 4, pos + 4 + size), handle);
    pos += 4 + size;
  }
}
async function bind() {
  const s = dgram.createSocket('udp4');
  await new Promise((ok, fail) => { s.once('error', fail); s.bind(0, '127.0.0.1', ok); });
  return s;
}

test('real sclang logs into a mock server, compiles, replaces and rejects a bad FX edit', { skip: !sc, timeout: 50000 }, async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'timox-fx-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const server = await bind(), temp = await bind();
  const langPort = temp.address().port;
  await new Promise(ok => temp.close(ok));
  t.after(() => server.close());
  const edits = [];
  let liveSynth, appliedMix;
  server.on('message', (data, r) => packets(data, b => {
    const address = b.toString('utf8', 0, b.indexOf(0));
    const tagEnd = b.indexOf(0, align(address.length + 1)), argsAt = align(tagEnd + 1);
    const reply = (name, tags, args) => server.send(msg(name, tags, args), r.port, r.address);
    if (address === '/status') reply('/status.reply', 'iiiiiffff', [1, 0, 0, 1, 0, 0, 0, 48000, 48000]);
    if (address === '/notify') reply('/done', 'sii', ['/notify', 0, 1]);
    if (address === '/sync') reply('/synced', 'i', [b.readInt32BE(argsAt)]);
    if ((address === '/n_set' || b.readUInt32BE(0) === 15) &&
        b.toString('utf8', argsAt + 4, argsAt + 7) === 'wet') {
      appliedMix = [b.readInt32BE(argsAt), b.readFloatBE(argsAt + 8)];
    }
    if (address === '/d_recv' && b.includes(Buffer.from('timoxFxInsert'))) {
      assert.equal(b.toString('ascii', argsAt + 4, argsAt + 8), 'SCgf');
      edits.push('definition');
    }
    if ((address === '/s_new' || b.readUInt32BE(0) === 9) && b.toString('utf8', argsAt, b.indexOf(0, argsAt)) === 'timoxFxInsert') {
      const nodeAt = align(b.indexOf(0, argsAt) + 1);
      const addAction = b.readInt32BE(nodeAt + 4);
      const target = b.readInt32BE(nodeAt + 8);
      assert.equal(target, liveSynth ?? 0, 'target the root on first start, then the live synth');
      liveSynth = b.readInt32BE(nodeAt);
      edits.push(addAction);
    }
  }));
  const boot = path.join(import.meta.dirname, 'src', 'fx.scd');
  const ui = await fs.readFile(path.join(import.meta.dirname, 'src', 'main.lua'), 'utf8');
  const first = ui.match(/effect = "([^"]+)"/)[1];
  const examples = [...ui.matchAll(/local (?:examples|advanced) = \[\[([\s\S]*?)\]\]/g)]
    .map(match => match[1]).join('\n\n');
  await fs.writeFile(path.join(dir, 'edit-1.scd'), first + '\n' + examples);
  let log = '', exited;
  const proc = spawn(sc, ['-a', '--include-path', path.join(path.dirname(sc), 'SCClassLibrary'),
    '--include-path', path.join(import.meta.dirname, 'src', 'SystemOverwrites'), '-D', '-u', String(langPort), boot, dir, String(server.address().port)],
    { cwd: path.dirname(sc), windowsHide: true, env: { ...process.env, LOCALAPPDATA: dir, APPDATA: dir,
      USERPROFILE: dir, SC_DATA_HOME: dir, SC_CONFIG_HOME: dir } });
  const closed = new Promise((resolve, reject) => {
    proc.once('error', reject);
    proc.once('close', code => { exited = code; resolve(); });
  });
  t.after(async () => { if (proc.exitCode === null) proc.kill(); await closed; });
  proc.stdout.on('data', d => { log += d; });
  proc.stderr.on('data', d => { log += d; });
  const wait = async filename => {
    const until = Date.now() + 27000;
    do {
      try { return await fs.readFile(path.join(dir, filename), 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (exited !== undefined || Date.now() >= until) throw new Error(filename + ' exit=' + exited + '\n' + log.slice(-4000));
      await sleep(100);
    } while (true);
  };
  await wait('ok-1');
  assert.equal(Number(await wait('language-port')), langPort);
  server.send(msg('/timox/scfx/mix', 'f', [0.25]), langPort, '127.0.0.1');
  for (let i=0; i<100 && appliedMix?.[1] !== 0.25; i++) await sleep(20);
  assert.deepEqual(appliedMix, [liveSynth, 0.25]);
  const evaluate = () => server.send(msg('/timox/scfx/evaluate', '', []), langPort, '127.0.0.1');
  await fs.writeFile(path.join(dir, 'edit-2.scd'), '{ |input| if(thisProcess.platform.startupFiles.notEmpty, { Error("User startup enabled").throw }); input.reverse * 0.25 }');
  evaluate();
  await wait('ok-2');
  assert.deepEqual(appliedMix, [liveSynth, 0.25]);
  const alternatives = [...examples.matchAll(/^\/\/ (\{.*\})/gm)].map(match => match[1]);
  assert.equal(alternatives.length, 7);
  for (const [i, fx] of alternatives.entries()) {
    await fs.writeFile(path.join(dir, `edit-${i + 3}.scd`), fx);
    evaluate();
    await wait(`ok-${i + 3}`);
  }
  const invalid = alternatives.length + 3;
  await fs.writeFile(path.join(dir, `edit-${invalid}.scd`), '42');
  evaluate();
  assert.match(await wait(`error-${invalid}`), /Expected an SC function/);
  assert.deepEqual(edits, ['definition', 1, ...Array(alternatives.length + 1).fill(['definition', 4]).flat()]);
});
