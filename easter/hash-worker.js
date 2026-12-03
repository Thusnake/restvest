// 80-byte sample header from developer.bitcoin.org/reference/block_chain.html#block-headers.
const sample = '02000000b6ff0b1b1680a2862a30ca44d346d9e8910d334beb48ca0c0000000000000000'
    + '9d10aa52ee949386ca9385695f04ede270dda20810decd12bc9b048aaab31471'
    + '24d95a5430c31b18fe9f0864';

self.addEventListener('message', async ({ data: difficulty }) => {
    const header = Uint8Array.from(sample.match(/../g), byte => parseInt(byte, 16));
    const fields = new DataView(header.buffer);
    // Bitcoin displays the digest in reverse byte order.
    const wholeBytes = Math.floor(difficulty / 8);
    const remainingBits = difficulty % 8;
    const start = performance.now();
    let lastReport = start;
    let attempts = 0;
    let nonce = crypto.getRandomValues(new Uint32Array(1))[0];

    while (true) {
        fields.setUint32(76, nonce, true);
        const first = await crypto.subtle.digest('SHA-256', header);
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', first)).reverse();
        attempts++;
        const now = performance.now();
        const elapsed = now - start;
        const meetsTarget = digest.subarray(0, wholeBytes).every(byte => byte === 0)
            && digest[wholeBytes] < 2 ** (8 - remainingBits);

        if (meetsTarget) {
            const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
            self.postMessage({ attempts, elapsed, hash, nonce, done: true });
            return;
        }
        const done = elapsed >= 30_000;
        if (done || now - lastReport >= 150) {
            self.postMessage({ attempts, elapsed, done });
            if (done) return;
            lastReport = now;
        }
        nonce = (nonce + 1) >>> 0;
    }
});
