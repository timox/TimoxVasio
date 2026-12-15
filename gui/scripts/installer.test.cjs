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
    const check = (target, sha) => spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(root, 'assets/test-driver-match.ps1'), '-DriverPath', target, '-ExpectedSha256', sha], { encoding: 'utf8' });
    const matching = check(file, expected);
    assert.equal(matching.status, 0, matching.stderr || matching.stdout || `Hash check failed for ${file}`);
    assert.equal(check(file, '0'.repeat(64)).status, 1);
    assert.equal(check(path.join(temporary, 'missing.dll'), expected).status, 1);
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json')));
    assert.ok(installer.includes(lock.release.driver.sha256));
    assert.match(installer, /test-driver-match\.ps1/);
});

test('installer bundles and conditionally removes only its ASIO registration', () => {
    const root = path.join(__dirname, '..');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'), 'utf8'));
    const driver = lock.artifacts.find(item => item.path === 'artifacts/driver/TimoxVasio.dll');
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const stopScript = fs.readFileSync(path.join(root, 'assets/stop-preview-processes.ps1'), 'utf8');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, driver.path))).digest('hex');

    assert.equal(driver.sha256, hash);
    assert.match(installer, /artifacts\\driver\\TimoxVasio\.dll/);
    assert.match(installer, /VirtualASIO\\1\.2\.8\\TimoxVasio\.dll/);
    assert.match(installer, /\$R0 == "\$PROGRAMFILES64\\Steinberg\\VirtualASIO\\1\.2\.8\\TimoxVasio\.dll"/);
    assert.match(installer, /stop-preview-processes\.ps1/);
    assert.match(stopScript, /\[string\]::Equals\(\$process\.Path, \$expectedPath/);
    assert.doesNotMatch(stopScript, /\.Modules\b|\$StopAllTimox/);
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
