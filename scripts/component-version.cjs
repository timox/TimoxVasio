'use strict';
function validateVersion(version, label = 'du composant') {
    if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
        throw new Error(`Version ${label} attendue : X.Y.Z`);
}
module.exports = { validateVersion };
