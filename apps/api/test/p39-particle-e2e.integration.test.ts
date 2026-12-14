import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { type AppConfig, findRepoRoot, loadRootEnv } from '../src/config/env.js';
import { type DbContext, createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrations.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { TaskPackService } from '../src/modules/task-packs/task-packs.service.js';
import { LocalFilesystemMediaStorage } from '../src/storage/media-storage.js';

loadRootEnv();

const execFileAsync = promisify(execFile);
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://ritik@127.0.0.1:5432/camera_intel_test';
const WORKER_HEADER_VALUE = 'worker-p39-local-token';

let dbContext: DbContext;
let app: FastifyInstance;
let tempVarRoot: string;
let mediaStorage: LocalFilesystemMediaStorage;
let repoRoot: string;

function extractCookieValue(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  if (!first) throw new Error('Missing Set-Cookie header');
  const pair = first.split(';')[0];
  if (!pair) throw new Error('Malformed Set-Cookie header');
  return pair;
}

function makeTestConfig(varRoot: string): AppConfig {
  return {
    nodeEnv: 'test',
    host: '127.0.0.1',
    port: 0,
    databaseUrl: TEST_DB_URL,
    varRoot,
    webOrigin: 'http://127.0.0.1:5173',
    sessionSecret: 'test-session-secret-0123456789abcdef',
    logLevel: 'silent',
    nodeName: 'p39-test-node',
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

async function generateSyntheticParticlePng(scenario: string, seed: number): Promise<Buffer> {
  const pythonBin = path.join(repoRoot, '.venv', 'bin', 'python');
  const script = `
import base64, sys, cv2
from vision_worker.particle_eval import generate_synthetic_particle_scene
img, _ = generate_synthetic_particle_scene(seed=int(sys.argv[1]), scenario=sys.argv[2])
ok, buf = cv2.imencode('.png', img)
assert ok
sys.stdout.write(base64.b64encode(buf.tobytes()).decode('ascii'))
`;
  const { stdout } = await execFileAsync(pythonBin, ['-c', script, String(seed), scenario], {
    cwd: repoRoot,
    env: { ...process.env, PYTHONPATH: path.join(repoRoot, 'services') }
  });
  return Buffer.from(stdout.trim(), 'base64');
}

async function executePythonParticleWorker(input: {
  imagePath: string;
  assetId: string;
  sha256: string;
  mimeType: string;
  byteSize: number;
  parameters: Record<string, unknown>;
}): Promise<{
  status: string;
  payload: Record<string, unknown>;
  quality: Record<string, unknown>;
  limitations: string[];
  execution: Record<string, unknown>;
}> {
  const reqPath = path.join(tempVarRoot, `req-${crypto.randomUUID()}.json`);
  await fs.writeFile(reqPath, JSON.stringify(input), 'utf8');
  const pythonBin = path.join(repoRoot, '.venv', 'bin', 'python');
  const script = `
import json, pathlib, sys
from vision_worker.contracts import JobInputManifestItem
from vision_worker.processors import dispatch_task_pack
req = json.loads(pathlib.Path(sys.argv[1]).read_text('utf-8'))
raw = pathlib.Path(req['imagePath']).read_bytes()
item = JobInputManifestItem(
    asset_id=req['assetId'],
    sha256=req['sha256'],
    mime_type=req['mimeType'],
    byte_size=req['byteSize'],
)
env = dispatch_task_pack(
    'particle-inspection',
    '0.1.0',
    [(item, raw)],
    req['parameters'],
    max_pixels=25_000_000,
    worker_id='p39-e2e-py-worker',
)
sys.stdout.write(json.dumps({
    'status': env.status,
    'payload': env.payload,
    'quality': env.quality,
    'limitations': env.limitations,
    'execution': env.execution,
}))
`;
  try {
    const { stdout } = await execFileAsync(pythonBin, ['-c', script, reqPath], {
      cwd: repoRoot,
      env: { ...process.env, PYTHONPATH: path.join(repoRoot, 'services') }
    });
    return JSON.parse(stdout) as {
      status: string;
      payload: Record<string, unknown>;
      quality: Record<string, unknown>;
      limitations: string[];
      execution: Record<string, unknown>;
    };
  } finally {
    await fs.rm(reqPath, { force: true });
  }
}

async function runPythonOnBuffer(input: {
  raw: Buffer;
  assetId: string;
  sha256: string;
  mimeType: string;
  parameters: Record<string, unknown>;
}) {
  const tmpFile = path.join(tempVarRoot, `tmp-${crypto.randomUUID()}.png`);
  await fs.writeFile(tmpFile, input.raw);
  try {
    return await executePythonParticleWorker({
      imagePath: tmpFile,
      assetId: input.assetId,
      sha256: input.sha256,
      mimeType: input.mimeType,
      byteSize: input.raw.length,
      parameters: input.parameters
    });
  } finally {
    await fs.rm(tmpFile, { force: true });
  }
}

beforeAll(async () => {
  repoRoot = findRepoRoot();
  dbContext = createDb(TEST_DB_URL);
  await runMigrations(dbContext.pool, path.join(repoRoot, 'database', 'migrations'));

  tempVarRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'camera-intel-p39-'));
  mediaStorage = new LocalFilesystemMediaStorage(tempVarRoot);
  await mediaStorage.ensureLayout();

  app = await buildApp({
    config: makeTestConfig(tempVarRoot),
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
    'UPDATE runtime_resource_slots SET owner_job_id = NULL, owner_job_kind = NULL, worker_id = NULL, lease_token = NULL, acquired_at = NULL, heartbeat_at = NULL, lease_expires_at = NULL'
  );
  await new TaskPackService(dbContext.db).syncBuiltInPacks();
  await fs.rm(path.join(tempVarRoot, 'data'), { recursive: true, force: true });
  await mediaStorage.ensureLayout();
});

afterAll(async () => {
  await app.close();
  await dbContext.pool.end();
  if (tempVarRoot) {
    await fs.rm(tempVarRoot, { recursive: true, force: true });
  }
});

describe('P39 Flagship Particle Inspection Product Workflow (§6.9.1 - §6.9.4)', () => {
  it('completes all 11 operator workflow steps from material/batch ID to reproducible multi-format report and enforces blur abstention', async () => {
    await seedUser('p39-operator@local.dev', 'Password12345!', 'P39 Operator');
    const authRes = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/session',
      payload: { email: 'p39-operator@local.dev', password: 'Password12345!' }
    });
    expect(authRes.statusCode).toBe(200);
    const auth = {
      cookie: extractCookieValue(authRes.headers['set-cookie']),
      csrfToken: authRes.json<{ csrf_token: string }>().csrf_token
    };

    // Step 1: Create workspace & inspection project
    const wsId = await app
      .inject({
        method: 'POST',
        url: '/api/v1/workspaces',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Granular QC Facility' }
      })
      .then((r) => r.json<{ id: string }>().id);

    const projectId = await app
      .inject({
        method: 'POST',
        url: `/api/v1/workspaces/${wsId}/projects`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { name: 'Quartz-Silica Sieve Intake' }
      })
      .then((r) => r.json<{ id: string }>().id);

    // Step 2: Confirm particle-inspection Task Pack is available
    const packsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/task-packs',
      headers: { cookie: auth.cookie }
    });
    expect(
      packsRes.json<{ task_packs: Array<{ id: string }> }>().task_packs.map((p) => p.id)
    ).toContain('particle-inspection');

    // Step 4: Capture/import sample via upload session
    const samplePng = await generateSyntheticParticlePng('clean_separated', 808);
    const initUp = await app
      .inject({
        method: 'POST',
        url: `/api/v1/projects/${projectId}/uploads`,
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: {
          original_filename: 'silica-tray-808.png',
          mime_type: 'image/png',
          expected_size: samplePng.length,
          chunk_size: samplePng.length
        }
      })
      .then((r) => r.json<{ id: string }>());
    await app.inject({
      method: 'PUT',
      url: `/api/v1/uploads/${initUp.id}/chunks/0`,
      headers: {
        cookie: auth.cookie,
        'x-csrf-token': auth.csrfToken,
        'content-type': 'application/octet-stream'
      },
      payload: samplePng
    });
    const finRes = await app.inject({
      method: 'POST',
      url: `/api/v1/uploads/${initUp.id}/finalize`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {}
    });
    expect(finRes.statusCode).toBe(201);
    const asset = finRes.json<{ asset: { id: string; sha256: string } }>().asset;

    // Step 3: Identify physical material & batch on asset metadata
    const pilotRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/assets/${asset.id}/pilot-metadata`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        specimen_id: 'SPEC-SILICA-808',
        batch_id: 'BATCH-2026-P39-A',
        material_name: 'Washed Silica Grain 0.5-1.0mm',
        data_source: 'local_file_import',
        is_synthetic_debug: true
      }
    });
    expect(pilotRes.statusCode).toBe(200);
    expect(pilotRes.json<{ material_name: string; batch_id: string }>().material_name).toBe(
      'Washed Silica Grain 0.5-1.0mm'
    );

    // Step 5: Verify image quality
    const qProfiles = await app
      .inject({
        method: 'GET',
        url: `/api/v1/quality-profiles?workspace_id=${wsId}`,
        headers: { cookie: auth.cookie }
      })
      .then((r) => r.json<{ profiles: Array<{ id: string }> }>().profiles);
    expect(qProfiles.length).toBeGreaterThan(0);

    const qaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/assets/${asset.id}/quality-assessments`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: { quality_profile_id: qProfiles[0]!.id }
    });
    expect(qaRes.statusCode).toBe(201);
    const qaId =
      qaRes.json<{ assessment?: { id: string }; id?: string }>().assessment?.id ??
      qaRes.json<{ id: string }>().id;

    // Step 6: Create & associate planar calibration profile (reference_scale)
    const calRes = await app.inject({
      method: 'POST',
      url: `/api/v1/workspaces/${wsId}/calibration-profiles`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        name: 'Macro Tray Rig v1',
        method: 'reference_scale',
        camera_mode: 'desktop-macro',
        parameters: { reference_px: 500, reference_mm: 50 },
        reference_target: { description: '50mm calibration ruler' }
      }
    });
    expect(calRes.statusCode).toBe(201);
    const calId = calRes.json<{ id: string }>().id;

    // Step 7: Submit & execute particle-inspection job with sample_metadata + calibration
    const jobRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/analysis-jobs`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        task_pack_id: 'particle-inspection',
        task_pack_version: '0.1.0',
        input_asset_ids: [asset.id],
        quality_assessment_id: qaId,
        calibration_profile_id: calId,
        sample_metadata: {
          sample_id: 'SPEC-SILICA-808',
          batch_id: 'BATCH-2026-P39-A',
          material_name: 'Washed Silica Grain 0.5-1.0mm'
        },
        parameters: { min_particle_area_px: 25 }
      }
    });
    expect(jobRes.statusCode).toBe(201);
    const createdJob = jobRes.json<{ id: string; parameters: Record<string, unknown> }>();
    const jobId = createdJob.id;

    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/v1/worker/jobs/claim',
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: { worker_id: 'p39-e2e-py-worker', lease_seconds: 60 }
    });
    expect(claimRes.statusCode).toBe(200);
    const claimed = claimRes.json<{
      claim: { lease_token: string; job?: { parameters: Record<string, unknown> } };
    }>().claim;

    const pyResult = await runPythonOnBuffer({
      raw: samplePng,
      assetId: asset.id,
      sha256: asset.sha256,
      mimeType: 'image/png',
      parameters: claimed.job?.parameters ?? createdJob.parameters ?? {}
    });

    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/worker/jobs/${jobId}/complete`,
      headers: { 'x-worker-token': WORKER_HEADER_VALUE },
      payload: {
        worker_id: 'p39-e2e-py-worker',
        lease_token: claimed.lease_token,
        result: pyResult
      }
    });
    expect(completeRes.statusCode).toBe(200);
    const resultId = completeRes.json<{
      result: { id: string; payload: Record<string, unknown> };
    }>().result.id;

    // Step 8 & 9: Record geometric calibrated measurement, inspect detections, & submit correction + annotation
    const measRes = await app.inject({
      method: 'POST',
      url: `/api/v1/projects/${projectId}/measurements`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        result_id: resultId,
        calibration_profile_id: calId,
        measurement_kind: 'distance',
        points_px: [
          { x: 100, y: 100 },
          { x: 200, y: 100 }
        ],
        label: 'Verified calibration span'
      }
    });
    expect(measRes.statusCode).toBe(201);

    const annRes = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${resultId}/annotations`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        kind: 'finding_note',
        body: 'Confirmed foreign dark fragment in upper quadrant',
        media_asset_id: asset.id
      }
    });
    expect(annRes.statusCode).toBe(201);

    const corrRes = await app.inject({
      method: 'POST',
      url: `/api/v1/analysis-results/${resultId}/corrections`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        correction_type: 'add_particle',
        count_delta: 1,
        foreign_count_delta: 0,
        rationale: 'Manually split partially touching silica grain'
      }
    });
    expect(corrRes.statusCode).toBe(201);

    // Step 10: Official operator review sign-off
    const revRes = await app.inject({
      method: 'POST',
      url: `/api/v1/results/${resultId}/reviews`,
      headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
      payload: {
        decision: 'approved',
        rationale: 'Calibrated count and shape statistics verified by operator'
      }
    });
    expect(revRes.statusCode).toBe(201);

    // Step 11: Export reproducible JSON, HTML, CSV, and PDF reports (§6.9.3)
    const exportsByFmt: Record<string, string> = {};
    for (const format of ['json', 'html', 'csv', 'pdf'] as const) {
      const expRes = await app.inject({
        method: 'POST',
        url: '/api/v1/exports',
        headers: { cookie: auth.cookie, 'x-csrf-token': auth.csrfToken },
        payload: { result_id: resultId, format, redact_sensitive_metadata: true }
      });
      expect(expRes.statusCode).toBe(201);
      const dlPath = expRes.json<{ download_path: string }>().download_path;
      const dl = await app.inject({
        method: 'GET',
        url: dlPath,
        headers: { cookie: auth.cookie }
      });
      expect(dl.statusCode).toBe(200);
      exportsByFmt[format] = format === 'pdf' ? dl.rawPayload.toString('latin1') : dl.body;
    }

    const reportJson = JSON.parse(exportsByFmt.json!) as {
      reproducible_report: {
        report_schema: string;
        sample_identification: { batch_id: string; material_name: string };
        capture_devices: Array<{ recorded_sha256: string }>;
        calibration_profiles: Array<{ id: string }>;
        reviewer_decision: { decision: string };
        licence_and_provenance: {
          task_pack_licence: Record<string, unknown>;
          provenance_sha256: string;
        };
      };
      original_ai_result: {
        payload: {
          shape_statistics: { count: number };
          detections: unknown[];
          instance_masks: unknown[];
          evidence_taxonomy: { calibrated_physical: { is_calibrated_physical: boolean } };
        };
      };
    };
    expect(reportJson.reproducible_report.report_schema).toBe(
      'p39.reproducible_inspection_report.v1'
    );
    expect(reportJson.reproducible_report.sample_identification.batch_id).toBe('BATCH-2026-P39-A');
    expect(reportJson.reproducible_report.sample_identification.material_name).toBe(
      'Washed Silica Grain 0.5-1.0mm'
    );
    expect(reportJson.reproducible_report.capture_devices[0]?.recorded_sha256).toBe(asset.sha256);
    expect(reportJson.reproducible_report.calibration_profiles[0]?.id).toBe(calId);
    expect(reportJson.reproducible_report.reviewer_decision.decision).toBe('approved');
    expect(reportJson.reproducible_report.licence_and_provenance.provenance_sha256).toHaveLength(
      64
    );
    expect(reportJson.original_ai_result.payload.shape_statistics.count).toBeGreaterThanOrEqual(10);
    expect(reportJson.original_ai_result.payload.detections.length).toBeGreaterThanOrEqual(10);
    expect(reportJson.original_ai_result.payload.instance_masks.length).toBeGreaterThanOrEqual(10);
    expect(
      reportJson.original_ai_result.payload.evidence_taxonomy.calibrated_physical
        .is_calibrated_physical
    ).toBe(true);

    // HTML, CSV, and PDF all carry batch, material, full SHA-256, and decision
    expect(exportsByFmt.html).toContain('BATCH-2026-P39-A');
    expect(exportsByFmt.html).toContain('Washed Silica Grain 0.5-1.0mm');
    expect(exportsByFmt.html).toContain(asset.sha256);
    expect(exportsByFmt.html).toContain('Macro Tray Rig v1');
    expect(exportsByFmt.csv).toContain('sample_identification');
    expect(exportsByFmt.csv).toContain('BATCH-2026-P39-A');
    expect(exportsByFmt.pdf!.startsWith('%PDF-1.4')).toBe(true);
    expect(exportsByFmt.pdf).toContain('BATCH-2026-P39-A');
    expect(exportsByFmt.pdf).toContain(asset.sha256);

    // Blur abstention verification on failed capture
    const blurPng = await generateSyntheticParticlePng('blur_out_of_scope', 909);
    const blurSha = crypto.createHash('sha256').update(blurPng).digest('hex');
    const blurPy = await runPythonOnBuffer({
      raw: blurPng,
      assetId: 'ast_blur_local',
      sha256: blurSha,
      mimeType: 'image/png',
      parameters: {}
    });
    expect(blurPy.status).toBe('insufficient_evidence');
    expect(blurPy.payload.abstained).toBe(true);
    expect((blurPy.payload.abstention_reasons as unknown[]).length).toBeGreaterThanOrEqual(1);
  }, 30000);
});
