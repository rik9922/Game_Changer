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
import { taskPackVersions, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { TaskPackService } from '../src/modules/task-packs/task-packs.service.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p37-local-token';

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

function encodeRgbPng(
  width: number,
  height: number,
  pixelFn: (x: number, y: number) => [number, number, number]
): Buffer {
  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      const [r, g, b] = pixelFn(x, y);
      raw[idx] = Math.max(0, Math.min(255, Math.round(r)));
      raw[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      raw[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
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

function makeNormalSurfacePng(salt: number): Buffer {
  return encodeRgbPng(128, 128, (x, y) => {
    const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) * 48;
    const jitter = ((x * 7 + y * 11 + salt * 17) % 15) - 7;
    const base = 115 + checker + jitter;
    return [base + 4, base + 12, base];
  });
}

function makeAnomalyDefectPng(salt: number): Buffer {
  return encodeRgbPng(128, 128, (x, y) => {
    if (x >= 44 && x <= 96 && y >= 44 && y <= 96) {
      return [245, 25, 25];
    }
    const checker = ((Math.floor(x / 8) + Math.floor(y / 8)) % 2) * 48;
    const jitter = ((x * 7 + y * 11 + salt * 17) % 15) - 7;
    const base = 115 + checker + jitter;
    return [base + 4, base + 12, base];
  });
}

function makeBlurredUnderexposedPng(): Buffer {
  // Uniform dark low-contrast PNG -> triggers quality gate blur + underexposed failure
  return encodeRgbPng(128, 128, () => [14, 14, 14]);
}

function makeRegressionPng(targetValue: number, salt: number): Buffer {
  return encodeRgbPng(128, 128, (x, y) => {
    const checker = ((Math.floor(x / 6) + Math.floor(y / 6)) % 2) * 35;
    const base = 42 + targetValue * 1.5;
    const jitter = ((x * 5 + y * 9 + salt * 13) % 9) - 4;
    return [base + checker * 0.6 + jitter, base + checker * 0.4 + jitter, 45 + checker + jitter];
  });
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
    nodeName: 'p37-test-node',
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

async function uploadProjectAsset(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  filename: string,
  png: Buffer,
  specimenId: string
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

  const chunkRes = await app.inject({
    method: 'PUT',
    url: `/api/v1/uploads/${uploadId}/chunks/0`,
    headers: {
      cookie: auth.cookie,
      'x-csrf-token': auth.csrfToken,
      'content-type': 'application/octet-stream'
    },
    payload: png
  });
  expect(chunkRes.statusCode).toBe(200);

  const finRes = await app.inject({
    method: 'POST',
    url: `/api/v1/uploads/${uploadId}/finalize`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect([200, 201]).toContain(finRes.statusCode);
  const asset = finRes.json<{ asset: { id: string } }>().asset;

  await app.inject({
    method: 'POST',
    url: `/api/v1/assets/${asset.id}/training-eligibility`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { eligibility_status: 'eligible', rationale: 'P37 integration fixture' }
  });
  await app.inject({
    method: 'PUT',
    url: `/api/v1/assets/${asset.id}/acquisition-group`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { specimen_id: specimenId }
  });
  return asset.id;
}

async function publishDatasetSnapshot(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  name: string,
  problemType: 'anomaly' | 'regression',
  seed: number
): Promise<string> {
  const dsId = await app
    .inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/datasets`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name, problem_type: problemType }
    })
    .then((r) => r.json<{ id: string }>().id);

  const draftRes = await app.inject({
    method: 'POST',
    url: `/api/v1/datasets/${dsId}/versions`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { split_config: { train_ratio: 0.6, val_ratio: 0.2, test_ratio: 0.2, seed } }
  });
  expect(draftRes.statusCode).toBe(201);
  const draft = draftRes.json<{
    version: { id: string };
    near_duplicate_reviews: Array<{ id: string }>;
  }>();

  for (const rev of draft.near_duplicate_reviews ?? []) {
    await app.inject({
      method: 'POST',
      url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { resolution_status: 'confirmed_distinct', rationale: 'Distinct test captures' }
    });
  }

  const pubRes = await app.inject({
    method: 'POST',
    url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {}
  });
  expect(pubRes.statusCode).toBe(200);
  return draft.version.id;
}

beforeAll(async () => {
  dbContext = createDb(TEST_DB_URL);
  const repoRoot = findRepoRoot();
  await runMigrations(dbContext.pool, path.join(repoRoot, 'database', 'migrations'));

  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p37-'));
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

describe('P37 Anomaly Detection, Capture-Quality Separation & Continuous Regression (§6.7)', () => {
  it('completes normal-only Anomaly Detection lifecycle with blur abstention separation and Continuous Regression lifecycle end-to-end', async () => {
    await seedUser('p37-owner@local.dev', 'Password12345!', 'P37Owner');
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: 'p37-owner@local.dev', password: 'Password12345!' }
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
        payload: { name: 'P37 Anomaly & Regression Lab' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Coating Surface & Moisture Inspection' }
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
        source_reference: 'sop_p37_1'
      }
    });

    // 1. Seed 6 normal + 2 anomalous assets for normal-only Anomaly Detection
    let anomalySampleId = '';
    for (let i = 0; i < 8; i += 1) {
      const isAnom = i >= 6;
      const png = isAnom ? makeAnomalyDefectPng(i) : makeNormalSurfacePng(i);
      const assetId = await uploadProjectAsset(
        auth,
        projectId,
        `anom_${i}.png`,
        png,
        `SPEC_ANOM_${i}`
      );
      if (isAnom) anomalySampleId = assetId;
      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetId}/annotations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          annotation_type: 'anomaly_label',
          payload: {
            label: isAnom ? 'anomalous' : 'normal',
            defect_region: isAnom ? 'center_patch' : null
          }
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

    // Also upload an unannotated blurred/underexposed capture for §6.7.2 abstention verification
    const blurredAssetId = await uploadProjectAsset(
      auth,
      projectId,
      'blurred_dark.png',
      makeBlurredUnderexposedPng(),
      'SPEC_BLUR'
    );

    // Negative check: reject non-numeric target on regression_target
    const badRegAnn = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${blurredAssetId}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        annotation_type: 'regression_target',
        payload: { label: 'moisture_pct', target_unit: '%' }
      }
    });
    expect(badRegAnn.statusCode).toBe(422);

    const anomalyDsVerId = await publishDatasetSnapshot(
      auth,
      projectId,
      'Surface Anomaly Dataset',
      'anomaly',
      37
    );

    const anomJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        dataset_version_id: anomalyDsVerId,
        architecture: 'normal_patch_memory_anomaly_onnx',
        model_name: 'surface-anomaly-patch',
        hyperparameters: {
          anomaly_quantile: 0.95,
          anomaly_abstain_margin: 0.05
        }
      }
    });
    expect(anomJobRes.statusCode).toBe(201);
    const anomJobId = anomJobRes.json<{ id: string }>().id;

    const runAnomRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${anomJobId}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(runAnomRes.statusCode).toBe(200);
    const anomRunBody = runAnomRes.json<{
      job: { state: string };
      model: { id: string };
    }>();
    expect(anomRunBody.job.state).toBe('succeeded');

    const anomDetail = await app
      .inject({
        method: 'GET',
        url: `/api/v1/trained-models/${anomRunBody.model.id}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) =>
        r.json<{
          model: { output_spec: { model_specification?: Record<string, unknown> } };
          evaluations: Array<{ evaluated_split: string; metrics: Record<string, unknown> }>;
        }>()
      );
    expect(anomDetail.model.output_spec.model_specification?.human_review_required).toBe(true);
    expect(anomDetail.evaluations.some((e) => e.metrics.false_positive_rate !== undefined)).toBe(
      true
    );

    // Approve & Deploy Anomaly Model to Task Pack
    const anomApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${anomRunBody.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'P37 normal-only anomaly validated' }
    });
    expect(anomApprove.statusCode).toBe(200);

    const packVersion = await dbContext.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.taskPackId, 'baseline-inspection'))
      .limit(1)
      .then((rows) => rows[0]!);

    const anomDeploy = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: packVersion.id,
        model_artifact_id: anomRunBody.model.id,
        rationale: 'Deploy P37 anomaly detector'
      }
    });
    expect(anomDeploy.statusCode).toBe(201);

    // Run on clear defect image -> complete + is_anomalous = true
    const defectJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: packVersion.version,
          input_asset_ids: [anomalySampleId]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const execDefect = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${defectJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(execDefect.statusCode).toBe(200);
    const defectRes = execDefect.json<{
      result: {
        status: string;
        payload: {
          abstained: boolean;
          anomaly: { is_anomalous: boolean; anomaly_score: number };
          overlay_png_base64?: string;
        };
      };
    }>().result;
    expect(defectRes.status).toBe('complete');
    expect(defectRes.payload.abstained).toBe(false);
    expect(defectRes.payload.anomaly.is_anomalous).toBe(true);
    expect(typeof defectRes.payload.overlay_png_base64).toBe('string');

    // Run on blurred dark capture -> insufficient_evidence + abstained as capture quality failure!
    const blurJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: packVersion.version,
          input_asset_ids: [blurredAssetId]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const execBlur = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${blurJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(execBlur.statusCode).toBe(200);
    const blurResult = execBlur.json<{
      result: {
        status: string;
        payload: {
          abstained: boolean;
          summary: { is_anomalous?: boolean; predicted_label: string | null };
          quality_vs_defect_separation: { category: string };
        };
      };
    }>().result;
    expect(blurResult.status).toBe('insufficient_evidence');
    expect(blurResult.payload.abstained).toBe(true);
    expect(blurResult.payload.summary.predicted_label).toBeNull();
    expect(blurResult.payload.quality_vs_defect_separation.category).toBe(
      'capture_quality_failure_not_product_defect'
    );

    // 2. Seed 8 samples for Continuous Regression (`compact_visual_regressor_onnx`)
    const regTargets = [12, 22, 32, 42, 52, 62, 72, 82];
    let regTestAssetId = '';
    for (let i = 0; i < regTargets.length; i += 1) {
      const tv = regTargets[i]!;
      const assetId = await uploadProjectAsset(
        auth,
        projectId,
        `reg_${i}.png`,
        makeRegressionPng(tv, i),
        `SPEC_REG_${i}`
      );
      regTestAssetId = assetId;
      const annRes = await app.inject({
        method: 'POST',
        url: `/api/v1/assets/${assetId}/annotations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          annotation_type: 'regression_target',
          payload: {
            label: 'moisture_pct',
            target_value: tv,
            target_variable: 'moisture_pct',
            target_unit: '%'
          }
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

    const regDsVerId = await publishDatasetSnapshot(
      auth,
      projectId,
      'Moisture Regression Dataset',
      'regression',
      73
    );

    const regJobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        dataset_version_id: regDsVerId,
        architecture: 'compact_visual_regressor_onnx',
        model_name: 'moisture-visual-regressor',
        hyperparameters: {
          seed: 42,
          epochs: 35,
          learning_rate: 0.08,
          l2_reg: 1e-4,
          conv_channels: 6,
          regression_range_margin: 0.5
        }
      }
    });
    expect(regJobRes.statusCode).toBe(201);
    const regJobId = regJobRes.json<{ id: string }>().id;

    const runRegRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${regJobId}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(runRegRes.statusCode).toBe(200);
    const regRunBody = runRegRes.json<{
      job: { state: string };
      model: { id: string };
    }>();
    expect(regRunBody.job.state).toBe('succeeded');

    const regApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${regRunBody.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'P37 continuous regressor validated' }
    });
    expect(regApprove.statusCode).toBe(200);

    const regDeploy = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: packVersion.id,
        model_artifact_id: regRunBody.model.id,
        rationale: 'Deploy P37 regressor'
      }
    });
    expect(regDeploy.statusCode).toBe(201);

    const regInferJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: packVersion.version,
          input_asset_ids: [regTestAssetId]
        }
      })
      .then((r) => r.json<{ id: string }>().id);

    const execReg = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${regInferJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(execReg.statusCode).toBe(200);
    const regOut = execReg.json<{
      result: {
        status: string;
        payload: {
          abstained: boolean;
          regression: {
            target_variable: string;
            target_unit: string;
            predicted_value: number;
            uncertainty_interval_95: [number, number];
            human_review_required: boolean;
          };
          model_specification: { uncertainty: string };
        };
      };
    }>().result;
    expect(regOut.status).toBe('complete');
    expect(regOut.payload.abstained).toBe(false);
    expect(regOut.payload.regression.target_variable).toBe('moisture_pct');
    expect(regOut.payload.regression.target_unit).toBe('%');
    expect(regOut.payload.regression.human_review_required).toBe(true);
    expect(regOut.payload.regression.uncertainty_interval_95[0]).toBeLessThanOrEqual(
      regOut.payload.regression.predicted_value
    );
    expect(regOut.payload.model_specification.uncertainty).toContain('±2σ');
  });
});
