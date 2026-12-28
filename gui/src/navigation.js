const available = () => true;

export const navigation = [
    { id: 'configuration', label: 'Audio setup', icon: 'M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4m-6 3v4', isAvailable: available },
    { id: 'channels', label: 'Routing', icon: 'M3 4h6v6H3zM15 14h6v6h-6zM9 7h3v10h3', isAvailable: available },
    { id: 'link', label: 'Ableton Link', icon: 'M9 15l6-6M7 10l-2 2a5 5 0 0 0 7 7l2-2M17 14l2-2a5 5 0 0 0-7-7l-2 2', isAvailable: ({ standaloneLink }) => Boolean(standaloneLink) },
    { id: 'link-audio', label: 'Link Audio', icon: 'M3 12h2m3-5v10m4-14v18m4-14v10m3-5h2', isAvailable: ({ standaloneLink }) => Boolean(standaloneLink) },
    { id: 'midi', label: 'MIDI', icon: 'M10 15V5l10-2v10M10 15a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm10-2a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z', isAvailable: ({ midiPatchbayAvailable, midiModule }) => midiPatchbayAvailable === true || Boolean(midiModule) },
    { id: 'ssl12', label: 'SSL 12', icon: 'M3 6h18v12H3zM7 10v4m3-4v4m6-4a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z', isAvailable: ({ ssl12ModuleInstalled }) => Boolean(ssl12ModuleInstalled) },
    { id: 'recording', label: 'Recording', icon: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z', isAvailable: available },
    { id: 'analysis', label: 'Analysis', icon: 'M3 12h4l3-7 4 14 3-7h4', isAvailable: available },
    { id: 'performance', label: 'Performance', icon: 'M4 19V5m0 14h16m-12-3v-4m5 4V8m5 8V5', isAvailable: available },
    { id: 'api', label: 'API and Swagger', icon: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-12-2 14', isAvailable: available },
    { id: 'diagnostics', label: 'Logs', icon: 'M5 4h14v16H5zM8 8h8m-8 4h8m-8 4h5', isAvailable: available },
    { id: 'about', label: 'À propos', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v6m0-10v1', isAvailable: available }
];
