if (process.platform === 'win32') {
    const { execFileSync } = require('node:child_process');
    const cmake = (...args) => execFileSync('cmake', args, { stdio: 'inherit' });
    cmake('-S', 'native', '-B', 'native/build', '-A', 'x64');
    cmake('--build', 'native/build', '--config', 'Release');
}
