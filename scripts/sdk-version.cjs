'use strict';
const fs = require('node:fs');
const path = require('node:path');
const file = path.resolve(__dirname, '../sdk/client/CMakeLists.txt');
const declaration = /project\(TimoxVasioClient VERSION ([\d.]+) /;

function sdkVersion(text = fs.readFileSync(file, 'utf8')) {
    const match = declaration.exec(text);
    if (!match) throw new Error('Version du SDK introuvable dans sdk/client/CMakeLists.txt');
    return match[1];
}

function validateSdkVersion(version) {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
        throw new Error('Version du SDK attendue : X.Y.Z');
}

function setSdkVersion(text, version) {
    validateSdkVersion(version);
    const current = sdkVersion(text);
    return text.replace(declaration, line => line.replace(current, version));
}

module.exports = { sdkVersion, setSdkVersion, validateSdkVersion };
if (require.main === module)
    fs.writeFileSync(file, setSdkVersion(fs.readFileSync(file, 'utf8'), process.argv[2]));
