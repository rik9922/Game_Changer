import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DESIGN_ROOT = path.resolve(__dirname, '..');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForCdpTarget(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const list = await res.json();
        const page = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // starting
    }
    await delay(120);
  }
  throw new Error('Timed out waiting for headless Chrome CDP target');
}

class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 1;
    this.pending = new Map();
  }
  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      }
    });
  }
  send(method, params = {}) {
    const id = this.id++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

const SHARED_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
body {
  font-family: var(--cip-font-sans);
  background: radial-gradient(circle at 82% 8%, var(--cip-bg-ambient-tint), transparent 44%),
              linear-gradient(155deg, var(--cip-bg-canvas), var(--cip-bg-canvas-alt));
  color: var(--cip-text-primary);
  font-size: 14px;
  line-height: 1.45;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
.mono { font-family: var(--cip-font-mono); font-variant-numeric: tabular-nums; }
.pill {
  display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
  border-radius: 9999px; font-size: 11px; font-weight: 600; white-space: nowrap;
}
.pill-success { background: var(--cip-status-success-bg); color: var(--cip-status-success); }
.pill-info { background: var(--cip-status-info-bg); color: var(--cip-status-info); }
.pill-violet { background: var(--cip-status-violet-bg); color: var(--cip-status-violet); }
.pill-warning { background: var(--cip-status-warning-bg); color: var(--cip-status-warning); }
.pill-danger { background: var(--cip-status-danger-bg); color: var(--cip-status-danger); }
.pill-neutral { background: var(--cip-surface-soft); color: var(--cip-text-secondary); border: 1px solid var(--cip-border-default); }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  padding: 9px 16px; border-radius: 10px; font-size: 13px; font-weight: 600;
  border: 1px solid transparent; cursor: pointer; text-decoration: none; white-space: nowrap;
}
.btn-primary { background: var(--cip-action-primary); color: var(--cip-text-on-primary); }
.btn-secondary { background: var(--cip-surface); color: var(--cip-text-primary); border-color: var(--cip-border-default); }
.btn-danger { background: var(--cip-status-danger-bg); color: var(--cip-status-danger); border-color: var(--cip-border-default); }
.card {
  background: var(--cip-surface);
  border: 1px solid var(--cip-border-default);
  border-radius: 14px;
  box-shadow: var(--cip-shadow-e1);
}
.glass {
  background: var(--cip-surface-glass);
  backdrop-filter: blur(14px);
  border: 1px solid var(--cip-border-default);
  border-radius: 16px;
}
.app-shell { display: grid; grid-template-columns: 244px 1fr; width: 1440px; height: 1000px; }
.sidebar {
  background: var(--cip-nav-bg);
  color: var(--cip-text-on-nav);
  border-right: 1px solid var(--cip-nav-border);
  padding: 20px 14px;
  display: flex; flex-direction: column; justify-content: space-between;
}
.nav-section { font-size: 11px; letter-spacing: .06em; text-transform: uppercase; color: var(--cip-text-on-nav-muted); margin: 14px 10px 6px; font-weight: 600; }
.nav-item {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 9px 12px; border-radius: 10px; font-size: 13px; font-weight: 500;
  color: var(--cip-text-on-nav); margin-bottom: 2px;
}
.nav-item.active { background: var(--cip-nav-active-bg); color: var(--cip-nav-active-text); font-weight: 600; }
.nav-left { display: flex; align-items: center; gap: 10px; }
.main-col { display: flex; flex-direction: column; min-width: 0; }
.topbar {
  height: 68px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between;
  background: var(--cip-surface-glass); border-bottom: 1px solid var(--cip-border-default);
}
.content { padding: 22px 24px; display: flex; flex-direction: column; gap: 18px; flex: 1; }
.grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; }
.grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
.kpi { padding: 16px 18px; display: flex; flex-direction: column; gap: 6px; }
.kpi-val { font-size: 26px; font-weight: 700; letter-spacing: -0.02em; }
.kpi-sub { font-size: 12px; color: var(--cip-text-secondary); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; color: var(--cip-text-muted); padding: 10px 14px; border-bottom: 1px solid var(--cip-border-default); }
td { padding: 11px 14px; border-bottom: 1px solid var(--cip-border-subtle); }
.mobile-shell { width: 390px; height: 844px; display: flex; flex-direction: column; justify-content: space-between; position: relative; }
`;

function sidebarHtml({ active, admin = false, theme }) {
  const brandSrc =
    theme === 'dark'
      ? '/assets/brand/cip-lockup-compact-dark.svg'
      : '/assets/brand/cip-lockup-compact-dark.svg';
  if (admin) {
    const adminItems = [
      ['adm-overview', 'Node Overview', '/assets/icons/admin.svg'],
      ['adm-users', 'Users & Roles', '/assets/icons/review.svg'],
      ['adm-live', 'Live Sessions Ops', '/assets/icons/live-session.svg'],
      ['adm-packs', 'Task Pack Registry', '/assets/icons/task-pack.svg'],
      ['adm-models', 'Model Registry', '/assets/icons/model.svg'],
      ['adm-workers', 'Workers & Slots', '/assets/icons/worker.svg'],
      ['adm-storage', 'Storage & Retention', '/assets/icons/storage.svg'],
      ['adm-audit', 'Security & Audit Logs', '/assets/icons/security.svg']
    ];
    return `<aside class="sidebar">
      <div>
        <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 8px 14px;">
          <img src="${brandSrc}" height="38" alt="CIP Admin" />
          <span class="pill pill-violet">ADMIN</span>
        </div>
        <div class="nav-section">Local Node Governance</div>
        ${adminItems
          .map(
            ([id, label, icon]) => `<div class="nav-item ${active === id ? 'active' : ''}">
              <span class="nav-left"><img src="${icon}" width="16" height="16" style="filter:brightness(0) invert(0.92)" />${label}</span>
            </div>`
          )
          .join('')}
      </div>
      <div class="card" style="background:var(--cip-nav-bg-elevated);border-color:var(--cip-nav-border);padding:12px;">
        <div style="font-size:11px;color:var(--cip-text-on-nav-muted);margin-bottom:4px;">APPLE SILICON NODE</div>
        <div style="font-size:13px;font-weight:600;color:#EAF1FB;">Apple M5 · 16 GiB RAM</div>
        <div style="font-size:11px;color:#4CE0BE;margin-top:4px;">MIT Core · Local-First</div>
      </div>
    </aside>`;
  }

  const primary = [
    ['live', 'Live Analysis', '/assets/icons/live-session.svg', 'Primary'],
    ['overview', 'Workspace Overview', '/assets/icons/camera.svg', ''],
    ['upload', 'Upload & Batch', '/assets/icons/transfer.svg', '']
  ];
  const workspace = [
    ['projects', 'Projects & Sessions', '/assets/icons/task-pack.svg'],
    ['media', 'Media Library', '/assets/icons/storage.svg'],
    ['calibrate', 'Calibration & Units', '/assets/icons/calibration.svg'],
    ['review', 'Review & Reports', '/assets/icons/reports.svg']
  ];
  const ml = [
    ['datasets', 'Datasets & Labels', '/assets/icons/datasets.svg'],
    ['models', 'Training & Models', '/assets/icons/model.svg'],
    ['devices', 'Mobile Companion', '/assets/icons/device.svg'],
    ['admin', 'Node Administration', '/assets/icons/admin.svg']
  ];
  const row = ([id, label, icon, tag]) => `<div class="nav-item ${active === id ? 'active' : ''}">
    <span class="nav-left"><img src="${icon}" width="16" height="16" style="filter:brightness(0) invert(0.92)" />${label}</span>
    ${tag ? `<span class="pill" style="background:#0F3A38;color:#4CE0BE;font-size:10px;padding:2px 7px;">${tag}</span>` : ''}
  </div>`;

  return `<aside class="sidebar">
    <div>
      <div style="padding:4px 8px 14px;"><img src="${brandSrc}" height="40" alt="CIP" /></div>
      <div class="nav-section">Core Intelligence</div>
      ${primary.map(row).join('')}
      <div class="nav-section">Inspection Workspace</div>
      ${workspace.map(row).join('')}
      <div class="nav-section">ML & Node Operations</div>
      ${ml.map(row).join('')}
    </div>
    <div class="card" style="background:var(--cip-nav-bg-elevated);border-color:var(--cip-nav-border);padding:12px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span style="font-size:12px;font-weight:600;color:#EAF1FB;">Local Worker Ready</span>
        <span class="pill pill-success" style="font-size:10px;">ONLINE</span>
      </div>
      <div class="mono" style="font-size:11px;color:var(--cip-text-on-nav-muted);margin-top:6px;">OpenCV 5.1 · ORT CPU/CoreML</div>
    </div>
  </aside>`;
}

function topbarHtml({ title, subtitle, theme, extraBadge = 'DEMO DATA' }) {
  return `<header class="topbar">
    <div style="display:flex;align-items:center;gap:12px;">
      <div>
        <div style="font-size:15px;font-weight:700;">${title}</div>
        <div style="font-size:12px;color:var(--cip-text-secondary);">${subtitle}</div>
      </div>
      <span class="pill pill-violet">${extraBadge}</span>
    </div>
    <div style="display:flex;align-items:center;gap:10px;">
      <div class="pill pill-neutral mono" style="padding:6px 12px;">Workspace: Materials QC Lab</div>
      <span class="pill pill-neutral">${theme === 'dark' ? 'Dark Theme' : 'Light Theme'}</span>
      <span class="btn btn-primary" style="padding:7px 14px;font-size:12px;">Start Live Session</span>
    </div>
  </header>`;
}

function pageWrap(theme, bodyHtml) {
  return `<!doctype html>
<html lang="en" data-theme="${theme}">
<head>
  <meta charset="UTF-8" />
  <link rel="stylesheet" href="/tokens/tokens.css" />
  <style>${SHARED_CSS}</style>
</head>
<body>${bodyHtml}</body>
</html>`;
}

function renderPub01Desktop(theme) {
  const heroImg =
    theme === 'dark'
      ? '/assets/hero/HERO-LENS-DARK-DESKTOP.jpg'
      : '/assets/hero/HERO-LENS-LIGHT-DESKTOP.jpg';
  const lockup =
    theme === 'dark'
      ? '/assets/brand/cip-lockup-horizontal-dark.svg'
      : '/assets/brand/cip-lockup-horizontal-light.svg';
  return pageWrap(
    theme,
    `<div style="width:1440px;height:1000px;display:flex;flex-direction:column;justify-content:space-between;">
      <header style="height:76px;padding:0 56px;display:flex;align-items:center;justify-content:space-between;background:var(--cip-surface-glass);border-bottom:1px solid var(--cip-border-default);">
        <img src="${lockup}" height="42" alt="Camera Intelligence Platform" />
        <nav style="display:flex;gap:28px;font-size:14px;font-weight:500;color:var(--cip-text-secondary);">
          <span style="color:var(--cip-text-primary);font-weight:600;">Platform</span>
          <span>Live Analysis</span>
          <span>Task Packs</span>
          <span>Calibration &amp; Evidence</span>
          <span>Docs</span>
        </nav>
        <div style="display:flex;gap:10px;align-items:center;">
          <span class="pill pill-neutral">MIT Open Source · $0 Local Core</span>
          <span class="btn btn-secondary">Sign In</span>
          <span class="btn btn-primary">Open Local Studio</span>
        </div>
      </header>
      <main style="padding:28px 56px;display:flex;flex-direction:column;gap:22px;flex:1;justify-content:space-between;">
        <section class="card" style="position:relative;overflow:hidden;border-radius:20px;height:468px;display:grid;grid-template-columns:1.05fr 0.95fr;align-items:center;padding:44px 48px;">
          <img src="${heroImg}" alt="Optical camera lens hero" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;" />
          <div style="position:relative;z-index:2;max-width:600px;padding:24px;border-radius:16px;" class="glass">
            <span class="pill pill-success" style="margin-bottom:14px;">Local-First Visual Intelligence · Zero Cloud Lock-In</span>
            <h1 style="font-size:46px;line-height:1.08;font-weight:700;letter-spacing:-0.025em;margin-bottom:14px;">Continuous Live Camera Intelligence &amp; Traceable Analysis</h1>
            <p style="font-size:15px;color:var(--cip-text-secondary);margin-bottom:22px;">Connect laptop or paired mobile cameras over your local network, execute versioned Task Packs with bounded queues, and convert detections into calibrated, human-reviewed evidence.</p>
            <div style="display:flex;gap:12px;align-items:center;">
              <span class="btn btn-primary">Launch Live Analysis</span>
              <span class="btn btn-secondary">Explore Batch Workflows</span>
              <span class="pill pill-info">Apple Silicon &amp; CPU Fallback</span>
            </div>
          </div>
          <div style="position:relative;z-index:2;justify-self:end;align-self:end;width:270px;padding:14px;" class="glass">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-size:12px;font-weight:700;">Illustrative Pipeline</span>
              <span class="pill pill-violet">DEMO DATA</span>
            </div>
            <div style="font-size:12px;color:var(--cip-text-secondary);display:flex;flex-direction:column;gap:5px;">
              <div>1. Request camera explicitly (rVFC)</div>
              <div>2. Bounded latest-frame worker stream</div>
              <div>3. Track IDs, px/mm units &amp; audit hash</div>
            </div>
          </div>
        </section>
        <section class="grid-4">
          ${[
            [
              'Live Camera Studio',
              'Preview decoupled from bounded worker inference with explicit FPS & age meters.',
              '/assets/icons/live-session.svg'
            ],
            [
              'Versioned Task Packs',
              'Declarative OpenCV & Apache-2.0/MIT ONNX workflows with pinned manifests.',
              '/assets/icons/task-pack.svg'
            ],
            [
              'Calibrated Metrology',
              'Distinguishes pixel areas from verified planar mm with uncertainty bounds.',
              '/assets/icons/calibration.svg'
            ],
            [
              'Immutable Evidence',
              'Originals preserved via SHA-256 quarantine; human approval before training.',
              '/assets/icons/security.svg'
            ]
          ]
            .map(
              ([
                t,
                d,
                ic
              ]) => `<div class="card" style="padding:18px;display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;align-items:center;gap:10px;">
                  <div style="width:32px;height:32px;border-radius:9px;background:var(--cip-action-primary-tint);display:grid;place-items:center;">
                    <img src="${ic}" width="18" height="18" />
                  </div>
                  <div style="font-weight:700;font-size:14px;">${t}</div>
                </div>
                <div style="font-size:12px;color:var(--cip-text-secondary);">${d}</div>
              </div>`
            )
            .join('')}
        </section>
        <section class="card" style="padding:18px 22px;display:flex;align-items:center;justify-content:space-between;">
          <div>
            <div style="font-size:14px;font-weight:700;">Supported Domains &amp; Honest Readiness Scope</div>
            <div style="font-size:12px;color:var(--cip-text-secondary);">Granular Materials (Flagship Pack) · Manufacturing QC (Next Target) · Scientific/Research Imaging (Research Only)</div>
          </div>
          <div style="display:flex;gap:8px;">
            <span class="pill pill-success">Materials · OpenCV/ONNX</span>
            <span class="pill pill-info">Manufacturing · Exploratory</span>
            <span class="pill pill-neutral">Civil / Agri · Deferred</span>
          </div>
        </section>
      </main>
      <footer style="padding:14px 56px;border-top:1px solid var(--cip-border-default);display:flex;justify-content:space-between;font-size:12px;color:var(--cip-text-muted);">
        <span>Camera Intelligence Platform · Local-First Open Source (MIT)</span>
        <span>Privacy · Security · Task Pack SDK · System Diagnostics</span>
      </footer>
    </div>`
  );
}

function renderPub01Mobile(theme) {
  const heroImg =
    theme === 'dark'
      ? '/assets/hero/HERO-LENS-DARK-MOBILE.jpg'
      : '/assets/hero/HERO-LENS-LIGHT-MOBILE.jpg';
  const sym =
    theme === 'dark' ? '/assets/brand/cip-symbol-dark.svg' : '/assets/brand/cip-symbol-light.svg';
  return pageWrap(
    theme,
    `<div class="mobile-shell" style="padding:16px;gap:14px;">
      <header style="display:flex;align-items:center;justify-content:space-between;">
        <div style="display:flex;align-items:center;gap:10px;">
          <img src="${sym}" width="32" height="32" alt="CIP" />
          <div style="font-weight:700;font-size:14px;">Camera Intelligence</div>
        </div>
        <span class="btn btn-primary" style="padding:7px 12px;font-size:12px;">Open Studio</span>
      </header>
      <section class="card" style="position:relative;overflow:hidden;border-radius:18px;height:390px;display:flex;flex-direction:column;justify-content:flex-end;padding:18px;">
        <img src="${heroImg}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;" alt="Camera lens" />
        <div class="glass" style="position:relative;z-index:2;padding:16px;">
          <span class="pill pill-success" style="margin-bottom:8px;">Local-First · MIT</span>
          <h1 style="font-size:23px;line-height:1.15;font-weight:700;margin-bottom:8px;">Live Camera Intelligence on Your Node</h1>
          <p style="font-size:12px;color:var(--cip-text-secondary);margin-bottom:12px;">Continuous inspection &amp; traceable measurements with zero cloud requirement.</p>
          <div style="display:flex;gap:8px;">
            <span class="btn btn-primary" style="flex:1;padding:8px;">Live Analysis</span>
            <span class="btn btn-secondary" style="padding:8px;">Upload</span>
          </div>
        </div>
      </section>
      <section style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="card" style="padding:12px;"><div style="font-weight:700;font-size:13px;">Bounded Live Loop</div><div style="font-size:11px;color:var(--cip-text-secondary);margin-top:4px;">Latest-frame-wins scheduler keeps preview smooth.</div></div>
        <div class="card" style="padding:12px;"><div style="font-weight:700;font-size:13px;">Calibrated Scale</div><div style="font-size:11px;color:var(--cip-text-secondary);margin-top:4px;">Pixel vs verified planar mm explicitly separated.</div></div>
      </section>
      <footer style="text-align:center;font-size:11px;color:var(--cip-text-muted);">Camera Intelligence Platform · Local LAN &amp; Desktop PWA</footer>
    </div>`
  );
}

function renderLive03Desktop(theme) {
  return pageWrap(
    theme,
    `<div class="app-shell">
      ${sidebarHtml({ active: 'live', theme })}
      <div class="main-col">
        ${topbarHtml({ title: 'Live Analysis Studio', subtitle: 'Session lsn_019b · Camera Active · Local Workstation Node', theme })}
        <div class="content" style="padding:16px 20px;gap:14px;">
          <div class="card" style="padding:10px 14px;display:flex;align-items:center;justify-content:space-between;">
            <div style="display:flex;align-items:center;gap:10px;">
              <span class="pill pill-success">Live Analysis Active</span>
              <span class="pill pill-info">Camera: FaceTime HD (640x480)</span>
              <span class="pill pill-neutral">Task Pack: particle-inspection@0.1.0</span>
              <span class="pill pill-success">Calibrated Planar mm (±0.08 mm)</span>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="pill pill-neutral">Frames Ephemeral (Not Saved)</span>
              <span class="btn btn-secondary" style="padding:6px 10px;font-size:12px;">Focus Mode</span>
            </div>
          </div>
          <div style="display:grid;grid-template-columns:250px 1fr 296px;gap:14px;flex:1;min-height:0;">
            <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
              <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--cip-text-muted);">Source &amp; Pack Controls</div>
              <div><div style="font-size:11px;color:var(--cip-text-secondary);margin-bottom:4px;">Model Runtime</div><div class="pill pill-neutral mono" style="width:100%;justify-content:space-between;"><span>compact_grid_detector_onnx</span><span>CPU</span></div></div>
              <div><div style="font-size:11px;color:var(--cip-text-secondary);margin-bottom:4px;">Tracking Policy</div><div class="pill pill-info" style="width:100%;">Stationary Bench (ByteTrack MIT)</div></div>
              <div><div style="font-size:11px;color:var(--cip-text-secondary);margin-bottom:4px;">Calibration Profile</div><div class="pill pill-success mono" style="width:100%;">cal_94f2 (0.19 px RMS)</div></div>
              <div style="margin-top:auto;padding-top:10px;border-top:1px solid var(--cip-border-subtle);font-size:11px;color:var(--cip-text-secondary);">Visible 2D surface only. Hidden layers or chemical composition are never inferred.</div>
            </div>
            <div class="card" style="padding:12px;display:flex;flex-direction:column;gap:10px;">
              <div style="position:relative;flex:1;border-radius:10px;overflow:hidden;background:#081220;">
                <img src="/assets/analysis-demo/particle-tray-demo.png" style="width:100%;height:100%;object-fit:cover;" alt="Granular inspection preview" />
                <div style="position:absolute;top:12px;left:12px;display:flex;gap:8px;">
                  <span class="pill" style="background:rgba(11,27,51,.85);color:#4CE0BE;">● HARDWARE CAM ON</span>
                  <span class="pill" style="background:rgba(11,27,51,.85);color:#EAF1FB;">ILLUSTRATIVE PLATE</span>
                </div>
                <div style="position:absolute;top:24%;left:22%;width:92px;height:74px;border:2px solid #2CDDB6;border-radius:6px;"><span style="background:#067A62;color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;">#04 grain 0.94</span></div>
                <div style="position:absolute;top:46%;left:49%;width:84px;height:66px;border:2px solid #F2B055;border-radius:6px;"><span style="background:#96590A;color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;">#11 foreign 0.89</span></div>
                <div style="position:absolute;top:38%;left:68%;width:78px;height:62px;border:2px solid #7CB2FF;border-radius:6px;"><span style="background:#255EC4;color:#fff;font-size:10px;font-weight:700;padding:1px 5px;border-radius:4px;">#15 grain 0.91</span></div>
              </div>
              <div style="display:flex;align-items:center;justify-content:space-between;padding:4px 6px;">
                <div style="display:flex;gap:8px;">
                  <span class="btn btn-secondary" style="padding:7px 12px;font-size:12px;">Pause</span>
                  <span class="btn btn-primary" style="padding:7px 12px;font-size:12px;">Save Snapshot (P15)</span>
                  <span class="btn btn-secondary" style="padding:7px 12px;font-size:12px;">Record Clip</span>
                  <span class="btn btn-danger" style="padding:7px 12px;font-size:12px;">Stop Session</span>
                </div>
                <span class="mono" style="font-size:12px;color:var(--cip-text-secondary);">Elapsed 02:14 · Result age 42 ms</span>
              </div>
            </div>
            <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:12px;">
              <div style="font-size:12px;font-weight:700;text-transform:uppercase;color:var(--cip-text-muted);">Live Intelligence &amp; Telemetry</div>
              <div class="grid-2" style="gap:8px;">
                <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-size:11px;color:var(--cip-text-muted);">Frame Detections</div><div class="kpi-val mono" style="font-size:22px;">18</div></div>
                <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-size:11px;color:var(--cip-text-muted);">Unique Tracks</div><div class="kpi-val mono" style="font-size:22px;color:var(--cip-status-success);">18</div></div>
              </div>
              <div style="font-size:12px;display:flex;flex-direction:column;gap:6px;">
                <div style="display:flex;justify-content:space-between;"><span>Primary Grain</span><span class="mono">16 (88.9%)</span></div>
                <div style="display:flex;justify-content:space-between;"><span>Foreign Inclusion</span><span class="mono" style="color:var(--cip-status-warning);">2 (11.1%)</span></div>
                <div style="display:flex;justify-content:space-between;"><span>Mean Eq. Diameter</span><span class="mono">3.42 ± 0.08 mm</span></div>
              </div>
              <div style="border-top:1px solid var(--cip-border-subtle);padding-top:10px;font-size:12px;display:flex;flex-direction:column;gap:5px;">
                <div style="font-weight:700;font-size:11px;color:var(--cip-text-muted);">PIPELINE SPEEDS (NEVER CONFLATED)</div>
                <div style="display:flex;justify-content:space-between;"><span>Camera Preview FPS</span><span class="mono">20.0 FPS</span></div>
                <div style="display:flex;justify-content:space-between;"><span>Worker Inference FPS</span><span class="mono" style="color:var(--cip-status-success);">12.4 FPS</span></div>
                <div style="display:flex;justify-content:space-between;"><span>E2E Latency (p50)</span><span class="mono">46 ms</span></div>
                <div style="display:flex;justify-content:space-between;"><span>Queue / Dropped</span><span class="mono">1/1 · 19 skipped</span></div>
              </div>
            </div>
          </div>
          <div class="card" style="padding:10px 14px;display:flex;align-items:center;justify-content:space-between;font-size:12px;">
            <span style="font-weight:700;">Session Timeline</span>
            <span class="mono" style="color:var(--cip-text-secondary);">02:11 Alert: 2 foreign inclusions detected · 01:45 Snapshot ast_7f1c quarantined &amp; verified · 00:00 Warmup complete</span>
          </div>
        </div>
      </div>
    </div>`
  );
}

function renderLive05Mobile(theme) {
  return pageWrap(
    theme,
    `<div class="mobile-shell" style="padding:12px;gap:10px;">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <span class="pill pill-success">Live Active · 12.4 FPS inf</span>
        <span class="pill pill-neutral mono">20 FPS cam · DEMO</span>
      </div>
      <div style="position:relative;flex:1;border-radius:16px;overflow:hidden;background:#081220;border:1px solid var(--cip-border-default);">
        <img src="/assets/analysis-demo/particle-tray-demo.png" style="width:100%;height:100%;object-fit:cover;" alt="Mobile Live Stream" />
        <div style="position:absolute;top:12px;left:12px;"><span class="pill" style="background:rgba(11,27,51,.85);color:#4CE0BE;">● LOCAL WORKER (LAN)</span></div>
        <div style="position:absolute;top:34%;left:26%;width:110px;height:86px;border:2px solid #2CDDB6;border-radius:6px;"><span style="background:#067A62;color:#fff;font-size:10px;padding:1px 6px;border-radius:4px;">#04 grain</span></div>
      </div>
      <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:10px;">
        <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center;">
          <div><div style="font-size:10px;color:var(--cip-text-muted);">Detections</div><div class="mono" style="font-size:18px;font-weight:700;">18</div></div>
          <div><div style="font-size:10px;color:var(--cip-text-muted);">Tracks</div><div class="mono" style="font-size:18px;font-weight:700;color:var(--cip-status-success);">18</div></div>
          <div><div style="font-size:10px;color:var(--cip-text-muted);">E2E Lag</div><div class="mono" style="font-size:18px;font-weight:700;">46ms</div></div>
        </div>
        <div style="display:flex;gap:8px;">
          <span class="btn btn-secondary" style="flex:1;">Snapshot</span>
          <span class="btn btn-secondary" style="flex:1;">Pause</span>
          <span class="btn btn-danger" style="flex:1;">Stop</span>
        </div>
      </div>
    </div>`
  );
}

function renderPwa01Desktop(theme) {
  return pageWrap(
    theme,
    `<div class="app-shell">
      ${sidebarHtml({ active: 'overview', theme })}
      <div class="main-col">
        ${topbarHtml({ title: 'Workspace Overview', subtitle: 'Camera-first live inspection workspace · Continuous + Batch unified', theme })}
        <div class="content">
          <div class="card glass" style="padding:20px 24px;display:flex;justify-content:space-between;align-items:center;">
            <div>
              <span class="pill pill-success" style="margin-bottom:8px;">Primary Experience Ready</span>
              <h2 style="font-size:22px;font-weight:700;">Start Continuous Live Analysis</h2>
              <div style="font-size:13px;color:var(--cip-text-secondary);margin-top:4px;">Select a local or paired camera and execute versioned Task Packs with bounded backpressure.</div>
            </div>
            <div style="display:flex;gap:10px;">
              <span class="btn btn-primary">Open Live Studio</span>
              <span class="btn btn-secondary">Upload Image / Video</span>
            </div>
          </div>
          <div class="grid-4">
            ${[
              ['Active Projects', '4', 'Materials & Surface QC'],
              ['Live Sessions (7d)', '12', '89.4% avg valid frames'],
              ['Verified Media Assets', '148', 'SHA-256 quarantined (P15)'],
              ['Qualified Models', '3', 'MIT / Apache-2.0 ONNX']
            ]
              .map(
                ([l, v, s]) =>
                  `<div class="card kpi"><div style="font-size:12px;color:var(--cip-text-muted);">${l}</div><div class="kpi-val mono">${v}</div><div class="kpi-sub">${s}</div></div>`
              )
              .join('')}
          </div>
          <div class="grid-2" style="flex:1;">
            <div class="card" style="padding:18px;">
              <div style="font-size:15px;font-weight:700;margin-bottom:12px;">Recent Live &amp; Batch Sessions</div>
              <table>
                <thead><tr><th>Session / Job</th><th>Task Pack</th><th>Status</th><th>Coordinate</th></tr></thead>
                <tbody>
                  <tr><td class="mono">lsn_019b</td><td>particle-inspection@0.1.0</td><td><span class="pill pill-success">Completed</span></td><td class="mono">planar_mm</td></tr>
                  <tr><td class="mono">job_84c1</td><td>baseline-inspection@0.1.0</td><td><span class="pill pill-info">Reviewed</span></td><td class="mono">pixel</td></tr>
                  <tr><td class="mono">cal_94f2</td><td>calibration-check@0.1.0</td><td><span class="pill pill-success">Valid 0.19px</span></td><td class="mono">intrinsics</td></tr>
                </tbody>
              </table>
            </div>
            <div class="card" style="padding:18px;display:flex;flex-direction:column;justify-content:space-between;">
              <div>
                <div style="font-size:15px;font-weight:700;margin-bottom:10px;">Compatible Task Packs</div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                  <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-weight:700;font-size:12px;">particle-inspection</div><div class="pill pill-success" style="margin-top:6px;">Live + Batch</div></div>
                  <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-weight:700;font-size:12px;">baseline-inspection</div><div class="pill pill-success" style="margin-top:6px;">Live + Batch</div></div>
                  <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-weight:700;font-size:12px;">sample-color-stats</div><div class="pill pill-info" style="margin-top:6px;">Live Diag</div></div>
                  <div class="card" style="padding:10px;background:var(--cip-surface-soft);"><div style="font-weight:700;font-size:12px;">calibration-check</div><div class="pill pill-neutral" style="margin-top:6px;">Batch Only</div></div>
                </div>
              </div>
              <div style="font-size:11px;color:var(--cip-text-muted);">Local M5 Worker Connected · 1 Heavy / 2 Media Resource Slots</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  );
}

function renderAnalysis01Desktop(theme) {
  return pageWrap(
    theme,
    `<div class="app-shell">
      ${sidebarHtml({ active: 'upload', theme })}
      <div class="main-col">
        ${topbarHtml({ title: 'Image & Video Upload Analysis (Secondary Workflow)', subtitle: 'P15 Quarantine Verification · Durable Job Orchestration · Particle & Surface Packs', theme })}
        <div class="content">
          <div class="grid-2" style="flex:1;">
            <div class="card" style="padding:24px;display:flex;flex-direction:column;justify-content:center;align-items:center;border-style:dashed;border-width:2px;gap:12px;text-align:center;">
              <img src="/assets/empty-states/no-media.svg" width="140" alt="Dropzone" />
              <div style="font-size:16px;font-weight:700;">Drop Stills or Video Clips for Durable Analysis</div>
              <div style="font-size:12px;color:var(--cip-text-secondary);max-width:360px;">PNG, JPEG, WebP, or MP4/WebM (<= 60s). Every upload enters P15 SHA-256 quarantine verification before analysis.</div>
              <span class="btn btn-primary">Choose Verified Media Files</span>
            </div>
            <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px;">
              <div style="font-size:15px;font-weight:700;">Batch Pipeline Queue (Durable PostgreSQL Jobs)</div>
              <table>
                <thead><tr><th>Asset</th><th>Quarantine State</th><th>Task Pack</th><th>Job Stage</th></tr></thead>
                <tbody>
                  <tr><td class="mono">ast_7f1c.png</td><td><span class="pill pill-success">Verified Ready</span></td><td>particle-inspection</td><td><span class="pill pill-success">Succeeded</span></td></tr>
                  <tr><td class="mono">ast_9a02.mp4</td><td><span class="pill pill-info">Probing Codecs</span></td><td>baseline-inspection</td><td><span class="pill pill-neutral">Waiting Verify</span></td></tr>
                  <tr><td class="mono">ast_4d11.jpg</td><td><span class="pill pill-warning">Legacy Gate 409</span></td><td>—</td><td><span class="pill pill-warning">Re-verify Req</span></td></tr>
                </tbody>
              </table>
              <div style="margin-top:auto;font-size:12px;color:var(--cip-text-secondary);">Heavy jobs serialize safely on heavy_compute_slot_0 inside Apple M5 16 GiB RAM budget.</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  );
}

function renderCal01Desktop(theme) {
  return pageWrap(
    theme,
    `<div class="app-shell">
      ${sidebarHtml({ active: 'calibrate', theme })}
      <div class="main-col">
        ${topbarHtml({ title: 'Calibration & Physical Measurement Manager', subtitle: 'P34 Validated Brown-Conrady Intrinsics + Co-Planar Scale Gate', theme })}
        <div class="content">
          <div class="grid-2" style="flex:1;">
            <div class="card" style="padding:16px;display:flex;flex-direction:column;gap:12px;">
              <div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="font-weight:700;">Target Corner Inspection (Checkerboard 8x6)</span>
                <span class="pill pill-success">Valid 0.19 px RMS</span>
              </div>
              <div style="flex:1;border-radius:10px;overflow:hidden;border:1px solid var(--cip-border-default);">
                <img src="/assets/analysis-demo/checkerboard-calibration-demo.png" style="width:100%;height:100%;object-fit:cover;" alt="Checkerboard" />
              </div>
              <div style="font-size:12px;color:var(--cip-text-secondary);">Co-planar physical units (mm) apply only to locked device + resolution captures matching this profile.</div>
            </div>
            <div class="card" style="padding:18px;display:flex;flex-direction:column;gap:12px;">
              <div style="font-weight:700;font-size:15px;">Camera Matrix &amp; Profile Provenance</div>
              <div class="grid-2" style="gap:10px;">
                <div class="card" style="padding:12px;background:var(--cip-surface-soft);"><div style="font-size:11px;color:var(--cip-text-muted);">Reprojection Error</div><div class="mono" style="font-size:20px;font-weight:700;color:var(--cip-status-success);">0.19 px</div></div>
                <div class="card" style="padding:12px;background:var(--cip-surface-soft);"><div style="font-size:11px;color:var(--cip-text-muted);">Planar Uncertainty</div><div class="mono" style="font-size:20px;font-weight:700;">±0.08 mm</div></div>
              </div>
              <div class="card" style="padding:12px;background:var(--cip-surface-soft);font-size:12px;" class="mono">
                <div class="mono">Resolution Lock: 640 x 480 · Status: approved</div>
                <div class="mono" style="margin-top:4px;">Focal fx/fy: 612.4 / 612.8 px · Distortion k1: -0.012</div>
              </div>
              <div class="pill pill-warning" style="width:fit-content;">Missing/Mismatched Calibration -> Auto Pixel-Only Fallback</div>
            </div>
          </div>
        </div>
      </div>
    </div>`
  );
}

function renderMob01(theme) {
  return pageWrap(
    theme,
    `<div class="mobile-shell" style="padding:16px;gap:12px;">
      <header style="display:flex;justify-content:space-between;align-items:center;">
        <div><div style="font-weight:700;font-size:16px;">Mobile Companion</div><div style="font-size:11px;color:var(--cip-text-secondary);">Paired via QR · M5 Workstation LAN TLS</div></div>
        <span class="pill pill-success">PAIRED · devtok</span>
      </header>
      <div class="card glass" style="padding:16px;display:flex;flex-direction:column;gap:10px;">
        <div style="font-weight:700;font-size:14px;">Live Camera Stream (Primary)</div>
        <div style="font-size:12px;color:var(--cip-text-secondary);">Stream rear camera frames over LAN WSS (ACK-paced latest-frame-wins) straight to your local node.</div>
        <span class="btn btn-primary" style="width:100%;">Start Mobile Live Stream</span>
      </div>
      <div class="card" style="padding:14px;display:flex;flex-direction:column;gap:8px;">
        <div style="font-weight:700;font-size:13px;">Capture &amp; Resumable Upload (Secondary)</div>
        <div style="font-size:12px;color:var(--cip-text-secondary);">Capture lossless PNG/MP4 clips into IndexedDB outbox with 1 MiB SHA-256 chunk resume.</div>
        <span class="btn btn-secondary" style="width:100%;">Capture Evidence Still / Clip</span>
      </div>
      <div class="card" style="padding:12px;font-size:12px;display:flex;justify-content:space-between;"><span>Pending Offline Uploads</span><span class="mono" style="font-weight:700;">0 queued</span></div>
    </div>`
  );
}

function renderAdmDesktop(theme, mode) {
  const isWorkers = mode === 'ADM-21';
  return pageWrap(
    theme,
    `<div class="app-shell">
      ${sidebarHtml({ active: isWorkers ? 'adm-workers' : 'adm-overview', admin: true, theme })}
      <div class="main-col">
        ${topbarHtml({
          title: isWorkers
            ? 'Admin Console — Workers & Resource Slots'
            : 'Admin Console — Local Node System Overview',
          subtitle: 'Single-Node Apple M5 Operations · RBAC owner/admin Enforced',
          theme,
          extraBadge: 'ILLUSTRATIVE DATA'
        })}
        <div class="content">
          <div class="grid-4">
            ${[
              ['Workspace Members', '4', '1 owner · 1 admin · 2 members'],
              ['Live Sessions Active', '1', '0 stale · local loopback'],
              ['Worker Memory RSS', '153.5 MB', 'Cap: 2048 MB (M5 16 GiB)'],
              ['PostgreSQL Schema', '59 Tables', '21 migrations applied']
            ]
              .map(
                ([l, v, s]) =>
                  `<div class="card kpi"><div style="font-size:12px;color:var(--cip-text-muted);">${l}</div><div class="kpi-val mono">${v}</div><div class="kpi-sub">${s}</div></div>`
              )
              .join('')}
          </div>
          <div class="card" style="padding:18px;flex:1;display:flex;flex-direction:column;gap:14px;">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <div style="font-size:15px;font-weight:700;">${isWorkers ? 'runtime_resource_slots &amp; Python Worker Heartbeat' : 'Local Service Health &amp; Audit Posture'}</div>
              <span class="pill pill-success">CPU + CoreML Verified (<= 1e-3 Parity)</span>
            </div>
            <table>
              <thead><tr><th>Resource / Service</th><th>Class / Role</th><th>Status</th><th>Measured Telemetry</th></tr></thead>
              <tbody>
                <tr><td class="mono">vision-worker-local-01</td><td>OpenCV 5.1 + ORT 1.32</td><td><span class="pill pill-success">Healthy</span></td><td class="mono">153.52 MB RSS · 0s heartbeat lag</td></tr>
                <tr><td class="mono">heavy_compute_slot_0</td><td>Batch + Training Mutex</td><td><span class="pill pill-neutral">Free</span></td><td class="mono">PG FOR UPDATE SKIP LOCKED lease</td></tr>
                <tr><td class="mono">lightweight_media_slot_0..1</td><td>P15 Quarantine &amp; Quality</td><td><span class="pill pill-success">2 Available</span></td><td class="mono">ffprobe + SHA-256 verification</td></tr>
                <tr><td class="mono">postgres-local-17</td><td>Authoritative Metadata</td><td><span class="pill pill-success">Ready (7.5ms)</span></td><td class="mono">Backup &amp; restore drill verified</td></tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>`
  );
}

const TARGETS = [
  {
    id: 'PUB-01-DESKTOP-LIGHT',
    file: 'screens/public/PUB-01-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderPub01Desktop('light')
  },
  {
    id: 'PUB-01-DESKTOP-DARK',
    file: 'screens/public/PUB-01-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderPub01Desktop('dark')
  },
  {
    id: 'PUB-01-MOBILE-LIGHT',
    file: 'screens/public/PUB-01-MOBILE-LIGHT.png',
    w: 390,
    h: 844,
    html: () => renderPub01Mobile('light')
  },
  {
    id: 'PUB-01-MOBILE-DARK',
    file: 'screens/public/PUB-01-MOBILE-DARK.png',
    w: 390,
    h: 844,
    html: () => renderPub01Mobile('dark')
  },
  {
    id: 'PWA-01-DESKTOP-LIGHT',
    file: 'screens/workspace/PWA-01-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderPwa01Desktop('light')
  },
  {
    id: 'PWA-01-DESKTOP-DARK',
    file: 'screens/workspace/PWA-01-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderPwa01Desktop('dark')
  },
  {
    id: 'LIVE-03-DESKTOP-LIGHT',
    file: 'screens/live-analysis/LIVE-03-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderLive03Desktop('light')
  },
  {
    id: 'LIVE-03-DESKTOP-DARK',
    file: 'screens/live-analysis/LIVE-03-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderLive03Desktop('dark')
  },
  {
    id: 'LIVE-05-MOBILE-LIGHT',
    file: 'screens/live-analysis/LIVE-05-MOBILE-LIGHT.png',
    w: 390,
    h: 844,
    html: () => renderLive05Mobile('light')
  },
  {
    id: 'LIVE-05-MOBILE-DARK',
    file: 'screens/live-analysis/LIVE-05-MOBILE-DARK.png',
    w: 390,
    h: 844,
    html: () => renderLive05Mobile('dark')
  },
  {
    id: 'ANALYSIS-01-DESKTOP-LIGHT',
    file: 'screens/analysis/ANALYSIS-01-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderAnalysis01Desktop('light')
  },
  {
    id: 'ANALYSIS-01-DESKTOP-DARK',
    file: 'screens/analysis/ANALYSIS-01-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderAnalysis01Desktop('dark')
  },
  {
    id: 'CAL-01-DESKTOP-LIGHT',
    file: 'screens/calibration/CAL-01-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderCal01Desktop('light')
  },
  {
    id: 'CAL-01-DESKTOP-DARK',
    file: 'screens/calibration/CAL-01-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderCal01Desktop('dark')
  },
  {
    id: 'MOB-01-MOBILE-LIGHT',
    file: 'screens/mobile/MOB-01-MOBILE-LIGHT.png',
    w: 390,
    h: 844,
    html: () => renderMob01('light')
  },
  {
    id: 'MOB-01-MOBILE-DARK',
    file: 'screens/mobile/MOB-01-MOBILE-DARK.png',
    w: 390,
    h: 844,
    html: () => renderMob01('dark')
  },
  {
    id: 'ADM-02-DESKTOP-LIGHT',
    file: 'screens/admin/ADM-02-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderAdmDesktop('light', 'ADM-02')
  },
  {
    id: 'ADM-02-DESKTOP-DARK',
    file: 'screens/admin/ADM-02-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderAdmDesktop('dark', 'ADM-02')
  },
  {
    id: 'ADM-21-DESKTOP-LIGHT',
    file: 'screens/admin/ADM-21-DESKTOP-LIGHT.png',
    w: 1440,
    h: 1000,
    html: () => renderAdmDesktop('light', 'ADM-21')
  },
  {
    id: 'ADM-21-DESKTOP-DARK',
    file: 'screens/admin/ADM-21-DESKTOP-DARK.png',
    w: 1440,
    h: 1000,
    html: () => renderAdmDesktop('dark', 'ADM-21')
  }
];

const MIME = {
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.html': 'text/html; charset=utf-8'
};

async function main() {
  const targetById = new Map(TARGETS.map((t) => [t.id, t]));
  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/render') {
      const id = reqUrl.searchParams.get('id');
      const spec = targetById.get(id);
      if (!spec) {
        res.writeHead(404);
        res.end('Unknown target');
        return;
      }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(spec.html());
      return;
    }
    const rel = decodeURIComponent(reqUrl.pathname.replace(/^\/+/, ''));
    const full = path.resolve(DESIGN_ROOT, rel);
    if (!full.startsWith(DESIGN_ROOT)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    try {
      const data = await fs.readFile(full);
      const ext = path.extname(full).toLowerCase();
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end('Not found');
    }
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const httpPort = server.address().port;
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cip-render-'));
  const debugPort = 9444 + Math.floor(Math.random() * 400);

  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  let cdp = null;
  try {
    const page = await waitForCdpTarget(debugPort);
    cdp = new Cdp(page.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
      color: { r: 10, g: 20, b: 38, a: 1 }
    });

    for (const t of TARGETS) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: t.w,
        height: t.h,
        deviceScaleFactor: 1,
        mobile: t.w < 500
      });
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${httpPort}/render?id=${t.id}` });
      await delay(260);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(DESIGN_ROOT, t.file);
      await fs.mkdir(path.dirname(outPath), { recursive: true });
      await fs.writeFile(outPath, Buffer.from(shot.data, 'base64'));
      console.log(`RENDERED ${t.id} -> ${t.file} (${t.w}x${t.h})`);
    }
  } finally {
    if (cdp) cdp.close();
    chrome.kill('SIGTERM');
    await delay(1200);
    if (!chrome.killed) chrome.kill('SIGKILL');
    server.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
