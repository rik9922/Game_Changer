import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HARNESS_PATH = path.join(__dirname, 'poc01_poc02_harness.html');
const CHROME_BIN = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForCdpTarget(port) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) return page;
      }
    } catch {
      // Chrome still starting
    }
    await delay(150);
  }
  throw new Error(`Timed out waiting for CDP target on port ${port}`);
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (err) => {
        cleanup();
        reject(err);
      };
      const cleanup = () => {
        this.ws.removeEventListener('open', onOpen);
        this.ws.removeEventListener('error', onError);
      };
      this.ws.addEventListener('open', onOpen);
      this.ws.addEventListener('error', onError);
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`${msg.error.message} (${msg.error.code ?? 'CDP_ERR'})`));
        } else {
          resolve(msg.result);
        }
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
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

async function main() {
  const html = await fs.readFile(HARNESS_PATH, 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const httpPort = typeof addr === 'object' && addr ? addr.port : 0;
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cip-poc-chrome-'));
  const debugPort = 9333 + Math.floor(Math.random() * 500);

  const chrome = spawn(
    CHROME_BIN,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--no-first-run',
      '--no-default-browser-check',
      `http://127.0.0.1:${httpPort}/index.html`
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  let chromeStderr = '';
  chrome.stderr.on('data', (chunk) => {
    chromeStderr += chunk.toString();
  });

  let cdp = null;
  try {
    const target = await waitForCdpTarget(debugPort);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');

    // Wait until harness function is defined
    for (let i = 0; i < 30; i += 1) {
      const check = await cdp.send('Runtime.evaluate', {
        expression: 'typeof window.runAllBrowserPocs === "function"',
        returnByValue: true
      });
      if (check?.result?.value === true) break;
      await delay(100);
    }

    const evalRes = await cdp.send('Runtime.evaluate', {
      expression: 'window.runAllBrowserPocs()',
      awaitPromise: true,
      returnByValue: true
    });

    if (evalRes.exceptionDetails) {
      throw new Error(
        `Browser harness threw: ${JSON.stringify(evalRes.exceptionDetails, null, 2)}`
      );
    }

    const report = {
      executedAt: new Date().toISOString(),
      chromePath: CHROME_BIN,
      platform: `${os.platform()} ${os.arch()} (${os.cpus()[0]?.model ?? 'unknown'})`,
      totalMemoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
      results: evalRes.result.value
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    if (cdp) cdp.close();
    chrome.kill('SIGTERM');
    await Promise.race([new Promise((r) => chrome.once('exit', r)), delay(2000)]);
    if (!chrome.killed) {
      chrome.kill('SIGKILL');
    }
    server.close();
    await fs.rm(userDataDir, { recursive: true, force: true });
    if (process.env.DEBUG_POC_CHROME === '1' && chromeStderr) {
      console.error(chromeStderr);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
