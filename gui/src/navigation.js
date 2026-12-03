const available = () => true;

export const navigation = [
    { id: 'configuration', label: 'Audio setup', icon: null, isAvailable: available },
    { id: 'channels', label: 'Routing', icon: null, isAvailable: available },
    { id: 'ssl12', label: 'SSL 12', icon: null, isAvailable: ({ ssl12ModuleInstalled }) => Boolean(ssl12ModuleInstalled) },
    { id: 'recording', label: 'Recording', icon: null, isAvailable: available },
    { id: 'analysis', label: 'Analysis', icon: null, isAvailable: available },
    { id: 'performance', label: 'Performance', icon: null, isAvailable: available },
    { id: 'api', label: 'API and Swagger', icon: null, isAvailable: available },
    { id: 'diagnostics', label: 'Logs', icon: null, isAvailable: available },
    { id: 'about', label: 'À propos', icon: null, isAvailable: available }
];
