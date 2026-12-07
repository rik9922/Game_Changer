import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { type BuildAppDeps, buildApp } from '../app.js';
import type { DbContext } from '../db/client.js';

export class PortInUseError extends Error {
  public readonly code = 'PORT_IN_USE';

  constructor(
    public readonly host: string,
    public readonly port: number
  ) {
    super(`Port ${port} on ${host} is already in use by another process`);
    this.name = 'PortInUseError';
  }
}

export interface StartApiServerOptions extends Omit<BuildAppDeps, 'db' | 'pool'> {
  dbContext: DbContext;
  writePidFile?: boolean;
}

export interface RunningApiServer {
  app: FastifyInstance;
  address: string;
  closeGracefully: () => Promise<void>;
}

/** Start the Fastify API server with explicit port-conflict handling and idempotent shutdown. */
export async function startApiServer(opts: StartApiServerOptions): Promise<RunningApiServer> {
  const app = await buildApp({
    config: opts.config,
    db: opts.dbContext.db,
    pool: opts.dbContext.pool,
    mediaStorage: opts.mediaStorage,
    ...(opts.loggerStream ? { loggerStream: opts.loggerStream } : {})
  });

  let address: string;
  try {
    address = await app.listen({
      host: opts.config.apiHost,
      port: opts.config.apiPort
    });
  } catch (err) {
    await app.close().catch(() => undefined);
    if (err instanceof Error && 'code' in err && err.code === 'EADDRINUSE') {
      throw new PortInUseError(opts.config.apiHost, opts.config.apiPort);
    }
    throw err;
  }

  let pidFilePath: string | null = null;
  if (opts.writePidFile) {
    const runDir = path.resolve(opts.config.varRoot, 'run');
    await fs.mkdir(runDir, { recursive: true });
    pidFilePath = path.join(runDir, 'api.pid');
    await fs.writeFile(pidFilePath, `${process.pid}\n`, 'utf8');
  }

  let closingPromise: Promise<void> | null = null;

  const closeGracefully = async (): Promise<void> => {
    if (closingPromise) {
      return closingPromise;
    }

    closingPromise = (async () => {
      let timer: NodeJS.Timeout | undefined;
      try {
        await Promise.race([
          app.close(),
          new Promise<void>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new Error('Graceful shutdown timed out')),
              opts.config.shutdownTimeoutMs
            );
          })
        ]);
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
        await opts.dbContext.close().catch(() => undefined);
        if (pidFilePath) {
          await fs.rm(pidFilePath, { force: true }).catch(() => undefined);
        }
      }
    })();

    return closingPromise;
  };

  return { app, address, closeGracefully };
}
