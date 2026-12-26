#!/usr/bin/env node
// Decides which components a release rebuilds and which it takes from the last published release.
// node scripts/release-plan.cjs           plan of a workflow run (choices in the environment)
// PREVIEW=true prints blockers without starting a build.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const { sdkVersion, validateSdkVersion } = require('./sdk-version.cjs');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const found = (text, pattern) => {
    const match = pattern.exec(text);
    if (!match) throw new Error(`${pattern} introuvable`);
    return match[1];
};
const AUTO = 'automatique', BUILD = 'régénérer', REUSE = 'reprendre';

const components = [
    { id: 'driver', label: 'Pilote ASIO', asset: /^TimoxVasio-Driver-(.+)\.zip$/,
        version: () => found(read('src/driver_version.h'), /TIMOX_PRODUCT_VERSION_STRING "([^"\\]+)/),
        paths: ['cmake/CMakeLists_VASIO_Drivers.txt', 'src/driver_version.h', 'src/driver_version.rc', 'src/vasio_com_driver.h',
            'src/vasio_driver.cpp', 'src/vasio_driver.def', 'src/vasio_driver_factory.cpp', 'src/audio_transport.cpp',
            'src/audio_transport_status_reader.cpp', 'src/audio_transport_layout.h', 'src/audio_transport_names.h', 'include/audio_transport.h', 'asiosdk/common'] },
    { id: 'sdk_windows', label: 'SDK pour Windows', asset: /^TimoxVasio-SDK-(.+)-win-x64\.zip$/, version: sdkVersion,
        paths: ['sdk/client', 'examples/sdk-console', 'examples/sdk-proof', 'vendor/nlohmann', 'vendor/cpp-httplib', 'api',
            'include/audio_transport.h', 'include/windows_midi_services_backend.h', 'include/midi_backend.h', 'include/midi_startup.h',
            'include/midi_service.h', 'include/midi_virtual_shutdown.h', 'src/audio_transport.cpp', 'src/audio_transport_layout.h',
            'src/audio_transport_names.h', 'src/driver_version.h', 'src/windows_midi_services_backend.cpp', 'cmake/WindowsMidiServices.cmake',
            'scripts/package-client-sdk.cmake', ':!*.md'] },
    { id: 'sdk_linux', label: 'SDK pour Linux (Debian, Ubuntu)', asset: /^timoxvasio-sdk_(.+)_amd64\.deb$/, version: sdkVersion,
        paths: ['sdk/client', 'examples/sdk-console', 'vendor/nlohmann', 'vendor/cpp-httplib', ':!*.md'] },
    { id: 'pwar_linux', label: 'PWAR de TimoxVasio pour Linux (Debian, Ubuntu)', asset: /^timoxvasio-pwar_(.+)_amd64\.deb$/,
        version: () => found(read('pwar/cmake/PwarVersion.cmake'), /PWAR_VERSION "([^"]+)"/), paths: ['pwar', ':!*.md'] }
];

// source: version in this branch. published: version available for reuse, or null. changed: sources differ since that version.
function decide({ label, source, published, changed, choice }) {
    if (published === source && changed)
        throw new Error(`${label} : le code a changé depuis la version ${source} déjà livrée. Augmente son numéro de version.`);
    if (choice === REUSE) {
        if (!published) throw new Error(`${label} : aucune version à reprendre. Choisis « ${AUTO} » ou « ${BUILD} ».`);
        return { build: false, version: published };
    }
    return { build: choice === BUILD || published !== source, version: source };
}

function gh(...args) {
    const { status, stdout, stderr } = spawnSync('gh', args, { encoding: 'utf8' });
    if (status === 0) return stdout.trim();
    if (/HTTP 404/.test(stderr)) return null;
    throw new Error(`gh ${args.join(' ')} : ${stderr}`);
}
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const repository = () => process.env.GITHUB_REPOSITORY || 'timox/TimoxVasio';
function lastRelease() {
    const answer = gh('api', `repos/${repository()}/releases/latest`);
    if (!answer) return null;
    const { tag_name: tag, assets } = JSON.parse(answer);
    return { tag, assets: assets.map(asset => asset.name) };
}
const publishedAsset = (release, component) => release?.assets.find(name => component.asset.test(name)) || null;
const publishedVersion = (release, component) => component.asset.exec(publishedAsset(release, component) || '')?.[1] || null;

// Resolve once before planning either platform. An empty result means that
// the branch already has the version to build, including on a retry.
function sdkUpdate(requested, current, release, hasChanged = changedSince) {
    if (requested) return requested;
    const needsPatch = components.some(component => component.id.startsWith('sdk_') &&
        publishedVersion(release, component) === current && hasChanged(release.tag, component.paths));
    if (!needsPatch) return '';
    validateSdkVersion(current);
    const [major, minor, patch] = current.split('.');
    return `${major}.${minor}.${BigInt(patch) + 1n}`;
}

function targetSdk(requested, current, published, choice) {
    const target = requested || current;
    validateSdkVersion(target);
    if (published && target.localeCompare(published, 'en', { numeric: true }) < 0 && (requested || choice !== REUSE))
        throw new Error(`SDK : version ${target} antérieure à la version publiée ${published}.`);
    if (requested && choice === REUSE && requested !== published)
        throw new Error('SDK : choisis « automatique » pour appliquer la version demandée aux deux plateformes.');
    return target;
}

function changedSince(revision, paths) {
    const { status, stderr } = spawnSync('git', ['diff', '--quiet', revision, 'HEAD', '--', ...paths], { cwd: root, encoding: 'utf8' });
    if (status !== 0 && status !== 1) throw new Error(`git diff ${revision} : ${stderr}`);
    return status === 1;
}

function plan() {
    const release = lastRelease();
    const lock = JSON.parse(read('gui/artifacts.lock.json')).release;
    const current = JSON.parse(read('gui/package.json')).version;
    const version = process.env.VERSION || current;
    const tag = `v${version}`;
    const rows = [], outputs = { tag: release?.tag || '' }, errors = [], reuse = [];
    if (!/^\d+\.\d+\.\d+(?:-alpha\.\d+)?$/.test(version))
        throw new Error('Version de l’application attendue : X.Y.Z ou X.Y.Z-alpha.N');
    if ((process.env.DRAFT === 'true' || process.env.VERSION) && git('tag', '--list', tag))
        errors.push(`Le tag ${tag} existe déjà. Indique une version plus récente.`);
    outputs.sdk_version = sdkUpdate(process.env.SDK_VERSION, sdkVersion(), release);
    const automaticPatch = outputs.sdk_version && !process.env.SDK_VERSION;
    for (const component of components) {
        const last = publishedVersion(release, component);
        // The driver is frozen in the repository; the others are taken from the last release.
        const frozen = component.id === 'driver';
        const published = frozen ? lock.driver.version : last;
        const branch = component.version();
        const row = { label: component.label, last, source: branch };
        rows.push(row);
        try {
            const choice = process.env[component.id.toUpperCase()] || AUTO;
            const source = component.id.startsWith('sdk_')
                ? targetSdk(outputs.sdk_version, branch, published, choice) : branch;
            const base = frozen ? lock.driver.revision : release?.tag;
            const { build, version: kept } = decide({ label: component.label, source, published,
                changed: published === source && changedSince(base, component.paths), choice });
            outputs[component.id] = build;
            row.kept = kept;
            row.action = build ? 'régénéré' : frozen ? 'repris (figé dans le dépôt)' : `repris de ${release.tag}`;
            if (!build && !frozen) reuse.push(publishedAsset(release, component));
        } catch (error) { errors.push(error.message); row.kept = '—'; row.action = 'bloqué'; }
    }
    const app = ['Application Windows', release?.tag.replace(/^v/, ''), current, version, 'régénérée'];
    const table = [`| Composant | Publié | Branche | Cette release | Action |`, '|---|---|---|---|---|',
        ...[app, ...rows.map(row => [row.label, row.last, row.source, row.kept, row.action])].map(cells => `| ${cells.map(cell => cell || 'absent').join(' | ')} |`)].join('\n');
    const notes = ['## Composants', '', '| Composant | Version | |', '|---|---|---|',
        ...[app, ...rows.map(row => [row.label, '', '', row.kept, row.action])].map(cells => `| ${cells[0]} | ${cells[3]} | ${cells[4]} |`)].join('\n');
    const notice = automaticPatch ? `Code SDK modifié. Version proposée pour Windows et Linux : ${outputs.sdk_version}.` : '';
    if (notice) console.log(notice);
    console.log(table);
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Contenu de la release ${tag}\n\n${notice}\n\n${table}\n\n${errors.map(error => `- ❌ ${error}`).join('\n')}\n`);
    if (errors.length) {
        const preview = process.env.PREVIEW === 'true';
        errors.forEach(error => console.log(`::${preview ? 'warning' : 'error'}::${error}`));
        if (!preview) process.exitCode = 1;
        return;
    }
    outputs.reuse = reuse.join(' ');
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT,
        Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join('') + `notes<<FIN_NOTES\n${notes}\nFIN_NOTES\n`);
}

module.exports = { components, decide, publishedVersion, targetSdk, sdkUpdate };
if (require.main === module) plan();
