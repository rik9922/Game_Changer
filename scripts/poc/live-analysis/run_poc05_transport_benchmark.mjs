import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Fastify = require(path.resolve(__dirname, '../../../apps/api/node_modules/fastify'));
const websocket = require(
  path.resolve(__dirname, '../../../apps/api/node_modules/@fastify/websocket')
);

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function summarize(values) {
  if (!values.length) return { count: 0, mean: 0, p50: 0, p95: 0, max: 0 };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    mean: Number((sum / values.length).toFixed(2)),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: Number(Math.max(...values).toFixed(2))
  };
}

function makeFakeFramePayload(byteLen, seq) {
  const buf = Buffer.alloc(byteLen);
  buf.writeUInt32BE(seq, 0);
  buf.writeDoubleBE(performance.now(), 4);
  return buf;
}

async function runTransportTest(
  port,
  { payloadBytes, targetFps, durationMs, rttMs, jitterMs, dropConnAtFrame }
) {
  const url = `ws://127.0.0.1:${port}/poc-stream`;
  const rtts = [];
  let sent = 0;
  let acked = 0;
  let droppedBackpressure = 0;
  let inFlight = false;
  let pendingBuf = null;
  let reconnectMs = null;

  async function openWs() {
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    return ws;
  }

  let ws = await openWs();
  let disconnectTriggered = false;

  const pump = () => {
    if (ws.readyState !== WebSocket.OPEN || inFlight || !pendingBuf) return;
    const toSend = pendingBuf;
    pendingBuf = null;
    inFlight = true;
    sent += 1;
    ws.send(toSend);
  };

  const attachHandlers = (sock) => {
    sock.addEventListener('message', async (ev) => {
      const ack = JSON.parse(String(ev.data));
      inFlight = false;
      acked += 1;
      const now = performance.now();
      if (ack.sentAt) rtts.push(now - ack.sentAt);
      if (dropConnAtFrame && ack.seq === dropConnAtFrame && !disconnectTriggered) {
        disconnectTriggered = true;
        const tDrop = performance.now();
        sock.close();
        inFlight = false;
        ws = await openWs();
        attachHandlers(ws);
        reconnectMs = Number((performance.now() - tDrop).toFixed(2));
      }
      pump();
    });
  };
  attachHandlers(ws);

  const intervalMs = 1000 / targetFps;
  const totalTicks = Math.floor(durationMs / intervalMs);
  for (let i = 1; i <= totalTicks; i += 1) {
    const frame = makeFakeFramePayload(payloadBytes, i);
    const hdr = Buffer.from(
      JSON.stringify({ seq: i, sentAt: performance.now(), rttMs, jitterMs }),
      'utf8'
    );
    const packet = Buffer.alloc(4 + hdr.length + frame.length);
    packet.writeUInt32BE(hdr.length, 0);
    hdr.copy(packet, 4);
    frame.copy(packet, 4 + hdr.length);

    if (inFlight && pendingBuf !== null) {
      droppedBackpressure += 1;
    }
    pendingBuf = packet;
    pump();
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  await new Promise((r) => setTimeout(r, 120));
  ws.close();

  const bandwidthMbps = Number(
    ((acked * payloadBytes * 8) / (durationMs / 1000) / 1_000_000).toFixed(2)
  );
  return {
    payloadKb: Number((payloadBytes / 1024).toFixed(1)),
    targetFps,
    simulatedRttMs: rttMs,
    simulatedJitterMs: jitterMs,
    generatedFrames: totalTicks,
    framesTransmitted: sent,
    framesAcked: acked,
    droppedByLatestWinsBackpressure: droppedBackpressure,
    effectiveFps: Number((acked / (durationMs / 1000)).toFixed(2)),
    estimatedBandwidthMbps: bandwidthMbps,
    ackLatencyMs: summarize(rtts),
    reconnectRecoveryMs: reconnectMs
  };
}

async function main() {
  const app = Fastify({ logger: false });
  await app.register(websocket);

  app.get('/poc-stream', { websocket: true }, (socket) => {
    socket.on('message', (raw) => {
      const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const hdrLen = buf.readUInt32BE(0);
      const meta = JSON.parse(buf.subarray(4, 4 + hdrLen).toString('utf8'));
      const simDelay = Math.max(
        0,
        (meta.rttMs || 0) + (Math.random() * 2 - 1) * (meta.jitterMs || 0)
      );
      setTimeout(() => {
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ seq: meta.seq, sentAt: meta.sentAt, bytes: buf.length }));
        }
      }, simDelay);
    });
  });

  await app.listen({ host: '127.0.0.1', port: 0 });
  const port = app.server.address().port;

  try {
    // Representative JPEG frame sizes from POC-04: ~45 KB (640x480 Q75), ~100 KB (960x540 Q75)
    const loopback480p = await runTransportTest(port, {
      payloadBytes: 46 * 1024,
      targetFps: 15,
      durationMs: 2500,
      rttMs: 0,
      jitterMs: 0,
      dropConnAtFrame: null
    });
    const lanWifi480p = await runTransportTest(port, {
      payloadBytes: 46 * 1024,
      targetFps: 15,
      durationMs: 2500,
      rttMs: 12,
      jitterMs: 4,
      dropConnAtFrame: null
    });
    const degradedWifi540p = await runTransportTest(port, {
      payloadBytes: 100 * 1024,
      targetFps: 15,
      durationMs: 2500,
      rttMs: 55,
      jitterMs: 15,
      dropConnAtFrame: 12
    });
    const congestedWifi540p30fps = await runTransportTest(port, {
      payloadBytes: 100 * 1024,
      targetFps: 30,
      durationMs: 2500,
      rttMs: 75,
      jitterMs: 15,
      dropConnAtFrame: null
    });

    console.log(
      JSON.stringify(
        {
          executedAt: new Date().toISOString(),
          transport: 'Fastify @fastify/websocket binary frame + ACK-paced latest-frame-wins',
          physicalSmartphoneHardwareTest: 'BLOCKED_BY_EXTERNAL_INPUT',
          scenarios: {
            loopback_480p_15fps: loopback480p,
            simulated_wifi_lan_480p_15fps: lanWifi480p,
            simulated_degraded_wifi_540p_reconnect: degradedWifi540p,
            simulated_congested_wifi_540p_30fps_backpressure: congestedWifi540p30fps
          }
        },
        null,
        2
      )
    );
  } finally {
    await app.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
