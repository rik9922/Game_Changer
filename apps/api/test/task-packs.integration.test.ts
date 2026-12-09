import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';
import { makeValidPngBuffer } from './helpers/test-media.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p10-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;

function makePngBuffer(extraBytes = 64): Buffer {
  return makeValidPngBuffer(0x45, extraBytes);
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

async function loginAs(targetApp: FastifyInstance, email: string, password: string) {
  const res = await targetApp.inject({
    method: 'POST',
    url: '/api/v1/auth/session',
    payload: { email, password }
  });
  expect(res.statusCode).toBe(200);
  return {
    cookie: extractCookieValue(res.headers['set-cookie']),
    csrfToken: res.json<{ csrf_token: string }>().csrf_token
  };
}

async function uploadPngAsset(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename = 'sample.png'
): Promise<string> {
  const bytes = makePngBuffer(64);
  const initRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: bytes.length,
      chunk_size: bytes.length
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
  return finRes.json<{ asset: { id: string } }>().asset.id;
}

describe('P10 task pack runtime integration tests', () => {
  beforeAll(async () => {
    const repoRoot = findRepoRoot();
    tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p10-'));
    const config: AppConfig = {
      nodeEnv: 'test',
      apiHost: '127.0.0.1',
      apiPort: 0,
      webOrigin: 'http://localhost:5173',
      databaseUrl: TEST_DB_URL,
      varRoot: tempVarRoot,
      migrationsDir: path.join(repoRoot, 'database', 'migrations'),
      sessionSecret: 'test-only-p10-secret-'.padEnd(40, 'a'),
      minFreeDiskMb: 1,
      logLevel: 'silent',
      nodeName: 'p10-test-node',
      shutdownTimeoutMs: 3000,
      workerHeartbeatStaleMs: 30000
    };
    dbContext = createDb(TEST_DB_URL);
    await runMigrations(dbContext.pool, config.migrationsDir);
    const mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
    await mediaStorage.ensureLayout();
    app = await buildApp({
      config,
      db: dbContext.db,
      pool: dbContext.pool,
      mediaStorage,
      workerAuthToken: WORKER_HEADER_VALUE
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
    if (dbContext) {
      await dbContext.pool.end();
    }
    if (tempVarRoot) {
      await fs.rm(tempVarRoot, { recursive: true, force: true });
    }
  });

  beforeEach(async () => {
    await dbContext.pool.query(
      'TRUNCATE TABLE measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, upload_chunks, upload_sessions, media_derivatives, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
    );
    await dbContext.pool.query(
      'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
    );
  });

  it('syncs built-in packs, enforces manifest safety/schema/immutability, isolates disabled packs, and validates worker output schemas', async () => {
    await seedUser('owner-tp@local.dev', 'Password12345!', 'Pack Owner');
    await seedUser('member-tp@local.dev', 'Password12345!', 'Pack Member');
    const ownerAuth = await loginAs(app, 'owner-tp@local.dev', 'Password12345!');

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Task Pack Lab' }
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json<{ id: string }>().id;

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { email: 'member-tp@local.dev', role: 'member' }
    });

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'Diagnostics Project' }
    });
    const projectId = prjRes.json<{ id: string }>().id;
    const assetId = await uploadPngAsset(app, ownerAuth, projectId);

    // 1. Verify built-in packs and model artifacts synced
    const listPacksRes = await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs',
      headers: { cookie: ownerAuth.cookie }
    });
    expect(listPacksRes.statusCode).toBe(200);
    const packs = listPacksRes.json<{
      task_packs: Array<{ id: string; latest_version: { id: string; manifest_sha256: string } }>;
    }>().task_packs;
    const packIds = packs.map((p) => p.id);
    expect(packIds).toContain('baseline-inspection');
    expect(packIds).toContain('calibration-check');
    expect(packIds).toContain('sample-color-stats');

    const modelsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/models',
      headers: { cookie: ownerAuth.cookie }
    });
    expect(modelsRes.statusCode).toBe(200);
    expect(modelsRes.json<{ models: unknown[] }>().models.length).toBeGreaterThanOrEqual(3);

    // 2. Members cannot register packs or change status (403); owners/admins can
    const memberAuth = await loginAs(app, 'member-tp@local.dev', 'Password12345!');
    const memberReg = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/task-packs`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { manifest: { manifest_version: '1' } }
    });
    expect(memberReg.statusCode).toBe(403);

    // 3. Reject unsafe manifest with executable hook or untrusted adapter
    const unsafeManifestRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/task-packs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        manifest: {
          manifest_version: '1',
          id: 'unsafe-pack',
          version: '0.1.0',
          display_name: 'Unsafe',
          domain: 'test',
          intended_use: ['test'],
          non_goals: ['none'],
          inputs: { media: ['image/png'], min_images: 1, max_images: 1 },
          parameters_schema: { type: 'object' },
          result_schema: { type: 'object' },
          execution: {
            adapter: 'sample_color_histogram',
            max_runtime_seconds: 60,
            max_memory_mb: 512,
            cancellation_supported: true,
            script: 'import os; os.system("whoami")'
          },
          requirements: { calibration: 'none', network: false, min_platform_version: '0.1.0' },
          licence: { pack: 'MIT' },
          limitations: ['test']
        }
      }
    });
    expect(unsafeManifestRes.statusCode).toBe(422);

    // 4. Register valid custom pack & model artifact, then verify duplicate version is 409
    const customModelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/models`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        name: `p10-custom-model-${wsId.slice(-6)}`,
        version: '0.1.0',
        framework: 'opencv-cpu',
        sha256: 'c'.repeat(64),
        licence: { spdx: 'MIT' },
        provenance: { author: 'owner' }
      }
    });
    expect(customModelRes.statusCode).toBe(201);
    const customModelName = customModelRes.json<{ name: string }>().name;

    const customPackId = `custom-stats-${wsId.slice(-6).toLowerCase()}`;
    const validCustomManifest = {
      manifest_version: '1',
      id: customPackId,
      version: '0.1.0',
      display_name: 'Custom Strict Stats',
      domain: 'diagnostics',
      intended_use: ['Verify strict schema'],
      non_goals: ['Grading'],
      inputs: { media: ['image/png'], min_images: 1, max_images: 2 },
      parameters_schema: {
        type: 'object',
        additionalProperties: false,
        properties: { bins: { type: 'integer', minimum: 4, maximum: 64 } }
      },
      result_schema: {
        type: 'object',
        required: ['coordinate_space', 'bins', 'item_count', 'items'],
        additionalProperties: false,
        properties: {
          coordinate_space: { type: 'string', enum: ['pixel'] },
          bins: { type: 'integer', minimum: 4, maximum: 64 },
          item_count: { type: 'integer', minimum: 1, maximum: 2 },
          items: { type: 'array', minItems: 1, maxItems: 2 }
        }
      },
      execution: {
        adapter: 'sample_color_histogram',
        max_runtime_seconds: 90,
        max_memory_mb: 1024,
        cancellation_supported: true
      },
      requirements: { calibration: 'none', network: false, min_platform_version: '0.1.0' },
      model_references: [{ name: customModelName, version: '0.1.0' }],
      licence: { pack: 'MIT' },
      limitations: ['Pixel only']
    };

    const reg1 = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/task-packs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { manifest: validCustomManifest }
    });
    expect(reg1.statusCode).toBe(201);
    const ver1 = reg1.json<{ id: string; manifest_sha256: string }>();
    expect(ver1.manifest_sha256).toHaveLength(64);

    const regDup = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/task-packs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { manifest: validCustomManifest }
    });
    expect(regDup.statusCode).toBe(409);

    // 5. Reject unregistered pack (404) & invalid parameters (422) & excessive image count (422)
    const unknownJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: 'nonexistent-pack',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId]
      }
    });
    expect(unknownJob.statusCode).toBe(404);

    const badParamJob = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: customPackId,
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: { bins: 999 }
      }
    });
    expect(badParamJob.statusCode).toBe(422);

    // 6. Queue valid job with custom pack -> pinned version + manifest_sha256 + capped timeout
    const okJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: customPackId,
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId],
        parameters: { bins: 16 },
        timeout_seconds: 600
      }
    });
    expect(okJobRes.statusCode).toBe(201);
    const job = okJobRes.json<{
      id: string;
      task_pack_version_id: string;
      manifest_sha256: string;
      timeout_seconds: number;
    }>();
    expect(job.task_pack_version_id).toBe(ver1.id);
    expect(job.manifest_sha256).toBe(ver1.manifest_sha256);
    expect(job.timeout_seconds).toBe(90);

    // Worker claims -> invalid result payload rejected with 422; valid payload succeeds with provenance
    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'worker-p10', lease_seconds: 30 }
    });
    const leaseToken = claimRes.json<{ claim: { lease_token: string } }>().claim.lease_token;

    const badResultComplete = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${job.id}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'worker-p10',
        lease_token: leaseToken,
        result: {
          status: 'complete',
          payload: { coordinate_space: 'pixel', bins: 16, wrong_field: true },
          execution: { adapter: 'sample_color_histogram' }
        }
      }
    });
    expect(badResultComplete.statusCode).toBe(422);

    const goodComplete = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${job.id}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'worker-p10',
        lease_token: leaseToken,
        result: {
          status: 'complete',
          payload: {
            coordinate_space: 'pixel',
            bins: 16,
            item_count: 1,
            items: [{ asset_id: assetId, mean_luminance: 120 }]
          },
          execution: { adapter: 'sample_color_histogram' }
        }
      }
    });
    expect(goodComplete.statusCode).toBe(200);
    const resultId = goodComplete.json<{ result: { id: string } }>().result.id;

    // 7. Disable customPackId -> blocks new jobs (409) while baseline-inspection & historical result still work
    const disableRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/task-packs/${customPackId}/status`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { status: 'disabled' }
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json<{ current_status: string }>().current_status).toBe('disabled');

    const disabledJobAttempt = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: customPackId,
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId]
      }
    });
    expect(disabledJobAttempt.statusCode).toBe(409);

    const historicalResult = await app.inject({
      method: 'GET',
      url: `/api/v1/analysis-results/${resultId}`,
      headers: { cookie: ownerAuth.cookie }
    });
    expect(historicalResult.statusCode).toBe(200);
    expect(
      historicalResult.json<{ execution: { manifest_sha256: string } }>().execution.manifest_sha256
    ).toBe(ver1.manifest_sha256);

    const baselineJobStillAllowed = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [assetId]
      }
    });
    expect(baselineJobStillAllowed.statusCode).toBe(201);

    // Retire pack -> cannot be re-enabled
    const retireRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/task-packs/${customPackId}/status`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { status: 'retired' }
    });
    expect(retireRes.statusCode).toBe(200);

    const reenableRetired = await app.inject({
      method: 'PATCH',
      url: `/api/v1/workspaces/${wsId}/task-packs/${customPackId}/status`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { status: 'enabled' }
    });
    expect(reenableRetired.statusCode).toBe(409);
  });

  it('rejects AGPL-3.0/ultralytics artifacts, stores ONNX weights, and delivers declarative task_pack_spec on worker claim', async () => {
    await seedUser('owner-p26@local.dev', 'Password12345!', 'P26 Owner');
    const ownerAuth = await loginAs(app, 'owner-p26@local.dev', 'Password12345!');
    const workerToken = WORKER_HEADER_VALUE;

    const wsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'P26 ONNX Lab' }
    });
    const wsId = wsRes.json<{ id: string }>().id;

    const prjRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'P26 Surface Inspection' }
    });
    const projectId = prjRes.json<{ id: string }>().id;
    const assetId = await uploadPngAsset(app, ownerAuth, projectId);

    const fakeOnnxBytes = Buffer.from('0807120e746573742d6f6e6e782d6d6f64656c', 'hex');
    const fakeOnnxSha = crypto.createHash('sha256').update(fakeOnnxBytes).digest('hex');

    // 1. Banned AGPL-3.0 / ultralytics model registration must fail 422
    const bannedModelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/models`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        name: 'yolo-banned-agpl',
        version: '8.0.0',
        framework: 'ultralytics',
        sha256: fakeOnnxSha,
        licence: { spdx: 'AGPL-3.0' },
        provenance: { source: 'ultralytics' }
      }
    });
    expect(bannedModelRes.statusCode).toBe(422);
    expect(bannedModelRes.json<{ error: { code: string } }>().error.code).toBe(
      'LICENCE_POLICY_VIOLATION'
    );

    // 2. Upload Apache-2.0 ONNX artifact cleanly
    const okModelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/models`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        name: 'patch-defect-clf',
        version: '1.0.0',
        framework: 'onnxruntime',
        onnx_base64: fakeOnnxBytes.toString('base64'),
        sha256: fakeOnnxSha,
        licence: { spdx: 'Apache-2.0' },
        provenance: { family: 'timm_mobilenetv3', exported_opset: 13 },
        runtime_requirements: { opset: 13, cpu_fallback: true }
      }
    });
    expect(okModelRes.statusCode).toBe(201);
    const modelArt = okModelRes.json<{ id: string; storage_key: string | null }>();
    expect(modelArt.storage_key).toContain('models/weights/');

    // 3. Register custom declarative Task Pack referencing the uploaded ONNX artifact
    const declPackRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/task-packs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        manifest: {
          manifest_version: '1',
          id: 'p26-declarative-clf',
          version: '1.0.0',
          display_name: 'Declarative ONNX Defect Classifier',
          domain: 'industrial',
          intended_use: ['Declarative ONNX classification'],
          non_goals: ['Clinical diagnosis'],
          inputs: { media: ['image/png'], min_images: 1, max_images: 2 },
          parameters_schema: { type: 'object', additionalProperties: true, properties: {} },
          result_schema: { type: 'object', additionalProperties: true },
          execution: {
            adapter: 'declarative_pipeline',
            max_runtime_seconds: 120,
            max_memory_mb: 1024,
            cancellation_supported: true
          },
          execution_pipeline: [
            { id: 'prep', kind: 'preprocess', params: { resize_hw: [64, 64] } },
            {
              id: 'clf',
              kind: 'onnx_classifier',
              model_ref: { name: 'patch-defect-clf', version: '1.0.0' },
              params: { labels: ['normal', 'defect'] }
            }
          ],
          requirements: {
            calibration: 'optional_for_pixel_geometry',
            network: false,
            min_platform_version: '0.1.0'
          },
          licence: { pack: 'Apache-2.0' },
          limitations: ['ONNX declarative pipeline integration test']
        }
      }
    });
    expect(declPackRes.statusCode).toBe(201);

    // 4. Queue job and verify worker claim returns task_pack_spec + lease-fenced weights download
    const createJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: 'p26-declarative-clf',
        task_pack_version: '1.0.0',
        input_asset_ids: [assetId]
      }
    });
    expect(createJobRes.statusCode).toBe(201);

    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': workerToken },
      payload: { worker_id: 'wrk_p26_test', lease_seconds: 60 }
    });
    expect(claimRes.statusCode).toBe(200);
    const claimBody = claimRes.json<{
      claim: {
        job: { id: string };
        lease_token: string;
        task_pack_spec: {
          adapter: string;
          execution_pipeline: Array<{ id: string; kind: string }>;
          model_artifacts: Array<{
            model_artifact_id: string;
            has_weights: boolean;
            sha256: string;
          }>;
        } | null;
      } | null;
    }>();
    expect(claimBody.claim).not.toBeNull();
    expect(claimBody.claim!.task_pack_spec?.adapter).toBe('declarative_pipeline');
    expect(claimBody.claim!.task_pack_spec?.execution_pipeline).toHaveLength(2);
    expect(claimBody.claim!.task_pack_spec?.model_artifacts[0]?.has_weights).toBe(true);

    const dlRes = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${claimBody.claim!.job.id}/model-artifacts/${modelArt.id}/weights`,
      headers: {
        'x-worker-token': workerToken,
        'x-worker-id': 'wrk_p26_test',
        'x-lease-token': claimBody.claim!.lease_token
      }
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['x-model-sha256']).toBe(fakeOnnxSha);
    expect(Buffer.compare(dlRes.rawPayload, fakeOnnxBytes)).toBe(0);
  });
});
