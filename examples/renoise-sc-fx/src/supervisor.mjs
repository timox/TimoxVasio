import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { client, claim, cablePlan, localApi, updateRoutes } from './routing.mjs';

const [session, sendValue, returnValue, apiValue, presetValue = '1'] = process.argv.slice(2);
const file = name => path.join(session, name);
const note = message => fs.writeFileSync(file('status'), message);
const processes = [];
const api = localApi(Number(apiValue));
let plan, log, failure;

async function watchRenoise() {
  // The pipe opened by Renoise keeps its shell in this process tree.
  const cmd = '$p=Get-CimInstance Win32_Process -Filter "ProcessId=' + process.pid + '";' +
    'for($i=0;$p -and $i -lt 12;$i++){' +
    'if($p.Name -ieq "Renoise.exe"){$hostProcess=Get-Process -Id $p.ProcessId;' +
    '$null=$hostProcess.Handle;[Console]::WriteLine($hostProcess.Id);$hostProcess.WaitForExit();exit 0};' +
    '$p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.ParentProcessId)};exit 1';
  const watcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd],
    { windowsHide: true, stdio: ['ignore', 'pipe', log] });
  processes.push(watcher);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Cannot identify the Renoise host.')), 8000);
    watcher.once('error', error => { clearTimeout(timer); failure = error; reject(error); });
    watcher.once('exit', () => { clearTimeout(timer); failure = new Error('Renoise host closed.'); reject(failure); });
    createInterface({ input: watcher.stdout }).once('line', line => {
      clearTimeout(timer);
      if (/^[1-9]\d*$/.test(line)) resolve(Number(line));
      else reject(new Error('Invalid Renoise process ID.'));
    });
  });
}

function scDirectory() {
  const root = process.env.ProgramFiles;
  const dirs = fs.readdirSync(root).filter(n => /^SuperCollider-\d+(?:\.\d+)+$/i.test(n))
    .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const dir of dirs) {
    const full = path.join(root, dir);
    if (['sclang.exe', 'scsynth.exe'].every(n => fs.existsSync(path.join(full, n)))) return full;
  }
  throw new Error('SuperCollider installation missing from Program Files.');
}

async function freeUdpPort() {
  const socket = dgram.createSocket('udp4');
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, '127.0.0.1', resolve);
  });
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

function launch(directory, exe, args) {
  const child = spawn(path.join(directory, exe), args, { cwd: directory, windowsHide: true,
    stdio: ['ignore', log, log] });
  processes.push(child);
  child.on('error', error => { failure = error; });
  child.on('exit', code => { failure = new Error(exe + ' exited (' + code + ').'); });
  return child;
}

function checkSession() {
  if (failure) throw failure;
  if (fs.existsSync(file('stop'))) throw new Error('Stopped.');
}

async function until(get, message) {
  const end = Date.now() + 35000;
  do {
    checkSession();
    const value = await get();
    if (value) return value;
    await sleep(200);
  } while (Date.now() < end);
  throw new Error(message);
}

let result = 'Stopped.';
try {
  if (!process.versions.node || Number(process.versions.node.split('.')[0]) < 22) throw new Error('Node.js 22+ required.');
  const send = Number(sendValue), ret = Number(returnValue);
  if (![send, ret].every(n => Number.isInteger(n) && n >= 1 && n <= 255 && n % 2 === 1)) throw new Error('Invalid stereo pair.');
  log = fs.openSync(file('sc.log'), 'w');
  note('Identifying Renoise...');
  const hostPid = await watchRenoise();
  const preset = Number(presetValue);
  if (!Number.isInteger(preset) || preset < 1 || preset > 65535) throw new Error('Invalid preset index.');
  note('Waiting for Renoise ASIO and TimoxVasio...');
  const initial = await until(async () => {
    let state;
    try { state = await api.state(); } catch { return; }
    if (client(state, hostPid, 'renoise.exe')) return state;
  }, 'Renoise ASIO or TimoxVasio unavailable.');
  const host = client(initial, hostPid, 'renoise.exe');
  if (typeof host?.routingInstance !== 'string') throw new Error('Open TimoxVasio 1.3.2 stable as the Renoise ASIO device.');
  if (![send, send + 1].every(ch => host.outputChannels.includes(ch)) ||
      ![ret, ret + 1].every(ch => host.inputChannels.includes(ch))) throw new Error('Renoise send or return channels unavailable.');
  const base = createHash('sha256').update('com.timoxvasio.scfx/' + host.routingInstance).digest().readUInt32LE();
  const slot = 1 + (base + preset - 1) % 65535;
  const dir = scDirectory();
  const port = await freeUdpPort();
  note('Starting SuperCollider...');
  const sc = launch(dir, 'scsynth.exe', ['-u', String(port), '-l', '1', '-B', '127.0.0.1', '-H', 'ASIO : TimoxVasio',
    '-i', '2', '-o', '2', ...(initial.engine.sampleRate ? ['-S', String(initial.engine.sampleRate)] : [])]);
  const peer = await until(async () => client(await api.state(), sc.pid, 'scsynth.exe'), 'scsynth did not open TimoxVasio.');
  await claim(api, peer, slot);
  const languagePort = await freeUdpPort();
  launch(dir, 'sclang.exe', ['-a', '--include-path', path.join(dir, 'SCClassLibrary'), '--include-path',
    path.join(import.meta.dirname, 'SystemOverwrites'), '-D', '-u', String(languagePort),
    path.join(import.meta.dirname, 'fx.scd'), session, String(port)]);
  await until(() => {
    if (fs.existsSync(file('error-1'))) throw new Error(fs.readFileSync(file('error-1'), 'utf8'));
    return fs.existsSync(file('ok-1'));
  }, 'SC effect did not start. See the session log.');
  await updateRoutes(api, state => {
    const currentHost = client(state, hostPid, 'renoise.exe'), currentPeer = client(state, sc.pid, 'scsynth.exe');
    if (currentHost?.routingProcessStart !== host.routingProcessStart || currentPeer?.routingProcessStart !== peer.routingProcessStart)
      throw new Error('ASIO processes changed during start.');
    plan = cablePlan(currentHost, currentPeer, send, ret, slot);
    return plan;
  });
  const running = 'Running · scsynth 127.0.0.1:' + port;
  note(running);
  let health = Date.now();
  while (true) {
    checkSession();
    await sleep(250);
    if (Date.now() - health < 2500) continue;
    health = Date.now();
    try {
      const state = await api.state();
      const currentPeer = client(state, sc.pid, 'scsynth.exe');
      const currentHost = client(state, hostPid, 'renoise.exe');
      if (!currentPeer || currentPeer.routingProcessStart !== peer.routingProcessStart ||
          currentHost?.routingProcessStart !== host.routingProcessStart ||
          currentHost.routingInstance !== host.routingInstance) throw new Error('ASIO client unavailable.');
      await claim(api, currentPeer, slot);
      note(running);
    } catch (error) { note('Routing unavailable · ' + error.message); }
  }
} catch (error) {
  result = error.message;
} finally {
  if (plan) {
    try { await updateRoutes(api, () => plan, true); }
    catch (error) { result += ' Route cleanup: ' + error.message; }
  }
  for (const proc of processes.reverse()) if (proc.pid && proc.exitCode === null) proc.kill();
  if (log !== undefined) fs.closeSync(log);
  fs.writeFileSync(file('done'), result);
}
