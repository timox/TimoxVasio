import { belongsToApplication, describeEndpoint, stableApplicationEndpoint } from './audio-capabilities';

export function transferProcessConnections(routes, sourceName, destinationName, endpointIndex) {
    const source = sourceName.trim();
    const destination = destinationName.trim();
    if (!source || !destination || source.toLowerCase() === destination.toLowerCase())
        return { routes, moved: 0, duplicates: 0 };

    const sourcePort = port => port.driverId?.toLowerCase() === 'timoxvasio' && belongsToApplication(port, source);
    const remap = id => {
        const port = describeEndpoint(id, endpointIndex);
        return sourcePort(port) ? stableApplicationEndpoint(destination, port.direction, port.channel) : id;
    };
    const belongs = route => [route.sourceEndpointId, route.destinationEndpointId]
        .some(id => sourcePort(describeEndpoint(id, endpointIndex)));
    const existing = routes.filter(route => !belongs(route));
    const routeKey = route => `${route.sourceEndpointId}|${route.destinationEndpointId}`.toLocaleLowerCase();
    const keys = new Set(existing.map(routeKey));
    let moved = 0;
    let duplicates = 0;
    const transferred = routes.filter(belongs).map(route => {
        moved++;
        return { ...route, sourceEndpointId: remap(route.sourceEndpointId),
            destinationEndpointId: remap(route.destinationEndpointId) };
    }).filter(route => {
        const key = routeKey(route);
        if (keys.has(key)) { duplicates++; return false; }
        keys.add(key);
        return true;
    });
    return { routes: [...existing, ...transferred], moved, duplicates };
}
