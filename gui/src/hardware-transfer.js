import { describeEndpoint, isPhysicalEndpoint } from './audio-capabilities';

export const HARDWARE_TRANSFER_KEY = 'timoxvasio.hardware-transfer.v1';

export const readHardwareTransfer = () => {
    try {
        const plan = JSON.parse(window.localStorage.getItem(HARDWARE_TRANSFER_KEY) || 'null');
        return plan && typeof plan.targetDriverId === 'string' && Array.isArray(plan.routes) ? plan : null;
    } catch (_) { return null; }
};

export const saveHardwareTransfer = plan => {
    try {
        if (plan) window.localStorage.setItem(HARDWARE_TRANSFER_KEY, JSON.stringify(plan));
        else window.localStorage.removeItem(HARDWARE_TRANSFER_KEY);
    } catch (_) { /* A storage failure must not change the audio configuration. */ }
};

export const routesForOtherDrivers = (routes, driverId, endpoints) => routes.filter(route =>
    [route.sourceEndpointId, route.destinationEndpointId].some(endpointId => {
        const port = describeEndpoint(endpointId, endpoints);
        return isPhysicalEndpoint(port) && port.driverId !== driverId;
    }));

export const transferRoutesToDriver = (routes, driver, endpoints) => {
    const available = new Map([...(driver?.inputEndpoints || []), ...(driver?.outputEndpoints || [])]
        .map(endpoint => describeEndpoint(endpoint, endpoints)).map(port => [`${port.direction}:${port.channel}`, port.id]));
    const missing = new Set();
    const mapped = routes.map(route => {
        const next = { ...route };
        for (const field of ['sourceEndpointId', 'destinationEndpointId']) {
            const port = describeEndpoint(route[field], endpoints);
            if (!isPhysicalEndpoint(port)) continue;
            const target = available.get(`${port.direction}:${port.channel}`);
            if (target) next[field] = target;
            else missing.add(`${port.direction} ${port.channel}`);
        }
        return next;
    });
    return { routes: missing.size ? [] : mapped, missing: [...missing] };
};
