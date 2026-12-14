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
const WORKER_HEADER_VALUE = 'worker-p36-local-token';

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

function makePatternPng(
  r: number,
  g: number,
  b: number,
  salt: number,
  width = 96,
  height = 96
): Buffer {
  const rowStride = 1 + width * 3;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * rowStride;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      const inBox = x >= 16 && x <= 56 && y >= 16 && y <= 56;
      const noise = ((x * 5 + y * 9 + salt * 13) % 15) - 7;
      raw[idx] = Math.max(0, Math.min(255, (inBox ? r : 25) + noise));
      raw[idx + 1] = Math.max(0, Math.min(255, (inBox ? g : 28) + noise));
      raw[idx + 2] = Math.max(0, Math.min(255, (inBox ? b : 30) + noise));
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
    nodeName: 'p36-test-node',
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
  png: Buffer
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
    payload: { eligibility_status: 'eligible', rationale: 'P36 integration fixture' }
  });
  await app.inject({
    method: 'PUT',
    url: `/api/v1/assets/${asset.id}/acquisition-group`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: { specimen_id: `P36_${filename}` }
  });
  return asset.id;
}

async function publishDatasetSnapshot(
  auth: { cookie: string; csrfToken: string },
  projectId: string,
  name: string,
  problemType: 'detection' | 'segmentation' | 'regression'
): Promise<string> {
  const dsId = await app
    .inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/datasets`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { name, problem_type: problemType }
    })
    .then((r) => r.json<{ id: string }>().id);

  const draft = await app
    .inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/versions`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { split_config: { train_ratio: 0.5, val_ratio: 0.25, test_ratio: 0.25, seed: 36 } }
    })
    .then((r) =>
      r.json<{ version: { id: string }; near_duplicate_reviews: Array<{ id: string }> }>()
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
  return draft.version.id;
}

beforeAll(async () => {
  dbContext = createDb(TEST_DB_URL);
  const repoRoot = findRepoRoot();
  await runMigrations(dbContext.pool, path.join(repoRoot, 'database', 'migrations'));

  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p36-'));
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

describe('P36 Object Detection & Instance Segmentation Lifecycle (§6.6)', () => {
  it('completes Dataset -> Annotation Validation -> Training -> Evaluation -> Registration -> Deployment -> Inference -> Review for Detection & Instance Segmentation', async () => {
    await seedUser('p36-owner@local.dev', 'Password12345!', 'P36Owner');
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: 'p36-owner@local.dev', password: 'Password12345!' }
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
        payload: { name: 'P36 Spatial Lab' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Granular Spatial Inspection' }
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
        source_reference: 'sop_p36_1'
      }
    });

    // Upload 4 images -> annotate with bbox (detection), polygon (segmentation), AND landmark (regression negative check)
    const assets: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const isQuartz = i % 2 === 0;
      const label = isQuartz ? 'quartz' : 'pyrite';
      const png = makePatternPng(isQuartz ? 235 : 40, isQuartz ? 40 : 210, 45, i + 1);
      const assetId = await uploadProjectAsset(auth, projectId, `p36_${i}.png`, png);
      assets.push(assetId);

      // 1. BBox annotation for detection
      const bboxAnn = await app
        .inject({
          method: 'POST',
          url: `/api/v1/assets/${assetId}/annotations`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            annotation_type: 'bbox',
            payload: { label, bbox: [16, 16, 40, 40] }
          }
        })
        .then((r) => r.json<{ id: string }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${bboxAnn.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });

      // 2. Polygon annotation for instance segmentation
      const polyAnn = await app
        .inject({
          method: 'POST',
          url: `/api/v1/assets/${assetId}/annotations`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            annotation_type: 'polygon',
            payload: {
              label,
              points: [
                [16, 16],
                [30, 16],
                [56, 56],
                [36, 56]
              ]
            }
          }
        })
        .then((r) => r.json<{ id: string }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${polyAnn.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });

      // 3. Landmark annotation for visibly unsupported regression negative test
      const lmAnn = await app
        .inject({
          method: 'POST',
          url: `/api/v1/assets/${assetId}/annotations`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            annotation_type: 'landmark',
            payload: { label, keypoints: [20, 20, 40, 40] }
          }
        })
        .then((r) => r.json<{ id: string }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${lmAnn.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });
    }

    const detVerId = await publishDatasetSnapshot(auth, projectId, 'P36 Det Dataset', 'detection');
    const segVerId = await publishDatasetSnapshot(
      auth,
      projectId,
      'P36 Seg Dataset',
      'segmentation'
    );
    const regVerId = await publishDatasetSnapshot(auth, projectId, 'P36 Reg Dataset', 'regression');

    // Negative gate 1: Unsupported 'regression' task type rejects training visibly with 422
    const regSubmit = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { dataset_version_id: regVerId, architecture: 'compact_grid_detector_onnx' }
    });
    expect(regSubmit.statusCode).toBe(422);
    expect(regSubmit.json<{ error: { code: string } }>().error.code).toBe(
      'UNSUPPORTED_TASK_ANNOTATION_COMBINATION'
    );

    // Negative gate 2: Cross-task mismatch (classification CNN on detection dataset -> 422)
    const crossSubmit = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { dataset_version_id: detVerId, architecture: 'compact_conv_image_onnx' }
    });
    expect(crossSubmit.statusCode).toBe(422);
    expect(crossSubmit.json<{ error: { code: string } }>().error.code).toBe(
      'UNSUPPORTED_TASK_ANNOTATION_COMBINATION'
    );

    // Detection full lifecycle: Train -> Evaluate -> Approve -> Deploy -> Inference -> Review
    const detJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: detVerId,
          architecture: 'compact_grid_detector_onnx',
          hyperparameters: { seed: 36, epochs: 3, batch_size: 2, confidence_threshold: 0.2 },
          resource_budget: { max_memory_mb: 4096, max_runtime_seconds: 60 }
        }
      })
      .then((r) => r.json<{ id: string }>());
    const detRun = await app
      .inject({
        method: 'POST',
        url: `/api/v1/training-jobs/${detJobId.id}/run-local`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => {
        expect(r.statusCode).toBe(200);
        return r.json<{
          model: { id: string };
          evaluations: Array<{ evaluated_split: string; metrics: Record<string, unknown> }>;
        }>();
      });
    const detTestEval = detRun.evaluations.find((e) => e.evaluated_split === 'test');
    expect(detTestEval?.metrics.ap_50).toBeTypeOf('number');
    expect(detTestEval?.metrics.map_50_95).toBeTypeOf('number');

    const detApprove = await app.inject({
      method: 'POST',
      url: `/api/v1/trained-models/${detRun.model.id}/lifecycle`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approve', rationale: 'Detection metrics verified' }
    });
    expect(detApprove.statusCode).toBe(200);

    const basePackVer = await dbContext.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.taskPackId, 'baseline-inspection'))
      .limit(1);
    const detDeploy = await app.inject({
      method: 'POST',
      url: '/api/v1/model-deployments',
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        workspace_id: wsId,
        task_pack_id: 'baseline-inspection',
        task_pack_version_id: basePackVer[0]!.id,
        model_artifact_id: detRun.model.id,
        rationale: 'Deploy P36 detector'
      }
    });
    expect(detDeploy.statusCode).toBe(201);

    const detInfJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: basePackVer[0]!.version,
          input_asset_ids: [assets[0]!]
        }
      })
      .then((r) => r.json<{ id: string }>().id);
    const detInfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${detInfJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(detInfRes.statusCode).toBe(200);
    const detInfBody = detInfRes.json<{
      result: {
        id: string;
        payload: { detections?: unknown[] };
        execution: { architecture?: string };
      };
    }>();
    expect(detInfBody.result.execution.architecture).toBe('compact_grid_detector_onnx');
    expect(Array.isArray(detInfBody.result.payload.detections)).toBe(true);

    const detReview = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${detInfBody.result.id}/reviews`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approved', rationale: 'P36 detection result verified' }
    });
    expect(detReview.statusCode).toBe(201);

    // Instance segmentation lifecycle: Train -> Evaluate (true mask IoU) -> Approve -> Deploy -> Inference (overlay) -> Review
    const segJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: segVerId,
          architecture: 'compact_unet_instance_seg_onnx',
          hyperparameters: { seed: 36, epochs: 3, batch_size: 2, mask_threshold: 0.45 },
          resource_budget: { max_memory_mb: 4096, max_runtime_seconds: 60 }
        }
      })
      .then((r) => r.json<{ id: string }>());
    const segRun = await app
      .inject({
        method: 'POST',
        url: `/api/v1/training-jobs/${segJobId.id}/run-local`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => {
        expect(r.statusCode).toBe(200);
        return r.json<{
          model: { id: string };
          evaluations: Array<{ evaluated_split: string; metrics: Record<string, unknown> }>;
        }>();
      });
    const segTestEval = segRun.evaluations.find((e) => e.evaluated_split === 'test');
    expect(segTestEval?.metrics.mask_iou_method).toBe('pixel_intersection_over_union');
    expect(segTestEval?.metrics.mean_mask_iou).toBeTypeOf('number');

    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/api/v1/trained-models/${segRun.model.id}/lifecycle`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { decision: 'approve', rationale: 'Instance mask metrics verified' }
        })
      ).statusCode
    ).toBe(200);

    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/v1/model-deployments',
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            workspace_id: wsId,
            task_pack_id: 'baseline-inspection',
            task_pack_version_id: basePackVer[0]!.id,
            model_artifact_id: segRun.model.id,
            rationale: 'Deploy P36 instance segmenter'
          }
        })
      ).statusCode
    ).toBe(201);

    const segInfJobId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/analysis-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          task_pack_id: 'baseline-inspection',
          task_pack_version: basePackVer[0]!.version,
          input_asset_ids: [assets[1]!]
        }
      })
      .then((r) => r.json<{ id: string }>().id);
    const segInfRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-jobs/${segInfJobId}/run-deployed`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(segInfRes.statusCode).toBe(200);
    const segInfBody = segInfRes.json<{
      result: {
        id: string;
        payload: {
          segmentation?: { mask_shape: number[]; instances: unknown[] };
          overlay_png_base64?: string;
        };
        execution: { architecture?: string };
      };
    }>();
    expect(segInfBody.result.execution.architecture).toBe('compact_unet_instance_seg_onnx');
    expect(segInfBody.result.payload.segmentation?.mask_shape).toEqual([96, 96]);
    expect(typeof segInfBody.result.payload.overlay_png_base64).toBe('string');

    const segReview = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${segInfBody.result.id}/reviews`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { decision: 'approved', rationale: 'P36 instance segmentation overlay verified' }
    });
    expect(segReview.statusCode).toBe(201);
  });
});
