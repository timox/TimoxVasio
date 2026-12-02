const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

test('preview installer bundles and conditionally removes only its ASIO registration', () => {
    const root = path.join(__dirname, '..');
    const lock = JSON.parse(fs.readFileSync(path.join(root, 'artifacts.lock.json'), 'utf8'));
    const driver = lock.artifacts.find(item => item.path === 'artifacts/driver/TimoxVasio.dll');
    const installer = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
    const stopScript = fs.readFileSync(path.join(root, 'assets/stop-preview-processes.ps1'), 'utf8');
    const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, driver.path))).digest('hex');

    assert.equal(driver.sha256, hash);
    assert.match(installer, /artifacts\\driver\\TimoxVasio\.dll/);
    assert.match(installer, /VirtualASIO\\1\.2\.7\\TimoxVasio\.dll/);
    assert.match(installer, /\$R0 == "\$PROGRAMFILES64\\Steinberg\\VirtualASIO\\1\.2\.7\\TimoxVasio\.dll"/);
    assert.match(installer, /stop-preview-processes\.ps1/);
    assert.match(stopScript, /StartsWith\(\$root/);
    assert.match(stopScript, /Modules\.FileName -contains \$DriverPath/);
    assert.match(stopScript, /\$StopAllTimox/);
    assert.match(installer, /-StopAllTimox/);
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
    assert.match(installer, /!macro customCheckAppRunning\s+!insertmacro _CHECK_APP_RUNNING[\s\S]*?-StopPwarOnly/);
    assert.ok(!config.build.extraResources.find(resource => resource.to === 'backend').filter.includes('PwarAsioClient.exe'));
    assert.match(installer, /FileExists\} "\$WINDIR\\Sysnative\\ftd2xx\.dll"[\s\S]*?D2XX \(64-bit\) detected[\s\S]*?D2XX \(64-bit\) not detected/);
    assert.match(installer, /Linux PipeWire relay and UDP port 8321/);
});
