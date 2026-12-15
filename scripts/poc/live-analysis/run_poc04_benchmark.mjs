import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../..');
const PY_BIN = path.join(REPO_ROOT, '.venv/bin/python');
const SERVER_SCRIPT = path.join(__dirname, 'poc04_worker_stream_server.py');

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function summarize(values) {
  if (!values.length) return { count: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    mean: Number((sum / values.length).toFixed(3)),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: Number(Math.max(...values).toFixed(3))
  };
}

async function generateTestJpeg(width, height) {
  const py = `
import base64, cv2, numpy as np
w, h = ${width}, ${height}
img = np.full((h, w, 3), 235, dtype=np.uint8)
rng = np.random.default_rng(42)
for _ in range(36):
    cx = int(rng.integers(30, w - 30))
    cy = int(rng.integers(30, h - 30))
    rx = int(rng.integers(8, 20))
    ry = int(rng.integers(8, 18))
    cv2.ellipse(img, (cx, cy), (rx, ry), float(rng.integers(0, 180)), 0, 360, (48, 72, 118), -1)
ok, enc = cv2.imencode('.jpg', img, [int(cv2.IMWRITE_JPEG_QUALITY), 80])
assert ok
print(base64.b64encode(enc.tobytes()).decode('ascii'))
`;
  const { stdout } = await execFileAsync(PY_BIN, ['-c', py], { cwd: REPO_ROOT });
  return Buffer.from(stdout.trim(), 'base64');
}

function createFrameReader(sock) {
  let buf = Buffer.alloc(0);
  const waiters = [];

  sock.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 4) {
      const len = buf.readUInt32BE(0);
      if (buf.length < 4 + len) break;
      const body = buf.subarray(4, 4 + len).toString('utf8');
      buf = buf.subarray(4 + len);
      const msg = JSON.parse(body);
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(msg);
    }
  });

  sock.on('close', () => {
    while (waiters.length) {
      waiters.shift().resolve(null);
    }
  });

  return () =>
    new Promise((resolve) => {
      waiters.push({ resolve });
    });
}

function sendFrame(sock, headerObj, payloadBuf) {
  const hdrBuf = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const lenA = Buffer.alloc(4);
  lenA.writeUInt32BE(hdrBuf.length, 0);
  const lenB = Buffer.alloc(4);
  lenB.writeUInt32BE(payloadBuf.length, 0);
  sock.write(Buffer.concat([lenA, hdrBuf, lenB, payloadBuf]));
}

async function runSyncScenario(port, mode, jpegBuf, count) {
  const sha = crypto.createHash('sha256').update(jpegBuf).digest('hex');
  const sock = net.createConnection({ host: '127.0.0.1', port });
  await new Promise((resolve) => sock.once('connect', resolve));
  const readMsg = createFrameReader(sock);

  const e2eList = [];
  const workerList = [];
  const inferList = [];
  const decodeList = [];
  let maxRss = 0;

  const tBatchStart = performance.now();
  for (let i = 1; i <= count; i += 1) {
    const t0 = performance.now();
    sendFrame(sock, { seq: i, mode, sha256: sha, async_latest_wins: false }, jpegBuf);
    const resp = await readMsg();
    const e2eMs = performance.now() - t0;
    if (resp.error) throw new Error(`${mode} frame ${i} error: ${resp.error}`);
    e2eList.push(e2eMs);
    workerList.push(resp.worker_total_ms);
    inferList.push(resp.inference_ms);
    decodeList.push(resp.decode_ms);
    maxRss = Math.max(maxRss, resp.rss_mb);
  }
  const totalSec = (performance.now() - tBatchStart) / 1000;
  sendFrame(sock, { cmd: 'flush' }, Buffer.alloc(0));
  sock.end();

  return {
    mode,
    frameBytes: jpegBuf.length,
    frames: count,
    achievedFps: Number((count / totalSec).toFixed(2)),
    e2eMs: summarize(e2eList),
    workerTotalMs: summarize(workerList),
    inferenceMs: summarize(inferList),
    decodeMs: summarize(decodeList),
    peakRssMb: maxRss
  };
}

async function runBurstBackpressureScenario(port, jpegBuf) {
  const sha = crypto.createHash('sha256').update(jpegBuf).digest('hex');
  const sock = net.createConnection({ host: '127.0.0.1', port });
  await new Promise((resolve) => sock.once('connect', resolve));
  const readMsg = createFrameReader(sock);

  const responses = [];
  let reading = true;
  const readerLoop = (async () => {
    while (reading) {
      const m = await readMsg();
      if (!m) break;
      responses.push(m);
    }
  })();

  // Push 60 frames of slower watershed inference at 30 FPS (every ~33ms)
  const totalPushed = 60;
  for (let i = 1; i <= totalPushed; i += 1) {
    sendFrame(
      sock,
      { seq: i, mode: 'opencv_particle_watershed', sha256: sha, async_latest_wins: true },
      jpegBuf
    );
    await new Promise((r) => setTimeout(r, 33));
  }
  await new Promise((r) => setTimeout(r, 250));
  reading = false;
  sendFrame(sock, { cmd: 'flush' }, Buffer.alloc(0));
  sock.end();
  await readerLoop;

  const processed = responses.length;
  const lastDropCount = responses.at(-1)?.dropped_superseded ?? 0;
  return {
    pushRateFps: 30,
    totalPushed,
    processed,
    droppedSuperseded: lastDropCount,
    unaccounted: totalPushed - processed - lastDropCount,
    workerTotalMs: summarize(responses.map((r) => r.worker_total_ms)),
    peakRssMb: Math.max(...responses.map((r) => r.rss_mb))
  };
}

async function main() {
  const jpg640 = await generateTestJpeg(640, 480);
  const jpg720 = await generateTestJpeg(1280, 720);

  const worker = spawn(PY_BIN, [SERVER_SCRIPT], {
    cwd: REPO_ROOT,
    env: { ...process.env, PYTHONPATH: path.join(REPO_ROOT, 'services') },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const startup = await new Promise((resolve, reject) => {
    let acc = '';
    const onData = (chunk) => {
      acc += chunk.toString();
      const nl = acc.indexOf('\n');
      if (nl !== -1) {
        worker.stdout.off('data', onData);
        resolve(JSON.parse(acc.slice(0, nl)));
      }
    };
    worker.stdout.on('data', onData);
    worker.once('exit', (code) => reject(new Error(`Worker exited early (${code})`)));
  });

  try {
    const scenarioA = await runSyncScenario(startup.port, 'opencv_baseline', jpg640, 60);
    const scenarioB = await runSyncScenario(startup.port, 'opencv_baseline', jpg720, 60);
    const scenarioC = await runSyncScenario(startup.port, 'opencv_particle_watershed', jpg640, 40);
    const scenarioD_cpu = await runSyncScenario(startup.port, 'onnx_cpu', jpg640, 60);
    const scenarioD_coreml = await runSyncScenario(startup.port, 'onnx_coreml', jpg640, 60);
    const scenarioE_burst = await runBurstBackpressureScenario(startup.port, jpg640);

    console.log(
      JSON.stringify(
        {
          executedAt: new Date().toISOString(),
          workerStartup: startup,
          scenarios: {
            A_640x480_opencv_baseline: scenarioA,
            B_1280x720_opencv_baseline: scenarioB,
            C_640x480_particle_watershed: scenarioC,
            D1_640x480_onnx_cpu: scenarioD_cpu,
            D2_640x480_onnx_coreml: scenarioD_coreml,
            E_overload_30fps_latest_wins: scenarioE_burst
          }
        },
        null,
        2
      )
    );
  } finally {
    worker.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    if (!worker.killed) worker.kill('SIGKILL');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
