// QR code of a short text: byte mode, error correction M, versions 1 to 6 (ISO/IEC 18004).
// Per version: data codewords per block, and error correction codewords per block.
const versions = [
    { blocks: [16], correction: 10 }, { blocks: [28], correction: 16 }, { blocks: [44], correction: 26 },
    { blocks: [32, 32], correction: 18 }, { blocks: [43, 43], correction: 24 }, { blocks: [27, 27, 27, 27], correction: 16 }
];
const exponent = new Array(512), logarithm = new Array(256);
for (let index = 0, value = 1; index < 255; ++index) {
    exponent[index] = exponent[index + 255] = value;
    logarithm[value] = index;
    value = (value << 1) ^ (value & 128 ? 0x11d : 0);
}
const multiply = (a, b) => a && b ? exponent[logarithm[a] + logarithm[b]] : 0;

function correctionWords(data, count) {
    let generator = [1];
    for (let index = 0; index < count; ++index) {
        const next = new Array(generator.length + 1).fill(0);
        generator.forEach((value, place) => {
            next[place] ^= value;
            next[place + 1] ^= multiply(value, exponent[index]);
        });
        generator = next;
    }
    const rest = [...data, ...new Array(count).fill(0)];
    for (let index = 0; index < data.length; ++index) {
        const factor = rest[index];
        if (factor) generator.forEach((value, place) => { rest[index + place] ^= multiply(value, factor); });
    }
    return rest.slice(data.length);
}

const masks = [
    (row, column) => (row + column) % 2 === 0, row => row % 2 === 0, (_row, column) => column % 3 === 0,
    (row, column) => (row + column) % 3 === 0, (row, column) => (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0,
    (row, column) => row * column % 2 + row * column % 3 === 0, (row, column) => (row * column % 2 + row * column % 3) % 2 === 0,
    (row, column) => ((row + column) % 2 + row * column % 3) % 2 === 0
];

function penalty(cells) {
    const size = cells.length;
    let score = 0, dark = 0;
    const lines = [...cells, ...cells.map((_row, column) => cells.map(row => row[column]))];
    for (const line of lines) {
        const text = line.map(Number).join('');
        for (const run of text.match(/0{5,}|1{5,}/g) || []) score += run.length - 2;
        for (const pattern of ['10111010000', '00001011101'])
            for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40;
    }
    for (let row = 0; row < size; ++row) for (let column = 0; column < size; ++column) {
        if (cells[row][column]) ++dark;
        if (row && column && cells[row][column] === cells[row - 1][column] && cells[row][column] === cells[row][column - 1] &&
            cells[row][column] === cells[row - 1][column - 1]) score += 3;
    }
    return score + Math.floor(Math.abs(dark / size / size * 20 - 10)) * 10;
}

// Rows of true (dark) and false cells, without the quiet zone.
export function qrCode(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const index = versions.findIndex(({ blocks }) => bytes.length + 2 <= blocks.reduce((sum, count) => sum + count));
    if (index < 0) throw new Error('Text too long for this QR code');
    const { blocks, correction } = versions[index];
    const capacity = blocks.reduce((sum, count) => sum + count);

    let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map(byte => byte.toString(2).padStart(8, '0')).join('');
    bits += '0'.repeat(Math.min(4, capacity * 8 - bits.length));
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
    const words = bits.match(/.{8}/g).map(byte => parseInt(byte, 2));
    for (let pad = 0xec; words.length < capacity; pad ^= 0xec ^ 0x11) words.push(pad);
    let start = 0;
    const data = blocks.map(count => words.slice(start, start += count));
    const checks = data.map(block => correctionWords(block, correction));
    const interleave = parts => parts[0].flatMap((_word, place) => parts.map(part => part[place]));
    const stream = [...interleave(data), ...interleave(checks)].map(word => word.toString(2).padStart(8, '0')).join('');

    const size = 21 + index * 4;
    const cells = Array.from({ length: size }, () => new Array(size).fill(null));
    const finder = (top, left) => {
        for (let row = -1; row <= 7; ++row) for (let column = -1; column <= 7; ++column) {
            if (cells[top + row]?.[left + column] === undefined) continue;
            const ring = Math.max(Math.abs(row - 3), Math.abs(column - 3));
            cells[top + row][left + column] = ring !== 2 && ring !== 4;
        }
    };
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    if (index) for (let row = -2; row <= 2; ++row) for (let column = -2; column <= 2; ++column)
        cells[size - 7 + row][size - 7 + column] = Math.max(Math.abs(row), Math.abs(column)) !== 1;
    for (let place = 8; place < size - 8; ++place) cells[6][place] = cells[place][6] = place % 2 === 0;
    const format = (target, mask) => {
        let value = mask << 10; // level M is 00
        for (let bit = 14; bit >= 10; --bit) if ((value >> bit) & 1) value ^= 0x537 << (bit - 10);
        value = ((mask << 10) | value) ^ 0x5412;
        for (let bit = 0; bit < 15; ++bit) {
            const dark = ((value >> bit) & 1) === 1;
            target[bit < 6 ? bit : bit < 8 ? bit + 1 : size - 15 + bit][8] = dark;
            target[8][bit < 8 ? size - 1 - bit : bit === 8 ? 7 : 14 - bit] = dark;
        }
        target[size - 8][8] = true;
    };
    format(cells, 0); // reserves the cells

    const free = [];
    for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
        if (right === 6) --right;
        for (let step = 0; step < size; ++step) for (const column of [right, right - 1]) {
            const row = up ? size - 1 - step : step;
            if (cells[row][column] === null) free.push([row, column]);
        }
    }
    return masks.map((mask, number) => {
        const next = cells.map(row => [...row]);
        free.forEach(([row, column], place) => { next[row][column] = (stream[place] === '1') !== mask(row, column); });
        format(next, number);
        return { cells: next, score: penalty(next) };
    }).reduce((best, item) => item.score < best.score ? item : best).cells;
}
