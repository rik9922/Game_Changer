import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ModelArtifact,
  ModelArtifactStatus,
  RegisterModelArtifactRequest,
  TaskPackManifest,
  TaskPackStatus,
  TaskPackSummary,
  TaskPackVersion
} from '@camera-intel/api-contracts';
import { and, desc, eq } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import { findRepoRoot } from '../../config/env.js';
import type { AppDb } from '../../db/client.js';
import { auditEvents, modelArtifacts, taskPackVersions, taskPacks } from '../../db/schema.js';
import {
  TaskPackValidationError,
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
    taskPacksDir?: string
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
      const manifestPath = path.join(taskPacksDir, entry.name, 'pack.json');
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
    const packRows = await this.db
      .select({ id: taskPacks.id })
      .from(taskPacks)
      .where(eq(taskPacks.id, taskPackId))
      .limit(1);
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
    const [inserted] = await this.db.transaction(async (tx) => {
      const res = await tx
        .insert(modelArtifacts)
        .values({
          id,
          name: input.body.name.trim(),
          version: input.body.version.trim(),
          framework: input.body.framework.trim(),
          storageKey: input.body.storage_key ?? null,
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
          sha256: normalizedSha
        }
      });

      return res;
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

    if (manifest.model_references) {
      for (const ref of manifest.model_references) {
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
}
