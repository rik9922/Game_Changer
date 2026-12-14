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
import { memberships, modelArtifacts, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { TaskPackService } from '../src/modules/task-packs/task-packs.service.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p19-local-credential-v1';

let dbContext: DbContext;
let app: FastifyInstance;
let signedPolicyApp: FastifyInstance;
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
    apiHost: '127.0.0.1',
    apiPort: 0,
    databaseUrl: TEST_DB_URL,
    varRoot,
    webOrigin: 'http://127.0.0.1:5173',
    sessionSecret: 'test-session-secret-0123456789abcdef',
    minFreeDiskMb: 1,
    logLevel: 'silent',
    nodeName: 'p19-test-node',
    shutdownTimeoutMs: 3000,
    workerHeartbeatStaleMs: 30000,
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

async function setupProjectDatasetAndTrainModel(
  targetApp: FastifyInstance,
  ownerAuth: { cookie: string; csrfToken: string }
) {
  const wsId = await targetApp
    .inject({
      method: 'POST',
      url: '/api/v1/workspaces',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'P19GovWS' }
    })
    .then((r) => r.json<{ id: string }>().id);

  const projectId = await targetApp
    .inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/projects`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'P19GovProj' }
    })
    .then((r) => r.json<{ id: string }>().id);

  await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/training-authorizations`,
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
    payload: {
      scope_type: 'project',
      target_project_id: projectId,
      authorized_basis: 'qc_consent',
      source_reference: 'sop-p19-1'
    }
  });

  const specimens = [
    { name: 'quartz_a.png', label: 'quartz', bg: [230, 40, 30] as [number, number, number] },
    { name: 'quartz_b.png', label: 'quartz', bg: [220, 45, 35] as [number, number, number] },
    { name: 'quartz_c.png', label: 'quartz', bg: [215, 50, 35] as [number, number, number] },
    { name: 'quartz_d.png', label: 'quartz', bg: [210, 40, 25] as [number, number, number] },
    { name: 'feldspar_a.png', label: 'feldspar', bg: [30, 80, 230] as [number, number, number] },
    { name: 'feldspar_b.png', label: 'feldspar', bg: [35, 85, 220] as [number, number, number] },
    { name: 'feldspar_c.png', label: 'feldspar', bg: [40, 90, 215] as [number, number, number] },
    { name: 'feldspar_d.png', label: 'feldspar', bg: [25, 75, 210] as [number, number, number] }
  ];

  const assets: Array<{ id: string; sha256: string; label: string }> = [];
  for (let i = 0; i < specimens.length; i += 1) {
    const spec = specimens[i]!;
    const asset = await uploadImage(
      targetApp,
      ownerAuth,
      projectId,
      spec.name,
      makeClassPng(spec.bg, [245 - i, 240 - i, 240 - i])
    );
    assets.push({ id: asset.id, sha256: asset.sha256, label: spec.label });

    const ann = await targetApp
      .inject({
        method: 'POST',
        url: `/api/v1/assets/${asset.id}/annotations`,
        headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
        payload: { annotation_type: 'classification', payload: { label: spec.label } }
      })
      .then((r) => r.json<{ id: string }>());

    await targetApp.inject({
      method: 'POST',
      url: `/api/v1/asset-annotations/${ann.id}/verify`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { verification_status: 'approved' }
    });
  }

  const dsId = await targetApp
    .inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/datasets`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { name: 'minerals-p19-ds', problem_type: 'classification' }
    })
    .then((r) => r.json<{ id: string }>().id);

  const dverRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/datasets/${dsId}/versions`,
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
    payload: {
      split_config: {
        train_ratio: 0.5,
        val_ratio: 0.25,
        test_ratio: 0.25,
        seed: 19,
        stratify_by_label: true,
        exclude_unusable_quality: false,
        require_verified_annotation: true
      }
    }
  });
  expect(dverRes.statusCode).toBe(201);
  const dverId = dverRes.json<{ version: { id: string } }>().version.id;

  const pubRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/dataset-versions/${dverId}/publish`,
    headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
    payload: { notes: 'Local synthetic test fixture' }
  });
  expect(pubRes.statusCode).toBe(200);
  const pubVersion = pubRes.json<{ version: { snapshot_sha256: string } }>().version;

  const versionsRaw = await targetApp.inject({
    method: 'GET',
    url: '/api/v1/task-packs/baseline-inspection/versions',
    headers: { cookie: ownerAuth.cookie }
  });
  expect(versionsRaw.statusCode).toBe(200);
  const versionsRes = versionsRaw.json<{
    versions: Array<{ id: string; version: string; manifest_sha256: string }>;
  }>();
  const baselinePackVer = versionsRes.versions[0]!;

  return {
    wsId,
    projectId,
    assets,
    dverId,
    datasetSnapshotSha256: pubVersion.snapshot_sha256,
    baselinePackVer
  };
}

async function trainModelLocally(
  targetApp: FastifyInstance,
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  datasetVersionId: string,
  seed: number,
  modelName: string
) {
  const jobRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/training-jobs`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      dataset_version_id: datasetVersionId,
      architecture: 'classical_logreg_features',
      model_name: modelName,
      hyperparameters: { seed, epochs: 25 }
    }
  });
  expect(jobRes.statusCode).toBe(201);
  const tjobId = jobRes.json<{ id: string }>().id;

  const runRes = await targetApp.inject({
    method: 'POST',
    url: `/api/v1/training-jobs/${tjobId}/run-local`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(runRes.statusCode).toBe(200);
  return runRes.json<{
    model: {
      id: string;
      version: string;
      sha256: string;
      storage_key: string;
      lifecycle_status: string;
      signature_status: string;
    };
    training_run: { id: string; dataset_snapshot_sha256: string };
  }>();
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p19-'));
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

  signedPolicyApp = await buildApp({
    config,
    db: dbContext.db,
    pool: dbContext.pool,
    mediaStorage,
    workerAuthToken: WORKER_HEADER_VALUE,
    requireSignedModelDeployments: true
  });
});

beforeEach(async () => {
  await dbContext.pool.query(
    'TRUNCATE TABLE model_qualification_reports, model_evaluation_protocols, model_deployment_events, model_deployments, trusted_signing_keys, model_evaluations, training_runs, training_jobs, dataset_compliance_status, dataset_compliance_events, dataset_near_duplicate_reviews, training_dataset_samples, training_dataset_versions, training_datasets, media_perceptual_hashes, media_acquisition_groups, asset_annotation_versions, asset_annotations, training_eligibility_events, training_eligibility_records, training_authorizations, restoration_runs, quality_assessments, media_retention_events, media_retention_holds, media_verification_jobs, sync_operation_receipts, annotation_drafts, export_artifacts, review_records, annotations, result_corrections, measurements, calibration_profiles, analysis_results, job_events, job_inputs, analysis_jobs, device_sessions, pairing_sessions, devices, media_derivatives, upload_chunks, upload_sessions, media_assets, capture_sessions, audit_events, projects, memberships, workspaces, user_sessions, users RESTART IDENTITY CASCADE'
  );
  await dbContext.pool.query(
    "DELETE FROM model_artifacts WHERE artifact_kind <> 'builtin_adapter'"
  );
  await dbContext.pool.query(
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
  await new TaskPackService(dbContext.db).syncBuiltInPacks();
  await fs.rm(path.join(tempVarRoot, 'data'), { recursive: true, force: true });
  await mediaStorage.ensureLayout();
});

afterAll(async () => {
  await app.close();
  await signedPolicyApp.close();
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P19 Model Governance, Exact Deployments, Live Inference & Lineage integration tests', () => {
  it('enforces RBAC, builtin_adapter separation, tamper/compatibility/revoked-key gates, and signed-deployment policy', async () => {
    await seedUser('p19-owner@local.dev', 'owner-pass-123', 'Owner');
    const memberId = await seedUser('p19-member@local.dev', 'member-pass-123', 'Member');
    const viewerId = await seedUser('p19-viewer@local.dev', 'viewer-pass-123', 'Viewer');

    const ownerAuth = await loginAs(app, 'p19-owner@local.dev', 'owner-pass-123');
    const ctx = await setupProjectDatasetAndTrainModel(app, ownerAuth);
    const trained = await trainModelLocally(
      app,
      ownerAuth,
      ctx.projectId,
      ctx.dverId,
      11,
      'gov-v1'
    );

    // Add member & viewer into workspace
    await dbContext.db.insert(memberships).values([
      {
        id: `mem_${crypto.randomUUID()}`,
        workspaceId: ctx.wsId,
        userId: memberId,
        role: 'member',
        status: 'active'
      },
      {
        id: `mem_${crypto.randomUUID()}`,
        workspaceId: ctx.wsId,
        userId: viewerId,
        role: 'viewer',
        status: 'active'
      }
    ]);

    const memberAuth = await loginAs(app, 'p19-member@local.dev', 'member-pass-123');
    const viewerAuth = await loginAs(app, 'p19-viewer@local.dev', 'viewer-pass-123');

    // 1. RBAC checks: non-admin receives 403 on approve/deploy/rollback
    const memApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${trained.model.id}/lifecycle`,
      headers: { cookie: memberAuth.cookie, 'x-csrf-token': memberAuth.csrfToken },
      payload: { decision: 'approve', rationale: 'Unauthorized member approval' }
    });
    expect(memApprove.statusCode).toBe(403);

    const viewDeploy = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: trained.model.id,
        rationale: 'Unauthorized viewer deploy'
      }
    });
    expect(viewDeploy.statusCode).toBe(403);

    // 2. builtin_adapter cannot undergo ML weight lifecycle transition
    const builtinList = await app
      .inject({
        method: 'GET',
        url: '/api/v1/trained-models?include_builtin=true',
        headers: { cookie: ownerAuth.cookie }
      })
      .then((r) => r.json<{ models: Array<{ id: string; artifact_kind: string }> }>());
    const builtinMod = builtinList.models.find((m) => m.artifact_kind === 'builtin_adapter');
    expect(builtinMod).toBeTruthy();

    const builtinApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${builtinMod!.id}/lifecycle`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { decision: 'approve', rationale: 'Cannot approve builtin adapter' }
    });
    expect(builtinApprove.statusCode).toBe(422);
    expect(builtinApprove.json<{ error: { code: string } }>().error.code).toBe(
      'INVALID_MODEL_KIND'
    );

    // 3. Tamper detection blocks approval (409 ARTIFACT_CHECKSUM_MISMATCH)
    const weightAbs = mediaStorage.resolveAbsolutePath(trained.model.storage_key);
    const origBytes = await fs.readFile(weightAbs);
    await fs.writeFile(weightAbs, `${origBytes.toString('utf8')} `, 'utf8');

    const tamperedApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${trained.model.id}/lifecycle`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { decision: 'approve', rationale: 'Should detect weight tampering' }
    });
    expect(tamperedApprove.statusCode).toBe(409);
    expect(tamperedApprove.json<{ error: { code: string } }>().error.code).toBe(
      'ARTIFACT_CHECKSUM_MISMATCH'
    );

    // Restore original weight bytes and approve model
    await fs.writeFile(weightAbs, origBytes);
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${trained.model.id}/lifecycle`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { decision: 'approve', rationale: 'Checksum intact and metrics verified' }
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json<{ lifecycle_status: string }>().lifecycle_status).toBe('approved');

    // 4. Signed-only deployment policy blocks unsigned model with 422 UNSIGNED_MODEL_BLOCKED
    const ownerSignedAuth = await loginAs(signedPolicyApp, 'p19-owner@local.dev', 'owner-pass-123');
    const unsignedBlocked = await signedPolicyApp.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: ownerSignedAuth.cookie, 'x-csrf-token': ownerSignedAuth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: trained.model.id,
        rationale: 'Policy should block unsigned weights'
      }
    });
    expect(unsignedBlocked.statusCode).toBe(422);
    expect(unsignedBlocked.json<{ error: { code: string } }>().error.code).toBe(
      'UNSIGNED_MODEL_BLOCKED'
    );

    // Register Ed25519 key, sign weights, verify signed policy allows deploy, then revoke key -> deploy blocks
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    await app.inject({
      method: 'POST',
      url: '/api/v1/signing-keys',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { key_id: 'p19-ed25519', public_key_pem: pubPem, owner_label: 'Gov Key' }
    });
    const signedBytes = crypto.sign(null, origBytes, privateKey).toString('base64');
    await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${trained.model.id}/signature`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: { signing_key_id: 'p19-ed25519', signature_b64: signedBytes }
    });

    // 5. Incompatible model spec vs Task Pack rejects with 422 INCOMPATIBLE_MODEL_SPEC and logs event
    const incompatModId = `mod_incompat_${crypto.randomUUID()}`;
    await dbContext.db.insert(modelArtifacts).values({
      id: incompatModId,
      name: 'video-only-incompat',
      version: '0.1.0-test',
      artifactKind: 'classical_trained_model',
      framework: 'numpy_opencv_cpu',
      taskPackId: null,
      trainingRunId: trained.training_run.id,
      lifecycleStatus: 'approved',
      sha256: trained.model.sha256,
      storageKey: trained.model.storage_key,
      inputSpecJson: { media_kind: 'video', feature_vector_version: 'v1' },
      outputSpecJson: { classes: ['quartz', 'feldspar'] }
    });

    const incompatRes = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: incompatModId,
        rationale: 'Should reject incompatible media_kind'
      }
    });
    expect(incompatRes.statusCode).toBe(422);
    expect(incompatRes.json<{ error: { code: string } }>().error.code).toBe(
      'INCOMPATIBLE_MODEL_SPEC'
    );

    const depListAfterCompat = await app
      .inject({
        method: 'GET',
        url: '/api/v1/model-deployments',
        headers: { cookie: ownerAuth.cookie }
      })
      .then((r) =>
        r.json<{
          events: Array<{ event_type: string; to_model_artifact_id: string | null }>;
        }>()
      );
    expect(
      depListAfterCompat.events.some(
        (e) => e.event_type === 'compatibility_rejected' && e.to_model_artifact_id === incompatModId
      )
    ).toBe(true);

    // 6. Deploy signed model through signed-policy app -> 201
    const signedDeploy = await signedPolicyApp.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: ownerSignedAuth.cookie, 'x-csrf-token': ownerSignedAuth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: trained.model.id,
        rationale: 'Verified signature allows policy deployment'
      }
    });
    expect(signedDeploy.statusCode).toBe(201);

    // Viewer cannot invoke run-deployed -> 403
    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${ctx.projectId}/analysis-jobs`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: ctx.baselinePackVer.version,
        input_asset_ids: [ctx.assets[0]!.id]
      }
    });
    expect(jobRes.statusCode).toBe(201);
    const jobId = jobRes.json<{ id: string }>().id;

    const viewerRun = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${jobId}/run-deployed`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {}
    });
    expect(viewerRun.statusCode).toBe(403);

    // Revoke signing key -> run-deployed rejects because signature is now revoked_key
    await app.inject({
      method: 'POST',
      url: '/api/v1/signing-keys/p19-ed25519/revoke',
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {}
    });
    const revokedRun = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${jobId}/run-deployed`,
      headers: { cookie: ownerAuth.cookie, 'x-csrf-token': ownerAuth.csrfToken },
      payload: {}
    });
    expect(revokedRun.statusCode).toBe(422);
    expect(revokedRun.json<{ error: { code: string } }>().error.code).toBe(
      'INVALID_MODEL_SIGNATURE'
    );
  });

  it('deploys v1, executes live deployed inference, supersedes with v2, rolls back to v1, preserves historical lineage, and enforces DB immutability triggers & ON DELETE RESTRICT', async () => {
    await seedUser('lin-owner@local.dev', 'owner-pass-123', 'LineageOwner');
    const auth = await loginAs(app, 'lin-owner@local.dev', 'owner-pass-123');
    const ctx = await setupProjectDatasetAndTrainModel(app, auth);

    // Train & approve v1 and v2
    const runV1 = await trainModelLocally(app, auth, ctx.projectId, ctx.dverId, 42, 'mineral-clf');
    const runV2 = await trainModelLocally(app, auth, ctx.projectId, ctx.dverId, 99, 'mineral-clf');

    await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${runV1.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Approve v1 candidate' }
    });
    await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${runV2.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Approve v2 candidate' }
    });

    // Deploy v1
    const depV1Res = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: runV1.model.id,
        rationale: 'Initial production binding for v1'
      }
    });
    expect(depV1Res.statusCode).toBe(201);
    const depV1 = depV1Res.json<{ deployment: { id: string; model_sha256: string } }>().deployment;

    // Create analysis job & execute live deployed inference via Python weights
    const job1Id = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${ctx.projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: ctx.baselinePackVer.version,
          input_asset_ids: [ctx.assets[0]!.id]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const exec1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${job1Id}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(exec1Res.statusCode).toBe(200);
    const exec1 = exec1Res.json<{
      job: { state: string; result_id: string };
      result: {
        id: string;
        execution: {
          model_deployment_id?: string;
          model_artifact_id?: string;
          model_sha256?: string;
        };
        payload: {
          summary: { predicted_label: string; confidence: number };
          probabilities: Record<string, number>;
        };
      };
      deployment: { id: string };
    }>();
    expect(exec1.job.state).toBe('succeeded');
    expect(exec1.result.execution.model_deployment_id).toBe(depV1.id);
    expect(exec1.result.execution.model_artifact_id).toBe(runV1.model.id);
    expect(exec1.result.execution.model_sha256).toBe(runV1.model.sha256);
    expect(exec1.result.payload.summary.predicted_label).toBe('quartz');

    const persistedResRows = await dbContext.pool.query<{
      model_deployment_id: string | null;
      model_artifact_id: string | null;
      model_version: string | null;
      model_sha256: string | null;
      task_pack_version_id: string | null;
      task_pack_manifest_sha256: string | null;
    }>(
      'SELECT model_deployment_id, model_artifact_id, model_version, model_sha256, task_pack_version_id, task_pack_manifest_sha256 FROM analysis_results WHERE id = $1',
      [exec1.result.id]
    );
    expect(persistedResRows.rows[0]).toEqual({
      model_deployment_id: depV1.id,
      model_artifact_id: runV1.model.id,
      model_version: runV1.model.version,
      model_sha256: runV1.model.sha256,
      task_pack_version_id: ctx.baselinePackVer.id,
      task_pack_manifest_sha256: ctx.baselinePackVer.manifest_sha256
    });

    // Deploy v2 (superseding v1)
    const depV2Res = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: runV2.model.id,
        rationale: 'Promote v2 seeded model'
      }
    });
    expect(depV2Res.statusCode).toBe(201);
    const depV2Id = depV2Res.json<{ deployment: { id: string } }>().deployment.id;

    // Roll back v2 -> v1
    const rbRes = await app.inject({
      method: 'POST',
      url: `/api/v1/model-deployments/${depV2Id}/rollback`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        target_model_artifact_id: runV1.model.id,
        rationale: 'Revert back to v1 baseline'
      }
    });
    expect(rbRes.statusCode).toBe(200);
    const rbBody = rbRes.json<{
      deployment: { id: string; status: string; previous_deployment_id: string };
      rolled_back_deployment: { id: string; status: string };
    }>();
    expect(rbBody.deployment.status).toBe('active');
    expect(rbBody.deployment.previous_deployment_id).toBe(depV2Id);
    expect(rbBody.rolled_back_deployment.status).toBe('rolled_back');

    // Verify P12 provenance & P19 end-to-end lineage for result r1 STILL reflect depV1 & runV1!
    const provRes = await app.inject({
      method: 'GET',
      url: `/api/v1/results/${exec1.result.id}/provenance`,
      headers: { cookie: auth.cookie }
    });
    expect(provRes.statusCode).toBe(200);
    const prov = provRes.json<{
      provenance_version: string;
      model_deployment?: {
        model_deployment_id: string | null;
        model_artifact_id: string;
        model_sha256: string | null;
      };
    }>();
    expect(prov.provenance_version).toBe('p12.provenance.v1');
    expect(prov.model_deployment?.model_deployment_id).toBe(depV1.id);
    expect(prov.model_deployment?.model_artifact_id).toBe(runV1.model.id);
    expect(prov.model_deployment?.model_sha256).toBe(runV1.model.sha256);

    const lineageRes = await app.inject({
      method: 'GET',
      url: `/api/v1/results/${exec1.result.id}/lineage`,
      headers: { cookie: auth.cookie }
    });
    expect(lineageRes.statusCode).toBe(200);
    const lineage = lineageRes.json<{
      task_pack: { task_pack_id: string; task_pack_manifest_sha256: string | null };
      deployment: { id: string; model_sha256: string; status: string } | null;
      historical_model_snapshot: {
        model_deployment_id: string | null;
        model_artifact_id: string;
        model_sha256: string | null;
      } | null;
      dataset_version: { id: string; snapshot_sha256: string } | null;
      training_run: { id: string; dataset_snapshot_sha256: string } | null;
      source_media: Array<{ asset_id: string; sha256: string }>;
      provenance_sha256: string;
    }>();
    expect(lineage.deployment?.id).toBe(depV1.id);
    expect(lineage.deployment?.status).toBe('superseded');
    expect(lineage.historical_model_snapshot?.model_artifact_id).toBe(runV1.model.id);
    expect(lineage.historical_model_snapshot?.model_sha256).toBe(runV1.model.sha256);
    expect(lineage.task_pack.task_pack_manifest_sha256).toBe(ctx.baselinePackVer.manifest_sha256);
    expect(lineage.dataset_version?.snapshot_sha256).toBe(ctx.datasetSnapshotSha256);
    expect(lineage.training_run?.id).toBe(runV1.training_run.id);
    expect(lineage.source_media[0]?.asset_id).toBe(ctx.assets[0]!.id);
    expect(lineage.provenance_sha256).toMatch(/^[0-9a-f]{64}$/);

    // Database immutability triggers & ON DELETE RESTRICT checks
    await expect(
      dbContext.pool.query('UPDATE model_deployments SET model_sha256 = $1 WHERE id = $2', [
        'tampered_sha256',
        depV1.id
      ])
    ).rejects.toThrow(/immutable/i);

    await expect(
      dbContext.pool.query('DELETE FROM model_deployments WHERE id = $1', [depV1.id])
    ).rejects.toThrow(/immutable/i);

    await expect(
      dbContext.pool.query('UPDATE model_deployment_events SET rationale = $1', ['tampered'])
    ).rejects.toThrow(/append-only/i);

    await expect(dbContext.pool.query('DELETE FROM model_deployment_events')).rejects.toThrow(
      /append-only/i
    );

    await expect(
      dbContext.pool.query('DELETE FROM model_artifacts WHERE id = $1', [runV1.model.id])
    ).rejects.toThrow(/violates foreign key constraint/i);
  });

  it('unifies worker claim with active deployments, serves leased model weights, blocks tampered disk weights, and serves non-401 /api/v1/auth/status', async () => {
    const anonStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status'
    });
    expect(anonStatus.statusCode).toBe(200);
    expect(anonStatus.json()).toEqual({ authenticated: false, user: null, csrf_token: null });

    await seedUser('p21-owner@local.dev', 'owner-pass-123', 'P21Owner');
    const auth = await loginAs(app, 'p21-owner@local.dev', 'owner-pass-123');

    const authStatus = await app.inject({
      method: 'GET',
      url: '/api/v1/auth/status',
      headers: { cookie: auth.cookie }
    });
    expect(authStatus.statusCode).toBe(200);
    expect(
      authStatus.json<{ authenticated: boolean; user: { email: string } }>().authenticated
    ).toBe(true);
    expect(authStatus.json<{ user: { email: string } }>().user.email).toBe('p21-owner@local.dev');

    const ctx = await setupProjectDatasetAndTrainModel(app, auth);
    const runV1 = await trainModelLocally(app, auth, ctx.projectId, ctx.dverId, 77, 'p21-clf');

    await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${runV1.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Approve model for unified worker claim' }
    });

    const depRes = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: runV1.model.id,
        rationale: 'Bind deployed model for background worker claim'
      }
    });
    expect(depRes.statusCode).toBe(201);
    const depId = depRes.json<{ deployment: { id: string } }>().deployment.id;

    // Queue a standard analysis job via operator endpoint
    const job1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${ctx.projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: ctx.baselinePackVer.version,
        input_asset_ids: [ctx.assets[0]!.id]
      }
    });
    expect(job1Res.statusCode).toBe(201);
    const job1Id = job1Res.json<{ id: string }>().id;

    // Background worker claims queued job -> receives deployed_model binding
    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'wrk-p21-1', lease_seconds: 60 }
    });
    expect(claimRes.statusCode).toBe(200);
    const claimBody = claimRes.json<{
      claim: {
        job: { id: string };
        lease_token: string;
        deployed_model: {
          model_deployment_id: string;
          model_artifact_id: string;
          model_sha256: string;
          model_version: string;
        } | null;
      } | null;
    }>();
    expect(claimBody.claim?.job.id).toBe(job1Id);
    expect(claimBody.claim?.deployed_model?.model_deployment_id).toBe(depId);
    expect(claimBody.claim?.deployed_model?.model_artifact_id).toBe(runV1.model.id);
    expect(claimBody.claim?.deployed_model?.model_sha256).toBe(runV1.model.sha256);

    // Invalid lease cannot fetch weights
    const badWeights = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${job1Id}/model-weights`,
      headers: {
        'x-worker-token': WORKER_HEADER_VALUE,
        'x-worker-id': 'wrk-p21-1',
        'x-lease-token': 'wrong-lease'
      }
    });
    expect(badWeights.statusCode).toBe(409);

    // Valid active lease streams exact weights bytes
    const goodWeights = await app.inject({
      method: 'GET',
      url: `/api/v1/worker/jobs/${job1Id}/model-weights`,
      headers: {
        'x-worker-token': WORKER_HEADER_VALUE,
        'x-worker-id': 'wrk-p21-1',
        'x-lease-token': claimBody.claim!.lease_token
      }
    });
    expect(goodWeights.statusCode).toBe(200);
    const downloadedSha = crypto.createHash('sha256').update(goodWeights.rawPayload).digest('hex');
    expect(downloadedSha).toBe(runV1.model.sha256);

    // Worker completes job with model_provenance -> persisted onto analysis_results & lineage
    const compRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${job1Id}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'wrk-p21-1',
        lease_token: claimBody.claim!.lease_token,
        result: {
          schema_version: '1.0',
          status: 'complete',
          payload: { summary: { predicted_label: 'quartz', confidence: 0.99 } },
          execution: { worker_id: 'wrk-p21-1', model_deployment_id: depId }
        },
        model_provenance: {
          model_deployment_id: depId,
          model_artifact_id: runV1.model.id,
          model_artifact_kind: 'classical_trained_model',
          model_name: 'p21-clf',
          model_version: runV1.model.version,
          model_sha256: runV1.model.sha256,
          model_signature_status: 'unsigned_checksum_only'
        }
      }
    });
    expect(compRes.statusCode).toBe(200);
    const resId = compRes.json<{ result: { id: string } }>().result.id;

    // Idempotent runDeployedInferenceForJob returns existing result when worker already completed it
    const idempRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${job1Id}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(idempRes.statusCode).toBe(200);
    expect(idempRes.json<{ result: { id: string } }>().result.id).toBe(resId);

    const lineage = await app
      .inject({
        method: 'GET',
        url: `/api/v1/results/${resId}/lineage`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ deployment: { id: string } | null }>());
    expect(lineage.deployment?.id).toBe(depId);

    // Tamper weights on disk -> worker claim fails job instead of silently falling back to OpenCV!
    const weightAbs = mediaStorage.resolveAbsolutePath(runV1.model.storage_key);
    const origBytes = await fs.readFile(weightAbs);
    await fs.writeFile(weightAbs, `${origBytes.toString('utf8')} `, 'utf8');

    const job2Id = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${ctx.projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: ctx.baselinePackVer.version,
          input_asset_ids: [ctx.assets[0]!.id]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const tamperedClaim = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'wrk-p21-2', lease_seconds: 60 }
    });
    expect(tamperedClaim.statusCode).toBe(200);
    expect(tamperedClaim.json<{ claim: null }>().claim).toBeNull();

    const failedJob = await app
      .inject({
        method: 'GET',
        url: `/api/v1/analysis-jobs/${job2Id}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ state: string; error_code: string | null }>());
    expect(failedJob.state).toBe('failed');
    expect(failedJob.error_code).toBe('ARTIFACT_CHECKSUM_MISMATCH');
  });

  it('enforces calibrated confidence abstention_threshold on deployed inference (P29)', async () => {
    await seedUser('p29-abstain@local.dev', 'abstain-pass-123', 'AbstainOwner');
    const auth = await loginAs(app, 'p29-abstain@local.dev', 'abstain-pass-123');
    const ctx = await setupProjectDatasetAndTrainModel(app, auth);
    const trained = await trainModelLocally(
      app,
      auth,
      ctx.projectId,
      ctx.dverId,
      42,
      'abstain-clf'
    );

    await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${trained.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Approve model for P29 abstention test' }
    });

    // Deploy with strict 0.999999 confidence threshold -> forces abstention on lower confidence
    const strictDepRes = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: ctx.wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: ctx.baselinePackVer.id,
        model_artifact_id: trained.model.id,
        abstention_threshold: 0.999999,
        rationale: 'Enforce strict abstention threshold'
      }
    });
    expect(strictDepRes.statusCode).toBe(201);
    expect(
      strictDepRes.json<{ deployment: { abstention_threshold: number | null } }>().deployment
        .abstention_threshold
    ).toBe(0.999999);

    const jobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${ctx.projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: ctx.baselinePackVer.version,
          input_asset_ids: [ctx.assets[0]!.id]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const execRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${jobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(execRes.statusCode).toBe(200);
    const body = execRes.json<{
      result: {
        status: string;
        payload: {
          abstained?: boolean;
          abstention_reasons?: string[];
          summary?: { predicted_label?: string | null; confidence?: number };
        };
      };
    }>();
    expect(body.result.status).toBe('insufficient_evidence');
    expect(body.result.payload.abstained).toBe(true);
    expect(body.result.payload.summary?.predicted_label).toBeNull();
    expect((body.result.payload.abstention_reasons ?? []).length).toBeGreaterThan(0);
  });
});
