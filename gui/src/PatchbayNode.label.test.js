import { networkClientTitle } from './PatchbayNode';

test('the network client node names its protocol and state', () => {
    expect(networkClientTitle({ protocol: 'rtp', state: 'running' })).toBe('RTP active');
    expect(networkClientTitle({ state: 'waiting_clock' })).toBe('PWAR waiting clock');
    expect(networkClientTitle({ protocol: 'pwar', state: 'stopped' })).toBe('PWAR stopped');
});
