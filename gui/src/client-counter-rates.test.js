import { clientCounterRates } from './client-counter-rates';

test('uses elapsed time and leaves gaps for missing samples or counter resets', () => {
    const client = { pid: 42, processName: 'scsynth.exe' };
    const samples = [50, 550, null, 1500, 2000, 4, 504].map((callbackCount, index) => ({
        time: 10000 + index * 5000,
        clientCounters: [{ ...client, driverId: 'other', callbackCount: 12345 },
            ...(callbackCount === null ? [] : [{ ...client, driverId: 'asio', callbackCount }])]
    }));
    const rates = clientCounterRates(samples, 'asio', client, 'callbackCount');
    expect(rates.map(point => point.value)).toEqual([null, 100, null, null, 100, null, 100]);
    expect(rates.filter(point => point.breakLine).map(point => point.time)).toEqual([35000]);
});
