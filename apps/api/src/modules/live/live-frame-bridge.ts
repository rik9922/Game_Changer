import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import type {
  LiveFrameHeaderV1Contract,
  LiveResultEnvelopeV1Contract
} from '@camera-intel/api-contracts';
import { LiveFrameHeaderV1Schema } from '@camera-intel/api-contracts';
import { Value } from '@sinclair/typebox/value';
import { findRepoRoot } from '../../config/env.js';
import { validateMediaSignature } from '../media/media-validation.js';

export const LIVE_FRAME_MAX_HEADER_BYTES = 8 * 1024;
export const LIVE_FRAME_MAX_PACKET_BYTES = 2 * 1024 * 1024;

export interface LiveFrameDecodeResult {
  header: LiveFrameHeaderV1Contract;
  frameBytes: Buffer;
}

export class LivePacketValidationError extends Error {
  constructor(
    public readonly closeCode: number,
    public readonly errorCode: string,
    message: string
  ) {
    super(message);
    this.name = 'LivePacketValidationError';
  }
}

export interface LiveFrameProcessInput {
  header: LiveFrameHeaderV1Contract;
  frameBytes: Buffer;
  parameters: Record<string, unknown>;
  calibration: Record<string, unknown> | null;
}

export interface LiveFrameProcessor {
  processFrame(input: LiveFrameProcessInput): Promise<LiveResultEnvelopeV1Contract>;
  close?(): Promise<void>;
}

export function decodeAndValidateBinaryLiveFrame(packet: Buffer): LiveFrameDecodeResult {
  if (packet.byteLength > LIVE_FRAME_MAX_PACKET_BYTES) {
    throw new LivePacketValidationError(
      1009,
      'FRAME_PACKET_TOO_LARGE',
      `Binary packet size ${packet.byteLength} exceeds ${LIVE_FRAME_MAX_PACKET_BYTES} bytes`
    );
  }
  if (packet.byteLength < 5) {
    throw new LivePacketValidationError(
      1008,
      'TRUNCATED_LIVE_PACKET',
      `Truncated binary frame packet (${packet.byteLength} bytes)`
    );
  }

  const headerLen = packet.readUInt32BE(0);
  if (headerLen === 0 || headerLen > LIVE_FRAME_MAX_HEADER_BYTES) {
    throw new LivePacketValidationError(
      1008,
      'INVALID_FRAME_HEADER_LENGTH',
      `Invalid frame header length: ${headerLen}`
    );
  }
  if (4 + headerLen >= packet.byteLength) {
    throw new LivePacketValidationError(
      1008,
      'MALFORMED_LIVE_PACKET',
      'Binary live frame packet missing image payload'
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(packet.subarray(4, 4 + headerLen).toString('utf8'));
  } catch {
    throw new LivePacketValidationError(
      1008,
      'INVALID_FRAME_HEADER_JSON',
      'Frame header must be valid UTF-8 JSON'
    );
  }

  if (!Value.Check(LiveFrameHeaderV1Schema, parsed)) {
    throw new LivePacketValidationError(
      1008,
      'INVALID_FRAME_HEADER',
      'Frame header failed live.frame.v1 schema validation'
    );
  }

  const frameBytes = packet.subarray(4 + headerLen);
  if (!validateMediaSignature(frameBytes.subarray(0, 32), parsed.mime_type)) {
    throw new LivePacketValidationError(
      1008,
      'INVALID_FRAME_SIGNATURE',
      `Frame image payload does not match ${parsed.mime_type} signature`
    );
  }

  return { header: parsed, frameBytes };
}

export function encodeTrustedWorkerPacket(input: LiveFrameProcessInput): Buffer {
  const safeHeader: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input.header)) {
    if (!k.startsWith('_server_')) {
      safeHeader[k] = v;
    }
  }
  safeHeader._server_parameters = input.parameters;
  if (input.calibration) {
    safeHeader._server_calibration = input.calibration;
  }

  const headerBytes = Buffer.from(JSON.stringify(safeHeader), 'utf8');
  const inner = Buffer.allocUnsafe(4 + headerBytes.byteLength + input.frameBytes.byteLength);
  inner.writeUInt32BE(headerBytes.byteLength, 0);
  headerBytes.copy(inner, 4);
  input.frameBytes.copy(inner, 4 + headerBytes.byteLength);

  const framed = Buffer.allocUnsafe(4 + inner.byteLength);
  framed.writeUInt32BE(inner.byteLength, 0);
  inner.copy(framed, 4);
  return framed;
}

function resolvePythonExecutable(repoRoot: string): string {
  const envBin = process.env.PYTHON_BIN?.trim();
  if (envBin) {
    return envBin;
  }
  const candidates = [
    path.join(repoRoot, '.venv', 'bin', 'python'),
    path.join(repoRoot, '.venv', 'bin', 'python3')
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

/**
 * Persistent loopback TCP bridge to `python -m vision_worker.live_inference`.
 * Spawns lazily on first frame if no host/port is preconfigured and serializes frames safely.
 */
export class PythonLoopbackLiveProcessor implements LiveFrameProcessor {
  private readonly repoRoot: string;
  private readonly pythonBin: string;
  private host: string | null;
  private port: number | null;
  private proc: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private startPromise: Promise<void> | null = null;
  private callChain: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(opts?: { repoRoot?: string; host?: string; port?: number }) {
    this.repoRoot = opts?.repoRoot ?? findRepoRoot();
    this.pythonBin = resolvePythonExecutable(this.repoRoot);
    this.host = opts?.host ?? null;
    this.port = opts?.port ?? null;
  }

  private async ensureConnected(): Promise<net.Socket> {
    if (this.closed) {
      throw new Error('PythonLoopbackLiveProcessor is closed');
    }
    if (this.socket && !this.socket.destroyed) {
      return this.socket;
    }

    if (!this.startPromise) {
      this.startPromise = this.spawnAndConnect().finally(() => {
        this.startPromise = null;
      });
    }
    await this.startPromise;

    if (!this.socket || this.socket.destroyed) {
      throw new Error('Failed to establish loopback TCP connection to Python live worker');
    }
    return this.socket;
  }

  private async spawnAndConnect(): Promise<void> {
    if (this.host === null || this.port === null) {
      await this.spawnServer();
    }
    const targetHost = this.host ?? '127.0.0.1';
    const targetPort = this.port ?? 0;

    this.socket = await new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection({ host: targetHost, port: targetPort }, () => {
        sock.setNoDelay(true);
        resolve(sock);
      });
      sock.once('error', (err) => reject(err));
    });
  }

  private async spawnServer(): Promise<void> {
    const servicesDir = path.join(this.repoRoot, 'services');
    const existingPyPath = process.env.PYTHONPATH;
    const pythonPath = existingPyPath
      ? `${servicesDir}${path.delimiter}${existingPyPath}`
      : servicesDir;

    const child = spawn(
      this.pythonBin,
      ['-m', 'vision_worker.live_inference', '--host', '127.0.0.1', '--port', '0'],
      {
        cwd: this.repoRoot,
        env: { ...process.env, PYTHONPATH: pythonPath },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );
    this.proc = child;

    const ready = await new Promise<{ host: string; port: number }>((resolve, reject) => {
      const rl = readline.createInterface({ input: child.stdout });
      const timer = setTimeout(() => {
        rl.close();
        reject(new Error('Timed out waiting for Python live inference server startup'));
      }, 15_000);

      let stderrTail = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-500);
      });

      child.once('exit', (code) => {
        clearTimeout(timer);
        rl.close();
        reject(new Error(`Python live inference exited unexpectedly (${code}): ${stderrTail}`));
      });

      rl.on('line', (line) => {
        try {
          const parsed = JSON.parse(line) as { ready?: boolean; host?: string; port?: number };
          if (parsed.ready && parsed.host && typeof parsed.port === 'number') {
            clearTimeout(timer);
            rl.close();
            resolve({ host: parsed.host, port: parsed.port });
          }
        } catch {
          // Ignore non-JSON log lines on stdout if any
        }
      });
    });

    this.host = ready.host;
    this.port = ready.port;
  }

  async processFrame(input: LiveFrameProcessInput): Promise<LiveResultEnvelopeV1Contract> {
    const task = this.callChain.then(() => this.sendAndReceive(input));
    this.callChain = task.catch(() => undefined);
    return task;
  }

  private async sendAndReceive(
    input: LiveFrameProcessInput
  ): Promise<LiveResultEnvelopeV1Contract> {
    const sock = await this.ensureConnected();
    const packet = encodeTrustedWorkerPacket(input);

    return new Promise<LiveResultEnvelopeV1Contract>((resolve, reject) => {
      let rxBuf = Buffer.alloc(0);
      const cleanup = () => {
        sock.off('data', onData);
        sock.off('error', onError);
        sock.off('close', onClose);
      };
      const onError = (err: Error) => {
        cleanup();
        this.socket = null;
        reject(err);
      };
      const onClose = () => {
        cleanup();
        this.socket = null;
        reject(new Error('Python live worker TCP connection closed mid-frame'));
      };
      const onData = (chunk: Buffer) => {
        rxBuf = Buffer.concat([rxBuf, chunk]);
        if (rxBuf.byteLength < 4) return;
        const msgLen = rxBuf.readUInt32BE(0);
        if (rxBuf.byteLength < 4 + msgLen) return;
        const jsonBuf = rxBuf.subarray(4, 4 + msgLen);
        cleanup();
        try {
          const parsed = JSON.parse(jsonBuf.toString('utf8')) as
            | LiveResultEnvelopeV1Contract
            | { schema_version: 'live.error.v1'; error_code: string; message: string };
          if (parsed.schema_version === 'live.error.v1') {
            reject(new Error(`${parsed.error_code}: ${parsed.message}`));
            return;
          }
          resolve(parsed);
        } catch (err) {
          reject(err);
        }
      };

      sock.on('data', onData);
      sock.on('error', onError);
      sock.on('close', onClose);
      sock.write(packet);
    });
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
    this.socket = null;
    if (this.proc && !this.proc.killed) {
      this.proc.kill('SIGTERM');
    }
    this.proc = null;
  }
}
