#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const RESULTS_PATH = path.join(
  REPO_ROOT,
  'implementation/evidence/phase-57/live-fullstack-e2e-results.json'
);
const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const API_PORT = 4017;
const WEB_PORT = 4174;
const CDP_PORT = 9230;
const WEB_BASE = `http://127.0.0.1:${WEB_PORT}`;
const API_BASE = `http://127.0.0.1:${API_PORT}`;

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id !== undefined) {
        const entry = this.pending.get(msg.id);
        if (entry) {
          this.pending.delete(msg.id);
          if (msg.error) entry.reject(new Error(`${entry.method}: ${msg.error.message}`));
          else entry.resolve(msg.result ?? {});
        }
      } else if (msg.method) {
        for (const fn of this.handlers.get(msg.method) ?? []) fn(msg.params ?? {});
      }
    });
  }

  on(method, fn) {
    const list = this.handlers.get(method) ?? [];
    list.push(fn);
    this.handlers.set(method, list);
  }

  async send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ||
          res.exceptionDetails.text ||
          'Chrome evaluation exception'
      );
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function waitUntil(desc, fn, timeoutMs = 15000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  let lastVal = null;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await delay(intervalMs);
  }
  throw new Error(`Timed out waiting for: ${desc} (last=${JSON.stringify(lastVal)})`);
}

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at ${CHROME_PATH}`);
  }

  const testDbUrl =
    process.env.TEST_DATABASE_URL || 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
  const tempVarRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-p57-var-'));
  const tempProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-p57-chrome-'));
  const seedEmail = `e2e-p57-${Date.now()}@local.dev`;
  const seedCredential = crypto.randomBytes(16).toString('hex');
  const sessionSecret = crypto.randomBytes(32).toString('hex');

  const apiEnv = {
    ...process.env,
    NODE_ENV: 'development',
    API_HOST: '127.0.0.1',
    API_PORT: String(API_PORT),
    WEB_ORIGIN: WEB_BASE,
    DATABASE_URL: testDbUrl,
    VAR_ROOT: tempVarRoot,
    SESSION_SECRET: sessionSecret,
    SEED_EMAIL: seedEmail,
    SEED_PASSWORD: seedCredential,
    PYTHON_BIN: path.join(REPO_ROOT, '.venv/bin/python')
  };

  execFileSync('pnpm', ['--filter', '@camera-intel/api', 'db:migrate'], {
    cwd: REPO_ROOT,
    env: apiEnv,
    stdio: 'pipe'
  });
  execFileSync('pnpm', ['--filter', '@camera-intel/api', 'db:seed'], {
    cwd: REPO_ROOT,
    env: apiEnv,
    stdio: 'pipe'
  });

  const apiProc = spawn('node', ['apps/api/dist/server.js'], {
    cwd: REPO_ROOT,
    env: apiEnv,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const apiLogs = [];
  apiProc.stdout.on('data', (d) => apiLogs.push(String(d)));
  apiProc.stderr.on('data', (d) => apiLogs.push(String(d)));

  let previewProc;
  let chromeProc;
  let cdp;

  try {
    await waitForHttp(`${API_BASE}/health/ready`);

    previewProc = spawn(
      'pnpm',
      [
        '--filter',
        '@camera-intel/web',
        'exec',
        'vite',
        'preview',
        '--host',
        '127.0.0.1',
        '--port',
        String(WEB_PORT),
        '--strictPort'
      ],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, VITE_API_TARGET: API_BASE },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    await waitForHttp(`${WEB_BASE}/`);

    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${tempProfile}`,
        '--window-size=1440,900',
        'about:blank'
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not find Chrome CDP page target');
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');

    const pageErrors = [];
    cdp.on('Runtime.exceptionThrown', (params) => {
      pageErrors.push(
        String(params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text)
      );
    });

    // 1. Authenticate against real Fastify + PostgreSQL 17
    await cdp.send('Page.navigate', { url: `${WEB_BASE}/login` });
    await waitUntil('login form ready', () =>
      cdp.eval(`Boolean(document.querySelector('input[type="password"]'))`)
    );

    await cdp.eval(`(() => {
      const setVal = (el, val) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const emailEl = document.querySelector('input[type="email"]');
      const passEl = document.querySelector('input[type="password"]');
      setVal(emailEl, ${JSON.stringify(seedEmail)});
      setVal(passEl, ${JSON.stringify(seedCredential)});
      document.querySelector('button[type="submit"]').click();
      return true;
    })()`);

    await waitUntil('authenticated overview redirect', () =>
      cdp.eval(`window.location.pathname === '/overview'`)
    );

    // 2. Launch server-backed Live Session from /live/setup
    await cdp.send('Page.navigate', { url: `${WEB_BASE}/live/setup` });
    await waitUntil('live setup launch button enabled', () =>
      cdp.eval(`(() => {
        const btn = document.querySelector('[data-testid="live-setup-launch-btn"]');
        return Boolean(btn && !btn.disabled);
      })()`)
    );
    await cdp.eval(`document.querySelector('[data-testid="live-setup-launch-btn"]').click()`);
    const sessionPath = await waitUntil('live workspace URL', () =>
      cdp.eval(
        '/^\\/live\\/session\\/lsn_/.test(window.location.pathname) ? window.location.pathname : null'
      )
    );
    const sessionId = sessionPath.split('/').pop();

    // 3. Start fake hardware camera stream + continuous Python worker inference
    await waitUntil('Start Camera button', () =>
      cdp.eval(
        `Array.from(document.querySelectorAll('button')).some((b) => b.textContent.trim() === 'Start Camera')`
      )
    );
    await cdp.eval(
      `Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Start Camera').click()`
    );

    await waitUntil('fake camera video active & Start Live Analysis enabled', () =>
      cdp.eval(`(() => {
        const v = document.querySelector('video');
        const btn = document.querySelector('[data-testid="start-live-analysis-btn"]');
        return Boolean(v && v.readyState >= 2 && btn && !btn.disabled);
      })()`)
    );

    await cdp.eval(`document.querySelector('[data-testid="start-live-analysis-btn"]').click()`);

    const inferenceSnapshot = await waitUntil(
      'live Python worker inference frames returned with > 0 FPS',
      () =>
        cdp.eval(`(() => {
          const text = document.body.innerText;
          const m = text.match(/Worker Inference FPS\\s+([0-9]+\\.[0-9]+)\\s*FPS/);
          if (!m) return null;
          const fpsVal = Number.parseFloat(m[1]);
          return fpsVal > 0 ? { workerFpsLabel: m[1] + ' FPS', fpsVal } : null;
        })()`),
      15000,
      250
    );

    // 4. Promote still snapshot into P15 media storage
    await cdp.eval(
      `Array.from(document.querySelectorAll('button')).find((b) => b.textContent.includes('Save Snapshot (P15)')).click()`
    );
    await waitUntil(
      'Snapshots 1 after P15 snapshot promotion',
      () => cdp.eval(`document.body.innerText.includes('Snapshots 1')`),
      12000
    );

    // 5. Record optional bounded MediaRecorder clip & upload to P15 Media Library
    await cdp.eval(`document.querySelector('[data-testid="live-record-clip-btn"]').click()`);
    await delay(1600);
    await cdp.eval(`document.querySelector('[data-testid="live-record-clip-btn"]').click()`);
    await waitUntil(
      'Snapshots 2 after bounded live WebM clip upload',
      () => cdp.eval(`document.body.innerText.includes('Snapshots 2')`),
      15000
    );

    // 6. Stop live session & verify PostgreSQL persistence + slot release
    await cdp.eval(
      `Array.from(document.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Stop Session').click()`
    );
    await waitUntil('session summary route', () =>
      cdp.eval(`window.location.pathname.endsWith('/summary')`)
    );

    const serverState = await waitUntil(
      'PostgreSQL live session completed & resource slot released',
      () =>
        cdp.eval(`(async () => {
          const sRes = await fetch('/api/v1/live-sessions/' + ${JSON.stringify(sessionId)});
          const sJson = await sRes.json();
          const sumRes = await fetch('/api/v1/live-sessions/' + ${JSON.stringify(sessionId)} + '/summary');
          const sumJson = await sumRes.json();
          const aRes = await fetch('/api/v1/admin/overview');
          const aJson = await aRes.json();
          const s = sJson.session ?? sJson;
          if (s.status !== 'completed') return null;
          const summary = sumJson.summary ?? s.summary ?? {};
          const heavyBusy = (aJson.resource_slots || []).some((slot) => slot.owner_job_id !== null);
          return {
            sessionStatus: s.status,
            lastEventSeq: s.last_event_seq ?? 0,
            framesProcessed: summary.frames_processed ?? 0,
            heavySlotBusy: heavyBusy,
            totalLiveSessions: aJson.counts?.total_live_sessions ?? 0,
            mediaAssetsCount: aJson.counts?.media_assets ?? 0
          };
        })()`),
      10000
    );

    // 7. Open /admin Console against live PostgreSQL backend
    await cdp.send('Page.navigate', { url: `${WEB_BASE}/admin` });
    await waitUntil('admin console rendered', () =>
      cdp.eval(`document.body.innerText.includes('Admin console overview')`)
    );

    const result = {
      schemaVersion: 'p57.live_fullstack_e2e.v1',
      executedAtUtc: new Date().toISOString(),
      passed:
        pageErrors.length === 0 &&
        serverState.sessionStatus === 'completed' &&
        serverState.framesProcessed > 0 &&
        serverState.lastEventSeq > 0 &&
        !serverState.heavySlotBusy,
      sessionId,
      inferenceSnapshot,
      snapshotsAndClipsCount: 2,
      serverState,
      pageErrors
    };

    fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
    fs.writeFileSync(RESULTS_PATH, `${JSON.stringify(result, null, 2)}\n`);
    console.log('Full-stack live E2E passed:', JSON.stringify(result, null, 2));
    if (!result.passed) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('Full-stack E2E failed:', err);
    console.error('Recent API logs:\n', apiLogs.slice(-20).join(''));
    process.exitCode = 1;
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {}
    }
    for (const proc of [chromeProc, previewProc, apiProc]) {
      if (proc?.pid) {
        try {
          process.kill(-proc.pid, 'SIGKILL');
        } catch {}
      }
    }
    try {
      fs.rmSync(tempProfile, { recursive: true, force: true });
      fs.rmSync(tempVarRoot, { recursive: true, force: true });
    } catch {}
  }
  process.exit(process.exitCode ?? 0);
}

main();
