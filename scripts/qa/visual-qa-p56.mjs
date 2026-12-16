#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SCREENSHOT_DIR = path.join(REPO_ROOT, 'implementation/evidence/phase-56/screenshots');
const RESULTS_PATH = path.join(
  REPO_ROOT,
  'implementation/evidence/phase-56/visual-qa-results.json'
);

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PREVIEW_PORT = 4173;
const CDP_PORT = 9229;
const BASE_URL = `http://127.0.0.1:${PREVIEW_PORT}`;

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 1000, mobile: false, deviceScaleFactor: 1 },
  { name: 'desktop-1280', width: 1280, height: 800, mobile: false, deviceScaleFactor: 1 },
  { name: 'tablet-landscape', width: 1024, height: 768, mobile: false, deviceScaleFactor: 1 },
  { name: 'tablet-portrait', width: 768, height: 1024, mobile: false, deviceScaleFactor: 1 },
  { name: 'mobile-390', width: 390, height: 844, mobile: true, deviceScaleFactor: 2 },
  { name: 'mobile-360', width: 360, height: 800, mobile: true, deviceScaleFactor: 2 }
];

const THEMES = ['light', 'dark'];

const ROUTES = [
  { slug: 'landing', route: '/', auth: false, captureScreenshot: true },
  { slug: 'login', route: '/login', auth: false, captureScreenshot: false },
  { slug: 'public-task-packs', route: '/task-packs', auth: false, captureScreenshot: false },
  { slug: 'overview', route: '/overview', auth: true, captureScreenshot: true },
  { slug: 'live', route: '/live', auth: true, captureScreenshot: true },
  { slug: 'analyze', route: '/projects/prj-qa/analyze', auth: true, captureScreenshot: false },
  { slug: 'media', route: '/projects/prj-qa/media', auth: true, captureScreenshot: false },
  { slug: 'datasets', route: '/projects/prj-qa/datasets', auth: true, captureScreenshot: false },
  { slug: 'settings-team', route: '/settings/team', auth: true, captureScreenshot: false },
  { slug: 'admin', route: '/admin', auth: true, captureScreenshot: true },
  { slug: 'pair', route: '/pair', auth: true, captureScreenshot: true }
];

const MOCK_NOW = '2026-12-16T15:00:00.000Z';

function buildMockPayload(urlStr, authEnabled) {
  const url = new URL(urlStr);
  const p = url.pathname;

  if (p === '/health/ready') {
    return {
      status: 'ready',
      checks: {
        database: { status: 'ok' },
        migrations: { status: 'ok' },
        media_storage: { status: 'ok' },
        disk_space: { status: 'ok' }
      },
      timestamp: MOCK_NOW
    };
  }

  if (p === '/api/v1/node') {
    return {
      node_name: 'CIP-QA-NODE',
      version: '1.0.0',
      environment: 'test',
      storage: { writable: true, free_bytes: 200e9, threshold_bytes: 2e9 },
      capabilities: {
        media_ingest: true,
        local_auth: true,
        vision_worker_connected: true
      },
      timestamp: MOCK_NOW
    };
  }

  if (p === '/api/v1/node/diagnostics') {
    return {
      node_name: 'CIP-QA-NODE',
      version: '1.0.0',
      environment: 'test',
      uptime_seconds: 320,
      node_version: process.version,
      memory: { rss_bytes: 180e6, heap_used_bytes: 64e6 },
      database: { status: 'ok', latency_ms: 2.4 },
      migrations: { status: 'ok', applied_count: 22 },
      media_storage: { writable: true, free_bytes: 200e9, threshold_bytes: 2e9 },
      worker: { heartbeat_status: 'healthy', last_seen_at: MOCK_NOW, pid: 1234 },
      timestamp: MOCK_NOW
    };
  }

  if (p === '/api/v1/system/setup-status') {
    return { needs_setup: false, node_env: 'test' };
  }

  if (p === '/api/v1/auth/status') {
    return authEnabled
      ? {
          authenticated: true,
          user: {
            id: 'usr-qa',
            email: 'qa@local.node',
            display_name: 'QA Operator',
            status: 'active'
          },
          csrf_token: 'qa-csrf-token'
        }
      : { authenticated: false, user: null, csrf_token: null };
  }

  if (p === '/api/v1/workspaces') {
    return {
      workspaces: [
        {
          id: 'ws-qa',
          name: 'QA Inspection Lab',
          role: 'owner',
          created_at: MOCK_NOW
        }
      ]
    };
  }

  if (/^\/api\/v1\/workspaces\/[^/]+\/projects$/.test(p)) {
    return {
      projects: [
        {
          id: 'prj-qa',
          workspace_id: 'ws-qa',
          name: 'Granular Particle Batch',
          description: 'Calibrated surface and particle inspection project.',
          status: 'active',
          created_at: MOCK_NOW,
          updated_at: MOCK_NOW
        }
      ]
    };
  }

  if (/^\/api\/v1\/workspaces\/[^/]+\/members$/.test(p)) {
    return {
      members: [
        {
          user_id: 'usr-qa',
          email: 'qa@local.node',
          display_name: 'QA Operator',
          role: 'owner',
          status: 'active',
          joined_at: MOCK_NOW
        }
      ]
    };
  }

  if (/^\/api\/v1\/workspaces\/[^/]+\/devices$/.test(p)) {
    return {
      devices: [
        {
          id: 'dev-qa-1',
          workspace_id: 'ws-qa',
          name: 'Workstation FaceTime HD',
          device_type: 'laptop_camera',
          status: 'active',
          last_seen_at: MOCK_NOW,
          created_at: MOCK_NOW
        }
      ]
    };
  }

  if (/^\/api\/v1\/workspaces\/[^/]+\/task-packs$/.test(p)) {
    return {
      task_packs: [
        {
          id: 'particle-inspection',
          name: 'Particle Inspection',
          version: '1.2.0',
          status: 'active',
          enabled: true,
          live_supported: true
        }
      ]
    };
  }

  if (p === '/api/v1/task-packs') {
    return {
      task_packs: [
        {
          id: 'particle-inspection',
          slug: 'particle-inspection',
          name: 'Particle Inspection',
          latest_version: '1.2.0',
          status: 'approved',
          live_capable: true,
          supported_domains: ['Materials & Particle QC'],
          description: 'Contour segmentation and calibrated size metrics.'
        }
      ]
    };
  }

  if (p === '/api/v1/admin/overview') {
    return {
      authorized_workspace_ids: ['ws-qa'],
      counts: {
        workspaces: 1,
        projects: 1,
        users: 2,
        active_devices: 1,
        media_assets: 12,
        active_jobs: 0,
        active_live_sessions: 0,
        total_live_sessions: 3,
        audit_events_24h: 18
      },
      resource_slots: [
        {
          slot_key: 'heavy_gpu_or_cpu_slot_1',
          owner_job_id: null,
          owner_job_kind: null,
          lease_expires_at: null
        }
      ],
      policy: {
        require_signed_model_deployments: true,
        max_concurrent_heavy_jobs: 1
      },
      generated_at: MOCK_NOW
    };
  }

  if (p === '/api/v1/admin/live-sessions' || /\/live-sessions$/.test(p)) {
    return { sessions: [], live_sessions: [], total: 0 };
  }
  if (/\/assets$/.test(p)) return { assets: [], total: 0 };
  if (/\/analysis-jobs$/.test(p)) return { jobs: [] };
  if (/\/datasets$/.test(p)) return { datasets: [] };
  if (/\/capture-sessions$/.test(p)) return { sessions: [], capture_sessions: [] };
  if (/\/calibration-profiles$/.test(p)) return { profiles: [], calibration_profiles: [] };
  if (/\/training-jobs$/.test(p)) return { jobs: [], training_jobs: [] };
  if (/\/trained-models$/.test(p)) return { models: [] };
  if (/\/models$/.test(p)) return { models: [] };
  if (/\/model-deployments$/.test(p)) return { deployments: [] };
  if (/\/audit-events$/.test(p)) return { events: [], audit_events: [] };
  if (/\/quality-profiles$/.test(p)) return { profiles: [] };
  if (/\/restoration-profiles$/.test(p)) return { profiles: [] };
  if (/\/training-authorizations$/.test(p)) return { authorizations: [] };

  return { ok: true, items: [] };
}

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
        const list = this.handlers.get(msg.method) ?? [];
        for (const fn of list) fn(msg.params ?? {});
      }
    });
  }

  on(method, fn) {
    const list = this.handlers.get(method) ?? [];
    list.push(fn);
    this.handlers.set(method, list);
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { method, resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    this.ws.close();
  }
}

async function waitForHttp(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!fs.existsSync(CHROME_PATH)) {
    throw new Error(`Google Chrome not found at ${CHROME_PATH}`);
  }
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'cip-qa-chrome-'));

  const previewProc = spawn(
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
      String(PREVIEW_PORT),
      '--strictPort'
    ],
    { cwd: REPO_ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let chromeProc;
  let cdp;

  try {
    await waitForHttp(`${BASE_URL}/`);

    chromeProc = spawn(
      CHROME_PATH,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${tempProfile}`,
        '--window-size=1440,900',
        'about:blank'
      ],
      { detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );

    await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targetsRes = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const targets = await targetsRes.json();
    const pageTarget = targets.find((t) => t.type === 'page');
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error('Could not obtain Chrome page WebSocket debugger URL');
    }

    cdp = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.ready;

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Fetch.enable', {
      patterns: [
        { urlPattern: `${BASE_URL}/api/*`, requestStage: 'Request' },
        { urlPattern: `${BASE_URL}/health/*`, requestStage: 'Request' }
      ]
    });

    let currentAuthMode = false;
    let pageErrors = [];

    cdp.on('Runtime.exceptionThrown', (params) => {
      const text = params.exceptionDetails?.exception?.description ?? params.exceptionDetails?.text;
      pageErrors.push(String(text));
    });

    cdp.on('Fetch.requestPaused', async (params) => {
      const payload = buildMockPayload(params.request.url, currentAuthMode);
      const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
      try {
        await cdp.send('Fetch.fulfillRequest', {
          requestId: params.requestId,
          responseCode: 200,
          responseHeaders: [
            { name: 'Content-Type', value: 'application/json; charset=utf-8' },
            { name: 'Cache-Control', value: 'no-store' }
          ],
          body: bodyB64
        });
      } catch {
        // target may have navigated
      }
    });

    // Inject theme mode before React boots whenever theme changes
    let themeScriptId = null;
    async function setPreloadTheme(theme) {
      if (themeScriptId) {
        await cdp.send('Page.removeScriptToEvaluateOnNewDocument', {
          identifier: themeScriptId
        });
      }
      const res = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          try {
            window.localStorage.setItem('cip_theme_mode_v2', ${JSON.stringify(theme)});
            document.documentElement.setAttribute('data-theme', ${JSON.stringify(theme)});
          } catch {}
        `
      });
      themeScriptId = res.identifier;
    }

    const checks = [];

    for (const theme of THEMES) {
      await setPreloadTheme(theme);

      for (const vp of VIEWPORTS) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width: vp.width,
          height: vp.height,
          deviceScaleFactor: vp.deviceScaleFactor,
          mobile: vp.mobile
        });

        for (const item of ROUTES) {
          currentAuthMode = item.auth;
          pageErrors = [];
          const url = `${BASE_URL}${item.route}`;
          await cdp.send('Page.navigate', { url });
          await delay(350);

          const evalRes = await cdp.send('Runtime.evaluate', {
            returnByValue: true,
            expression: `(() => {
              const doc = document.documentElement;
              const imgs = Array.from(document.querySelectorAll('img'));
              const brokenImages = imgs
                .filter((img) => !img.complete || img.naturalWidth === 0)
                .map((img) => img.getAttribute('src'));
              return {
                appliedTheme: doc.getAttribute('data-theme'),
                scrollWidth: doc.scrollWidth,
                innerWidth: window.innerWidth,
                overflowPx: Math.max(0, doc.scrollWidth - window.innerWidth),
                imageCount: imgs.length,
                brokenImages,
                textLength: document.body.innerText.trim().length,
                pathname: window.location.pathname
              };
            })()`
          });

          const metrics = evalRes.result?.value ?? {};
          const passed =
            metrics.appliedTheme === theme &&
            metrics.overflowPx <= 1 &&
            Array.isArray(metrics.brokenImages) &&
            metrics.brokenImages.length === 0 &&
            pageErrors.length === 0 &&
            Number(metrics.textLength) > 20;

          let screenshotFile = null;
          const shouldCapture =
            item.captureScreenshot &&
            (vp.name === 'desktop-1440' ||
              vp.name === 'mobile-390' ||
              (vp.name === 'tablet-portrait' && item.slug === 'overview') ||
              (vp.name === 'mobile-360' && (item.slug === 'landing' || item.slug === 'overview')));
          if (shouldCapture) {
            const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
            const fileName = `${item.slug}__${vp.name}__${theme}.png`;
            screenshotFile = path.join('implementation/evidence/phase-56/screenshots', fileName);
            fs.writeFileSync(path.join(SCREENSHOT_DIR, fileName), Buffer.from(shot.data, 'base64'));
          }

          checks.push({
            route: item.route,
            slug: item.slug,
            viewport: vp.name,
            width: vp.width,
            height: vp.height,
            theme,
            passed,
            pageErrors,
            screenshotFile,
            ...metrics
          });
        }
      }
    }

    // Verify prefers-reduced-motion: reduce emulation overrides motion & non-token animations
    await setPreloadTheme('light');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
    });
    currentAuthMode = false;
    await cdp.send('Page.navigate', { url: `${BASE_URL}/` });
    await delay(700);
    const motionEval = await cdp.send('Runtime.evaluate', {
      returnByValue: true,
      expression: `(() => {
        const btn = document.querySelector('.cip-btn');
        const rootStyle = getComputedStyle(document.documentElement);
        const btnStyle = btn ? getComputedStyle(btn) : null;
        return {
          matchesMedia: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          motionFastToken: rootStyle.getPropertyValue('--cip-motion-fast').trim(),
          btnTransitionDuration: btnStyle ? btnStyle.transitionDuration : null,
          htmlScrollBehavior: rootStyle.scrollBehavior
        };
      })()`
    });
    const motionMetrics = motionEval.result?.value ?? {};
    const parseMaxSeconds = (cssDuration) => {
      if (!cssDuration) return 0;
      const parts = String(cssDuration)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return Math.max(
        ...parts.map((part) => {
          const val = Number.parseFloat(part);
          if (Number.isNaN(val)) return Number.POSITIVE_INFINITY;
          return part.endsWith('ms') ? val / 1000 : val;
        })
      );
    };
    const motionPassed =
      motionMetrics.matchesMedia === true &&
      (motionMetrics.motionFastToken === '0ms' || motionMetrics.motionFastToken === '0s') &&
      motionMetrics.htmlScrollBehavior === 'auto' &&
      parseMaxSeconds(motionMetrics.btnTransitionDuration) <= 0.001;

    const failures = checks.filter((c) => !c.passed);
    const summary = {
      generatedAt: new Date().toISOString(),
      totalChecks: checks.length,
      passedChecks: checks.length - failures.length,
      failedChecks: failures.length,
      reducedMotionCheck: { passed: motionPassed, ...motionMetrics },
      checks
    };

    fs.mkdirSync(path.dirname(RESULTS_PATH), { recursive: true });
    fs.writeFileSync(RESULTS_PATH, JSON.stringify(summary, null, 2));

    console.log(
      `Visual QA complete: ${summary.passedChecks}/${summary.totalChecks} checks passed, reducedMotion=${motionPassed}`
    );
    if (failures.length > 0 || !motionPassed) {
      for (const fail of failures) {
        console.error('FAILED CHECK:', JSON.stringify(fail));
      }
      if (!motionPassed) {
        console.error('FAILED REDUCED MOTION:', JSON.stringify(motionMetrics));
      }
      process.exitCode = 1;
    }
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {}
    }
    if (chromeProc?.pid) {
      try {
        process.kill(-chromeProc.pid, 'SIGKILL');
      } catch {}
    }
    if (previewProc?.pid) {
      try {
        process.kill(-previewProc.pid, 'SIGKILL');
      } catch {}
    }
    try {
      fs.rmSync(tempProfile, { recursive: true, force: true });
    } catch {}
  }
  process.exit(process.exitCode ?? 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
