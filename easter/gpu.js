import { constants, initial, prefix, tail } from './sha256.js';

const workgroupSize = 128;
const unsigned = words => Array.from(words, word => `${word}u`).join(',');

const shader = /* wgsl */ `
const K = array<u32, 64>(${unsigned(constants)});
const INITIAL = array<u32, 8>(${unsigned(initial)});
const PREFIX = array<u32, 8>(${unsigned(prefix)});

struct Job { lane: u32, nonce: u32, threshold: u32 }
struct Result { matches: atomic<u32>, firstMatch: atomic<u32> }
@group(0) @binding(0) var<storage, read> job: Job;
@group(0) @binding(1) var<storage, read_write> result: Result;

fn rotate(word: u32, by: u32) -> u32 {
    return (word >> by) | (word << (32u - by));
}

fn reverseBytes(word: u32) -> u32 {
    return (word << 24u) | ((word & 0xff00u) << 8u) | ((word >> 8u) & 0xff00u) | (word >> 24u);
}

fn compress(state: array<u32, 8>, block: array<u32, 16>) -> array<u32, 8> {
    var w = block;
    var a = state[0]; var b = state[1]; var c = state[2]; var d = state[3];
    var e = state[4]; var f = state[5]; var g = state[6]; var h = state[7];
    for (var i = 0u; i < 64u; i++) {
        let slot = i & 15u;
        if (i >= 16u) {
            let x = w[(i - 15u) & 15u];
            let y = w[(i - 2u) & 15u];
            let low = rotate(x, 7u) ^ rotate(x, 18u) ^ (x >> 3u);
            let high = rotate(y, 17u) ^ rotate(y, 19u) ^ (y >> 10u);
            w[slot] += low + w[(i - 7u) & 15u] + high;
        }
        let sumE = rotate(e, 6u) ^ rotate(e, 11u) ^ rotate(e, 25u);
        let sumA = rotate(a, 2u) ^ rotate(a, 13u) ^ rotate(a, 22u);
        let t1 = h + sumE + ((e & f) ^ (~e & g)) + K[i] + w[slot];
        let t2 = sumA + ((a & b) ^ (a & c) ^ (b & c));
        h = g; g = f; f = e; e = d + t1;
        d = c; c = b; b = a; a = t1 + t2;
    }
    return array<u32, 8>(state[0] + a, state[1] + b, state[2] + c, state[3] + d,
                          state[4] + e, state[5] + f, state[6] + g, state[7] + h);
}

@compute @workgroup_size(${workgroupSize})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
    var block: array<u32, 16>;
    block[0] = ${tail[0]}u;
    block[1] = job.lane;
    block[2] = ${tail[2]}u;
    block[3] = reverseBytes(job.nonce + id.x);
    block[4] = 0x80000000u;
    block[15] = 640u;
    let first = compress(PREFIX, block);

    var padded: array<u32, 16>;
    for (var i = 0u; i < 8u; i++) { padded[i] = first[i]; }
    padded[8] = 0x80000000u;
    padded[15] = 256u;
    let digest = compress(INITIAL, padded);
    if (reverseBytes(digest[7]) < job.threshold) {
        atomicAdd(&result.matches, 1u);
        atomicMin(&result.firstMatch, id.x);
    }
}
`;

export async function createGpuScanner() {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter || adapter.info?.isFallbackAdapter) return;
    const device = await adapter.requestDevice();
    try {
        const pipeline = await device.createComputePipelineAsync({
            layout: 'auto', compute: { module: device.createShaderModule({ code: shader }), entryPoint: 'main' },
        });
        const job = device.createBuffer({ size: 12, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
        const result = device.createBuffer({ size: 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST });
        const readback = device.createBuffer({ size: 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const bindings = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
            { binding: 0, resource: { buffer: job } }, { binding: 1, resource: { buffer: result } },
        ] });
        const parameters = new Uint32Array(3);
        const emptyResult = new Uint32Array([0, 0xffffffff]);
        return {
            minBatch: workgroupSize,
            maxBatch: workgroupSize * Math.min(8192, device.limits.maxComputeWorkgroupsPerDimension),
            close: () => device.destroy(),
            async scan(lane, nonce, target, attempts) {
                parameters.set([lane, nonce, target]);
                device.queue.writeBuffer(job, 0, parameters);
                device.queue.writeBuffer(result, 0, emptyResult);
                const commands = device.createCommandEncoder();
                const pass = commands.beginComputePass();
                pass.setPipeline(pipeline);
                pass.setBindGroup(0, bindings);
                pass.dispatchWorkgroups(attempts / workgroupSize);
                pass.end();
                commands.copyBufferToBuffer(result, 0, readback, 0, 8);
                device.queue.submit([commands.finish()]);
                await readback.mapAsync(GPUMapMode.READ);
                const [matches, firstMatch] = new Uint32Array(readback.getMappedRange());
                readback.unmap();
                return { matches, firstMatch };
            },
        };
    } catch (error) {
        device.destroy();
        throw error;
    }
}
