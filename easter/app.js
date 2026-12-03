const start = document.querySelector('#start');
const stop = document.querySelector('#stop');
const difficulty = document.querySelector('#difficulty');
const attempts = document.querySelector('#attempts');
const rate = document.querySelector('#rate');
const elapsed = document.querySelector('#elapsed');
const matches = document.querySelector('#matches');
const engines = document.querySelector('#engines');
const status = document.querySelector('#status');
const hash = document.querySelector('#hash');
const runDuration = 30_000;
const now = () => performance.timeOrigin + performance.now();
const reports = [];
let started;
let interval;
let timeout;
let gpuStatus;

// The custom domain serves both HTTP and HTTPS. GPU access requires a secure context.
if (location.protocol === 'http:' && location.hostname === 'vest.rest') {
    const secureUrl = new URL(location.href);
    secureUrl.protocol = 'https:';
    location.replace(secureUrl);
} else if (globalThis.Worker) {
    start.disabled = false;
} else {
    status.textContent = 'Open this page in a browser with Web Worker support.';
}

function render() {
    const activeCpus = reports.filter(report => report.engine === 'cpu' && report.worker).length;
    const total = reports.reduce((sum, report) => sum + report.attempts, 0);
    const found = reports.reduce((sum, report) => sum + report.matches, 0);
    const seconds = Math.min(now() - started, runDuration) / 1000;
    const hashesPerSecond = seconds ? Math.round(total / seconds) : 0;
    attempts.textContent = total.toLocaleString();
    rate.textContent = hashesPerSecond.toLocaleString();
    elapsed.textContent = seconds.toFixed(1);
    matches.textContent = found.toLocaleString();
    engines.textContent = `${activeCpus.toLocaleString()} CPU workers · ${gpuStatus}`;
}

function finish(message) {
    const restoreFocus = document.activeElement === stop;
    clearInterval(interval);
    clearTimeout(timeout);
    if (gpuStatus === 'GPU active') gpuStatus = 'GPU used';
    if (gpuStatus === 'Starting GPU…') gpuStatus = 'GPU did not start';
    render();
    for (const { worker } of reports) worker?.terminate();
    reports.length = 0;
    difficulty.disabled = false;
    stop.hidden = true;
    start.disabled = false;
    status.textContent = message;
    if (restoreFocus && !document.hidden) start.focus();
}

function launch(engine, lane, stride, deadline) {
    let worker;
    try {
        worker = new Worker('./hash-worker.js', { type: 'module' });
    } catch {
        if (engine === 'gpu') gpuStatus = 'GPU unavailable';
        return;
    }
    const report = { engine, worker, attempts: 0, matches: 0 };
    reports.push(report);
    const failed = () => {
        worker.terminate();
        report.worker = undefined;
        if (engine === 'gpu') gpuStatus = 'GPU unavailable';
        if (!reports.some(report => report.worker)) finish('No hashing workers are available.');
    };
    worker.addEventListener('error', failed);
    worker.addEventListener('message', ({ data }) => {
        if (data.unavailable) {
            failed();
        } else if (data.ready) {
            gpuStatus = 'GPU active';
        } else {
            report.attempts = data.attempts;
            report.matches = data.matches;
            if (data.hash) {
                hash.textContent = data.hash;
                hash.hidden = false;
            }
        }
    });
    worker.postMessage({ engine, lane, stride, deadline, difficulty: Number(difficulty.value) });
}

start.addEventListener('click', () => {
    const cpuCount = navigator.hardwareConcurrency || 1;
    const gpuAvailable = Boolean(navigator.gpu);
    // A power-of-two stride keeps worker lanes distinct even after unsigned wraparound.
    const stride = 2 ** Math.ceil(Math.log2(cpuCount + 1));
    const firstLane = Math.floor(Math.random() * 2 ** 32);
    const lane = offset => (firstLane + offset) >>> 0;
    gpuStatus = gpuAvailable ? 'Starting GPU…' : 'GPU unavailable';
    started = now();
    start.disabled = true;
    difficulty.disabled = true;
    stop.hidden = false;
    stop.focus();
    hash.hidden = true;
    status.textContent = 'Hashing…';
    const deadline = started + runDuration;
    if (gpuAvailable) launch('gpu', lane(cpuCount), stride, deadline);
    for (let i = 0; i < cpuCount; i++) launch('cpu', lane(i), stride, deadline);
    if (!reports.length) {
        finish('No hashing workers are available.');
        return;
    }
    render();
    interval = setInterval(render, 250);
    timeout = setTimeout(() => finish('30-second run complete.'), Math.max(0, deadline - now()));
});
stop.addEventListener('click', () => finish('Hashing stopped.'));
document.addEventListener('visibilitychange', () => {
    if (document.hidden && reports.length) finish('Hashing stopped when the tab was hidden.');
});
window.addEventListener('pagehide', () => {
    if (reports.length) finish('Hashing stopped.');
});
