#!/usr/bin/env node
/**
 * Deterministic, read-only reproduction script for Node/API findings
 * in Repo Phase P74 (adapted from Master Prompt proposed P71).
 *
 * Reproduces:
 * - REM-09: PythonLoopbackLiveProcessor accepts bogus/oversized length headers
 *           and lacks timeout/cleanup; @fastify/websocket omits maxPayload.
 * - REM-11: assertPermissiveLicence allows LGPL-3.0, AGPLv3, CC BY NC 4.0,
 *           CC-BY-SA-4.0, SSPL-1.0, and All Rights Reserved.
 * - REM-13a: DrizzleQueryError wraps PG code 23505 in err.cause, leaving err.code undefined.
 *
 * Does NOT modify any production code or database records.
 */

import { readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function reproRem09StaticAndHeaderCheck() {
  const bridgeSrc = readFileSync(
    path.join(repoRoot, 'apps/api/src/modules/live/live-frame-bridge.ts'),
    'utf8'
  );
  const appSrc = readFileSync(path.join(repoRoot, 'apps/api/src/app.ts'), 'utf8');
  const liveInfSrc = readFileSync(
    path.join(repoRoot, 'services/vision_worker/live_inference.py'),
    'utf8'
  );

  const sendReceiveMatch = bridgeSrc.match(/private async sendAndReceive[\s\S]*?async close/);
  const sendReceiveBody = sendReceiveMatch ? sendReceiveMatch[0] : '';

  const hasBufferConcat = sendReceiveBody.includes('Buffer.concat([rxBuf, chunk])');
  const hasMsgLenBound =
    sendReceiveBody.includes('msgLen >') || sendReceiveBody.includes('msgLen === 0');
  const hasTimeout = sendReceiveBody.includes('setTimeout') || sendReceiveBody.includes('timeout');
  const wsOmitsMaxPayload = appSrc.includes('app.register(websocket);');
  const pythonResponseNoCap = !liveInfSrc.includes('len(raw_resp) >');

  return {
    finding_id: 'REM-09',
    reproduced:
      hasBufferConcat && !hasMsgLenBound && !hasTimeout && wsOmitsMaxPayload && pythonResponseNoCap,
    has_on2_buffer_concat: hasBufferConcat,
    has_response_msg_len_bound: hasMsgLenBound,
    has_response_timeout: hasTimeout,
    fastify_websocket_omits_max_payload: wsOmitsMaxPayload,
    python_response_lacks_size_cap: pythonResponseNoCap
  };
}

async function reproRem09LiveTcpZeroLengthFrame() {
  // Verify Node parses zero-length uint32BE as JSON.parse("") failure mode
  const server = net.createServer((sock) => {
    sock.once('data', () => {
      const hdr = Buffer.alloc(4);
      hdr.writeUInt32BE(0, 0);
      sock.write(hdr);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  let zeroLenError = null;
  await new Promise((resolve) => {
    const client = net.connect(port, '127.0.0.1', () => {
      client.write(Buffer.from([0, 0, 0, 1, 0]));
    });
    let rxBuf = Buffer.alloc(0);
    client.on('data', (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);
      if (rxBuf.byteLength >= 4) {
        const msgLen = rxBuf.readUInt32BE(0);
        if (rxBuf.byteLength >= 4 + msgLen) {
          const jsonBuf = rxBuf.subarray(4, 4 + msgLen);
          try {
            JSON.parse(jsonBuf.toString('utf8'));
          } catch (err) {
            zeroLenError = err instanceof Error ? err.message : String(err);
          }
          client.destroy();
          server.close(() => resolve());
        }
      }
    });
  });

  return {
    finding_id: 'REM-09-zero-len',
    reproduced: zeroLenError !== null,
    parse_error: zeroLenError
  };
}

async function reproRem11LicenceDenylistBypass() {
  const validatorPath = path.join(
    repoRoot,
    'apps/api/dist/modules/task-packs/task-packs.validator.js'
  );
  const { assertPermissiveLicence } = await import(validatorPath);

  const testCases = [
    'LGPL-3.0',
    'AGPLv3',
    'GPLv3',
    'CC BY NC 4.0',
    'CC-BY-SA-4.0',
    'SSPL-1.0',
    'All Rights Reserved',
    'UNKNOWN'
  ];

  const bypassed = [];
  const rejected = [];
  for (const lic of testCases) {
    try {
      assertPermissiveLicence(lic, 'repro');
      bypassed.push(lic);
    } catch {
      rejected.push(lic);
    }
  }

  return {
    finding_id: 'REM-11',
    reproduced: bypassed.length === testCases.length,
    bypassed_count: bypassed.length,
    total_tested: testCases.length,
    bypassed,
    rejected
  };
}

async function reproRem13aDrizzleErrorWrapping() {
  const { DrizzleQueryError } = await import(
    path.join(
      repoRoot,
      'node_modules/.pnpm/drizzle-orm@0.45.4_@types+pg@8.23.1_pg@8.23.1/node_modules/drizzle-orm/errors.js'
    )
  );
  const pgErr = Object.assign(new Error('duplicate key value violates unique constraint'), {
    code: '23505'
  });
  const wrapped = new DrizzleQueryError('INSERT INTO analysis_jobs ...', [], pgErr);
  const topLevelCode = wrapped.code;
  const causeCode = wrapped.cause?.code;

  return {
    finding_id: 'REM-13a',
    reproduced: topLevelCode === undefined && causeCode === '23505',
    err_code: topLevelCode ?? null,
    err_cause_code: causeCode ?? null,
    note: 'jobs.service.ts:569 checks err.code === "23505", missing DrizzleQueryError.cause.code.'
  };
}

async function main() {
  const results = [
    reproRem09StaticAndHeaderCheck(),
    await reproRem09LiveTcpZeroLengthFrame(),
    await reproRem11LicenceDenylistBypass(),
    await reproRem13aDrizzleErrorWrapping()
  ];
  const summary = {
    phase: 'P74 (adapted from Master Prompt proposed P71)',
    node: process.version,
    total_checks: results.length,
    reproduced_count: results.filter((r) => r.reproduced).length,
    results
  };
  console.log(JSON.stringify(summary, null, 2));
  process.exit(summary.reproduced_count === summary.total_checks ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
