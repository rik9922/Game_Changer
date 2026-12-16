import crypto from 'node:crypto';
import type {
  CreateLiveSessionRequest,
  CreateLiveSnapshotRequest,
  DeletionBlocker,
  LiveHeartbeatResponse,
  LiveProcessingLocation,
  LiveSession,
  LiveSessionEventListResponse,
  LiveSessionEventRecord,
  LiveSessionEventType,
  LiveSessionSnapshotResponse,
  LiveSessionStateContract,
  LiveStreamTicketResponse,
  UpdateLiveSessionConfigRequest,
  WorkspaceRole
} from '@camera-intel/api-contracts';
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import {
  auditEvents,
  calibrationProfiles,
  deviceSessions,
  devices,
  liveSessionEvents,
  liveSessionSnapshots,
  liveSessions,
  mediaAssets,
  memberships,
  modelDeployments,
  projects,
  runtimeResourceSlots,
  taskPackVersions
} from '../../db/schema.js';
import type { MediaStorageAdapter } from '../../storage/media-storage.js';
import { assessCalibrationProfileDrift } from '../calibration/calibration.math.js';
import {
  type DeletionBlockerProvider,
  type MediaLifecycleService,
  serializeMediaAsset
} from '../media/media-lifecycle.service.js';
import { getAllowedMediaSpec, validateMediaSignature } from '../media/media-validation.js';
import type { ResourceSlotsService } from '../runtime/resource-slots.service.js';
import type { TaskPackService } from '../task-packs/task-packs.service.js';
import { canCreateProject } from '../workspaces/workspaces.policy.js';
import { normalizeRole } from '../workspaces/workspaces.routes.js';
import type { LiveEventHub } from './live-event-hub.js';
import type { LiveFrameProcessor } from './live-frame-bridge.js';

export type LiveActor =
  | { kind: 'user'; userId: string }
  | { kind: 'device'; deviceId: string; workspaceId: string; userId: string };

export interface StreamTicketClaims {
  v: 1;
  sid: string;
  wid: string;
  ak: 'user' | 'device';
  uid: string;
  did: string | null;
  exp: number;
}

const TERMINAL_STATES = new Set<LiveSessionStateContract>([
  'completed',
  'failed',
  'cancelled',
  'expired'
]);

const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024;
const STREAM_TICKET_TTL_SECONDS = 60;

export function serializeLiveSession(row: typeof liveSessions.$inferSelect): LiveSession {
  return {
    id: row.id,
    workspace_id: row.workspaceId,
    project_id: row.projectId,
    device_id: row.deviceId ?? null,
    created_by_user_id: row.createdByUserId,
    task_pack_id: row.taskPackId,
    task_pack_version: row.taskPackVersion,
    task_pack_manifest_hash: row.taskPackManifestHash,
    model_deployment_id: row.modelDeploymentId ?? null,
    calibration_profile_id: row.calibrationProfileId ?? null,
    processing_location: row.processingLocation as LiveProcessingLocation,
    status: row.status as LiveSessionStateContract,
    source_label: row.sourceLabel,
    config: row.configJson ?? {},
    summary: row.summaryJson ?? {},
    last_event_seq: row.lastEventSeq,
    started_at: row.startedAt ? row.startedAt.toISOString() : null,
    ended_at: row.endedAt ? row.endedAt.toISOString() : null,
    last_heartbeat_at: row.lastHeartbeatAt ? row.lastHeartbeatAt.toISOString() : null,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString()
  };
}

export function serializeLiveSessionEvent(
  row: typeof liveSessionEvents.$inferSelect
): LiveSessionEventRecord {
  return {
    id: row.id,
    session_id: row.sessionId,
    event_seq: row.eventSeq,
    event_type: row.eventType as LiveSessionEventType,
    severity: row.severity as LiveSessionEventRecord['severity'],
    payload: row.payloadJson ?? {},
    occurred_at: row.occurredAt.toISOString()
  };
}

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'execute'>;

export interface LiveSessionsServiceOptions {
  autoVerifyOnFinalize?: boolean;
  heartbeatTimeoutSeconds?: number;
  liveFrameProcessor?: LiveFrameProcessor;
}

export class LiveSessionsService {
  readonly heartbeatTimeoutSeconds: number;
  readonly frameProcessor: LiveFrameProcessor | null;
  private readonly autoVerifyOnFinalize: boolean;
  private readonly latestStreamSummaries = new Map<string, Record<string, unknown>>();

  constructor(
    private readonly db: AppDb,
    private readonly mediaStorage: MediaStorageAdapter,
    private readonly mediaLifecycle: MediaLifecycleService,
    private readonly taskPackService: TaskPackService,
    private readonly resourceSlots: ResourceSlotsService,
    readonly liveHub: LiveEventHub,
    private readonly sessionSecret: string,
    opts?: LiveSessionsServiceOptions
  ) {
    this.heartbeatTimeoutSeconds = Math.max(5, Math.floor(opts?.heartbeatTimeoutSeconds ?? 30));
    this.frameProcessor = opts?.liveFrameProcessor ?? null;
    this.autoVerifyOnFinalize = opts?.autoVerifyOnFinalize !== false;
  }

  private async resolveProjectAccess(
    projectId: string,
    actor: LiveActor
  ): Promise<{
    project: typeof projects.$inferSelect;
    role: WorkspaceRole;
    actorUserId: string;
    deviceId: string | null;
  }> {
    const prjRows = await this.db
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);
    const project = prjRows[0];
    if (!project) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
    }

    if (actor.kind === 'device') {
      if (actor.workspaceId !== project.workspaceId) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
      }
      return {
        project,
        role: 'member',
        actorUserId: actor.userId,
        deviceId: actor.deviceId
      };
    }

    const memRows = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, project.workspaceId),
          eq(memberships.userId, actor.userId),
          eq(memberships.status, 'active')
        )
      )
      .limit(1);
    const mem = memRows[0];
    if (!mem) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Project not found');
    }
    return {
      project,
      role: normalizeRole(mem.role),
      actorUserId: actor.userId,
      deviceId: null
    };
  }

  private async resolveSessionAccess(
    sessionId: string,
    actor: LiveActor,
    requireWrite = false
  ): Promise<{
    session: typeof liveSessions.$inferSelect;
    role: WorkspaceRole;
    actorUserId: string;
    deviceId: string | null;
  }> {
    const rows = await this.db
      .select()
      .from(liveSessions)
      .where(eq(liveSessions.id, sessionId))
      .limit(1);
    const session = rows[0];
    if (!session) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Live session not found');
    }

    if (actor.kind === 'device') {
      if (actor.workspaceId !== session.workspaceId) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Live session not found');
      }
      if (session.deviceId && session.deviceId !== actor.deviceId) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'Paired device does not own this live analysis session'
        );
      }
      return {
        session,
        role: 'member',
        actorUserId: actor.userId,
        deviceId: actor.deviceId
      };
    }

    const memRows = await this.db
      .select({ role: memberships.role })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, session.workspaceId),
          eq(memberships.userId, actor.userId),
          eq(memberships.status, 'active')
        )
      )
      .limit(1);
    const mem = memRows[0];
    if (!mem) {
      throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Live session not found');
    }
    const role = normalizeRole(mem.role);
    if (requireWrite && !canCreateProject(role)) {
      throw new AppError(403, 'FORBIDDEN', 'Viewers cannot mutate live sessions');
    }
    return {
      session,
      role,
      actorUserId: actor.userId,
      deviceId: null
    };
  }

  private async appendEventTx(
    tx: DbExecutor,
    input: {
      workspaceId: string;
      sessionId: string;
      eventType: LiveSessionEventType;
      severity: 'info' | 'success' | 'warning' | 'danger';
      payload: Record<string, unknown>;
    }
  ): Promise<LiveSessionEventRecord> {
    const seqRes = await tx.execute<{ last_event_seq: number }>(sql`
      UPDATE live_sessions
      SET last_event_seq = last_event_seq + 1, updated_at = NOW()
      WHERE id = ${input.sessionId}
      RETURNING last_event_seq
    `);
    const nextSeq = seqRes.rows[0]?.last_event_seq ?? 1;
    const evtId = `levt_${crypto.randomUUID()}`;
    const inserted = await tx
      .insert(liveSessionEvents)
      .values({
        id: evtId,
        sessionId: input.sessionId,
        eventSeq: nextSeq,
        eventType: input.eventType,
        severity: input.severity,
        payloadJson: input.payload
      })
      .returning();

    return serializeLiveSessionEvent(inserted[0]!);
  }

  private async acquireLiveComputeSlotOrThrow(
    tx: DbExecutor,
    sessionId: string,
    workerId: string,
    leaseToken: string,
    leaseSeconds: number
  ): Promise<Date> {
    await this.resourceSlots.reclaimExpiredSlots(tx);
    const acquired = await this.resourceSlots.acquireSlot(tx, {
      slotClass: 'heavy_compute',
      ownerJobId: sessionId,
      ownerJobKind: 'live_session',
      workerId,
      leaseToken,
      leaseSeconds
    });

    if (acquired) {
      return acquired.leaseExpiresAt;
    }

    const holderRows = await tx
      .select({
        ownerJobKind: runtimeResourceSlots.ownerJobKind,
        ownerJobId: runtimeResourceSlots.ownerJobId
      })
      .from(runtimeResourceSlots)
      .where(eq(runtimeResourceSlots.slotClass, 'heavy_compute'))
      .limit(1);

    const holder = holderRows[0];
    if (holder?.ownerJobKind === 'analysis_job' || holder?.ownerJobKind === 'training_job') {
      throw new AppError(
        409,
        'WORKER_BUSY_WITH_BATCH_OR_TRAINING',
        'Heavy compute slot is currently held by a batch analysis or training job'
      );
    }

    throw new AppError(
      409,
      'HEAVY_COMPUTE_BUSY',
      'Heavy compute slot is currently held by another active live session'
    );
  }

  async createSession(input: {
    projectId: string;
    actor: LiveActor;
    idempotencyKey?: string;
    body: CreateLiveSessionRequest;
  }): Promise<{ session: LiveSession; replayed: boolean }> {
    const access = await this.resolveProjectAccess(input.projectId, input.actor);
    if (!canCreateProject(access.role)) {
      throw new AppError(403, 'FORBIDDEN', 'Viewers cannot create live analysis sessions');
    }

    const trimmedKey = input.idempotencyKey?.trim();
    if (trimmedKey) {
      const existing = await this.db
        .select()
        .from(liveSessions)
        .where(
          and(
            eq(liveSessions.projectId, access.project.id),
            eq(liveSessions.idempotencyKey, trimmedKey)
          )
        )
        .limit(1);
      if (existing[0]) {
        return { session: serializeLiveSession(existing[0]), replayed: true };
      }
    }

    const packs = await this.taskPackService.listTaskPacks();
    const packSummary = packs.find((p) => p.id === input.body.task_pack_id);
    if (!packSummary) {
      throw new AppError(
        404,
        'RESOURCE_NOT_FOUND',
        `Task Pack '${input.body.task_pack_id}' not found`
      );
    }

    let versionRecord = packSummary.latest_version;
    if (input.body.task_pack_version) {
      const versions = await this.taskPackService.listTaskPackVersions(packSummary.id);
      versionRecord = versions.find((v) => v.version === input.body.task_pack_version) ?? null;
      if (!versionRecord) {
        throw new AppError(
          404,
          'RESOURCE_NOT_FOUND',
          `Task Pack '${packSummary.id}@${input.body.task_pack_version}' not found`
        );
      }
    }
    if (!versionRecord) {
      throw new AppError(422, 'LIVE_PACK_UNSUPPORTED', 'Task Pack has no published version');
    }

    const liveManifest = versionRecord.manifest?.live as
      | {
          supports_live_input?: boolean;
          live_mode?: string;
          cadence?: { min_fps?: number; preferred_fps?: number; max_fps?: number };
        }
      | undefined;

    if (liveManifest?.supports_live_input !== true) {
      throw new AppError(
        422,
        'LIVE_PACK_UNSUPPORTED',
        `Task Pack '${packSummary.id}' does not support continuous live input`
      );
    }

    const requestedMaxFps = liveManifest.cadence?.max_fps ?? 30;
    const requestedMinFps = liveManifest.cadence?.min_fps ?? 0.5;
    if (
      input.body.config?.target_fps !== undefined &&
      (input.body.config.target_fps > requestedMaxFps ||
        input.body.config.target_fps < requestedMinFps)
    ) {
      throw new AppError(
        422,
        'INVALID_LIVE_CONFIG',
        `target_fps must be between ${requestedMinFps} and ${requestedMaxFps} for '${packSummary.id}'`
      );
    }

    const calId = input.body.calibration_profile_id ?? null;
    if (calId) {
      const calRows = await this.db
        .select()
        .from(calibrationProfiles)
        .where(
          and(
            eq(calibrationProfiles.id, calId),
            eq(calibrationProfiles.workspaceId, access.project.workspaceId)
          )
        )
        .limit(1);
      const calRow = calRows[0];
      if (!calRow) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Calibration profile not found in workspace');
      }
      const isExpired = calRow.validUntil !== null && calRow.validUntil.getTime() <= Date.now();
      if (calRow.status !== 'active' || isExpired) {
        throw new AppError(409, 'CALIBRATION_NOT_ACTIVE', 'Calibration profile must be active');
      }
    }

    const requestedDeviceId = access.deviceId ?? input.body.device_id ?? null;
    if (requestedDeviceId) {
      const devRows = await this.db
        .select({ id: devices.id, status: devices.status })
        .from(devices)
        .where(
          and(
            eq(devices.id, requestedDeviceId),
            eq(devices.workspaceId, access.project.workspaceId)
          )
        )
        .limit(1);
      const dev = devRows[0];
      if (!dev) {
        throw new AppError(404, 'RESOURCE_NOT_FOUND', 'Device not found in workspace');
      }
      if (dev.status !== 'active') {
        throw new AppError(409, 'DEVICE_REVOKED', 'Paired device is not active');
      }
    }

    const depRows = await this.db
      .select({ id: modelDeployments.id })
      .from(modelDeployments)
      .where(
        and(
          eq(modelDeployments.taskPackVersionId, versionRecord.id),
          eq(modelDeployments.status, 'active')
        )
      )
      .orderBy(desc(modelDeployments.deployedAt))
      .limit(1);

    const sessionId = `lsn_${crypto.randomUUID()}`;
    const configPayload: Record<string, unknown> = {
      target_fps: input.body.config?.target_fps ?? liveManifest.cadence?.preferred_fps ?? 5,
      counting_semantics:
        input.body.config?.counting_semantics ??
        (liveManifest.live_mode === 'stationary_bench' ? 'stationary_bench' : 'continuous_stream'),
      parameters: input.body.config?.parameters ?? {}
    };

    const created = await this.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(liveSessions)
        .values({
          id: sessionId,
          workspaceId: access.project.workspaceId,
          projectId: access.project.id,
          deviceId: requestedDeviceId,
          createdByUserId: access.actorUserId,
          taskPackId: packSummary.id,
          taskPackVersion: versionRecord.version,
          taskPackManifestHash: versionRecord.manifest_sha256,
          modelDeploymentId: depRows[0]?.id ?? null,
          calibrationProfileId: calId,
          processingLocation: input.body.processing_location ?? 'local_worker_python',
          status: 'ready',
          idempotencyKey: trimmedKey || null,
          sourceLabel: input.body.source_label ?? 'Workstation Camera',
          configJson: configPayload,
          summaryJson: {},
          lastEventSeq: 0
        })
        .returning();

      const evt = await this.appendEventTx(tx, {
        workspaceId: access.project.workspaceId,
        sessionId,
        eventType: 'session.state',
        severity: 'info',
        payload: {
          status: 'ready',
          task_pack_id: packSummary.id,
          task_pack_version: versionRecord.version
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: access.project.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.created',
        resourceType: 'live_session',
        resourceId: sessionId,
        detailsJson: {
          project_id: access.project.id,
          task_pack_id: packSummary.id,
          task_pack_version: versionRecord.version,
          calibration_profile_id: calId,
          ...(requestedDeviceId ? { device_id: requestedDeviceId } : {})
        }
      });

      const refreshed = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.id, sessionId))
        .limit(1);

      return { row: refreshed[0] ?? inserted[0]!, evt };
    });

    this.liveHub.publish(created.row.workspaceId, created.row.id, created.evt);
    return { session: serializeLiveSession(created.row), replayed: false };
  }

  async listProjectSessions(projectId: string, actor: LiveActor): Promise<LiveSession[]> {
    const access = await this.resolveProjectAccess(projectId, actor);
    const rows = await this.db
      .select()
      .from(liveSessions)
      .where(eq(liveSessions.projectId, access.project.id))
      .orderBy(desc(liveSessions.createdAt))
      .limit(100);
    return rows.map(serializeLiveSession);
  }

  async getSession(sessionId: string, actor: LiveActor): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, false);
    return serializeLiveSession(access.session);
  }

  async startSession(sessionId: string, actor: LiveActor): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (TERMINAL_STATES.has(s.status as LiveSessionStateContract)) {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        `Cannot start live session in terminal state '${s.status}'`
      );
    }

    if (s.status === 'running') {
      return serializeLiveSession(s);
    }

    const leaseToken = `llease_${crypto.randomUUID()}`;
    const result = await this.db.transaction(async (tx) => {
      await this.acquireLiveComputeSlotOrThrow(
        tx,
        s.id,
        `live:${access.actorUserId}`,
        leaseToken,
        this.heartbeatTimeoutSeconds + 5
      );

      const updated = await tx
        .update(liveSessions)
        .set({
          status: 'running',
          leaseToken,
          startedAt: s.startedAt ?? new Date(),
          lastHeartbeatAt: new Date(),
          updatedAt: new Date()
        })
        .where(
          and(
            eq(liveSessions.id, s.id),
            inArray(liveSessions.status, ['created', 'ready', 'paused', 'degraded'])
          )
        )
        .returning();

      if (!updated[0]) {
        throw new AppError(409, 'SESSION_NOT_ACTIVE', 'Live session state changed concurrently');
      }

      const evt = await this.appendEventTx(tx, {
        workspaceId: s.workspaceId,
        sessionId: s.id,
        eventType: 'session.state',
        severity: 'success',
        payload: { status: 'running', previous_status: s.status }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.started',
        resourceType: 'live_session',
        resourceId: s.id,
        detailsJson: { previous_status: s.status }
      });

      const refreshed = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.id, s.id))
        .limit(1);
      return { row: refreshed[0] ?? updated[0], evt };
    });

    this.latestStreamSummaries.delete(s.id);
    this.liveHub.publish(result.row.workspaceId, result.row.id, result.evt);
    return serializeLiveSession(result.row);
  }

  async pauseSession(sessionId: string, actor: LiveActor): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (s.status === 'paused') {
      return serializeLiveSession(s);
    }
    if (s.status !== 'running' && s.status !== 'degraded') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        `Cannot pause live session in state '${s.status}'`
      );
    }

    const result = await this.db.transaction(async (tx) => {
      await this.resourceSlots.releaseSlot(tx, { ownerJobId: s.id });

      const updated = await tx
        .update(liveSessions)
        .set({
          status: 'paused',
          leaseToken: null,
          updatedAt: new Date()
        })
        .where(eq(liveSessions.id, s.id))
        .returning();

      const evt = await this.appendEventTx(tx, {
        workspaceId: s.workspaceId,
        sessionId: s.id,
        eventType: 'session.state',
        severity: 'info',
        payload: { status: 'paused', previous_status: s.status }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.paused',
        resourceType: 'live_session',
        resourceId: s.id,
        detailsJson: {}
      });

      const refreshed = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.id, s.id))
        .limit(1);
      return { row: refreshed[0] ?? updated[0]!, evt };
    });

    this.latestStreamSummaries.delete(s.id);
    this.liveHub.publish(result.row.workspaceId, result.row.id, result.evt);
    return serializeLiveSession(result.row);
  }

  async resumeSession(sessionId: string, actor: LiveActor): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (s.status === 'running') {
      return serializeLiveSession(s);
    }
    if (s.status !== 'paused' && s.status !== 'reconnecting') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        `Cannot resume live session from state '${s.status}'`
      );
    }

    const leaseToken = `llease_${crypto.randomUUID()}`;
    const result = await this.db.transaction(async (tx) => {
      await this.acquireLiveComputeSlotOrThrow(
        tx,
        s.id,
        `live:${access.actorUserId}`,
        leaseToken,
        this.heartbeatTimeoutSeconds + 5
      );

      await tx
        .update(liveSessions)
        .set({
          status: 'running',
          leaseToken,
          lastHeartbeatAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(liveSessions.id, s.id));

      const evt = await this.appendEventTx(tx, {
        workspaceId: s.workspaceId,
        sessionId: s.id,
        eventType: 'session.state',
        severity: 'success',
        payload: { status: 'running', previous_status: s.status, resumed: true }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.resumed',
        resourceType: 'live_session',
        resourceId: s.id,
        detailsJson: {}
      });

      const refreshed = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.id, s.id))
        .limit(1);
      return { row: refreshed[0]!, evt };
    });

    this.latestStreamSummaries.delete(s.id);
    this.liveHub.publish(result.row.workspaceId, result.row.id, result.evt);
    return serializeLiveSession(result.row);
  }

  async stopSession(
    sessionId: string,
    actor: LiveActor,
    summaryOverride?: Record<string, unknown>
  ): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (s.status === 'completed') {
      return serializeLiveSession(s);
    }
    if (TERMINAL_STATES.has(s.status as LiveSessionStateContract)) {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        `Cannot stop session already in terminal state '${s.status}'`
      );
    }

    const cachedSummary = this.latestStreamSummaries.get(s.id) ?? {};
    const mergedSummary = {
      ...(s.summaryJson ?? {}),
      ...cachedSummary,
      ...(summaryOverride ?? {}),
      schema_version: 'live.session_summary.v1',
      session_id: s.id,
      task_pack_id: s.taskPackId,
      task_pack_version: s.taskPackVersion
    };

    const result = await this.db.transaction(async (tx) => {
      await this.resourceSlots.releaseSlot(tx, { ownerJobId: s.id });

      await tx
        .update(liveSessions)
        .set({
          status: 'completed',
          leaseToken: null,
          summaryJson: mergedSummary,
          endedAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(liveSessions.id, s.id));

      const evt = await this.appendEventTx(tx, {
        workspaceId: s.workspaceId,
        sessionId: s.id,
        eventType: 'session.state',
        severity: 'success',
        payload: { status: 'completed', previous_status: s.status }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.completed',
        resourceType: 'live_session',
        resourceId: s.id,
        detailsJson: { summary: mergedSummary }
      });

      const refreshed = await tx
        .select()
        .from(liveSessions)
        .where(eq(liveSessions.id, s.id))
        .limit(1);
      return { row: refreshed[0]!, evt };
    });

    this.latestStreamSummaries.delete(s.id);
    this.liveHub.publish(result.row.workspaceId, result.row.id, result.evt);
    this.liveHub.closeSessionSockets(s.id, 1000, 'SESSION_COMPLETED');
    return serializeLiveSession(result.row);
  }

  async updateConfig(
    sessionId: string,
    actor: LiveActor,
    body: UpdateLiveSessionConfigRequest
  ): Promise<LiveSession> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (TERMINAL_STATES.has(s.status as LiveSessionStateContract)) {
      throw new AppError(409, 'SESSION_NOT_ACTIVE', 'Cannot update completed/expired session');
    }

    const packRows = await this.db
      .select()
      .from(taskPackVersions)
      .where(
        and(
          eq(taskPackVersions.taskPackId, s.taskPackId),
          eq(taskPackVersions.version, s.taskPackVersion)
        )
      )
      .limit(1);
    const liveCfg = (packRows[0]?.manifestJson?.live ?? {}) as {
      cadence?: { min_fps?: number; max_fps?: number };
    };
    const maxFps = liveCfg.cadence?.max_fps ?? 30;
    const minFps = liveCfg.cadence?.min_fps ?? 0.5;
    if (body.target_fps !== undefined && (body.target_fps > maxFps || body.target_fps < minFps)) {
      throw new AppError(
        422,
        'INVALID_LIVE_CONFIG',
        `target_fps must be between ${minFps} and ${maxFps}`
      );
    }

    const nextConfig: Record<string, unknown> = {
      ...(s.configJson ?? {}),
      ...(body.target_fps !== undefined ? { target_fps: body.target_fps } : {}),
      ...(body.counting_semantics !== undefined
        ? { counting_semantics: body.counting_semantics }
        : {}),
      ...(body.parameters !== undefined ? { parameters: body.parameters } : {})
    };

    const updated = await this.db.transaction(async (tx) => {
      const rows = await tx
        .update(liveSessions)
        .set({ configJson: nextConfig, updatedAt: new Date() })
        .where(eq(liveSessions.id, s.id))
        .returning();

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.config_updated',
        resourceType: 'live_session',
        resourceId: s.id,
        detailsJson: { config: nextConfig }
      });

      return rows[0]!;
    });

    return serializeLiveSession(updated);
  }

  async heartbeatSession(sessionId: string, actor: LiveActor): Promise<LiveHeartbeatResponse> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    if (s.status !== 'running' && s.status !== 'reconnecting' && s.status !== 'degraded') {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        `Heartbeat rejected for live session in state '${s.status}'`
      );
    }

    const leaseToken = s.leaseToken ?? `llease_${crypto.randomUUID()}`;
    const workerId = `live:${access.actorUserId}`;
    const leaseExpiresAt = await this.db.transaction(async (tx) => {
      let exp: Date;
      if (s.leaseToken) {
        try {
          exp = await this.resourceSlots.renewSlotLease(tx, {
            ownerJobId: s.id,
            workerId,
            leaseToken: s.leaseToken,
            leaseSeconds: this.heartbeatTimeoutSeconds + 5
          });
        } catch {
          exp = await this.acquireLiveComputeSlotOrThrow(
            tx,
            s.id,
            workerId,
            leaseToken,
            this.heartbeatTimeoutSeconds + 5
          );
        }
      } else {
        exp = await this.acquireLiveComputeSlotOrThrow(
          tx,
          s.id,
          workerId,
          leaseToken,
          this.heartbeatTimeoutSeconds + 5
        );
      }

      await tx
        .update(liveSessions)
        .set({
          leaseToken,
          lastHeartbeatAt: new Date(),
          updatedAt: new Date()
        })
        .where(eq(liveSessions.id, s.id));
      return exp;
    });

    const nowIso = new Date().toISOString();
    return {
      session_id: s.id,
      status: s.status as LiveSessionStateContract,
      last_heartbeat_at: nowIso,
      lease_expires_at: leaseExpiresAt.toISOString()
    };
  }

  async expireStaleSessions(timeoutSeconds = this.heartbeatTimeoutSeconds): Promise<number> {
    const safeTimeout = Math.max(1, Math.floor(timeoutSeconds));
    const cutoff = new Date(Date.now() - safeTimeout * 1000);

    const stale = await this.db
      .select()
      .from(liveSessions)
      .where(
        and(
          inArray(liveSessions.status, ['running', 'reconnecting', 'degraded']),
          lte(liveSessions.lastHeartbeatAt, cutoff)
        )
      );

    let expiredCount = 0;
    for (const s of stale) {
      const result = await this.db.transaction(async (tx) => {
        await this.resourceSlots.releaseSlot(tx, { ownerJobId: s.id });

        const upd = await tx
          .update(liveSessions)
          .set({
            status: 'expired',
            leaseToken: null,
            endedAt: new Date(),
            updatedAt: new Date()
          })
          .where(
            and(
              eq(liveSessions.id, s.id),
              inArray(liveSessions.status, ['running', 'reconnecting', 'degraded'])
            )
          )
          .returning();

        if (!upd[0]) {
          return null;
        }

        const evt = await this.appendEventTx(tx, {
          workspaceId: s.workspaceId,
          sessionId: s.id,
          eventType: 'session.state',
          severity: 'warning',
          payload: { status: 'expired', reason: 'heartbeat_timeout' }
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: s.workspaceId,
          actorUserId: s.createdByUserId,
          action: 'live_session.expired',
          resourceType: 'live_session',
          resourceId: s.id,
          detailsJson: { timeout_seconds: safeTimeout }
        });

        return { workspaceId: s.workspaceId, id: s.id, evt };
      });

      if (result) {
        expiredCount += 1;
        this.liveHub.publish(result.workspaceId, result.id, result.evt);
        this.liveHub.closeSessionSockets(s.id, 4008, 'SESSION_EXPIRED');
      }
    }

    return expiredCount;
  }

  async handleDeviceRevoked(deviceId: string): Promise<number> {
    this.liveHub.revokeDeviceSockets(deviceId);

    const active = await this.db
      .select()
      .from(liveSessions)
      .where(
        and(
          eq(liveSessions.deviceId, deviceId),
          inArray(liveSessions.status, [
            'created',
            'camera_permission_required',
            'camera_initialising',
            'ready',
            'starting',
            'running',
            'paused',
            'reconnecting',
            'degraded'
          ])
        )
      );

    let revokedCount = 0;
    for (const s of active) {
      const outcome = await this.db.transaction(async (tx) => {
        await this.resourceSlots.releaseSlot(tx, { ownerJobId: s.id });

        await tx
          .update(liveSessions)
          .set({
            status: 'cancelled',
            leaseToken: null,
            endedAt: new Date(),
            updatedAt: new Date()
          })
          .where(eq(liveSessions.id, s.id));

        const evt = await this.appendEventTx(tx, {
          workspaceId: s.workspaceId,
          sessionId: s.id,
          eventType: 'session.state',
          severity: 'danger',
          payload: { status: 'cancelled', reason: 'device_revoked', device_id: deviceId }
        });

        await tx.insert(auditEvents).values({
          id: `aud_${crypto.randomUUID()}`,
          workspaceId: s.workspaceId,
          actorUserId: s.createdByUserId,
          action: 'live_session.revoked',
          resourceType: 'live_session',
          resourceId: s.id,
          detailsJson: { device_id: deviceId }
        });

        return evt;
      });
      revokedCount += 1;
      this.liveHub.publish(s.workspaceId, s.id, outcome);
      this.liveHub.closeSessionSockets(s.id, 4003, 'DEVICE_REVOKED');
    }

    return revokedCount;
  }

  async issueStreamTicket(sessionId: string, actor: LiveActor): Promise<LiveStreamTicketResponse> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    if (TERMINAL_STATES.has(access.session.status as LiveSessionStateContract)) {
      throw new AppError(
        409,
        'SESSION_NOT_ACTIVE',
        'Cannot issue ticket for terminal live session'
      );
    }

    const exp = Date.now() + STREAM_TICKET_TTL_SECONDS * 1000;
    const claims: StreamTicketClaims = {
      v: 1,
      sid: access.session.id,
      wid: access.session.workspaceId,
      ak: actor.kind,
      uid: access.actorUserId,
      did: actor.kind === 'device' ? actor.deviceId : access.session.deviceId,
      exp
    };
    const encoded = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', this.sessionSecret).update(encoded).digest('base64url');

    return {
      session_id: access.session.id,
      stream_token: `${encoded}.${sig}`,
      expires_at: new Date(exp).toISOString(),
      expires_in_seconds: STREAM_TICKET_TTL_SECONDS
    };
  }

  verifyStreamTicket(token: string, expectedSessionId: string): StreamTicketClaims | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    if (!encoded || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', this.sessionSecret)
      .update(encoded)
      .digest('base64url');
    const bufA = Buffer.from(sig, 'utf8');
    const bufB = Buffer.from(expectedSig, 'utf8');
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return null;
    }

    try {
      const claims = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf8')
      ) as StreamTicketClaims;
      if (claims.v !== 1 || claims.sid !== expectedSessionId || claims.exp <= Date.now()) {
        return null;
      }
      return claims;
    } catch {
      return null;
    }
  }

  async isDeviceActive(deviceId: string): Promise<boolean> {
    const devRows = await this.db
      .select({ status: devices.status })
      .from(devices)
      .where(eq(devices.id, deviceId))
      .limit(1);
    if (devRows[0]?.status !== 'active') {
      return false;
    }
    const sessRows = await this.db
      .select({ id: deviceSessions.id })
      .from(deviceSessions)
      .where(and(eq(deviceSessions.deviceId, deviceId), isNull(deviceSessions.revokedAt)))
      .limit(1);
    return sessRows.length > 0;
  }

  async listSessionEvents(
    sessionId: string,
    actor: LiveActor,
    afterSeq = 0,
    limit = 100
  ): Promise<LiveSessionEventListResponse> {
    const access = await this.resolveSessionAccess(sessionId, actor, false);
    const boundedLimit = Math.min(200, Math.max(1, limit));

    const rows = await this.db
      .select()
      .from(liveSessionEvents)
      .where(
        and(
          eq(liveSessionEvents.sessionId, access.session.id),
          sql`${liveSessionEvents.eventSeq} > ${afterSeq}`
        )
      )
      .orderBy(asc(liveSessionEvents.eventSeq))
      .limit(boundedLimit);

    const events = rows.map(serializeLiveSessionEvent);
    const last = events[events.length - 1];
    return {
      events,
      next_after_seq: last ? last.event_seq : afterSeq
    };
  }

  async getSessionSummary(sessionId: string, actor: LiveActor): Promise<Record<string, unknown>> {
    const access = await this.resolveSessionAccess(sessionId, actor, false);
    const s = access.session;
    return {
      schema_version: 'live.session_summary.v1',
      session_id: s.id,
      task_pack_id: s.taskPackId,
      task_pack_version: s.taskPackVersion,
      task_pack_manifest_hash: s.taskPackManifestHash,
      model_deployment_id: s.modelDeploymentId ?? null,
      calibration_profile_id: s.calibrationProfileId ?? null,
      processing_location: s.processingLocation,
      status: s.status,
      ...(s.summaryJson ?? {}),
      ...(this.latestStreamSummaries.get(s.id) ?? {})
    };
  }

  recordLatestStreamSummary(sessionId: string, summaryUpdate: Record<string, unknown>): void {
    this.latestStreamSummaries.set(sessionId, summaryUpdate);
  }

  async resolveVerifiedCalibration(
    calibrationProfileId: string | null,
    workspaceId: string
  ): Promise<Record<string, unknown> | null> {
    if (!calibrationProfileId) {
      return null;
    }
    const calRows = await this.db
      .select()
      .from(calibrationProfiles)
      .where(
        and(
          eq(calibrationProfiles.id, calibrationProfileId),
          eq(calibrationProfiles.workspaceId, workspaceId)
        )
      )
      .limit(1);
    const calRow = calRows[0];
    if (!calRow) return null;
    const isExpired = calRow.validUntil !== null && calRow.validUntil.getTime() <= Date.now();
    if (calRow.status !== 'active' || isExpired) {
      return null;
    }
    return {
      calibration_profile_id: calRow.id,
      calibration_version: calRow.version,
      method: calRow.method,
      device_id: calRow.deviceId,
      camera_model: calRow.cameraModel,
      camera_mode: calRow.cameraMode,
      reference_target: calRow.referenceTargetJson,
      calibration_verified_server: true,
      drift_assessment: assessCalibrationProfileDrift(calRow),
      ...calRow.parametersJson,
      uncertainty: calRow.uncertaintyJson
    };
  }

  async persistStreamOutcome(input: {
    sessionId: string;
    workspaceId: string;
    summaryUpdate?: Record<string, unknown>;
    milestoneEvents?: Array<{
      kind: string;
      severity: 'info' | 'success' | 'warning' | 'danger';
      title: string;
      detail: string;
      ts_ms: number;
    }>;
  }): Promise<LiveSessionEventRecord[]> {
    const milestones = input.milestoneEvents ?? [];
    if (milestones.length === 0 && !input.summaryUpdate) {
      return [];
    }

    const persisted = await this.db.transaction(async (tx) => {
      if (input.summaryUpdate) {
        await tx
          .update(liveSessions)
          .set({
            summaryJson: input.summaryUpdate,
            lastHeartbeatAt: new Date(),
            updatedAt: new Date()
          })
          .where(eq(liveSessions.id, input.sessionId));
      }

      const out: LiveSessionEventRecord[] = [];
      for (const m of milestones) {
        const evtType: LiveSessionEventType =
          m.kind === 'quality_gate_triggered' ? 'live.quality_warning' : 'live.alert';
        const evt = await this.appendEventTx(tx, {
          workspaceId: input.workspaceId,
          sessionId: input.sessionId,
          eventType: evtType,
          severity: m.severity,
          payload: m
        });
        out.push(evt);
      }
      return out;
    });

    for (const evt of persisted) {
      this.liveHub.publish(input.workspaceId, input.sessionId, evt);
    }
    return persisted;
  }

  async promoteSnapshot(
    sessionId: string,
    actor: LiveActor,
    body: CreateLiveSnapshotRequest
  ): Promise<LiveSessionSnapshotResponse> {
    const access = await this.resolveSessionAccess(sessionId, actor, true);
    const s = access.session;

    const spec = getAllowedMediaSpec(body.mime_type);
    if (!spec || spec.assetKind !== 'image') {
      throw new AppError(400, 'UNSUPPORTED_MEDIA_TYPE', 'Snapshot must be png, jpeg, or webp');
    }

    const buf = Buffer.from(body.image_base64, 'base64');
    if (buf.byteLength === 0 || buf.byteLength > MAX_SNAPSHOT_BYTES) {
      throw new AppError(
        400,
        'INVALID_SNAPSHOT_SIZE',
        `Snapshot size ${buf.byteLength} must be 1..${MAX_SNAPSHOT_BYTES} bytes`
      );
    }

    if (!validateMediaSignature(buf.subarray(0, 32), body.mime_type)) {
      throw new AppError(
        400,
        'INVALID_MEDIA_SIGNATURE',
        'Snapshot bytes do not match declared MIME signature'
      );
    }

    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const existingRows = await this.db
      .select()
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.projectId, s.projectId),
          eq(mediaAssets.sha256, sha256),
          inArray(mediaAssets.state, ['ready', 'quarantined', 'verifying'])
        )
      )
      .limit(1);

    const existingAsset = existingRows[0];
    if (existingAsset) {
      const snapId = `lsnp_${crypto.randomUUID()}`;
      const dupSnap = await this.db.transaction(async (tx) => {
        const rows = await tx
          .insert(liveSessionSnapshots)
          .values({
            id: snapId,
            sessionId: s.id,
            mediaAssetId: existingAsset.id,
            frameSeq: body.frame_seq,
            captureTsMs: body.capture_ts_ms,
            resultSnapshotJson: body.result_snapshot ?? {},
            createdByUserId: access.actorUserId
          })
          .returning();

        const evt = await this.appendEventTx(tx, {
          workspaceId: s.workspaceId,
          sessionId: s.id,
          eventType: 'live.snapshot',
          severity: 'info',
          payload: {
            snapshot_id: snapId,
            media_asset_id: existingAsset.id,
            frame_seq: body.frame_seq,
            duplicate: true
          }
        });
        return { row: rows[0]!, evt };
      });

      this.liveHub.publish(s.workspaceId, s.id, dupSnap.evt);
      return {
        snapshot: {
          id: dupSnap.row.id,
          session_id: dupSnap.row.sessionId,
          media_asset_id: dupSnap.row.mediaAssetId,
          frame_seq: dupSnap.row.frameSeq,
          capture_ts_ms: dupSnap.row.captureTsMs,
          result_snapshot: dupSnap.row.resultSnapshotJson ?? {},
          created_by_user_id: dupSnap.row.createdByUserId,
          created_at: dupSnap.row.createdAt.toISOString()
        },
        asset: serializeMediaAsset(existingAsset),
        duplicate: true
      };
    }

    const assetId = `ast_${crypto.randomUUID()}`;
    const snapId = `lsnp_${crypto.randomUUID()}`;
    const quarantineKey = this.mediaStorage.buildQuarantineKey(assetId, spec.ext);
    const originalKey = this.mediaStorage.buildOriginalKey(assetId, spec.ext);
    const stored = await this.mediaStorage.writeOriginalAtomic(
      quarantineKey,
      buf,
      MAX_SNAPSHOT_BYTES
    );

    const inserted = await this.db.transaction(async (tx) => {
      const assetRows = await tx
        .insert(mediaAssets)
        .values({
          id: assetId,
          workspaceId: s.workspaceId,
          projectId: s.projectId,
          captureSessionId: null,
          parentAssetId: null,
          assetKind: 'image',
          storageKey: originalKey,
          quarantineStorageKey: quarantineKey,
          originalFilename: `live_${s.id}_frame_${body.frame_seq}.${spec.ext}`,
          mimeType: body.mime_type,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          width: null,
          height: null,
          durationMs: null,
          capturedAt: new Date(body.capture_ts_ms),
          state: 'quarantined',
          retentionMode: 'standard',
          retentionExpiresAt: null,
          clientDeclaredMetadataJson: {
            capture_context: {
              live_session_id: s.id,
              frame_seq: body.frame_seq
            }
          },
          metadataJson: {
            capture_context: {
              live_session_id: s.id,
              frame_seq: body.frame_seq,
              capture_ts_ms: body.capture_ts_ms,
              source_label: s.sourceLabel,
              task_pack_id: s.taskPackId,
              task_pack_version: s.taskPackVersion
            }
          }
        })
        .returning();

      const verJob = await this.mediaLifecycle.enqueueVerificationJob(tx, {
        assetId,
        workspaceId: s.workspaceId,
        projectId: s.projectId,
        mode: 'quarantine_promote',
        requestedByUserId: access.actorUserId
      });

      await this.mediaLifecycle.recordRetentionEvent(tx, {
        workspaceId: s.workspaceId,
        assetId,
        eventType: 'asset.quarantined',
        actorUserId: access.actorUserId,
        previousState: null,
        newState: 'quarantined',
        details: {
          live_session_id: s.id,
          frame_seq: body.frame_seq,
          verification_job_id: verJob.id
        }
      });

      const snapRows = await tx
        .insert(liveSessionSnapshots)
        .values({
          id: snapId,
          sessionId: s.id,
          mediaAssetId: assetId,
          frameSeq: body.frame_seq,
          captureTsMs: body.capture_ts_ms,
          resultSnapshotJson: body.result_snapshot ?? {},
          createdByUserId: access.actorUserId
        })
        .returning();

      const evt = await this.appendEventTx(tx, {
        workspaceId: s.workspaceId,
        sessionId: s.id,
        eventType: 'live.snapshot',
        severity: 'success',
        payload: {
          snapshot_id: snapId,
          media_asset_id: assetId,
          frame_seq: body.frame_seq,
          sha256: stored.sha256
        }
      });

      await tx.insert(auditEvents).values({
        id: `aud_${crypto.randomUUID()}`,
        workspaceId: s.workspaceId,
        actorUserId: access.actorUserId,
        action: 'live_session.snapshot_promoted',
        resourceType: 'live_session_snapshot',
        resourceId: snapId,
        detailsJson: {
          live_session_id: s.id,
          media_asset_id: assetId,
          frame_seq: body.frame_seq
        }
      });

      return { asset: assetRows[0]!, snap: snapRows[0]!, verJob, evt };
    });

    let finalAsset = serializeMediaAsset(inserted.asset, { activeHoldCount: 0 });
    if (this.autoVerifyOnFinalize) {
      const outcome = await this.mediaLifecycle.processVerificationJobById(
        inserted.verJob.id,
        'api-live-snapshot-verifier'
      );
      if (outcome) {
        finalAsset = outcome.asset;
      }
    }

    this.liveHub.publish(s.workspaceId, s.id, inserted.evt);
    return {
      snapshot: {
        id: inserted.snap.id,
        session_id: inserted.snap.sessionId,
        media_asset_id: inserted.snap.mediaAssetId,
        frame_seq: inserted.snap.frameSeq,
        capture_ts_ms: inserted.snap.captureTsMs,
        result_snapshot: inserted.snap.resultSnapshotJson ?? {},
        created_by_user_id: inserted.snap.createdByUserId,
        created_at: inserted.snap.createdAt.toISOString()
      },
      asset: finalAsset,
      duplicate: false
    };
  }

  getDeletionBlockerProvider(): DeletionBlockerProvider {
    return {
      blockerClass: 'historical_analysis',
      findBlockers: async (db, assetId): Promise<DeletionBlocker[]> => {
        const rows = await db
          .select({
            id: liveSessionSnapshots.id,
            sessionId: liveSessionSnapshots.sessionId,
            frameSeq: liveSessionSnapshots.frameSeq
          })
          .from(liveSessionSnapshots)
          .where(eq(liveSessionSnapshots.mediaAssetId, assetId));

        return rows.map((r) => ({
          blocker_class: 'historical_analysis',
          resource_id: r.id,
          summary: `Referenced as live session snapshot '${r.id}' (session '${r.sessionId}', frame #${r.frameSeq})`
        }));
      }
    };
  }
}
