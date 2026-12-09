#!/usr/bin/env node
// Sets the TimoxVasio product version in every file that must agree.
// Usage: node scripts/set-version.cjs 1.3.4 | 1.3.4-alpha.1
// The driver (1.2.8) and PWAR (0.1.0-alpha.1) keep their own versions.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const version = process.argv[2];
const match = /^(\d+)\.(\d+)\.(\d+)(?:-alpha\.(\d+))?$/.exec(version || '');
if (!match) {
    console.error('Usage: node scripts/set-version.cjs <X.Y.Z | X.Y.Z-alpha.N>');
    process.exit(2);
}
const [, major, minor, patch] = match;
const productVersion = `${major}.${minor}.${patch}`;
const stable = version === productVersion;
const root = path.resolve(__dirname, '..');
const file = name => path.join(root, name);

// Files are rewritten only when their content changes, so a partial bump can be completed.
function write(name, text) {
    if (fs.readFileSync(file(name), 'utf8') !== text) fs.writeFileSync(file(name), text);
}
function editText(name, edits) {
    let text = fs.readFileSync(file(name), 'utf8');
    for (const [pattern, replacement] of edits) {
        if (!pattern.test(text)) throw new Error(`${name}: ${pattern} not found`);
        text = text.replace(pattern, replacement);
    }
    write(name, text);
}
function editJson(name, edit) {
    const data = JSON.parse(fs.readFileSync(file(name), 'utf8'));
    edit(data);
    write(name, JSON.stringify(data, null, 2) + '\n');
}

const current = JSON.parse(fs.readFileSync(file('gui/package.json'), 'utf8')).version;

editJson('gui/package.json', data => { data.version = version; });
editJson('gui/package-lock.json', data => {
    data.version = version;
    data.packages[''].version = version;
});
editJson('gui/artifacts.lock.json', data => {
    Object.assign(data.release, {
        productVersion,
        guiVersion: version,
        channel: stable ? 'stable' : 'alpha',
        status: `${productVersion}-${stable ? 'release' : 'preview-not-released'}`,
        testOnly: !stable
    });
    data.release.engine.version = version;
});
// Fourth file-version field: alpha N -> N, stable -> 100, so a stable build sorts after its alphas.
const fileBuild = match[4] || '100';
editText('cmake/EngineVersion.cmake', [
    [/set\(TIMOX_ENGINE_VERSION "[^"]*"\)/, `set(TIMOX_ENGINE_VERSION "${version}")`],
    [/set\(TIMOX_ENGINE_FILE_VERSION "[^"]*"\)/, `set(TIMOX_ENGINE_FILE_VERSION "${major},${minor},${patch},${fileBuild}")`],
    [/set\(TIMOX_ENGINE_FILE_VERSION_STRING "[^"]*"\)/, `set(TIMOX_ENGINE_FILE_VERSION_STRING "${major}.${minor}.${patch}.${fileBuild}")`]
]);
editText('gui/src/release-info.js', [
    [/(id: 'engine',[^}]*?version: ')[^']*(')/, `$1${version}$2`]
]);
console.log(`Version ${current === version ? version : `${current} -> ${version}`} (${stable ? 'stable' : 'alpha'}); all version files aligned.`);
