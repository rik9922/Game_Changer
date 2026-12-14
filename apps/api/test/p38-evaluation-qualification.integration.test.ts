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
const WORKER_HEADER_VALUE = 'worker-p38-local-token';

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
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function makeMineralPng(isQuartz: boolean, salt: number): Buffer {
  const width = 96;
  const height = 96;
  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) * 35;
      const noise = ((x * 5 + y * 9 + salt * 17) % 23) - 11;
      raw[idx] = Math.max(0, Math.min(255, (isQuartz ? 210 : 35) + checker + noise));
      raw[idx + 1] = Math.max(0, Math.min(255, (isQuartz ? 50 : 205) + checker + noise));
      raw[idx + 2] = Math.max(0, Math.min(255, 45 + checker + noise + (salt % 7)));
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

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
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
    nodeName: 'p38-test-node',
    repoRoot,
    migrationsDir: path.join(repoRoot, 'database', 'migrations')
  };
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

async function uploadLabeledAsset(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  png: Buffer,
  opts: {
    label?: string;
    isSyntheticDebug: boolean;
    cameraDevice: string;
    specimenId: string;
  }
): Promise<string> {
  const upRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: png.byteLength,
      chunk_size: png.byteLength
    }
  });
  expect(upRes.statusCode).toBe(201);
  const uploadId = upRes.json<{ id: string }>().id;

  await app.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: png
  });

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  const assetId = finRes.json<{ asset: { id: string } }>().asset.id;

  await dbContext.db
    .update(mediaAssets)
    .set({
      metadataJson: {
        device_label: opts.cameraDevice,
        camera_device: opts.cameraDevice,
        is_synthetic_debug: opts.isSyntheticDebug,
        synthetic_only: opts.isSyntheticDebug
      }
    })
    .where(eq(mediaAssets.id, assetId));

  await app.inject({
    method: 'POST',
    url: `/api/v1/assets/${assetId}/training-eligibility`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { eligibility_status: 'eligible', rationale: 'P38 qualification fixture' }
  });
  await app.inject({
    method: 'PUT',
    url: `/api/v1/assets/${assetId}/acquisition-group`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { specimen_id: opts.specimenId }
  });

  if (opts.label) {
    const annRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${assetId}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        annotation_type: 'classification',
        payload: { label: opts.label }
      }
    });
    expect(annRes.statusCode).toBe(201);
    const annId = annRes.json<{ id: string }>().id;
    await app.inject({
      method: 'POST',
      url: `/api/v1/asset-annotations/${annId}/verify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { verification_status: 'approved' }
    });
  }

  return assetId;
}

beforeAll(async () => {
  dbContext = createDb(TEST_DB_URL);
  const repoRoot = findRepoRoot();
  await runMigrations(dbContext.pool, path.join(repoRoot, 'database', 'migrations'));

  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p38-'));
  const config = makeTestConfig(tempVarRoot);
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

describe('P38 Independent Evaluation, Robustness, Model Cards & Qualification Gate (§6.8)', () => {
  it('enforces synthetic-only prohibition, failed qualification approval block, and cross-device real qualification with Model Cards', async () => {
    await seedUser('p38-owner@local.dev', 'Password12345!', 'P38Owner');
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: 'p38-owner@local.dev', password: 'Password12345!' }
    });
    const auth = {
      cookie: extractCookieValue(authRes.headers['set-cookie']),
      csrfToken: authRes.json<{ csrf_token: string }>().csrf_token
    };

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P38 Qualification Lab' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Mineral Qualification Pilot' }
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
        source_reference: 'sop_p38_1'
      }
    });

    // 1. Seed 8 training/val/test samples (synthetic_debug=true) & train candidate model
    for (let i = 0; i < 8; i += 1) {
      const isQuartz = i % 2 === 0;
      await uploadLabeledAsset(auth, projectId, `train_${i}.png`, makeMineralPng(isQuartz, i + 1), {
        label: isQuartz ? 'quartz' : 'pyrite',
        isSyntheticDebug: true,
        cameraDevice: 'macbook_webcam',
        specimenId: `SPEC_P38_TR_${i}`
      });
    }

    const dsId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P38 Classification Dataset', problem_type: 'classification' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const draft = await app
      .inject({
        method: 'POST',
        url: `/api/v1/datasets/${dsId}/versions`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { split_config: { train_ratio: 0.5, val_ratio: 0.25, test_ratio: 0.25, seed: 38 } }
      })
      .then((r) =>
        r.json<{ version: { id: string }; near_duplicate_reviews: Array<{ id: string }> }>()
      );

    for (const rev of draft.near_duplicate_reviews ?? []) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { resolution_status: 'confirmed_distinct', rationale: 'Distinct test textures' }
      });
    }

    await app.inject({
      method: 'POST',
      url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });

    const jobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'compact_conv_image_onnx',
          model_name: 'quartz-pyrite-candidate',
          hyperparameters: { seed: 42, epochs: 20, learning_rate: 0.12, conv_channels: 8 }
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const runRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${jobId}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(runRes.statusCode).toBe(200);
    const modelId = runRes.json<{ model: { id: string } }>().model.id;

    // 2. Verify structured Model Card (§6.8.5)
    const cardRes = await app.inject({
      method: 'GET',
      url: `/api/v1/trained-models/${modelId}/model-card`,
      headers: { cookie: auth.cookie }
    });
    expect(cardRes.statusCode).toBe(200);
    const card = cardRes.json<{
      schema_version: string;
      intended_use: string;
      non_goals: string[];
      dataset_hashes: { dataset_snapshot_sha256: string };
      weight_provenance: { artifact_sha256: string };
      approval_status: { lifecycle_status: string };
    }>();
    expect(card.schema_version).toBe('p38.model_card.v1');
    expect(card.non_goals.length).toBeGreaterThanOrEqual(3);
    expect(card.dataset_hashes.dataset_snapshot_sha256).toHaveLength(64);
    expect(card.weight_provenance.artifact_sha256).toHaveLength(64);
    expect(card.approval_status.lifecycle_status).toBe('awaiting_approval');

    // 3. Predeclare strict evaluation protocol (§6.8.6)
    const protoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/evaluation-protocols`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Strict Cross-Device Production Gate',
        task_type: 'classification',
        thresholds: {
          min_accuracy: 0.75,
          min_macro_f1: 0.75,
          min_robustness_retention: 0.5,
          max_oos_false_positive_rate: 1.0
        },
        require_real_non_synthetic: true,
        require_cross_device_or_external: true,
        require_negative_oos: true
      }
    });
    expect(protoRes.statusCode).toBe(201);
    const protocolId = protoRes.json<{ id: string }>().id;

    // 4. Upload real external cross-device assets + 1 negative OOS asset
    const extRealQuartz = await uploadLabeledAsset(
      auth,
      projectId,
      'ext_real_q.png',
      makeMineralPng(true, 101),
      {
        label: 'quartz',
        isSyntheticDebug: false,
        cameraDevice: 'iphone_15_pro',
        specimenId: 'SPEC_EXT_REAL_Q'
      }
    );
    const extRealPyrite = await uploadLabeledAsset(
      auth,
      projectId,
      'ext_real_p.png',
      makeMineralPng(false, 102),
      {
        label: 'pyrite',
        isSyntheticDebug: false,
        cameraDevice: 'pixel_8',
        specimenId: 'SPEC_EXT_REAL_P'
      }
    );
    const negOosAsset = await uploadLabeledAsset(
      auth,
      projectId,
      'neg_oos.png',
      makeMineralPng(true, 103),
      {
        isSyntheticDebug: false,
        cameraDevice: 'pixel_8',
        specimenId: 'SPEC_OOS'
      }
    );

    // 5. Synthetic-only qualification MUST block 'qualified' status (§6.8.6)
    const synQualRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/qualify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        protocol_id: protocolId,
        dataset_version_id: draft.version.id,
        evaluated_split: 'external',
        negative_oos_asset_ids: [negOosAsset],
        run_robustness_suite: true
      }
    });
    expect(synQualRes.statusCode).toBe(200);
    const synQual = synQualRes.json<{
      qualification_verdict: string;
      is_synthetic_only: boolean;
      acceptance_gate_passed: boolean;
      blocking_reasons: string[];
    }>();
    expect(synQual.is_synthetic_only, synQualRes.body).toBe(true);
    expect(synQual.qualification_verdict).toBe('blocked_synthetic_only');
    expect(synQual.acceptance_gate_passed).toBe(false);
    expect(synQual.blocking_reasons.some((r) => r.includes('SYNTHETIC_ONLY'))).toBe(true);

    // Strict approval fails because only synthetic evaluation ran
    const blockedApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        decision: 'approve',
        rationale: 'Attempt synthetic-only approval',
        strict_qualification: true,
        protocol_id: protocolId
      }
    });
    expect(blockedApprove.statusCode).toBe(422);
    expect(blockedApprove.json<{ error: { code: string } }>().error.code).toBe(
      'SYNTHETIC_ONLY_QUALIFICATION_PROHIBITED'
    );

    // 6. Test failed threshold gate blocks model approval & deployment unconditionally (§6.8.4)
    const mislabeledReal = await uploadLabeledAsset(
      auth,
      projectId,
      'mislabeled_challenge.png',
      makeMineralPng(true, 205),
      {
        label: 'pyrite', // Deliberate wrong label on quartz-like pattern so threshold fails
        isSyntheticDebug: false,
        cameraDevice: 'pixel_8',
        specimenId: 'SPEC_CHALLENGE_FAIL'
      }
    );
    const impossibleQualRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/qualify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        thresholds: { min_accuracy: 0.9, max_false_positive_rate: 0.05 },
        require_real_non_synthetic: false,
        evaluated_split: 'cross_device',
        external_asset_ids: [extRealQuartz, mislabeledReal],
        negative_oos_asset_ids: [negOosAsset],
        run_robustness_suite: true,
        confidence_threshold: 0.5
      }
    });
    expect(impossibleQualRes.statusCode).toBe(200);
    expect(impossibleQualRes.json<{ qualification_verdict: string }>().qualification_verdict).toBe(
      'fail'
    );

    const failApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Should be blocked by failed qualification' }
    });
    expect(failApprove.statusCode).toBe(422);
    expect(failApprove.json<{ error: { code: string } }>().error.code).toBe(
      'QUALIFICATION_GATE_FAILED'
    );

    // 7. Start explicit evaluation lifecycle -> Run real cross-device qualification under protocol -> Pass -> Approve -> Deploy
    const startEvalRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'start_evaluation', rationale: 'Start cross-device qualification' }
    });
    expect(startEvalRes.statusCode).toBe(200);
    expect(startEvalRes.json<{ lifecycle_status: string }>().lifecycle_status).toBe('evaluating');

    const realQualRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/qualify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        protocol_id: protocolId,
        evaluated_split: 'cross_device',
        external_asset_ids: [extRealQuartz, extRealPyrite],
        negative_oos_asset_ids: [negOosAsset],
        run_robustness_suite: true,
        confidence_threshold: 0.5
      }
    });
    expect(realQualRes.statusCode).toBe(200);
    const realQual = realQualRes.json<{
      qualification_verdict: string;
      acceptance_gate_passed: boolean;
      is_synthetic_only: boolean;
      statistical_report: {
        wilson_ci_95: number[];
        device_stratified: Record<string, unknown>;
      };
    }>();
    expect(realQual.qualification_verdict).toBe('pass');
    expect(realQual.acceptance_gate_passed).toBe(true);
    expect(realQual.is_synthetic_only).toBe(false);
    expect(realQual.statistical_report.wilson_ci_95).toHaveLength(2);
    expect(Object.keys(realQual.statistical_report.device_stratified)).toEqual(
      expect.arrayContaining(['iphone_15_pro', 'pixel_8'])
    );

    const strictApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        decision: 'approve',
        rationale: 'Passed P38 cross-device qualification protocol',
        strict_qualification: true,
        protocol_id: protocolId
      }
    });
    expect(strictApprove.statusCode).toBe(200);
    expect(
      strictApprove.json<{ lifecycle_status: string; qualification_status: string }>()
    ).toMatchObject({
      lifecycle_status: 'approved',
      qualification_status: 'qualified'
    });

    const packVersion = await dbContext.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.taskPackId, 'baseline-inspection'))
      .limit(1)
      .then((rows) => rows[0]!);

    const deployRes = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: packVersion.id,
        model_artifact_id: modelId,
        rationale: 'Deploy P38 qualified model'
      }
    });
    expect(deployRes.statusCode).toBe(201);
    expect(deployRes.json<{ model: { lifecycle_status: string } }>().model.lifecycle_status).toBe(
      'deployed'
    );

    // 5. Hardening checks: incompatible protocol rejected, pending annotation rejected, run metadata preserved
    const regProtoRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/evaluation-protocols`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Regression Mismatch Gate',
        task_type: 'regression',
        thresholds: { min_accuracy: 0.5 },
        require_real_non_synthetic: false
      }
    });
    expect(regProtoRes.statusCode).toBe(201);
    const mismatchRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/qualify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        protocol_id: regProtoRes.json<{ id: string }>().id,
        external_asset_ids: [extRealQuartz]
      }
    });
    expect(mismatchRes.statusCode).toBe(422);
    expect(mismatchRes.json<{ error: { code: string } }>().error.code).toBe(
      'INCOMPATIBLE_EVALUATION_PROTOCOL'
    );

    const pendingAnnAsset = await uploadLabeledAsset(
      auth,
      projectId,
      'ext_pending_q.png',
      makeMineralPng(true, 105),
      {
        isSyntheticDebug: false,
        cameraDevice: 'iphone_15_pro',
        specimenId: 'SPEC_PENDING_Q'
      }
    );
    await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${pendingAnnAsset}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { annotation_type: 'classification', payload: { label: 'quartz' } }
    });
    const pendingQualRes = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${modelId}/qualify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        protocol_id: protocolId,
        external_asset_ids: [pendingAnnAsset]
      }
    });
    expect(pendingQualRes.statusCode).toBe(422);
    expect(pendingQualRes.json<{ error: { code: string } }>().error.code).toBe(
      'MISSING_ANNOTATION_VERSION'
    );

    const refreshedCard = await app
      .inject({
        method: 'GET',
        url: `/api/v1/trained-models/${modelId}/model-card`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{ training_configuration: { seed: number | null; backend_used: string } }>()
      );
    expect(refreshedCard.training_configuration.seed).toBe(42);
    expect(refreshedCard.training_configuration.backend_used.length).toBeGreaterThan(0);
  });
});
