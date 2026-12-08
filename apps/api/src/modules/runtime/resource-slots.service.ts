import type { RuntimeResourceSlot } from '@camera-intel/api-contracts';
import { asc, sql } from 'drizzle-orm';
import { AppError } from '../../common/errors.js';
import type { AppDb } from '../../db/client.js';
import { runtimeResourceSlots } from '../../db/schema.js';

export type ResourceSlotClass = 'heavy_compute' | 'lightweight_media';

export interface AcquireSlotInput {
  slotClass: ResourceSlotClass;
  ownerJobId: string;
  ownerJobKind: string;
  workerId: string;
  leaseToken: string;
  leaseSeconds: number;
}

export interface AcquiredSlotResult {
  slotKey: string;
  leaseExpiresAt: Date;
}

type DbExecutor = Pick<AppDb, 'select' | 'insert' | 'update' | 'execute'>;

export function serializeResourceSlot(
  row: typeof runtimeResourceSlots.$inferSelect
): RuntimeResourceSlot {
  return {
    slot_key: row.slotKey,
    slot_class: row.slotClass as ResourceSlotClass,
    owner_job_id: row.ownerJobId,
    owner_job_kind: row.ownerJobKind,
    worker_id: row.workerId,
    acquired_at: row.acquiredAt ? row.acquiredAt.toISOString() : null,
    heartbeat_at: row.heartbeatAt ? row.heartbeatAt.toISOString() : null,
    lease_expires_at: row.leaseExpiresAt ? row.leaseExpiresAt.toISOString() : null
  };
}

/**
 * Runtime-wide PostgreSQL Resource Slot Coordinator.
 * All acquisition, renewal, and expiration checks use PostgreSQL NOW() exclusively,
 * and slots are locked in canonical ascending slot_key order before job rows.
 */
export class ResourceSlotsService {
  constructor(private readonly db: AppDb) {}

  async listSlots(): Promise<RuntimeResourceSlot[]> {
    const rows = await this.db
      .select()
      .from(runtimeResourceSlots)
      .orderBy(asc(runtimeResourceSlots.slotKey));
    return rows.map(serializeResourceSlot);
  }

  async reclaimExpiredSlots(tx: DbExecutor): Promise<number> {
    const res = await tx.execute<{ slot_key: string }>(sql`
      UPDATE runtime_resource_slots
      SET
        owner_job_id = NULL,
        owner_job_kind = NULL,
        worker_id = NULL,
        lease_token = NULL,
        acquired_at = NULL,
        heartbeat_at = NULL,
        lease_expires_at = NULL
      WHERE owner_job_id IS NOT NULL
        AND lease_expires_at <= NOW()
      RETURNING slot_key
    `);
    return res.rows.length;
  }

  async acquireSlot(tx: DbExecutor, input: AcquireSlotInput): Promise<AcquiredSlotResult | null> {
    const leaseSeconds = Math.max(1, Math.floor(input.leaseSeconds));

    const candidate = await tx.execute<{ slot_key: string }>(sql`
      SELECT slot_key
      FROM runtime_resource_slots
      WHERE slot_class = ${input.slotClass}
        AND (
          owner_job_id IS NULL
          OR lease_expires_at <= NOW()
        )
      ORDER BY slot_key ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    `);

    const slotKey = candidate.rows[0]?.slot_key;
    if (!slotKey) {
      return null;
    }

    const updated = await tx.execute<{ lease_expires_at: Date | string }>(sql`
      UPDATE runtime_resource_slots
      SET
        owner_job_id = ${input.ownerJobId},
        owner_job_kind = ${input.ownerJobKind},
        worker_id = ${input.workerId},
        lease_token = ${input.leaseToken},
        acquired_at = NOW(),
        heartbeat_at = NOW(),
        lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second')
      WHERE slot_key = ${slotKey}
      RETURNING lease_expires_at
    `);

    const expiryRaw = updated.rows[0]?.lease_expires_at;
    return {
      slotKey,
      leaseExpiresAt: expiryRaw ? new Date(expiryRaw) : new Date()
    };
  }

  async renewSlotLease(
    tx: DbExecutor,
    input: {
      ownerJobId: string;
      workerId: string;
      leaseToken: string;
      leaseSeconds: number;
    }
  ): Promise<Date> {
    const leaseSeconds = Math.max(1, Math.floor(input.leaseSeconds));
    const res = await tx.execute<{ slot_key: string; lease_expires_at: Date | string }>(sql`
      UPDATE runtime_resource_slots
      SET
        heartbeat_at = NOW(),
        lease_expires_at = NOW() + (${leaseSeconds} * INTERVAL '1 second')
      WHERE owner_job_id = ${input.ownerJobId}
        AND worker_id = ${input.workerId}
        AND lease_token = ${input.leaseToken}
        AND lease_expires_at > NOW()
      RETURNING slot_key, lease_expires_at
    `);

    if (res.rows.length === 0) {
      throw new AppError(409, 'LEASE_LOST', 'Runtime resource slot lease expired or lost');
    }

    return new Date(res.rows[0]!.lease_expires_at);
  }

  async assertActiveSlotLease(
    tx: DbExecutor,
    input: {
      ownerJobId: string;
      workerId: string;
      leaseToken: string;
    }
  ): Promise<void> {
    const res = await tx.execute<{ slot_key: string }>(sql`
      SELECT slot_key
      FROM runtime_resource_slots
      WHERE owner_job_id = ${input.ownerJobId}
        AND worker_id = ${input.workerId}
        AND lease_token = ${input.leaseToken}
        AND lease_expires_at > NOW()
      LIMIT 1
    `);

    if (res.rows.length === 0) {
      throw new AppError(409, 'LEASE_LOST', 'Worker does not hold an active runtime resource slot');
    }
  }

  async releaseSlot(
    tx: DbExecutor,
    input: {
      ownerJobId: string;
      workerId?: string;
      leaseToken?: string;
    }
  ): Promise<void> {
    if (input.workerId !== undefined && input.leaseToken !== undefined) {
      await tx.execute(sql`
        UPDATE runtime_resource_slots
        SET
          owner_job_id = NULL,
          owner_job_kind = NULL,
          worker_id = NULL,
          lease_token = NULL,
          acquired_at = NULL,
          heartbeat_at = NULL,
          lease_expires_at = NULL
        WHERE owner_job_id = ${input.ownerJobId}
          AND worker_id = ${input.workerId}
          AND lease_token = ${input.leaseToken}
      `);
      return;
    }

    await tx.execute(sql`
      UPDATE runtime_resource_slots
      SET
        owner_job_id = NULL,
        owner_job_kind = NULL,
        worker_id = NULL,
        lease_token = NULL,
        acquired_at = NULL,
        heartbeat_at = NULL,
        lease_expires_at = NULL
      WHERE owner_job_id = ${input.ownerJobId}
    `);
  }
}
