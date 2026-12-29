const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { spawnSync } = require('node:child_process');

test('driver retention requires the exact pinned contents, not a newer timestamp', { skip: process.platform !== 'win32' }, t => {
    const root = path.join(__dirname, '..');
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'timox-driver-match-'));
    t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
    const file = path.join(temporary, 'driver.dll');
    fs.writeFileSync(file, 'driver fixture');
    const expected = crypto.createHash('sha256').update('driver fixture').digest('hex');
    const helper = path.join(root, 'native/build/Release/TimoxWindows.exe');
    const status = spawnSync(helper, ['ssl-status'], { encoding: 'utf8' });
    assert.equal(status.status, 0, status.stderr);
    assert.ok(Array.isArray(JSON.parse(status.stdout).processes));
    assert.equal(spawnSync(helper, ['unknown']).status, 2);
    const check = (target, sha) => spawnSync(helper, ['check-driver', target, sha], { encoding: 'utf8' });
    const matching = check(file, expected);
    assert.equal(matching.status, 0, matching.stderr || matching.stdout || `Hash check failed for ${file}`);
    assert.equal(check(file, '0'.repeat(64)).status, 1);
    assert.equal(check(path.join(temporary, 'missing.dll'), expected).status, 1);
});

test('Setup invokes native shutdown before replacing the previous installation', () => {
    const installer = fs.readFileSync(path.join(__dirname, '../assets/installer.nsh'), 'utf8');
    const hook = installer.split('!macro customCheckAppRunning')[1]?.split('!macroend')[0];
    assert.ok(hook?.includes('!insertmacro stopInstalledTimox "$perMachineInstallationFolder"'));
    assert.ok(hook.includes('!insertmacro stopInstalledTimox "$INSTDIR"'));
    assert.match(installer, /nsExec::ExecToStack .*TimoxWindows\.exe" stop-installed /);
    assert.doesNotMatch(installer, /Close TimoxVasio and its modules before continuing|powershell|pwsh/i);
});

test('Setup uses the verified driver digest generated alongside the manifest', () => {
    const installer = fs.readFileSync(path.join(__dirname, '../assets/installer.nsh'), 'utf8');
    assert.ok(installer.includes('!include "${PROJECT_DIR}\\build\\driver-sha256.nsh"'));
    assert.match(installer, /check-driver [^\r\n]+ "\$\{TIMOX_DRIVER_SHA256\}"/);
});

test('ASIO 1.2.11 installs alongside a loaded 1.2.10 in both distribution paths', () => {
    const read = name => fs.readFileSync(path.join(__dirname, '../..', name), 'utf8');
    const version = '1.2.11';
    const dir = '\\Steinberg\\VirtualASIO\\' + version;
    const installer = read('gui/assets/installer.nsh');
    const header = read('src/driver_version.h');
    // The old DLL goes only after the new one is copied, and never blocks Setup when a host holds it.
    assert.ok(installer.indexOf('Delete "$PROGRAMFILES64\\Steinberg\\VirtualASIO\\1.2.10\\TimoxVasio.dll"') >
        installer.indexOf('File /oname=TimoxVasio.dll'));
    assert.ok(header.includes('#define TIMOX_FILE_VERSION 1,2,11,0'));
    assert.ok(header.includes('#define TIMOX_VERSION_PATCH 11'));
    assert.ok(installer.includes('SetOutPath "$PROGRAMFILES64' + dir + '"'));
    assert.ok(installer.includes('InprocServer32" "" "$PROGRAMFILES64' + dir + '\\TimoxVasio.dll"'));
    for (const file of ['gui/assets/installer.nsh', 'install/Installer TimoxVasio.bat',
        'install/register_drivers.cmd', 'install/build_and_install.bat']) {
        const source = read(file);
        assert.ok(source.includes(dir), file);
        assert.ok(!source.includes('\\VirtualASIO\\1.2.8'), file);
        if (file !== 'gui/assets/installer.nsh') assert.ok(!source.includes('\\VirtualASIO\\1.2.10'), file);
    }
});

test('Setup stops only the selected installation including headless processes', { skip: process.platform !== 'win32', timeout: 45000 }, async t => {
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const helper = path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Timox upgrade '));
    const root = path.join(dir, 'TimoxVasio');
    const children = [];
    t.after(async () => {
        for (const child of children) if (child.exitCode === null) child.kill();
        await Promise.all(children.map(child => child.done));
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    });
    async function launch(relative) {
        const exe = path.join(root, relative);
        fs.mkdirSync(path.dirname(exe), { recursive: true });
        if (!fs.existsSync(exe)) fs.copyFileSync(process.execPath, exe);
        const child = spawn(exe, ['-e', 'console.log("ready");setInterval(() => {}, 1000)'], { windowsHide: true });
        children.push(child);
        child.done = once(child, 'exit');
        await Promise.race([once(child.stdout, 'data'), child.done.then(() => { throw new Error(relative + ' exited early'); })]);
        return child;
    }
    const other = await launch('../other/TimoxVasio.exe');
    const targets = [];
    for (const file of ['TimoxVasio.exe', 'TimoxVasio.exe', 'resources/backend/TimoxVirtualAsioEngine.exe',
        'resources/backend/midi/TimoxMidiModule.exe', 'resources/backend/PwarAsioClient.exe', 'resources/backend/TimoxLinkClient.exe',
        'resources/ssl12/TimoxSsl12Module.exe', 'bin/TimoxConsole.exe']) targets.push(await launch(file));
    const stop = () => spawnSync(helper, ['stop-installed', root + '\\.'], { encoding: 'utf8', timeout: 20000 });
    const result = stop();
    assert.equal(result.status, 0, result.stderr || String(result.error));
    await Promise.all(targets.map(child => child.done));
    assert.equal(stop().status, 0);
    assert.equal(other.exitCode, null);
    assert.doesNotThrow(() => process.kill(other.pid, 0));
});

test('Setup lets Electron run before-quit and drains its renderers', { skip: process.platform !== 'win32', timeout: 60000 }, async t => {
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const { setTimeout: delay } = require('node:timers/promises');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Timox Electron '));
    const root = path.join(dir, 'TimoxVasio');
    const helper = path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
    fs.cpSync(path.dirname(require('electron')), root, { recursive: true });
    const exe = path.join(root, 'TimoxVasio.exe');
    fs.renameSync(path.join(root, 'electron.exe'), exe);
    fs.writeFileSync(path.join(root, 'fixture.js'), `
        const { app, BrowserWindow } = require('electron');
        const mark = file => require('fs').writeFileSync(require('path').join(__dirname, file), 'ok');
        let window;
        app.on('window-all-closed', () => app.quit());
        app.on('before-quit', () => mark('closed'));
        app.whenReady().then(async () => {
            window = new BrowserWindow({ show: true });
            await window.loadURL('data:text/html,TimoxVasio');
            mark('ready');
        });
    `);
    const app = spawn(exe, ['--disable-gpu', '--user-data-dir=' + path.join(dir, 'profile'), path.join(root, 'fixture.js')], { stdio: 'ignore' });
    const exited = once(app, 'exit');
    try {
        for (let i = 0; i < 200 && !fs.existsSync(path.join(root, 'ready')) && app.exitCode === null; i++) await delay(100);
        assert.ok(fs.existsSync(path.join(root, 'ready')), 'Electron fixture did not open');
        const result = spawnSync(helper, ['stop-installed', root], { encoding: 'utf8', timeout: 25000 });
        assert.equal(result.status, 0, result.stderr || String(result.error));
        assert.ok(fs.existsSync(path.join(root, 'closed')), 'Electron did not run before-quit');
    } finally {
        if (app.exitCode === null) app.kill();
        await exited;
    }
});

test('installer bundles and conditionally removes only its ASIO registration', () => {
    const root = path.join(__dirname, '..');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'), 'utf8'));
    const driver = lock.artifacts.find(item => item.path === 'artifacts/driver/TimoxVasio.dll');
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const stopScript = fs.readFileSync(path.join(root, 'native/main.cpp'), 'utf8');
    const dll = fs.readFileSync(path.join(root, driver.path));
    const hash = crypto.createHash('sha256').update(dll).digest('hex');

    assert.equal(driver.sha256, hash);
    assert.equal(lock.release.driver.version, '1.2.11');
    assert.ok(dll.includes(Buffer.from(lock.release.driver.version + '.0\0', 'utf16le')));
    assert.match(installer, /artifacts\\driver\\TimoxVasio\.dll/);
    assert.match(installer, /VirtualASIO\\1\.2\.11\\TimoxVasio\.dll/);
    assert.match(installer, /\$R0 == "\$PROGRAMFILES64\\Steinberg\\VirtualASIO\\1\.2\.11\\TimoxVasio\.dll"/);
    assert.match(installer, /TimoxWindows\.exe" stop-installed/);
    assert.match(stopScript, /same\(actual.native\(\), \(root \/ target\)/);
    for (const file of ['assets/installer.nsh', 'electron/ssl360-processes.js', 'package.json',
        '../install/Installer TimoxVasio.bat', '../install/register_drivers.cmd']) {
        assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /powershell|pwsh|\.ps1/i);
    }
    assert.match(installer, /!insertmacro stopInstalledTimox "\$perMachineInstallationFolder"/);
    assert.match(installer, /!insertmacro stopInstalledTimox "\$INSTDIR"/);
    assert.match(stopScript, /TimoxVirtualAsioEngine\.exe/);
    assert.match(stopScript, /PwarAsioClient\.exe/);
    assert.match(installer, /SetShellVarContext all/);
    assert.match(installer, /Delete "\$SMPROGRAMS\\Timox VASIO Control\.lnk"/);
});

test('PWAR can be selected independently and removed on upgrade', () => {
    const root = path.join(__dirname, '..');
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const config = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    assert.match(installer, /StrCpy \$PwarSelected \$\{BST_UNCHECKED\}[\s\S]*?\$perMachineInstallationFolder\\resources\\backend\\PwarAsioClient\.exe[\s\S]*?StrCpy \$PwarSelected \$\{BST_CHECKED\}/);
    assert.match(installer, /\$\{NSD_GetState\} \$PwarOption \$PwarSelected/);
    assert.match(installer, /\$\{If\} \$PwarSelected == \$\{BST_CHECKED\}\s+SetOutPath "\$INSTDIR\\resources\\backend"\s+File [^\n]+PwarAsioClient\.exe/);
    assert.match(installer, /Delete "\$INSTDIR\\resources\\backend\\PwarAsioClient\.exe"/);
    assert.ok(!config.build.extraResources.find(resource => resource.to === 'backend').filter.includes('PwarAsioClient.exe'));
    assert.match(installer, /FileExists\} "\$WINDIR\\Sysnative\\ftd2xx\.dll"[\s\S]*?D2XX \(64-bit\) detected[\s\S]*?D2XX \(64-bit\) not detected/);
    assert.match(installer, /another Windows PC or a Linux relay.*UDP port 8321/);
});

test('the 1.3 Setup refuses a registered stable 1.2.7 before module selection', () => {
    const installer = fs.readFileSync(path.join(__dirname, '../assets/installer.nsh'), 'utf8');
    const initialization = installer.split('!macro customInit')[1].split('!macroend')[0];
    assert.match(initialization, /ReadRegStr \$0 HKLM [^\n]+abad1ceb-07c8-5fb9-8615-9e424666aab6[^\n]+DisplayVersion/);
    assert.match(initialization, /\$\{If\} \$0 == "1\.2\.7"[\s\S]*?SetErrorLevel 1\s+Quit[\s\S]*?SSL12PreviouslyInstalled/);
});

test('console and SDK are independent optional payloads from the verified ZIP', () => {
    const installer = fs.readFileSync(path.join(__dirname, '../assets/installer.nsh'), 'utf8');
    for (const name of ['Console', 'Sdk']) {
        assert.ok(installer.includes('StrCpy $' + name + 'Selected ${BST_UNCHECKED}'));
        assert.ok(installer.includes('StrCpy $' + name + 'Selected ${BST_CHECKED}'));
        assert.ok(installer.includes('${NSD_GetState} $' + name + 'Option $' + name + 'Selected'));
    }
    assert.match(installer, /\$ConsoleSelected == \$\{BST_CHECKED\}\s+SetOutPath .*?\n\s+File .*TimoxConsole\.exe"/);
    assert.match(installer, /\$SdkSelected == \$\{BST_CHECKED\}\s+SetOutPath .*?\n\s+File \/r \/x bin /);
    assert.match(installer, /Delete .*TimoxConsole\.lnk/);
    const build = fs.readFileSync(path.join(__dirname, '../../scripts/build-unified-preview.ps1'), 'utf8');
    assert.match(build, /build-client-sdk\.ps1[\s\S]*Expand-Archive[\s\S]*consoleSHA256[\s\S]*'run', 'dist'/);
});

test('virtual sound card runs the pinned, signed USBip installer only when missing', () => {
    const root = path.join(__dirname, '..');
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'), 'utf8'));
    const usbip = lock.thirdParty.find(item => item.component === 'usbip-win2');
    assert.equal(usbip.version, '0.9.8.1');
    assert.equal(usbip.license, 'BSD-2-Clause');
    assert.match(fs.readFileSync(path.join(root, usbip.licenseFile), 'utf8'), /BSD 2-Clause License/);
    assert.match(fs.readFileSync(path.join(root, 'legal/LICENSING.md'), 'utf8'), /usbip-win2-LICENSE\.txt/);
    assert.equal(usbip.path, `artifacts/usbip/${usbip.asset}`);
    assert.ok(installer.includes(`!define TIMOX_USBIP_SETUP "${usbip.asset}"`));
    assert.match(installer, /StrCpy \$VirtualCardSelected \$\{BST_UNCHECKED\}/);
    assert.match(installer, /\$\{NSD_GetState\} \$VirtualCardOption \$VirtualCardSelected/);
    assert.match(installer, /\$\{IfNot\} \$\{FileExists\} "\$PROGRAMFILES64\\USBip\\usbip\.exe"\s+InitPluginsDir\s+File /);
    assert.match(installer, /\/VERYSILENT \/SUPPRESSMSGBOXES \/NORESTART \/COMPONENTS=main,client' \$R8/);
    assert.match(installer, /SetRebootFlag true/);
    assert.match(installer, /virtual-sound-card\.json" w\s+FileWrite \$R6 '\{"enabled":true\}/);
    assert.match(installer, /FileWrite \$R6 '\{"enabled":false\}/);
    const build = fs.readFileSync(path.join(root, '../scripts/build-unified-preview.ps1'), 'utf8');
    assert.match(build, /fetch-usbip-win2\.ps1[\s\S]*'run', 'dist'/);
});

test('standalone driver registration preserves other drivers', { skip: process.platform !== 'win32' }, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'Timox driver '));
    const key = 'HKCU\\Software\\TimoxTest-' + crypto.randomUUID();
    const reg = (...args) => spawnSync('reg.exe', [...args, '/reg:64'], { encoding: 'utf8' });
    t.after(() => {
        reg('delete', key, '/f');
        fs.rmSync(dir, { recursive: true, force: true });
    });
    const source = fs.readFileSync(path.join(__dirname, '../../install/register_drivers.cmd'), 'utf8')
        .replaceAll('HKLM\\SOFTWARE', key)
        .replace(/^set "dll=.*$/m, 'set "dll=%~dp0TimoxVasio.dll"');
    assert.doesNotMatch(source, /HKLM|HKEY_LOCAL_MACHINE/i);
    assert.ok(source.includes('set "dll=%~dp0TimoxVasio.dll"'));
    fs.writeFileSync(path.join(dir, 'test.cmd'), source);
    const run = action => spawnSync('cmd.exe', ['/d', '/c', 'test.cmd', action], { cwd: dir, encoding: 'utf8' });
    const exists = suffix => reg('query', key + suffix).status === 0;
    for (const name of ['Other', 'VASIO1']) assert.equal(reg('add', key + '\\ASIO\\' + name, '/f').status, 0);
    assert.equal(run('install').status, 1);
    assert.ok(exists('\\ASIO\\VASIO1'));
    fs.writeFileSync(path.join(dir, 'TimoxVasio.dll'), 'fixture');
    for (const action of ['install', 'install', 'list']) {
        const result = run(action);
        assert.equal(result.status, 0, result.stderr);
        if (action === 'list') assert.match(result.stdout, /TimoxVasio\.dll/);
    }
    assert.ok(!exists('\\ASIO\\VASIO1'));
    assert.equal(run('uninstall').status, 0);
    assert.ok(!exists('\\ASIO\\TimoxVasio'));
    assert.ok(exists('\\ASIO\\Other'));
});

test('native MIDI recovery simulates normal stop, refusal, consent, shared host and PID changes', { skip: process.platform !== 'win32' }, () => {
    const testExe = path.join(__dirname, '../native/build/Release/MidiServiceTest.exe');
    const result = spawnSync(testExe, [], { timeout: 5000 });
    assert.equal(result.status, 0, result.error?.message || result.stderr?.toString());
});

test('process copy lists the local calling executable without requiring playback or exposing paths', { skip: process.platform !== 'win32' }, () => {
    const helper = path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    const result = spawnSync(helper, ['process-names'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    const names = JSON.parse(result.stdout);
    assert.ok(names.some(name => name.toLowerCase() === path.basename(process.execPath).toLowerCase()));
    assert.ok(names.every(name => path.basename(name) === name));
});

test('the installed Windows helper produces a session snapshot even on a runner without endpoints', { skip: process.platform !== 'win32' }, () => {
    const helper = path.join(__dirname, '../native/build/Release/TimoxWindows.exe');
    const result = spawnSync(helper, ['wasapi-sessions'], { encoding: 'utf8', timeout: 15000 });
    assert.equal(result.status, 0, result.stderr);
    const snapshot = JSON.parse(result.stdout);
    assert.ok(Array.isArray(snapshot.sessions));
    assert.equal(typeof snapshot.error, 'string');
    for (const row of snapshot.sessions) {
        assert.match(row.state, /^(Active|Inactive|Expired)$/);
        assert.match(row.direction, /^(Render|Capture)$/);
        assert.match(row.id, /^[0-9a-f]*$/);
        assert.equal(path.basename(row.application), row.application);
    }
});
