import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p18-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const tag = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])), 0);
  return Buffer.concat([len, tag, data, crc]);
}

function makeClassPng(bg: [number, number, number], fg: [number, number, number]): Buffer {
  const width = 48;
  const height = 48;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const inside = x >= 12 && x <= 36 && y >= 12 && y <= 36;
      const [r, g, b] = inside ? fg : bg;
      const offset = rowStart + 1 + x * 3;
      raw[offset] = r;
      raw[offset + 1] = g;
      raw[offset + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function makeTestConfig(varRoot: string): AppConfig {
  const repoRoot = findRepoRoot();
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    databaseUrl: TEST_DB_URL,
    varRoot,
    webOrigin: 'http://127.0.0.1:5173',
    sessionSecret: 'test-session-secret-0123456789abcdef',
    logLevel: 'silent',
    nodeName: 'p18-test-node',
    repoRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations')
  };
}

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

async function seedUser(email: string, password: string, displayName: string): Promise<string> {
  const id = `usr_${crypto.randomUUID()}`;
  await dbContext.db.insert(users).values({
    id,
    email,
    displayName,
    passwordHash: await hashPassword(password),
    status: 'active'
  });
  return id;
}

async function loginAs(
  targetApp: FastifyInstance,
  email: string,
  password: string
): Promise<{ cookie: string; csrfToken: string }> {
  const res = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  const body = res.json<{ csrf_token: string }>();
  return { cookie: extractCookieValue(res.headers['set-cookie']), csrfToken: body.csrf_token };
}

async function uploadImage(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  bytes: Buffer
): Promise<{ id: string; sha256: string }> {
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: bytes.byteLength,
      chunk_size: bytes.byteLength
    }
  });
  expect(initRes.statusCode).toBe(201);
  const uploadId = initRes.json<{ id: string }>().id;

  const chunkRes = await targetApp.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: bytes
  });
  expect(chunkRes.statusCode).toBe(200);

  const finRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(finRes.statusCode).toBe(201);
  return finRes.json<{ asset: { id: string; sha256: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p18-'));
  const config = makeTestConfig(tempVarRoot);
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, config.migrationsDir);

  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();

  app = await buildApp({
    config,
    db: dbContext.db,
    pool: dbContext.pool,
    mediaStorage,
    workerAuthToken: WORKER_HEADER_VALUE
  });
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE model_qualification_reports, model_evaluation_protocols, model_deployment_events, model_deployments, model_evaluations, trusted_signing_keys, training_runs, training_jobs, dataset_compliance_status, dataset_compliance_events, dataset_near_duplicate_reviews, training_dataset_samples, training_dataset_versions, training_datasets, media_perceptual_hashes, media_acquisition_groups, asset_annotation_versions, asset_annotations, training_eligibility_events, training_eligibility_records, training_authorizations, restoration_runs, quality_assessments, media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    "DELETE FROM model_artifacts WHERE artifact_kind <> 'builtin_adapter';"
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
  await fs.rm(path.join(tempVarRoot, 'data'), { recursive: true, force: true });
  await mediaStorage.ensureLayout();
});

afterAll(async () => {
  await app.close();
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P18 Model Training, Evaluation & Cross-Process Resource Gate integration tests', () => {
  it('enforces cross-process heavy_compute_slot_0 mutual exclusion between training & inference, stale worker 409 LEASE_LOST, and cancellation cleanup', async () => {
    await seedUser('ml-ops@local.dev', 'ops-pass-123', 'MLOpsOwner');
    const auth = await loginAs(app, 'ml-ops@local.dev', 'ops-pass-123');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'SlotGateWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'SlotGateProj' }
      })
      .then((r) => r.json<{ id: string }>().id);

    await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'project',
        target_project_id: projectId,
        authorized_basis: 'qc_consent',
        source_reference: 'sop-1'
      }
    });

    const asset1 = await uploadImage(
      app,
      auth,
      projectId,
      'q1.png',
      makeClassPng([220, 40, 20], [240, 240, 240])
    );
    const annRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${asset1.id}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { annotation_type: 'classification', payload: { label: 'quartz' } }
    });
    const annId = annRes.json<{ id: string }>().id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/asset-annotations/${annId}/verify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { verification_status: 'approved' }
    });

    const dsId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'slot-ds', problem_type: 'classification' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const dverId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/datasets/${dsId}/versions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => r.json<{ version: { id: string } }>().version.id);

    await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${dverId}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });

    // Submit 1 training job + 1 baseline analysis job
    const tjob1 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { dataset_version_id: dverId, architecture: 'classical_logreg_features' }
      })
      .then((r) => r.json<{ id: string }>());

    const infJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [asset1.id],
        parameters: {}
      }
    });
    expect(infJobRes.statusCode).toBe(201);

    // 1. Training worker claims heavy_compute_slot_0 -> blocks inference worker claim (204)
    const claimTrain = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/training-jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'trainer-worker-A', lease_seconds: 60 }
    });
    expect(claimTrain.statusCode).toBe(200);
    const trainLease = claimTrain.json<{ lease_token: string; job: { id: string } }>();
    expect(trainLease.job.id).toBe(tjob1.id);

    const blockedInf = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'inference-worker-B', lease_seconds: 60 }
    });
    expect(blockedInf.statusCode).toBe(200);
    expect(blockedInf.json<{ claim: unknown }>().claim).toBeNull();

    // 2. Simulate stale lease expiry -> inference worker B reclaims slot; stale trainer worker A gets 409 LEASE_LOST
    await dbContext.pool.query(
      "UPDATE runtime_resource_slots SET lease_expires_at = NOW() - INTERVAL '10 seconds'"
    );
    await dbContext.pool.query(
      "UPDATE training_jobs SET lease_expires_at = NOW() - INTERVAL '10 seconds' WHERE id = $1",
      [tjob1.id]
    );

    const reclaimedInf = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'inference-worker-B', lease_seconds: 60 }
    });
    expect(reclaimedInf.statusCode).toBe(200);

    const staleHb = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/training-jobs/${tjob1.id}/heartbeat`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'trainer-worker-A', lease_token: trainLease.lease_token }
    });
    expect(staleHb.statusCode).toBe(409);
    expect(staleHb.json<{ error: { code: string } }>().error.code).toBe('LEASE_LOST');

    // 3. While inference worker B holds slot, new queued training job is blocked (204)
    const tjob2 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { dataset_version_id: dverId, architecture: 'classical_logreg_features' }
      })
      .then((r) => r.json<{ id: string }>());

    const blockedTrain = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/training-jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'trainer-worker-C', lease_seconds: 60 }
    });
    expect(blockedTrain.statusCode).toBe(204);

    // Release inference slot via job failure/release, then claim & cancel tjob2 cleaning temp file
    const infClaimWrap = reclaimedInf.json<{
      claim: { job: { id: string }; lease_token: string } | null;
    }>();
    expect(infClaimWrap.claim).not.toBeNull();
    const infLease = infClaimWrap.claim!;
    const failInfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${infLease.job.id}/fail`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'inference-worker-B',
        lease_token: infLease.lease_token,
        error_code: 'SIMULATED_STOP',
        error_message: 'releasing slot for test'
      }
    });
    expect(failInfRes.statusCode).toBe(200);

    const claimT2 = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/training-jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'trainer-worker-C', lease_seconds: 60 }
    });
    expect(claimT2.statusCode).toBe(200);
    const t2Lease = claimT2.json<{ lease_token: string }>();

    const cancelReq = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${tjob2.id}/cancel`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(cancelReq.statusCode).toBe(200);

    const tempWeightFile = mediaStorage.resolveAbsolutePath('temporary/processing/orphan_t2.json');
    await fs.mkdir(path.dirname(tempWeightFile), { recursive: true });
    await fs.writeFile(tempWeightFile, '{"temp":true}', 'utf8');

    const failCancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/training-jobs/${tjob2.id}/fail`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'trainer-worker-C',
        lease_token: t2Lease.lease_token,
        error_code: 'CANCELLED_BY_USER',
        error_message: 'Worker honored cancellation',
        cancelled: true,
        temp_paths: [tempWeightFile]
      }
    });
    expect(failCancelRes.statusCode).toBe(200);
    expect(failCancelRes.json<{ state: string }>().state).toBe('cancelled');
    await expect(fs.stat(tempWeightFile)).rejects.toThrow();

    // Verify heavy_compute_slot_0 is completely free
    const slots = await app
      .inject({
        method: 'GET',
        url: '/api/v1/runtime/resource-slots',
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ slots: Array<{ slot_key: string; owner_job_id: string | null }> }>());
    const heavy = slots.slots.find((s) => s.slot_key === 'heavy_compute_slot_0');
    expect(heavy?.owner_job_id).toBeNull();
  });

  it('trains reproducibly across identical runs, enforces withdrawal gate, evaluates val/test splits independently, and verifies SHA-256 vs Ed25519 signatures', async () => {
    await seedUser('ml-lead@local.dev', 'lead-pass-123', 'MLLead');
    const auth = await loginAs(app, 'ml-lead@local.dev', 'lead-pass-123');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'TrainReproWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'TrainReproProj' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const grant = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'project',
          target_project_id: projectId,
          authorized_basis: 'internal_qc_consent',
          source_reference: 'sop-repro-2026'
        }
      })
      .then((r) => r.json<{ id: string }>());

    // Upload 6 distinct samples across 2 visually separable classes and 6 specimen groups so train/val/test all get populated
    const specs: Array<{
      name: string;
      spec: string;
      label: string;
      bg: [number, number, number];
      fg: [number, number, number];
    }> = [
      { name: 'q1.png', spec: 's1', label: 'quartz', bg: [215, 35, 25], fg: [245, 245, 245] },
      { name: 'q2.png', spec: 's2', label: 'quartz', bg: [205, 45, 30], fg: [235, 235, 235] },
      { name: 'q3.png', spec: 's3', label: 'quartz', bg: [220, 30, 20], fg: [250, 250, 250] },
      { name: 'm1.png', spec: 's4', label: 'mica', bg: [20, 195, 35], fg: [25, 25, 25] },
      { name: 'm2.png', spec: 's5', label: 'mica', bg: [25, 185, 45], fg: [30, 30, 30] },
      { name: 'm3.png', spec: 's6', label: 'mica', bg: [15, 205, 30], fg: [20, 20, 20] }
    ];

    for (const s of specs) {
      const asset = await uploadImage(app, auth, projectId, s.name, makeClassPng(s.bg, s.fg));
      await app.inject({
        method: 'PUT',
        url: `/api/v1/assets/${asset.id}/acquisition-group`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { specimen_id: s.spec }
      });
      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${asset.id}/annotations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { annotation_type: 'classification', payload: { label: s.label } }
      });
      const annId = annRes.json<{ id: string }>().id;
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${annId}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });
    }

    const dsId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'minerals-train', problem_type: 'classification' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const draft = await app
      .inject({
        method: 'POST',
        url: `/api/v1/datasets/${dsId}/versions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { split_config: { train_ratio: 0.6, val_ratio: 0.2, test_ratio: 0.2, seed: 42 } }
      })
      .then((r) =>
        r.json<{
          version: { id: string };
          near_duplicate_reviews: Array<{ id: string }>;
        }>()
      );

    for (const rev of draft.near_duplicate_reviews) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { resolution_status: 'confirmed_distinct', rationale: 'Distinct test specimens' }
      });
    }

    const pub = await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(pub.statusCode).toBe(200);

    // Run 1 & Run 2 on clean published snapshot with identical seed = 42
    const j1 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_logreg_features',
          hyperparameters: { seed: 42, epochs: 25 },
          idempotency_key: 'repro_run_1'
        }
      })
      .then((r) => r.json<{ id: string }>());

    // Idempotent retry returns same job ID
    const j1Retry = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_logreg_features',
          hyperparameters: { seed: 42, epochs: 25 },
          idempotency_key: 'repro_run_1'
        }
      })
      .then((r) => r.json<{ id: string }>());
    expect(j1Retry.id).toBe(j1.id);

    const j2 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_logreg_features',
          hyperparameters: { seed: 42, epochs: 25 },
          idempotency_key: 'repro_run_2'
        }
      })
      .then((r) => r.json<{ id: string }>());

    const run1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${j1.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(run1Res.statusCode).toBe(200);
    const run1 = run1Res.json<{
      job: { state: string };
      training_run: { peak_rss_mb: number; epoch_metrics: unknown[]; artifact_sha256: string };
      model: {
        id: string;
        artifact_kind: string;
        lifecycle_status: string;
        sha256: string;
        storage_key: string;
        checksum_intact: boolean;
        signature_status: string;
      };
      evaluations: Array<{
        evaluated_split: string;
        metrics: { accuracy: number };
        latency_benchmark: { p50_ms: number };
      }>;
    }>();

    expect(run1.job.state).toBe('succeeded');
    expect(run1.training_run.epoch_metrics.length).toBe(25);
    expect(run1.training_run.peak_rss_mb).toBeGreaterThan(0);
    expect(run1.model.artifact_kind).toBe('classical_trained_model');
    expect(run1.model.lifecycle_status).toBe('awaiting_approval');
    expect(run1.model.checksum_intact).toBe(true);
    expect(run1.model.signature_status).toBe('unsigned_checksum_only');
    expect(run1.evaluations.map((e) => e.evaluated_split).sort()).toEqual(['test', 'val']);
    expect(
      run1.evaluations.find((e) => e.evaluated_split === 'test')?.latency_benchmark.p50_ms
    ).toBeGreaterThanOrEqual(0);

    const run2 = await app
      .inject({
        method: 'POST',
        url: `/api/v1/training-jobs/${j2.id}/run-local`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => r.json<{ model: { sha256: string } }>());
    expect(run2.model.sha256).toBe(run1.model.sha256);

    // P28: ONNX-exportable architectures export real .onnx files, pass parity gate, and store ECE
    const onnxJob = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_logreg_onnx',
          hyperparameters: { seed: 42, epochs: 15 },
          idempotency_key: 'p28_onnx_run_1'
        }
      })
      .then((r) => r.json<{ id: string }>());

    const onnxRunRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${onnxJob.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(onnxRunRes.statusCode).toBe(200);
    const onnxRun = onnxRunRes.json<{
      job: { state: string; architecture: string };
      training_run: {
        peak_rss_mb: number;
        validation_metrics: {
          ece?: number;
          onnx_export_parity?: { parity_verified: boolean; parity_max_abs_diff: number };
        };
      };
      model: {
        id: string;
        artifact_kind: string;
        storage_key: string;
        checksum_intact: boolean;
      };
      evaluations: Array<{
        evaluated_split: string;
        metrics: { ece?: number; calibration_bins?: unknown[] };
      }>;
    }>();
    expect(onnxRun.job.state).toBe('succeeded');
    expect(onnxRun.job.architecture).toBe('classical_logreg_onnx');
    expect(onnxRun.model.artifact_kind).toBe('ml_weight_model');
    expect(onnxRun.model.storage_key.endsWith('.onnx')).toBe(true);
    expect(onnxRun.model.checksum_intact).toBe(true);
    expect(onnxRun.training_run.peak_rss_mb).toBeLessThanOrEqual(8192);
    expect(onnxRun.training_run.validation_metrics.onnx_export_parity?.parity_verified).toBe(true);
    expect(
      onnxRun.training_run.validation_metrics.onnx_export_parity?.parity_max_abs_diff
    ).toBeLessThanOrEqual(1e-3);
    const testEval = onnxRun.evaluations.find((e) => e.evaluated_split === 'test');
    expect(typeof testEval?.metrics.ece).toBe('number');
    expect((testEval?.metrics.calibration_bins ?? []).length).toBe(10);

    // Withdrawal compliance gate blocks un-overridden training submission (409 DATASET_WITHDRAWAL_AFFECTED)
    await app.inject({
      method: 'POST',
      url: `/api/v1/training-authorizations/${grant.id}/withdraw`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { withdrawal_reason: 'Withdrawn after first training run' }
    });
    const blockedAfterWithdraw = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { dataset_version_id: draft.version.id, architecture: 'classical_logreg_features' }
    });
    expect(blockedAfterWithdraw.statusCode).toBe(409);
    expect(blockedAfterWithdraw.json<{ error: { code: string } }>().error.code).toBe(
      'DATASET_WITHDRAWAL_AFFECTED'
    );

    // Ed25519 signing: generate keypair, register public key, test invalid sig, valid sig, tamper, and revocation
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const regKeyRes = await app.inject({
      method: 'POST',
      url: '/api/v1/signing-keys',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        key_id: 'lab-ed25519-v1',
        public_key_pem: pubPem,
        owner_label: 'Lab Lead Key'
      }
    });
    expect(regKeyRes.statusCode).toBe(201);

    const invalidAttach = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${run1.model.id}/signature`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        signing_key_id: 'lab-ed25519-v1',
        signature_b64: Buffer.from('not-a-valid-signature').toString('base64')
      }
    });
    expect(invalidAttach.statusCode).toBe(422);

    const originalWeightBytes = await mediaStorage.read(run1.model.storage_key);
    const validSigB64 = crypto.sign(null, originalWeightBytes, privateKey).toString('base64');

    const attachRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${run1.model.id}/signature`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { signing_key_id: 'lab-ed25519-v1', signature_b64: validSigB64 }
    });
    expect(attachRes.statusCode).toBe(200);
    expect(attachRes.json<{ signature_status: string }>().signature_status).toBe(
      'verified_signature'
    );

    // Tamper weights on disk -> checksum_intact=false and signature_status=invalid_signature
    const weightAbs = mediaStorage.resolveAbsolutePath(run1.model.storage_key);
    await fs.writeFile(weightAbs, `${originalWeightBytes.toString('utf8')} `, 'utf8');
    const tamperedDetail = await app
      .inject({
        method: 'GET',
        url: `/api/v1/trained-models/${run1.model.id}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ model: { checksum_intact: boolean; signature_status: string } }>());
    expect(tamperedDetail.model.checksum_intact).toBe(false);
    expect(tamperedDetail.model.signature_status).toBe('invalid_signature');

    // Restore original bytes, then revoke signing key -> signature_status=revoked_key
    await fs.writeFile(weightAbs, originalWeightBytes);
    await app.inject({
      method: 'POST',
      url: '/api/v1/signing-keys/lab-ed25519-v1/revoke',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    const revokedDetail = await app
      .inject({
        method: 'GET',
        url: `/api/v1/trained-models/${run1.model.id}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ model: { checksum_intact: boolean; signature_status: string } }>());
    expect(revokedDetail.model.checksum_intact).toBe(true);
    expect(revokedDetail.model.signature_status).toBe('revoked_key');
  });
});
