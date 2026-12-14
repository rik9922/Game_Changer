import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { mediaAssets, taskPackVersions, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { TaskPackService } from '../src/modules/task-packs/task-packs.service.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p35-local-token';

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

function makeSolidPatchPng(bg: [number, number, number], fg: [number, number, number]): Buffer {
  const width = 48;
  const height = 48;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const inside = x >= 10 && x <= 38 && y >= 10 && y <= 38;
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
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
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
    nodeName: 'p35-test-node',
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

async function seedAndLogin(email: string, password: string, displayName: string) {
  await dbContext.db.insert(users).values({
    id: `usr_${crypto.randomUUID()}`,
    email,
    displayName,
    passwordHash: await hashPassword(password),
    status: 'active'
  });
  const res = await app.inject({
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

async function uploadImage(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  bytes: Buffer
): Promise<{ id: string }> {
  const initRes = await app.inject({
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

  const chunkRes = await app.inject({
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

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect([200, 201]).toContain(finRes.statusCode);
  return finRes.json<{ asset: { id: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p35-'));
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
  await dbContext.close();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P35 ML Training Foundation integration tests', () => {
  it('trains compact_conv_image_onnx and classical_multiscale_mlp_onnx, supports checkpoint resume, and blocks pretrained download gaps', async () => {
    const auth = await seedAndLogin('p35-owner@local.dev', 'Password12345!', 'P35 Lead');
    await seedAndLogin('p35-viewer@local.dev', 'Password12345!', 'P35 Viewer');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P35 ML Lab' }
      })
      .then((r) => r.json<{ id: string }>().id);

    await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/members`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { email: 'p35-viewer@local.dev', role: 'viewer' }
    });

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Granular CNN Pilot' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const specs = [
      { file: 'q1.png', label: 'quartz', bg: [210, 175, 45] as [number, number, number] },
      { file: 'q2.png', label: 'quartz', bg: [215, 180, 40] as [number, number, number] },
      { file: 'q3.png', label: 'quartz', bg: [205, 170, 50] as [number, number, number] },
      { file: 's1.png', label: 'slate', bg: [40, 60, 200] as [number, number, number] },
      { file: 's2.png', label: 'slate', bg: [45, 55, 195] as [number, number, number] },
      { file: 's3.png', label: 'slate', bg: [38, 65, 205] as [number, number, number] }
    ];

    const assetIds: string[] = [];
    for (let i = 0; i < specs.length; i += 1) {
      const sp = specs[i]!;
      const img = makeSolidPatchPng(sp.bg, [240, 240, 240]);
      const uploaded = await uploadImage(auth, projectId, sp.file, img);
      assetIds.push(uploaded.id);

      await app.inject({
        method: 'PUT',
        url: `/api/v1/assets/${uploaded.id}/acquisition-group`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { specimen_id: `P35_SPEC_${i + 1}` }
      });

      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${uploaded.id}/annotations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          annotation_type: 'classification',
          payload: { label: sp.label }
        }
      });
      expect(annRes.statusCode).toBe(201);
      const annId = annRes.json<{ id: string }>().id;

      const verRes = await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${annId}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });
      expect(verRes.statusCode).toBe(200);
    }

    const authRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-authorizations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        scope_type: 'project',
        target_project_id: projectId,
        authorized_basis: 'qc_consent',
        source_reference: 'sop-p35-1'
      }
    });
    expect(authRes.statusCode).toBe(201);

    const ds = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P35 Classification Split', problem_type: 'classification' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const draft = await app
      .inject({
        method: 'POST',
        url: `/api/v1/datasets/${ds}/versions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          split_config: { train_ratio: 0.5, val_ratio: 0.25, test_ratio: 0.25, seed: 42 }
        }
      })
      .then((r) =>
        r.json<{
          version: { id: string };
          near_duplicate_reviews: Array<{ id: string }>;
        }>()
      );

    for (const rev of draft.near_duplicate_reviews ?? []) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { resolution_status: 'confirmed_distinct', rationale: 'Distinct test patches' }
      });
    }

    const pubRes = await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(pubRes.statusCode).toBe(200);

    // 1. Canonical classical_multiscale_mlp_onnx succeeds cleanly
    const multiMlpJob = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_multiscale_mlp_onnx',
          hyperparameters: { seed: 42, epochs: 8, batch_size: 2 },
          resource_budget: { max_memory_mb: 4096, max_runtime_seconds: 60 }
        }
      })
      .then((r) => r.json<{ id: string }>());

    const multiRunRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${multiMlpJob.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(multiRunRes.statusCode).toBe(200);
    const multiRun = multiRunRes.json<{
      job: { architecture: string; checkpoint_storage_key: string | null };
      model: { input_spec: { architecture_family: string; preprocessing_version: string } };
    }>();
    expect(multiRun.job.architecture).toBe('classical_multiscale_mlp_onnx');
    expect(multiRun.job.checkpoint_storage_key).toBeTruthy();
    expect(multiRun.model.input_spec.architecture_family).toBe('classical_feature');
    expect(multiRun.model.input_spec.preprocessing_version).toBe(
      'p28.multiscale_transfer_features.v1'
    );

    // 2. Genuine image-tensor CNN compact_conv_image_onnx trains + exports ONNX + saves checkpoint
    const convJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        dataset_version_id: draft.version.id,
        architecture: 'compact_conv_image_onnx',
        hyperparameters: {
          seed: 42,
          epochs: 4,
          learning_rate: 0.15,
          batch_size: 2,
          conv_channels: 6,
          checkpoint_interval: 2,
          train_augment: false
        },
        resource_budget: { max_memory_mb: 4096, max_runtime_seconds: 60 }
      }
    });
    expect(convJobRes.statusCode).toBe(201);
    const convJobId = convJobRes.json<{ id: string }>().id;

    const convRunRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${convJobId}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(convRunRes.statusCode).toBe(200);
    const convRun = convRunRes.json<{
      job: { id: string; state: string; checkpoint_storage_key: string | null };
      model: {
        id: string;
        storage_key: string;
        input_spec: {
          architecture_family: string;
          preprocessing_version: string;
          input_shape: number[];
        };
      };
      training_run: {
        validation_metrics: {
          onnx_export_parity?: { parity_verified: boolean; parity_max_abs_diff: number };
        };
      };
    }>();
    expect(convRun.job.state).toBe('succeeded');
    expect(convRun.job.checkpoint_storage_key).toBeTruthy();
    expect(convRun.model.storage_key.endsWith('.onnx')).toBe(true);
    expect(convRun.model.input_spec.architecture_family).toBe('visual_cnn');
    expect(convRun.model.input_spec.preprocessing_version).toBe('p35.rgb_tensor_64x64_unit.v1');
    expect(convRun.model.input_spec.input_shape).toEqual([1, 3, 64, 64]);
    expect(convRun.training_run.validation_metrics.onnx_export_parity?.parity_verified).toBe(true);

    // 2b. Approve & deploy compact_conv_image_onnx -> run deployed inference reports truthful CNN/ONNX metadata
    const approveConvRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${convRun.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'P35 CNN parity verified' }
    });
    expect(approveConvRes.statusCode).toBe(200);

    const basePackVer = await dbContext.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.taskPackId, 'baseline-inspection'))
      .limit(1);
    expect(basePackVer[0]).toBeTruthy();

    const wsList = await app
      .inject({ method: 'GET', url: '/api/v1/workspaces', headers: { cookie: auth.cookie } })
      .then((r) => r.json<{ workspaces: Array<{ id: string }> }>());
    const deployConvRes = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: wsList.workspaces[0]!.id,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: basePackVer[0]!.id,
        model_artifact_id: convRun.model.id,
        rationale: 'Deploy P35 compact CNN classifier'
      }
    });
    expect(deployConvRes.statusCode).toBe(201);

    const projectAssets = await dbContext.db
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(eq(mediaAssets.projectId, projectId))
      .limit(1);
    const predJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'baseline-inspection',
        task_pack_version: basePackVer[0]!.version,
        input_asset_ids: [projectAssets[0]!.id]
      }
    });
    expect(predJobRes.statusCode).toBe(201);
    const predJobId = predJobRes.json<{ id: string }>().id;

    const deployedRunRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${predJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(deployedRunRes.statusCode).toBe(200);
    const deployedRun = deployedRunRes.json<{
      result: {
        status: string;
        limitations: string[];
        execution: {
          backend?: string;
          architecture?: string;
          preprocessing_version?: string;
        };
      };
    }>();
    expect(deployedRun.result.status).toBe('complete');
    expect(deployedRun.result.execution.backend).toBe('onnxruntime_cpu');
    expect(deployedRun.result.execution.architecture).toBe('compact_conv_image_onnx');
    expect(deployedRun.result.execution.preprocessing_version).toBe('p35.rgb_tensor_64x64_unit.v1');
    expect(deployedRun.result.limitations.join(' ')).toContain(
      'Compact 64x64 pixel-tensor ONNX CNN'
    );

    // 3. Resume endpoint queues resumed run from checkpoint & executes cleanly (viewer blocked 403)
    const viewerAuth = await app
      .inject({
        method: 'POST',
        url: '/api/v1/auth/session',
        payload: { email: 'p35-viewer@local.dev', password: 'Password12345!' }
      })
      .then((r) => ({
        cookie: extractCookieValue(r.headers['set-cookie']),
        csrfToken: r.json<{ csrf_token: string }>().csrf_token
      }));

    const viewerResumeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${convJobId}/resume`,
      headers: { cookie: viewerAuth.cookie, 'x-csrf-token': viewerAuth.csrfToken },
      payload: {}
    });
    expect(viewerResumeRes.statusCode).toBe(403);

    const resumeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${convJobId}/resume`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(resumeRes.statusCode).toBe(201);
    const resumedJob = resumeRes.json<{
      id: string;
      hyperparameters: { resume_from_checkpoint_key?: string; resumed_from_job_id?: string };
    }>();
    expect(resumedJob.hyperparameters.resumed_from_job_id).toBe(convJobId);
    expect(resumedJob.hyperparameters.resume_from_checkpoint_key).toBe(
      convRun.job.checkpoint_storage_key
    );

    const resumedRunRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${resumedJob.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(resumedRunRes.statusCode).toBe(200);
    expect(resumedRunRes.json<{ job: { state: string } }>().job.state).toBe('succeeded');

    // 4. Pretrained MobileNetV3-Small fails cleanly when local weights / [train] deps are absent
    const mbJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'pretrained_mobilenet_v3_small_onnx',
          hyperparameters: { seed: 42, epochs: 2 }
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const mbFailRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${mbJobId}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(mbFailRes.statusCode).toBe(500);

    const mbDetail = await app
      .inject({
        method: 'GET',
        url: `/api/v1/training-jobs/${mbJobId}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ job: { state: string; error_message: string } }>());
    expect(mbDetail.job.state).toBe('failed');
    expect(mbDetail.job.error_message).toContain('PRETRAINED_WEIGHTS_REQUIRED');

    // Sanity check: confirm assets remain untouched in DB
    const assetRows = await dbContext.db
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(eq(mediaAssets.projectId, projectId));
    expect(assetRows.length).toBe(6);
  });
});
