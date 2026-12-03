import { createHasher, displayHash, reverseBytes } from './sha256.js';
import { createGpuScanner } from './gpu.js';

const nonceRange = 2 ** 32;
const now = () => performance.timeOrigin + performance.now();
const hasher = createHasher();

function runCpu(lane, stride, target, deadline) {
    let nonce = 0;
    let attempts = 0;
    let matches = 0;
    let hash;
    let reportAt = now() + 250;
    while (now() < deadline) {
        const end = Math.min(nonce + 1024, nonceRange);
        while (nonce < end) {
            const digest = hasher(lane, nonce++);
            if (reverseBytes(digest[7]) < target) {
                matches++;
                hash = displayHash(digest);
            }
        }
        if (nonce === nonceRange) {
            lane = (lane + stride) >>> 0;
            nonce = 0;
        }
        attempts += 1024;
        if (now() >= reportAt) {
            self.postMessage({ attempts, matches, hash });
            reportAt = now() + 250;
        }
    }
    self.postMessage({ attempts, matches, hash });
}

async function runGpu(lane, stride, target, deadline) {
    const gpu = await createGpuScanner();
    if (!gpu) {
        self.postMessage({ unavailable: true });
        return;
    }
    try {
        self.postMessage({ ready: true });
        let nonce = 0;
        let attempts = 0;
        let matches = 0;
        let hash;
        let batch = gpu.minBatch * 64;
        let reportAt = now() + 250;
        while (now() < deadline) {
            const size = Math.min(batch, nonceRange - nonce);
            const started = now();
            const result = await gpu.scan(lane, nonce, target, size);
            if (result.matches) {
                const digest = hasher(lane, nonce + result.firstMatch);
                if (reverseBytes(digest[7]) >= target || result.firstMatch >= size) {
                    throw new Error('GPU result did not match the target');
                }
                matches += result.matches;
                hash = displayHash(digest);
            }
            attempts += size;
            nonce += size;
            if (nonce === nonceRange) {
                lane = (lane + stride) >>> 0;
                nonce = 0;
            }
            // Keep dispatches large enough for throughput and short enough for responsive stop.
            const duration = now() - started;
            if (duration < 25 && batch * 2 <= gpu.maxBatch) batch *= 2;
            if (duration > 75 && batch > gpu.minBatch) batch /= 2;
            if (now() >= reportAt) {
                self.postMessage({ attempts, matches, hash });
                reportAt = now() + 250;
            }
        }
        self.postMessage({ attempts, matches, hash });
    } finally {
        gpu.close();
    }
}

self.addEventListener('message', async ({ data: { engine, lane, stride, difficulty, deadline } }) => {
    const target = 2 ** (32 - difficulty);
    try {
        // Each worker varies a different input word and traverses its own nonce range.
        if (engine === 'gpu') await runGpu(lane, stride, target, deadline);
        else runCpu(lane, stride, target, deadline);
    } catch (error) {
        console.error(error);
        self.postMessage({ unavailable: true });
    } finally {
        self.close();
    }
});
