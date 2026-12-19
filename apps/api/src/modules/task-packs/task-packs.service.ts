import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ModelArtifact,
  ModelArtifactStatus,
  RegisterModelArtifactRequest,
  TaskPackManifest,
  TaskPackPipelineStage,
  TaskPackStatus,
  TaskPackSummary,
  TaskPackVersion,
  WorkerTaskPackExecutionSpec,
  WorkerTaskPackModelArtifactRef
} from '@camera-intel/api-contracts';
import { and, desc, eq } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import { findRepoRoot } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, modelArtifacts, taskPackVersions, taskPacks } from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import {
  TaskPackValidationError,
  assertPermissiveLicence,
  compareSemver,
  computeManifestSha256,
  validateAgainstJsonSchema,
  validateTaskPackManifest
} from './task-packs.validator.js';

function serializeVersion(row: typeof taskPackVersions.$inferSelect): TaskPackVersion {
  return {
    id: row.id,
    task_pack_id: row.taskPackId,
    version: row.version,
    manifest_version: row.manifestVersion,
    manifest_sha256: row.manifestSha256,
    manifest: row.manifestJson,
    parameters_schema: row.parametersSchemaJson,
    result_schema: row.resultSchemaJson,
    compatibility: row.compatibilityJson,
    licence: row.licenceJson,
    status: row.status as TaskPackStatus,
    published_by: row.publishedBy,
    published_at: row.publishedAt.toISOString()
  };
}

function serializeModelArtifact(row: typeof modelArtifacts.$inferSelect): ModelArtifact {
  return {
    id: row.id,
    name: row.name,
    version: row.version,
    framework: row.framework,
    storage_key: row.storageKey,
    sha256: row.sha256,
    licence: row.licenceJson,
    provenance: row.provenanceJson,
    runtime_requirements: row.runtimeRequirementsJson,
    status: row.status as ModelArtifactStatus,
    created_at: row.createdAt.toISOString()
  };
}

const BUILTIN_MODEL_SPECS: Array<{
  name: string;
  version: string;
  framework: string;
  licence: Record<string, unknown>;
  provenance: Record<string, unknown>;
}> = [
  {
    name: 'opencv-baseline-algorithm',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/processors.py' }
  },
  {
    name: 'opencv-calibration-solver',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/calibration.py' }
  },
  {
    name: 'sample-color-histogram-adapter',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/adapters.py' }
  },
  {
    name: 'opencv-particle-watershed-baseline',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/particle_inspection.py' }
  },
  {
    name: 'opencv-surface-anomaly-baseline',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/manufacturing_inspection.py' }
  },
  {
    name: 'opencv-surface-coreset-v2',
    version: '0.2.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0' },
    provenance: { source: 'built-in:services/vision_worker/manufacturing_inspection_v2.py' }
  },
  {
    name: 'opencv-microscopy-morphology-baseline',
    version: '0.1.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0; SciPy BSD-3-Clause' },
    provenance: { source: 'built-in:services/vision_worker/microscopy_morphology.py' }
  },
  {
    name: 'opencv-microscopy-morphology-v2',
    version: '0.2.0',
    framework: 'opencv-cpu',
    licence: { spdx: 'MIT', third_party: 'OpenCV Apache-2.0; SciPy BSD-3-Clause' },
    provenance: { source: 'built-in:services/vision_worker/microscopy_morphology_v2.py' }
  }
];

export interface ResolvedTaskPackForJob {
  taskPackVersionId: string;
  manifestSha256: string;
  effectiveTimeoutSeconds: number;
  maxMemoryMb: number;
  adapter: string;
}

export class TaskPackService {
  private readonly defaultTaskPacksDir: string;

  constructor(
    private readonly db: AppDb,
    taskPacksDir?: string,
    private readonly mediaStorage?: MediaStorageAdapter
  ) {
    this.defaultTaskPacksDir = taskPacksDir ?? path.join(findRepoRoot(), 'task-packs');
  }

  async syncBuiltInPacks(taskPacksDir = this.defaultTaskPacksDir): Promise<void> {
    for (const model of BUILTIN_MODEL_SPECS) {
      const sha256 = crypto
        .createHash('sha256')
        .update(`${model.name}@${model.version}:${model.framework}`)
        .digest('hex');
      await this.db
        .insert(modelArtifacts)
        .values({
          id: `mdl_${model.name}_${model.version}`,
          name: model.name,
          version: model.version,
          framework: model.framework,
          storageKey: null,
          sha256,
          licenceJson: model.licence,
          provenanceJson: model.provenance,
          runtimeRequirementsJson: { network: false, cpu_fallback: true },
          status: 'active'
        })
        .onConflictDoNothing();
    }

    let entries: import('node:fs').Dirent[];
    try {
      entries = await fs.readdir(taskPacksDir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifestPaths = [path.join(taskPacksDir, entry.name, 'pack.json')];
      const versionsDir = path.join(taskPacksDir, entry.name, 'versions');
      try {
        const verEntries = await fs.readdir(versionsDir, { withFileTypes: true });
        for (const vEntry of verEntries) {
          if (vEntry.isDirectory()) {
            manifestPaths.push(path.join(versionsDir, vEntry.name, 'pack.json'));
          }
        }
      } catch {
        // Versions subdirectory is optional; ignore when absent
      }

      for (const manifestPath of manifestPaths) {
        let rawText: string;
        try {
          rawText = await fs.readFile(manifestPath, 'utf8');
        } catch {
          continue;
        }
        const parsed = JSON.parse(rawText) as Record<string, unknown>;
        const manifest = validateTaskPackManifest(parsed);
        const manifestSha = computeManifestSha256(manifest as unknown as Record<string, unknown>);
        const versionId = `tpv_${manifest.id}_${manifest.version}`;

        await this.db
          .insert(taskPacks)
          .values({
            id: manifest.id,
            displayName: manifest.display_name,
            description: manifest.description ?? '',
            domain: manifest.domain,
            publisher: manifest.publisher ?? 'local-platform',
            currentStatus: 'enabled',
            createdBy: null
          })
          .onConflictDoNothing();

        await this.db
          .insert(taskPackVersions)
          .values({
            id: versionId,
            taskPackId: manifest.id,
            version: manifest.version,
            manifestVersion: manifest.manifest_version,
            manifestJson: manifest as unknown as Record<string, unknown>,
            manifestSha256: manifestSha,
            parametersSchemaJson: manifest.parameters_schema,
            resultSchemaJson: manifest.result_schema,
            compatibilityJson: manifest.requirements as unknown as Record<string, unknown>,
            licenceJson: manifest.licence as unknown as Record<string, unknown>,
            status: 'enabled',
            publishedBy: null
          })
          .onConflictDoNothing();
      }
    }
  }

  async listTaskPacks(): Promise<TaskPackSummary[]> {
    let packs = await this.db.select().from(taskPacks).orderBy(taskPacks.id);
    if (packs.length === 0) {
      await this.syncBuiltInPacks();
      packs = await this.db.select().from(taskPacks).orderBy(taskPacks.id);
    }
    const versions = await this.db
      .select()
      .from(taskPackVersions)
      .orderBy(desc(taskPackVersions.publishedAt));

    const versionsByPack = new Map<string, Array<typeof taskPackVersions.$inferSelect>>();
    for (const v of versions) {
      const list = versionsByPack.get(v.taskPackId) ?? [];
      list.push(v);
      versionsByPack.set(v.taskPackId, list);
    }

    return packs.map((pack) => {
      const packVersions = [...(versionsByPack.get(pack.id) ?? [])].sort((a, b) =>
        compareSemver(b.version, a.version)
      );
      const latest = packVersions[0] ?? null;
      return {
        id: pack.id,
        display_name: pack.displayName,
        description: pack.description,
        domain: pack.domain,
        publisher: pack.publisher,
        current_status: pack.currentStatus as TaskPackStatus,
        latest_version: latest ? serializeVersion(latest) : null,
        created_at: pack.createdAt.toISOString(),
        updated_at: pack.updatedAt.toISOString()
      };
    });
  }

  async listTaskPackVersions(taskPackId: string): Promise<TaskPackVersion[]> {
    let packRows = await this.db
      .select({ id: taskPacks.id })
      .from(taskPacks)
      .where(eq(taskPacks.id, taskPackId))
      .limit(1);
    if (!packRows[0]) {
      await this.syncBuiltInPacks();
      packRows = await this.db
        .select({ id: taskPacks.id })
        .from(taskPacks)
        .where(eq(taskPacks.id, taskPackId))
        .limit(1);
    }
    if (!packRows[0]) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', `Task Pack '${taskPackId}' not found`);
    }

    const rows = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.taskPackId, taskPackId))
      .orderBy(desc(taskPackVersions.publishedAt));

    return rows.sort((a, b) => compareSemver(b.version, a.version)).map(serializeVersion);
  }

  async getTaskPackVersion(versionId: string): Promise<TaskPackVersion> {
    const rows = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, versionId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Task Pack version not found');
    }
    return serializeVersion(row);
  }

  async listModelArtifacts(): Promise<ModelArtifact[]> {
    let rows = await this.db.select().from(modelArtifacts).orderBy(modelArtifacts.name);
    if (rows.length === 0) {
      await this.syncBuiltInPacks();
      rows = await this.db.select().from(modelArtifacts).orderBy(modelArtifacts.name);
    }
    return rows.map(serializeModelArtifact);
  }

  async registerModelArtifact(input: {
    workspaceId: string;
    actorUserId: string;
    body: RegisterModelArtifactRequest;
  }): Promise<ModelArtifact> {
    try {
      assertPermissiveLicence(
        {
          licence: input.body.licence,
          framework: input.body.framework,
          provenance: input.body.provenance
        },
        'model_artifact'
      );
    } catch (err) {
      if (err instanceof TaskPackValidationError) {
        throw new AppError(422, err.code, err.message);
      }
      throw err;
    }

    const normalizedSha = input.body.sha256.trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(normalizedSha)) {
      throw new AppError(
        422,
        'INVALID_MODEL_ARTIFACT',
        'sha256 must be a valid 64-char hex digest'
      );
    }

    const existing = await this.db
      .select({ id: modelArtifacts.id })
      .from(modelArtifacts)
      .where(
        and(
          eq(modelArtifacts.name, input.body.name.trim()),
          eq(modelArtifacts.version, input.body.version.trim())
        )
      )
      .limit(1);
    if (existing[0]) {
      throw new AppError(
        409,
        'MODEL_VERSION_EXISTS',
        `Model '${input.body.name}@${input.body.version}' is already registered`
      );
    }

    const id = `mdl_${crypto.randomUUID()}`;
    let resolvedStorageKey = input.body.storage_key ?? null;

    if (input.body.onnx_base64) {
      if (!this.mediaStorage) {
        throw new AppError(
          500,
          'STORAGE_UNAVAILABLE',
          'Media storage adapter is required to persist ONNX model weights'
        );
      }
      const rawBuf = Buffer.from(input.body.onnx_base64, 'base64');
      if (rawBuf.byteLength < 16) {
        throw new AppError(
          422,
          'INVALID_MODEL_ARTIFACT',
          'Decoded onnx_base64 payload is too small to be a valid ONNX protobuf model'
        );
      }
      const actualSha = crypto.createHash('sha256').update(rawBuf).digest('hex').toLowerCase();
      if (actualSha !== normalizedSha) {
        throw new AppError(
          422,
          'ARTIFACT_CHECKSUM_MISMATCH',
          `Uploaded ONNX model SHA-256 (${actualSha}) does not match declared sha256 (${normalizedSha})`
        );
      }
      const targetKey = this.mediaStorage.buildModelWeightKey(id, 'onnx');
      await this.mediaStorage.writeModelWeightAtomic(targetKey, rawBuf);
      resolvedStorageKey = targetKey;
    }

    const [inserted] = await this.db
      .transaction(async (tx) => {
        const res = await tx
          .insert(modelArtifacts)
          .values({
            id,
            name: input.body.name.trim(),
            version: input.body.version.trim(),
            framework: input.body.framework.trim(),
            storageKey: resolvedStorageKey,
            sha256: normalizedSha,
            licenceJson: input.body.licence,
            provenanceJson: input.body.provenance,
            runtimeRequirementsJson: input.body.runtime_requirements ?? {},
            status: 'active'
          })
          .returning();

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: input.workspaceId,
          actorUserId: input.actorUserId,
          action: 'model_artifact.registered',
          resourceType: 'model_artifact',
          resourceId: id,
          detailsJson: {
            name: input.body.name.trim(),
            version: input.body.version.trim(),
            sha256: normalizedSha,
            storage_key: resolvedStorageKey
          }
        });

        return res;
      })
      .catch(async (err) => {
        if (resolvedStorageKey && input.body.onnx_base64 && this.mediaStorage) {
          await this.mediaStorage.unlinkIfExists(resolvedStorageKey).catch(() => undefined);
        }
        throw err;
      });

    return serializeModelArtifact(inserted!);
  }

  async registerTaskPack(input: {
    workspaceId: string;
    actorUserId: string;
    rawManifest: Record<string, unknown>;
  }): Promise<TaskPackVersion> {
    let manifest: TaskPackManifest;
    try {
      manifest = validateTaskPackManifest(input.rawManifest);
    } catch (err) {
      if (err instanceof TaskPackValidationError) {
        throw new AppError(422, err.code, err.message);
      }
      throw err;
    }

    const refMap = new Map<string, { name: string; version: string }>();
    for (const ref of manifest.model_references ?? []) {
      refMap.set(`${ref.name}@${ref.version}`, ref);
    }
    for (const stage of manifest.execution_pipeline ?? []) {
      if (stage.model_ref) {
        refMap.set(`${stage.model_ref.name}@${stage.model_ref.version}`, stage.model_ref);
      }
    }

    for (const ref of refMap.values()) {
      const refRows = await this.db
        .select()
        .from(modelArtifacts)
        .where(and(eq(modelArtifacts.name, ref.name), eq(modelArtifacts.version, ref.version)))
        .limit(1);
      const found = refRows[0];
      if (!found || found.status !== 'active') {
        throw new AppError(
          422,
          'MODEL_ARTIFACT_UNAVAILABLE',
          `Referenced model artifact '${ref.name}@${ref.version}' is missing or inactive`
        );
      }
      try {
        assertPermissiveLicence(found.licenceJson, `model_artifact(${ref.name}@${ref.version})`);
      } catch (err) {
        if (err instanceof TaskPackValidationError) {
          throw new AppError(422, err.code, err.message);
        }
        throw err;
      }
    }

    const dupRows = await this.db
      .select({ id: taskPackVersions.id })
      .from(taskPackVersions)
      .where(
        and(
          eq(taskPackVersions.taskPackId, manifest.id),
          eq(taskPackVersions.version, manifest.version)
        )
      )
      .limit(1);
    if (dupRows[0]) {
      throw new AppError(
        409,
        'TASK_PACK_VERSION_EXISTS',
        `Task Pack '${manifest.id}@${manifest.version}' already exists and published versions are immutable`
      );
    }

    const manifestSha = computeManifestSha256(manifest as unknown as Record<string, unknown>);
    const versionId = `tpv_${crypto.randomUUID()}`;
    const now = new Date();

    const created = await this.db.transaction(async (tx) => {
      const existingPack = await tx
        .select()
        .from(taskPacks)
        .where(eq(taskPacks.id, manifest.id))
        .limit(1);

      if (!existingPack[0]) {
        await tx.insert(taskPacks).values({
          id: manifest.id,
          displayName: manifest.display_name,
          description: manifest.description ?? '',
          domain: manifest.domain,
          publisher: manifest.publisher ?? 'local-operator',
          currentStatus: 'enabled',
          createdBy: input.actorUserId,
          createdAt: now,
          updatedAt: now
        });
      } else {
        if (existingPack[0].currentStatus === 'retired') {
          throw new AppError(
            409,
            'TASK_PACK_RETIRED',
            `Task Pack '${manifest.id}' is retired and cannot accept new versions`
          );
        }
        await tx
          .update(taskPacks)
          .set({
            displayName: manifest.display_name,
            description: manifest.description ?? existingPack[0].description,
            updatedAt: now
          })
          .where(eq(taskPacks.id, manifest.id));
      }

      const [insertedVersion] = await tx
        .insert(taskPackVersions)
        .values({
          id: versionId,
          taskPackId: manifest.id,
          version: manifest.version,
          manifestVersion: manifest.manifest_version,
          manifestJson: manifest as unknown as Record<string, unknown>,
          manifestSha256: manifestSha,
          parametersSchemaJson: manifest.parameters_schema,
          resultSchemaJson: manifest.result_schema,
          compatibilityJson: manifest.requirements as unknown as Record<string, unknown>,
          licenceJson: manifest.licence as unknown as Record<string, unknown>,
          status: 'enabled',
          publishedBy: input.actorUserId,
          publishedAt: now
        })
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: 'task_pack.version.registered',
        resourceType: 'task_pack_version',
        resourceId: versionId,
        detailsJson: {
          task_pack_id: manifest.id,
          version: manifest.version,
          manifest_sha256: manifestSha
        }
      });

      return insertedVersion!;
    });

    return serializeVersion(created);
  }

  async updatePackStatus(input: {
    workspaceId: string;
    actorUserId: string;
    taskPackId: string;
    status: TaskPackStatus;
  }): Promise<TaskPackSummary> {
    const existing = await this.db
      .select()
      .from(taskPacks)
      .where(eq(taskPacks.id, input.taskPackId))
      .limit(1);
    const pack = existing[0];
    if (!pack) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Task Pack not found');
    }
    if (pack.currentStatus === 'retired' && input.status !== 'retired') {
      throw new AppError(
        409,
        'TASK_PACK_RETIRED',
        'Retired Task Packs remain permanently non-runnable'
      );
    }

    await this.db.transaction(async (tx) => {
      await tx
        .update(taskPacks)
        .set({ currentStatus: input.status, updatedAt: new Date() })
        .where(eq(taskPacks.id, pack.id));

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: 'task_pack.status.updated',
        resourceType: 'task_pack',
        resourceId: pack.id,
        detailsJson: { previous_status: pack.currentStatus, new_status: input.status }
      });
    });

    const all = await this.listTaskPacks();
    return all.find((p) => p.id === pack.id)!;
  }

  async updateVersionStatus(input: {
    workspaceId: string;
    actorUserId: string;
    versionId: string;
    status: TaskPackStatus;
  }): Promise<TaskPackVersion> {
    const existing = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, input.versionId))
      .limit(1);
    const row = existing[0];
    if (!row) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Task Pack version not found');
    }
    if (row.status === 'retired' && input.status !== 'retired') {
      throw new AppError(
        409,
        'TASK_PACK_RETIRED',
        'Retired Task Pack versions cannot be re-enabled'
      );
    }

    const [updated] = await this.db.transaction(async (tx) => {
      const res = await tx
        .update(taskPackVersions)
        .set({ status: input.status })
        .where(eq(taskPackVersions.id, row.id))
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: input.workspaceId,
        actorUserId: input.actorUserId,
        action: 'task_pack_version.status.updated',
        resourceType: 'task_pack_version',
        resourceId: row.id,
        detailsJson: { previous_status: row.status, new_status: input.status }
      });

      return res;
    });

    return serializeVersion(updated!);
  }

  async resolveForJobSubmission(input: {
    taskPackId: string;
    taskPackVersion: string;
    inputMimeTypes: string[];
    parameters: Record<string, unknown>;
    requestedTimeoutSeconds: number;
  }): Promise<ResolvedTaskPackForJob> {
    const lookup = async () =>
      this.db
        .select({
          pack: taskPacks,
          ver: taskPackVersions
        })
        .from(taskPackVersions)
        .innerJoin(taskPacks, eq(taskPacks.id, taskPackVersions.taskPackId))
        .where(
          and(
            eq(taskPackVersions.taskPackId, input.taskPackId),
            eq(taskPackVersions.version, input.taskPackVersion)
          )
        )
        .limit(1);

    let rows = await lookup();
    if (!rows[0]) {
      const countRows = await this.db
        .select({ id: taskPackVersions.id })
        .from(taskPackVersions)
        .limit(1);
      if (!countRows[0]) {
        await this.syncBuiltInPacks();
        rows = await lookup();
      }
    }

    const row = rows[0];
    if (!row) {
      throw new AppError(
        404,
        'TASK_PACK_NOT_FOUND',
        `Task Pack '${input.taskPackId}@${input.taskPackVersion}' is not registered`
      );
    }

    if (row.pack.currentStatus !== 'enabled' || row.ver.status !== 'enabled') {
      throw new AppError(
        409,
        'TASK_PACK_DISABLED',
        `Task Pack '${input.taskPackId}@${input.taskPackVersion}' is ${
          row.pack.currentStatus !== 'enabled' ? row.pack.currentStatus : row.ver.status
        }`
      );
    }

    const manifest = row.ver.manifestJson as unknown as TaskPackManifest;
    const count = input.inputMimeTypes.length;
    if (count < manifest.inputs.min_images || count > manifest.inputs.max_images) {
      throw new AppError(
        422,
        'TASK_PACK_INPUT_INVALID',
        `Task Pack '${manifest.id}' requires ${manifest.inputs.min_images}..${manifest.inputs.max_images} input images (received ${count})`
      );
    }

    const allowedMime = new Set(manifest.inputs.media);
    for (const mime of input.inputMimeTypes) {
      if (!allowedMime.has(mime)) {
        throw new AppError(
          422,
          'TASK_PACK_INPUT_INVALID',
          `Input MIME type '${mime}' is not permitted by Task Pack '${manifest.id}@${manifest.version}'`
        );
      }
    }

    try {
      validateAgainstJsonSchema(row.ver.parametersSchemaJson, input.parameters, 'parameters');
    } catch (err) {
      if (err instanceof TaskPackValidationError) {
        throw new AppError(422, 'TASK_PACK_PARAMETERS_INVALID', err.message);
      }
      throw err;
    }

    return {
      taskPackVersionId: row.ver.id,
      manifestSha256: row.ver.manifestSha256,
      effectiveTimeoutSeconds: Math.min(
        input.requestedTimeoutSeconds,
        manifest.execution.max_runtime_seconds
      ),
      maxMemoryMb: manifest.execution.max_memory_mb,
      adapter: manifest.execution.adapter
    };
  }

  async validateWorkerResultPayload(
    taskPackVersionId: string | null,
    payload: Record<string, unknown>
  ): Promise<void> {
    if (!taskPackVersionId) {
      return;
    }
    const rows = await this.db
      .select({ resultSchema: taskPackVersions.resultSchemaJson })
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, taskPackVersionId))
      .limit(1);

    const row = rows[0];
    if (!row) {
      return;
    }

    try {
      validateAgainstJsonSchema(row.resultSchema, payload, 'result.payload');
    } catch (err) {
      if (err instanceof TaskPackValidationError) {
        throw new AppError(422, 'TASK_PACK_RESULT_INVALID', err.message);
      }
      throw err;
    }
  }

  private collectManifestModelRefs(
    manifest: TaskPackManifest
  ): Array<{ name: string; version: string }> {
    const refs = new Map<string, { name: string; version: string }>();
    for (const ref of manifest.model_references ?? []) {
      refs.set(`${ref.name}@${ref.version}`, ref);
    }
    for (const stage of manifest.execution_pipeline ?? []) {
      if (stage.model_ref) {
        refs.set(`${stage.model_ref.name}@${stage.model_ref.version}`, stage.model_ref);
      }
    }
    return [...refs.values()];
  }

  async resolveWorkerExecutionSpec(
    taskPackVersionId: string | null
  ): Promise<WorkerTaskPackExecutionSpec | null> {
    if (!taskPackVersionId) {
      return null;
    }
    const verRows = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, taskPackVersionId))
      .limit(1);
    const ver = verRows[0];
    if (!ver) {
      return null;
    }

    const manifest = ver.manifestJson as unknown as TaskPackManifest;
    const refs = this.collectManifestModelRefs(manifest);
    const resolvedArtifacts: WorkerTaskPackModelArtifactRef[] = [];

    for (const ref of refs) {
      const mRows = await this.db
        .select()
        .from(modelArtifacts)
        .where(and(eq(modelArtifacts.name, ref.name), eq(modelArtifacts.version, ref.version)))
        .limit(1);
      const art = mRows[0];
      if (art && art.status === 'active') {
        const preprocVer =
          typeof art.provenanceJson?.preprocessing_version === 'string'
            ? art.provenanceJson.preprocessing_version
            : typeof art.inputSpecJson?.preprocessing_version === 'string'
              ? art.inputSpecJson.preprocessing_version
              : null;
        resolvedArtifacts.push({
          model_artifact_id: art.id,
          name: art.name,
          version: art.version,
          framework: art.framework,
          architecture: art.architecture ?? null,
          preprocessing_version: preprocVer,
          sha256: art.sha256,
          has_weights: Boolean(art.storageKey),
          licence: art.licenceJson
        });
      }
    }

    return {
      task_pack_id: ver.taskPackId,
      task_pack_version: ver.version,
      manifest_sha256: ver.manifestSha256,
      adapter: manifest.execution.adapter,
      ...(manifest.execution_pipeline
        ? { execution_pipeline: manifest.execution_pipeline as TaskPackPipelineStage[] }
        : {}),
      model_artifacts: resolvedArtifacts
    };
  }

  async resolveTaskPackModelArtifactForJob(
    taskPackVersionId: string,
    modelArtifactId: string
  ): Promise<typeof modelArtifacts.$inferSelect> {
    const verRows = await this.db
      .select()
      .from(taskPackVersions)
      .where(eq(taskPackVersions.id, taskPackVersionId))
      .limit(1);
    const ver = verRows[0];
    if (!ver) {
      throw new AppError(404, 'TASK_PACK_NOT_FOUND', 'Task Pack version not found for this job');
    }

    const mRows = await this.db
      .select()
      .from(modelArtifacts)
      .where(eq(modelArtifacts.id, modelArtifactId))
      .limit(1);
    const art = mRows[0];
    if (!art || art.status !== 'active' || !art.storageKey) {
      throw new AppError(
        404,
        'MODEL_ARTIFACT_UNAVAILABLE',
        'Model artifact is missing, inactive, or has no stored weight binary'
      );
    }

    const manifest = ver.manifestJson as unknown as TaskPackManifest;
    const refs = this.collectManifestModelRefs(manifest);
    const isReferenced = refs.some((r) => r.name === art.name && r.version === art.version);
    if (!isReferenced) {
      throw new AppError(
        403,
        'MODEL_NOT_BOUND_TO_TASK_PACK',
        `Model '${art.name}@${art.version}' is not referenced by Task Pack '${ver.taskPackId}@${ver.version}'`
      );
    }
    return art;
  }
}
