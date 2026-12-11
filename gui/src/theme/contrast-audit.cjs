const groups = [
    [4.5, 'text-primary text-secondary', 'surface-page surface-header surface-nav surface-panel surface-card surface-inset surface-raised surface-control'],
    [4.5, 'text-muted', 'surface-inset surface-card'],
    [4.5, 'accent', 'accent-surface surface-inset'],
    [4.5, 'on-accent', 'accent accent-strong'],
    [4.5, 'nav-selected-text', 'nav-selected'],
    [4.5, 'success', 'surface-panel surface-header success-surface'],
    [4.5, 'warning', 'surface-header warning-surface'],
    [4.5, 'danger', 'surface-card danger-surface'],
    [4.5, 'routing-text routing-muted-text routing-test-signal', 'surface-card'],
    [4.5, 'callback-over-text', 'callback-over-surface'],
    [3, 'border-control', 'surface-control surface-panel surface-card'],
    [3, 'focus', 'surface-header surface-control surface-card accent-surface'],
    [3, 'routing-asio routing-process routing-wasapi routing-copy routing-scmixer routing-profile routing-saved routing-outline', 'surface-card routing-canvas'],
    [3, 'routing-selection cable-default cable-muted routing-test-signal cable-halo', 'routing-canvas'],
    [3, 'palette-ocean-cable palette-violet-cable palette-amber-cable palette-teal-cable', 'surface-card'],
    [4.5, 'routing-text routing-muted-text text-primary text-secondary routing-midi-alias', 'midi-domain-surface'],
    [4.5, 'routing-midi-device routing-midi-loopback routing-midi-clock routing-midi-alias cable-midi cable-midi-timed', 'surface-card'],
    [3, 'routing-midi-device routing-midi-loopback routing-midi-clock routing-midi-alias cable-midi cable-midi-timed', 'routing-canvas midi-domain-surface'],
    [3, 'midi-domain-outline', 'routing-canvas midi-domain-surface'],
    [3, 'meter-present', 'meter-track'],
    [3, 'meter-ssl', 'surface-panel'],
    [3, 'chart-physical chart-cpu chart-callback chart-limit', 'surface-inset'],
];

const luminance = value => {
    if (!/^#[a-f0-9]{6}$/i.test(value)) throw new Error(`Expected an opaque color, got ${value}`);
    return value.slice(1).match(/../g).reduce((sum, hex, index) => {
        const channel = parseInt(hex, 16) / 255;
        const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        return sum + [0.2126, 0.7152, 0.0722][index] * linear;
    }, 0);
};

const ratio = (theme, foreground, background) => {
    const first = luminance(theme[`--${foreground}`]) + 0.05;
    const second = luminance(theme[`--${background}`]) + 0.05;
    return Math.max(first, second) / Math.min(first, second);
};

function contrastPairs({ light, dark }) {
    const darkTheme = { ...light, ...dark };
    const paletteCables = Object.keys(light).filter(name => /^--palette-.+-cable(?:-\d+)?$/.test(name))
        .map(name => name.slice(2)).join(' ');
    const resolved = theme => Object.fromEntries(Object.entries(theme).map(([name, value]) => {
        while (value.startsWith('var(')) value = theme[value.slice(4, -1)];
        return [name, value];
    }));
    const resolvedLight = resolved(light);
    const resolvedDark = resolved(darkTheme);
    return [...groups, [3, paletteCables, 'routing-canvas']].flatMap(([minimum, foregrounds, backgrounds]) => foregrounds.split(' ').flatMap(foreground =>
        backgrounds.split(' ').map(background => ({ foreground, background, minimum,
            light: ratio(resolvedLight, foreground, background), dark: ratio(resolvedDark, foreground, background) }))));
}

module.exports = { contrastPairs };
