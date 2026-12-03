import { placeCableLabel } from './patchbay-label-layout';

test('moves a colliding label to a free segment or tethers it beside the cable', () => {
    const anchor = { x: 120, y: 80 };
    const size = { width: 60, height: 20 };
    const occupied = [{ ...anchor, ...size }];
    expect(placeCableLabel(anchor, size, [{ x: 150, y: 80 }, { x: 190, y: 80 }], occupied))
        .toEqual({ x: 190, y: 80, tether: 0 });
    expect(placeCableLabel(anchor, size, [], occupied)).toEqual({ x: 120, y: 56, tether: -24 });
});
