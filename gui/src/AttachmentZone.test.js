import { clearAttachmentZones } from './AttachmentZone';

const block = (id, x, y, height = 100) => ({ id, position: { x, y }, measured: { width: 300, height } });
const zone = (parentId, height) => ({ id: `attachment-zone:${parentId}`, type: 'attachment-zone', parentId,
    position: { x: 20, y: 104 }, style: { width: 260, height } });

test('a zone pushes the blocks it covers under it, one after the other, and leaves the others', () => {
    const moved = clearAttachmentZones([
        block('host', 0, 0), zone('host', 136),
        block('under', 0, 150), block('next', 0, 260),
        block('aside', 400, 150), block('above', 0, -200),
    ]);
    expect(moved.get('under')).toEqual({ x: 0, y: 240 });
    expect(moved.get('next')).toEqual({ x: 0, y: 340 });
    expect(moved.has('aside')).toBe(false);
    expect(moved.has('above')).toBe(false);
    expect(moved.has('host')).toBe(false);
});

test('nothing moves when no zone covers a block', () => {
    expect(clearAttachmentZones([block('host', 0, 0), zone('host', 136), block('far', 0, 400)]).size).toBe(0);
});
