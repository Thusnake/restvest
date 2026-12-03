export const initial = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

export const constants = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export const sample = '02000000b6ff0b1b1680a2862a30ca44d346d9e8910d334beb48ca0c0000000000000000'
    + '9d10aa52ee949386ca9385695f04ede270dda20810decd12bc9b048aaab31471'
    + '24d95a5430c31b18fe9f0864';
const words = Uint32Array.from(sample.match(/.{8}/g), word => parseInt(word, 16));
export const tail = words.slice(16);

function rotate(word, by) {
    return (word >>> by) | (word << (32 - by));
}

function compress(state, words) {
    for (let i = 16; i < 64; i++) {
        const x = words[i - 15], y = words[i - 2];
        const low = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3);
        const high = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
        words[i] = words[i - 16] + low + words[i - 7] + high;
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let i = 0; i < 64; i++) {
        const sumE = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
        const sumA = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
        const t1 = (h + sumE + ((e & f) ^ (~e & g)) + constants[i] + words[i]) | 0;
        const t2 = (sumA + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    state[0] += a; state[1] += b; state[2] += c; state[3] += d;
    state[4] += e; state[5] += f; state[6] += g; state[7] += h;
}

// The first 64 bytes never change. Reuse their intermediate state for every attempt.
export const prefix = initial.slice();
const firstBlock = new Uint32Array(64);
firstBlock.set(words.subarray(0, 16));
compress(prefix, firstBlock);

export function reverseBytes(word) {
    return ((word << 24) | ((word & 0xff00) << 8) | ((word >>> 8) & 0xff00) | (word >>> 24)) >>> 0;
}

export function createHasher() {
    const state = new Uint32Array(8);
    const lastBlock = new Uint32Array(64);
    lastBlock.set(tail);
    lastBlock[4] = 0x80000000;
    lastBlock[15] = 80 * 8;
    const secondHashBlock = new Uint32Array(64);
    secondHashBlock[8] = 0x80000000;
    secondHashBlock[15] = 32 * 8;

    return (lane, nonce) => {
        lastBlock[1] = lane;
        lastBlock[3] = reverseBytes(nonce);
        state.set(prefix);
        compress(state, lastBlock);
        secondHashBlock.set(state);
        state.set(initial);
        compress(state, secondHashBlock);
        // The returned view is reused by each attempt.
        return state;
    };
}

export function displayHash(state) {
    return Array.from(state).reverse().map(word => reverseBytes(word).toString(16).padStart(8, '0')).join('');
}
