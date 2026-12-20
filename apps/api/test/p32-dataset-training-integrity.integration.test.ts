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
import { mediaAssets, users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p32-local-credential-v1';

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
    nodeName: 'p32-test-node',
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
  bytes: Buffer,
  metadata?: Record<string, unknown>,
  captureSessionId?: string
): Promise<{ id: string; sha256: string; storage_key: string }> {
  const initRes = await app.inject({
    method: 'POST',
    url: `/api/v1/projects/${projectId}/uploads`,
    headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
    payload: {
      original_filename: filename,
      mime_type: 'image/png',
      expected_size: bytes.byteLength,
      chunk_size: bytes.byteLength,
      ...(captureSessionId ? { capture_session_id: captureSessionId } : {})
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
    payload: { ...(metadata ? { metadata } : {}) }
  });
  expect([200, 201]).toContain(finRes.statusCode);
  return finRes.json<{ asset: { id: string; sha256: string; storage_key: string } }>().asset;
}

beforeAll(async () => {
  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p32-'));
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

describe('P32 Immutable Dataset-to-Training Integrity integration tests', () => {
  it('trains strictly on frozen annotation_version_id after post-publish annotation edits, verifies snapshot integrity & immutability triggers, and blocks post-queue withdrawals', async () => {
    const auth = await seedAndLogin('p32-snap@local.dev', 'p32-pass-123', 'P32Lead');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P32IntegrityWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P32IntegrityProj' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const authGrant = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-authorizations`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          scope_type: 'project',
          target_project_id: projectId,
          authorized_basis: 'qc_consent',
          source_reference: 'sop-p32-1'
        }
      })
      .then((r) => r.json<{ id: string }>());

    const specs = [
      {
        name: 'q1.png',
        spec: 'sp_q1',
        label: 'quartz',
        bg: [215, 35, 25] as [number, number, number]
      },
      {
        name: 'q2.png',
        spec: 'sp_q2',
        label: 'quartz',
        bg: [205, 45, 30] as [number, number, number]
      },
      {
        name: 'm1.png',
        spec: 'sp_m1',
        label: 'mica',
        bg: [20, 195, 35] as [number, number, number]
      },
      {
        name: 'm2.png',
        spec: 'sp_m2',
        label: 'mica',
        bg: [25, 185, 45] as [number, number, number]
      }
    ];

    const assetsByName = new Map<string, { id: string; annId: string; storage_key: string }>();
    for (const s of specs) {
      const asset = await uploadImage(
        auth,
        projectId,
        s.name,
        makeClassPng(s.bg, [240, 240, 240]),
        { specimen_id: s.spec }
      );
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
      assetsByName.set(s.name, { id: asset.id, annId, storage_key: asset.storage_key });
    }

    const dsId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/datasets`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'minerals-p32', problem_type: 'classification' }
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
          samples: Array<{ asset_id: string; annotation_version_id: string | null }>;
          near_duplicate_reviews: Array<{ id: string }>;
        }>()
      );

    for (const rev of draft.near_duplicate_reviews) {
      await app.inject({
        method: 'POST',
        url: `/api/v1/near-duplicate-reviews/${rev.id}/resolve`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { resolution_status: 'confirmed_distinct', rationale: 'Distinct test samples' }
      });
    }

    const pub = await app
      .inject({
        method: 'POST',
        url: `/api/v1/dataset-versions/${draft.version.id}/publish`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      })
      .then((r) => r.json<{ version: { snapshot_sha256: string } }>());

    const q1 = assetsByName.get('q1.png')!;
    const frozenQ1VersionId = draft.samples.find(
      (s) => s.asset_id === q1.id
    )?.annotation_version_id;
    expect(frozenQ1VersionId).toBeTruthy();

    // Test 1: Edit annotation AFTER publishing (creates v2 with mutated label & draft status)
    const editedRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${q1.id}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        annotation_type: 'classification',
        payload: { label: 'post_publish_mutated_label' }
      }
    });
    expect(editedRes.statusCode).toBe(201);
    expect(editedRes.json<{ current_version: number }>().current_version).toBe(2);

    // Approve v2 as well so asset_annotations now actively carries the post-publish label
    await app.inject({
      method: 'POST',
      url: `/api/v1/asset-annotations/${q1.annId}/verify`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { verification_status: 'approved' }
    });

    // Test 2: Train on published v1 snapshot -> MUST use v1 frozen classes ('mica', 'quartz'), NOT post_publish_mutated_label!
    const job1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/training-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        dataset_version_id: draft.version.id,
        architecture: 'classical_logreg_features',
        hyperparameters: { seed: 42, epochs: 15 }
      }
    });
    expect(job1Res.statusCode, job1Res.body).toBe(201);
    const job1 = job1Res.json<{ id: string }>();

    const run1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${job1.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(run1Res.statusCode).toBe(200);
    const run1 = run1Res.json<{
      job: { state: string };
      model: {
        output_spec: { classes: string[] };
        provenance: {
          dataset_snapshot_sha256: string;
          preprocessing_version: string;
          annotation_version_ids: string[];
        };
      };
    }>();
    expect(run1.job.state).toBe('succeeded');
    expect(run1.model.output_spec.classes.sort()).toEqual(['mica', 'quartz']);
    expect(run1.model.output_spec.classes).not.toContain('post_publish_mutated_label');
    expect(run1.model.provenance.dataset_snapshot_sha256).toBe(pub.version.snapshot_sha256);
    expect(run1.model.provenance.preprocessing_version).toBe('p18.hsv_spatial_quality.v1');
    expect(run1.model.provenance.annotation_version_ids).toContain(frozenQ1VersionId);

    // Test 10: PostgreSQL immutability triggers block snapshot and annotation version tampering
    await expect(
      dbContext.pool.query(
        'UPDATE training_dataset_versions SET snapshot_sha256 = $1 WHERE id = $2',
        ['f'.repeat(64), draft.version.id]
      )
    ).rejects.toThrow(/immutable/i);
    await expect(
      dbContext.pool.query(
        'UPDATE training_dataset_samples SET split = $1 WHERE dataset_version_id = $2',
        ['test', draft.version.id]
      )
    ).rejects.toThrow(/cannot be modified/i);
    await expect(
      dbContext.pool.query(
        'UPDATE asset_annotation_versions SET payload_sha256 = $1 WHERE id = $2',
        ['e'.repeat(64), frozenQ1VersionId]
      )
    ).rejects.toThrow(/append-only\/immutable/i);

    // Queue a second clean job BEFORE withdrawing authorization -> Test 5: Post-queue withdrawal blocks run-local!
    const queuedBeforeWithdraw = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: draft.version.id,
          architecture: 'classical_logreg_features'
        }
      })
      .then((r) => r.json<{ id: string }>());

    const withdrawRes = await app.inject({
      method: 'POST',
      url: `/api/v1/training-authorizations/${authGrant.id}/withdraw`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { withdrawal_reason: 'Owner revoked training reuse after queuing' }
    });
    expect(withdrawRes.statusCode).toBe(200);

    const blockedExec = await app.inject({
      method: 'POST',
      url: `/api/v1/training-jobs/${queuedBeforeWithdraw.id}/run-local`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(blockedExec.statusCode).toBe(409);
    expect(blockedExec.json<{ error: { code: string } }>().error.code).toBe(
      'DATASET_WITHDRAWAL_AFFECTED'
    );
  });

  it('enforces video/batch/specimen acquisition grouping, exact-duplicate prevention, rejected annotation blocking, and task-annotation mismatch refusal', async () => {
    const auth = await seedAndLogin('p32-gate@local.dev', 'p32-pass-123', 'P32Curator');

    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P32GatingWS' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'P32GatingProj' }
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
        source_reference: 'sop-p32-2'
      }
    });

    // Two distinct frames from the SAME video across two different capture sessions -> MUST share video:... group
    const frame1 = await uploadImage(
      auth,
      projectId,
      'frame1.png',
      makeClassPng([200, 30, 30], [230, 230, 230]),
      { source_video_asset_id: 'vid_shared_001' }
    );
    const frame2 = await uploadImage(
      auth,
      projectId,
      'frame2.png',
      makeClassPng([202, 34, 34], [228, 228, 228]),
      { source_video_asset_id: 'vid_shared_001' }
    );
    // Same batch_id -> shares batch:... group
    const batchImg = await uploadImage(
      auth,
      projectId,
      'batch_img.png',
      makeClassPng([30, 200, 40], [20, 20, 20]),
      { batch_id: 'batch_gran_99' }
    );
    // Separate identical-bytes pair (dupA & dupB) under distinct groups -> exactly one must be kept, the other hard-blocked as exact_duplicate_sha256!
    const dupBytes = makeClassPng([60, 80, 180], [210, 210, 210]);
    const dupA = await uploadImage(auth, projectId, 'dup_a.png', dupBytes, {
      specimen_id: 'distinct_sp_dup_a'
    });
    const [dupARow] = await dbContext.db
      .select()
      .from(mediaAssets)
      .where(eq(mediaAssets.id, dupA.id))
      .limit(1);
    const exactDupId = `ast_dup_${crypto.randomUUID()}`;
    const dupStorageKey = `originals/2026/12/${exactDupId}.png`;
    await fs.mkdir(path.dirname(mediaStorage.resolveAbsolutePath(dupStorageKey)), {
      recursive: true
    });
    await fs.copyFile(
      mediaStorage.resolveAbsolutePath(dupARow!.storageKey),
      mediaStorage.resolveAbsolutePath(dupStorageKey)
    );
    // P75 migration 0023 enforces idx_media_assets_project_sha256_active against new duplicates.
    // Temporarily set it aside strictly to simulate a legacy pre-0023 duplicate row for P32's
    // dataset SHA-256 leakage guard, then remove the synthetic row and restore the index.
    await dbContext.pool.query('DROP INDEX IF EXISTS idx_media_assets_project_sha256_active');
    try {
      await dbContext.db.insert(mediaAssets).values({
        id: exactDupId,
        workspaceId: wsId,
        projectId,
        assetKind: 'image',
        originalFilename: 'dup_b.png',
        mimeType: 'image/png',
        byteSize: dupBytes.byteLength,
        sha256: dupA.sha256,
        width: 48,
        height: 48,
        storageKey: dupStorageKey,
        state: 'ready',
        verifiedProbedAt: new Date(),
        probedMetadataJson: { width: 48, height: 48 },
        metadataJson: { specimen_id: 'distinct_sp_dup_b' }
      });
      const exactDup = { id: exactDupId };
      // Rejected annotation asset -> excluded even if require_verified_annotation = false
      const rejectedAsset = await uploadImage(
        auth,
        projectId,
        'rejected.png',
        makeClassPng([90, 90, 200], [10, 10, 10]),
        { specimen_id: 'sp_rejected' }
      );
      // BBox-only asset -> refused in classification dataset (never coerced to 'unlabeled')
      const bboxOnlyAsset = await uploadImage(
        auth,
        projectId,
        'bbox_only.png',
        makeClassPng([120, 120, 30], [250, 250, 250]),
        { specimen_id: 'sp_bbox_only' }
      );

      for (const [assetId, label] of [
        [frame1.id, 'quartz'],
        [frame2.id, 'quartz'],
        [batchImg.id, 'mica'],
        [dupA.id, 'quartz'],
        [exactDup.id, 'quartz']
      ] as const) {
        const ann = await app
          .inject({
            method: 'POST',
            url: `/api/v1/assets/${assetId}/annotations`,
            headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
            payload: { annotation_type: 'classification', payload: { label } }
          })
          .then((r) => r.json<{ id: string }>());
        await app.inject({
          method: 'POST',
          url: `/api/v1/asset-annotations/${ann.id}/verify`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { verification_status: 'approved' }
        });
      }

      // Reject rejectedAsset
      const rejAnn = await app
        .inject({
          method: 'POST',
          url: `/api/v1/assets/${rejectedAsset.id}/annotations`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { annotation_type: 'classification', payload: { label: 'quartz' } }
        })
        .then((r) => r.json<{ id: string }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${rejAnn.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'rejected' }
      });

      // Give bboxOnlyAsset ONLY a bbox annotation (no classification label)
      const bboxAnn = await app
        .inject({
          method: 'POST',
          url: `/api/v1/assets/${bboxOnlyAsset.id}/annotations`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            annotation_type: 'bbox',
            payload: { label: 'quartz_grain', bbox: [4, 4, 20, 20] }
          }
        })
        .then((r) => r.json<{ id: string }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${bboxAnn.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'approved' }
      });

      // Test 6, 7, 8, 9a: Classification curation with require_verified_annotation=false still excludes rejected & bbox-only & exact-duplicate, and keeps video frames together
      const clsDs = await app
        .inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/datasets`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { name: 'cls-p32-checks', problem_type: 'classification' }
        })
        .then((r) => r.json<{ id: string }>());

      const clsDraft = await app
        .inject({
          method: 'POST',
          url: `/api/v1/datasets/${clsDs.id}/versions`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: {
            split_config: {
              train_ratio: 0.7,
              val_ratio: 0.15,
              test_ratio: 0.15,
              seed: 42,
              require_verified_annotation: false
            }
          }
        })
        .then((r) =>
          r.json<{
            samples: Array<{
              asset_id: string;
              acquisition_group_key: string;
              split: string | null;
              excluded_reason: string | null;
            }>;
          }>()
        );

      const sFrame1 = clsDraft.samples.find((s) => s.asset_id === frame1.id)!;
      const sFrame2 = clsDraft.samples.find((s) => s.asset_id === frame2.id)!;
      const sBatch = clsDraft.samples.find((s) => s.asset_id === batchImg.id)!;
      const sDupA = clsDraft.samples.find((s) => s.asset_id === dupA.id)!;
      const sDupB = clsDraft.samples.find((s) => s.asset_id === exactDup.id)!;
      const sRej = clsDraft.samples.find((s) => s.asset_id === rejectedAsset.id)!;
      const sBbox = clsDraft.samples.find((s) => s.asset_id === bboxOnlyAsset.id)!;

      expect(sFrame1.acquisition_group_key).toBe('video:vid_shared_001');
      expect(sFrame2.acquisition_group_key).toBe('video:vid_shared_001');
      expect(sFrame1.split).not.toBeNull();
      expect(sFrame1.split).toBe(sFrame2.split);
      expect(sBatch.acquisition_group_key).toBe('batch:batch_gran_99');
      const dupSplits = [sDupA, sDupB];
      expect(dupSplits.filter((s) => s.split !== null)).toHaveLength(1);
      expect(dupSplits.filter((s) => s.excluded_reason === 'exact_duplicate_sha256')).toHaveLength(
        1
      );
      expect(sRej.split).toBeNull();
      expect(sRej.excluded_reason).toBe('annotation_rejected');
      expect(sBbox.split).toBeNull();
      expect(sBbox.excluded_reason).toBe('annotation_type_mismatch');

      // Test 8b: Frozen annotation rejected after dataset publication -> blocks training (409 ANNOTATION_REJECTED)
      const rejPublishDraft = await app
        .inject({
          method: 'POST',
          url: `/api/v1/datasets/${clsDs.id}/versions`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { asset_ids: [batchImg.id] }
        })
        .then((r) => r.json<{ version: { id: string } }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/dataset-versions/${rejPublishDraft.version.id}/publish`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      });

      const batchAnns = await app
        .inject({
          method: 'GET',
          url: `/api/v1/assets/${batchImg.id}/training-status`,
          headers: { cookie: auth.cookie }
        })
        .then((r) => r.json<{ annotations: Array<{ id: string }> }>());
      await app.inject({
        method: 'POST',
        url: `/api/v1/asset-annotations/${batchAnns.annotations[0]!.id}/verify`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { verification_status: 'rejected' }
      });

      const rejectedTrainRes = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: rejPublishDraft.version.id,
          architecture: 'classical_logreg_features'
        }
      });
      expect(rejectedTrainRes.statusCode).toBe(409);
      expect(rejectedTrainRes.json<{ error: { code: string } }>().error.code).toBe(
        'ANNOTATION_REJECTED'
      );

      // Test 9b: Published detection dataset with bbox annotation cannot launch classification training (422 UNSUPPORTED_TASK_ANNOTATION_COMBINATION)
      const detDs = await app
        .inject({
          method: 'POST',
          url: `/api/v1/projects/${projectId}/datasets`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { name: 'det-p32-checks', problem_type: 'detection' }
        })
        .then((r) => r.json<{ id: string }>());
      const detDraft = await app
        .inject({
          method: 'POST',
          url: `/api/v1/datasets/${detDs.id}/versions`,
          headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
          payload: { asset_ids: [bboxOnlyAsset.id] }
        })
        .then((r) => r.json<{ version: { id: string } }>());
      const detPub = await app.inject({
        method: 'POST',
        url: `/api/v1/dataset-versions/${detDraft.version.id}/publish`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {}
      });
      expect(detPub.statusCode).toBe(200);

      const unsupportedTaskTrain = await app.inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/training-jobs`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          dataset_version_id: detDraft.version.id,
          architecture: 'classical_logreg_features'
        }
      });
      expect(unsupportedTaskTrain.statusCode).toBe(422);
      expect(unsupportedTaskTrain.json<{ error: { code: string } }>().error.code).toBe(
        'UNSUPPORTED_TASK_ANNOTATION_COMBINATION'
      );
    } finally {
      await dbContext.db
        .update(mediaAssets)
        .set({ state: 'deleted' })
        .where(eq(mediaAssets.id, exactDupId));
      await dbContext.pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_media_assets_project_sha256_active
          ON media_assets(project_id, sha256)
          WHERE state IN ('ready', 'quarantined', 'verifying')
      `);
    }
  });
});
