const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync, execFileSync } = require('node:child_process');

test('manual release gathers built or reused Link assets and refuses an incomplete delivery',
    { skip: process.platform !== 'win32' }, t => {
        const root = path.join(__dirname, '../..');
        const workflow = fs.readFileSync(path.join(root, '.github/workflows/release-installer.yml'), 'utf8').replace(/\r\n/g, '\n');
        const step = workflow.split('      - name: Rassembler les livrables\n')[1]
            .split('\n      - uses:')[0].split('        run: |\n')[1]
            .split('\n').map(line => line.replace(/^          /, '')).join('\n');
        const gitDir = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: root, encoding: 'utf8' }).trim();
        const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'timox-link-delivery-'));
        t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));

        for (const mode of ['reused', 'built', 'missing']) {
            const cwd = path.join(temporary, mode);
            const write = (name, value = 'fixture') => {
                const file = path.join(cwd, name);
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, value);
            };
            write('gui/package.json', JSON.stringify({ version: '1.18.10' }));
            write('gui/artifacts.lock.json', JSON.stringify({ release: { driver: { version: '1.2.10' } } }));
            for (const name of ['gui/dist/TimoxVasio-1.18.10-Setup.exe',
                'gui/dist/TimoxVasio Driver 1.2.10.zip', 'gui/dist/TimoxVasio-SDK-1.4.0-win-x64.zip',
                'gui/build/release-manifest.json', 'linux-package/sdk.deb', 'linux-package/pwar.deb']) write(name);
            const directory = mode === 'reused' ? 'build/published' : 'linux-link';
            write(`${directory}/timox-link_test.deb`);
            if (mode !== 'missing') {
                write(`${directory}/Timox-Link-sources-0.1.0-test.tar.gz`);
                write(`${directory}/${mode === 'reused' ? 'Timox-Link-README.md' : 'README.md'}`);
                write(`${directory}/${mode === 'reused' ? 'Timox-Link-SOURCE.txt' : 'SOURCE.txt'}`);
            }
            write(`${mode === 'reused' ? 'build/published' : 'windows-link'}/Timox-Link-0.1.0-win-x64.zip`);
            const script = path.join(cwd, 'gather.ps1');
            fs.writeFileSync(script, "$ErrorActionPreference = 'Stop'\n" +
                step.replaceAll('${{ needs.plan.outputs.link_linux }}', mode === 'reused' ? 'false' : 'true')
                    .replaceAll('${{ needs.plan.outputs.link_windows }}', mode === 'reused' ? 'false' : 'true'));
            const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', script], {
                cwd, encoding: 'utf8', timeout: 30000,
                env: { ...process.env, GIT_DIR: gitDir, GITHUB_OUTPUT: path.join(cwd, 'outputs.txt') }
            });
            if (mode === 'missing') {
                assert.notEqual(result.status, 0, 'selected Link delivery must not silently disappear');
                continue;
            }
            assert.equal(result.status, 0, result.stderr || result.error?.message);
            const out = path.join(cwd, 'release-assets');
            assert.equal(fs.existsSync(path.join(out, 'timox-link_test.deb')), true);
            assert.equal(fs.existsSync(path.join(out, 'Timox-Link-sources-0.1.0-test.tar.gz')), true);
            const sums = fs.readFileSync(path.join(out, 'SHA256SUMS.txt'), 'utf8').trim().split('\n');
            assert.equal(sums.length, 11);
            for (const line of sums) {
                const [digest, name] = line.split('  ');
                assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(out, name))).digest('hex'), digest);
            }
        }
    });
