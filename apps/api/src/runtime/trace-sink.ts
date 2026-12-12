import fs from 'node:fs/promises';
import path from 'node:path';
import type { AdminDiagnosticsTracesResponse, AdminTraceSpan } from '@camera-intel/api-contracts';

export const DEFAULT_TRACE_MAX_DAYS = 7;
export const DEFAULT_TRACE_MAX_BYTES = 100 * 1024 * 1024;

export interface LocalTraceSinkOptions {
  maxDays?: number;
  maxBytes?: number;
}

export class LocalTraceSink {
  private readonly traceFile: string;
  private readonly maxDays: number;
  private readonly maxBytes: number;
  private writeChain: Promise<void> = Promise.resolve();

  constructor(varRoot: string, opts?: LocalTraceSinkOptions) {
    this.traceFile = path.join(varRoot, 'traces', 'spans.jsonl');
    this.maxDays = Math.max(1, opts?.maxDays ?? DEFAULT_TRACE_MAX_DAYS);
    this.maxBytes = Math.max(1024, opts?.maxBytes ?? DEFAULT_TRACE_MAX_BYTES);
  }

  getTraceFilePath(): string {
    return this.traceFile;
  }

  recordSpan(span: AdminTraceSpan): void {
    this.writeChain = this.writeChain.then(() => this.appendAndPrune(span)).catch(() => undefined);
  }

  async flush(): Promise<void> {
    await this.writeChain;
  }

  private async appendAndPrune(span: AdminTraceSpan): Promise<void> {
    await fs.mkdir(path.dirname(this.traceFile), { recursive: true });
    const line = `${JSON.stringify(span)}\n`;
    await fs.appendFile(this.traceFile, line, 'utf8');

    const stat = await fs.stat(this.traceFile).catch(() => null);
    if (!stat || stat.size <= this.maxBytes) {
      return;
    }

    const raw = await fs.readFile(this.traceFile, 'utf8').catch(() => '');
    const cutoffMs = Date.now() - this.maxDays * 24 * 60 * 60 * 1000;
    const kept: string[] = [];
    let runningBytes = 0;

    const lines = raw.split('\n').filter((l) => l.trim().length > 0);
    // Keep newest valid non-expired lines up to 80% of maxBytes
    const targetBytes = Math.floor(this.maxBytes * 0.8);
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const candidate = lines[i]!;
      try {
        const parsed = JSON.parse(candidate) as Partial<AdminTraceSpan>;
        const tsMs = parsed.timestamp ? Date.parse(parsed.timestamp) : Number.NaN;
        if (Number.isFinite(tsMs) && tsMs < cutoffMs) {
          continue;
        }
      } catch {
        continue;
      }
      const lineBytes = Buffer.byteLength(`${candidate}\n`, 'utf8');
      if (runningBytes + lineBytes > targetBytes && kept.length > 0) {
        break;
      }
      kept.push(candidate);
      runningBytes += lineBytes;
    }

    kept.reverse();
    const tmpPath = `${this.traceFile}.${process.pid}.tmp`;
    await fs.writeFile(tmpPath, kept.length > 0 ? `${kept.join('\n')}\n` : '', 'utf8');
    await fs.rename(tmpPath, this.traceFile);
  }

  async query(opts?: {
    correlationId?: string;
    jobId?: string;
    limit?: number;
  }): Promise<AdminDiagnosticsTracesResponse> {
    await this.flush();
    const limit = Math.max(1, Math.min(500, opts?.limit ?? 100));
    const stat = await fs.stat(this.traceFile).catch(() => null);
    if (!stat) {
      return {
        retention_policy: {
          max_days: this.maxDays,
          max_bytes: this.maxBytes,
          current_bytes: 0,
          span_count: 0
        },
        spans: []
      };
    }

    const raw = await fs.readFile(this.traceFile, 'utf8').catch(() => '');
    const cutoffMs = Date.now() - this.maxDays * 24 * 60 * 60 * 1000;
    const allSpans: AdminTraceSpan[] = [];
    for (const line of raw.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as AdminTraceSpan;
        const tsMs = Date.parse(parsed.timestamp);
        if (Number.isFinite(tsMs) && tsMs < cutoffMs) continue;
        allSpans.push(parsed);
      } catch {
        // Ignore partial tail lines across concurrent writers
      }
    }

    const corrFilter = opts?.correlationId?.trim().toLowerCase();
    const jobFilter = opts?.jobId?.trim().toLowerCase();

    const filtered: AdminTraceSpan[] = [];
    for (let i = allSpans.length - 1; i >= 0 && filtered.length < limit; i -= 1) {
      const sp = allSpans[i]!;
      if (corrFilter && !sp.correlation_id?.toLowerCase().includes(corrFilter)) continue;
      if (jobFilter && !sp.job_id?.toLowerCase().includes(jobFilter)) continue;
      filtered.push(sp);
    }

    return {
      retention_policy: {
        max_days: this.maxDays,
        max_bytes: this.maxBytes,
        current_bytes: stat.size,
        span_count: allSpans.length
      },
      spans: filtered
    };
  }
}
