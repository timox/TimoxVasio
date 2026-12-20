const types = {
    cc: ['Control change'], note: ['Note on', 'Note off'], on: ['Note on'], off: ['Note off'],
    f8: ['Timing clock'], clock: ['Timing clock'], start: ['Start'], stop: ['Stop'],
    continue: ['Continue'], sysex: ['System exclusive'], pc: ['Program change'], pitch: ['Pitch bend']
};

function criterion(term) {
    const [, field, op, value] = term.match(/^(\w+)(!?=)(\w+)$/) || [];
    let test;
    if (field === 'message' && Object.hasOwn(types, value)) test = row => types[value].includes(row.type);
    if (field === 'sens' && ['in', 'send'].includes(value)) test = row => row.port.sent === (value === 'send');
    const max = { canal: 16, code: 255, data: 127, valeur: 127 };
    const number = Number(value);
    if (Object.hasOwn(max, field) && /^(0x[0-9a-f]+|[0-9]+)$/.test(value) &&
        number <= max[field] && number >= (field === 'canal' ? 1 : 0)) {
        test = row => {
            const word = row.words?.[0] >>> 0;
            const family = word >>> 28;
            const status = (word >>> 16) & 255;
            if (field === 'canal') return row.channel === number;
            if (family !== 1 && family !== 2) return false;
            if (field === 'code') return status === number;
            const size = family === 2 ? ([12, 13].includes(status >>> 4) ? 1 : 2)
                : status === 242 ? 2 : [241, 243].includes(status) ? 1 : 0;
            return field === 'data' ? size >= 1 && ((word >>> 8) & 127) === number
                : size === 2 && (word & 127) === number;
        };
    }
    if (!test) throw new Error('Unknown filter · ' + term);
    return op === '=' ? test : row => !test(row);
}

export function filterMidi(rows, expression) {
    const query = expression.trim().toLowerCase();
    if (!query || query === 'all') return { rows };
    try {
        const tests = query.split(/\s+/).map(criterion);
        return { rows: rows.filter(row => tests.every(test => test(row))) };
    } catch (error) { return { rows: [], error: error.message }; }
}
