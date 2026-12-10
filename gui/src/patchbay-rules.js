export const meterPeakDbfs = meter => meter?.displayPeakDbfs ?? meter?.peakDbfs;

// The engine says which points can be connected: a listed point only if available. Kinds it does not list
// (native audio, the test source) keep their own rules. Without connectionPoints nothing is restricted.
export const connectionPointAvailability = connectionPoints => {
    const points = connectionPoints && new Map(connectionPoints.map(point => [point.endpointId, point]));
    return id => !points || (points.has(id) ? points.get(id).state === 'available' : !/^(virtual|physical|wasapi):/.test(id));
};
