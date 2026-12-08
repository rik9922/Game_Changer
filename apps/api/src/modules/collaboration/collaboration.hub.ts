import crypto from 'node:crypto';
import type {
  CollabEvent,
  CollabEventType,
  PresenceParticipant,
  PresenceStatus,
  WorkspaceRole
} from '@camera-intel/api-contracts';

export type CollabEventListener = (event: CollabEvent) => void;

interface PresenceEntry {
  connectionId: string;
  userId: string;
  displayName: string;
  role: WorkspaceRole;
  activeResultId: string | null;
  status: PresenceStatus;
  lastSeenAt: string;
}

interface WorkspaceCollabState {
  sequence: number;
  history: CollabEvent[];
  listeners: Set<CollabEventListener>;
  connections: Map<string, PresenceEntry>;
}

/** In-memory per-workspace collaboration presence and monotonic event hub. */
export class CollaborationHub {
  private readonly workspaces = new Map<string, WorkspaceCollabState>();

  constructor(private readonly maxHistory = 200) {}

  private getOrCreateState(workspaceId: string): WorkspaceCollabState {
    let state = this.workspaces.get(workspaceId);
    if (!state) {
      state = {
        sequence: 0,
        history: [],
        listeners: new Set(),
        connections: new Map()
      };
      this.workspaces.set(workspaceId, state);
    }
    return state;
  }

  getPresence(workspaceId: string): PresenceParticipant[] {
    const state = this.workspaces.get(workspaceId);
    if (!state) {
      return [];
    }

    const byUser = new Map<string, PresenceEntry>();
    for (const entry of state.connections.values()) {
      const existing = byUser.get(entry.userId);
      if (!existing || entry.lastSeenAt >= existing.lastSeenAt) {
        byUser.set(entry.userId, entry);
      }
    }

    return Array.from(byUser.values())
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((entry) => ({
        user_id: entry.userId,
        display_name: entry.displayName,
        role: entry.role,
        active_result_id: entry.activeResultId,
        status: entry.status,
        last_seen_at: entry.lastSeenAt
      }));
  }

  buildPresenceSnapshotEvent(workspaceId: string, actorUserId: string): CollabEvent {
    return {
      event_id: `cevt_${crypto.randomUUID()}`,
      sequence: 0,
      type: 'presence.snapshot',
      occurred_at: new Date().toISOString(),
      workspace_id: workspaceId,
      resource_id: workspaceId,
      actor_user_id: actorUserId,
      payload: {
        participants: this.getPresence(workspaceId)
      }
    };
  }

  joinPresence(
    workspaceId: string,
    participant: {
      userId: string;
      displayName: string;
      role: WorkspaceRole;
      activeResultId?: string | null;
      status?: PresenceStatus;
    }
  ): { connectionId: string; participants: PresenceParticipant[] } {
    const state = this.getOrCreateState(workspaceId);
    const connectionId = `conn_${crypto.randomUUID()}`;
    const entry: PresenceEntry = {
      connectionId,
      userId: participant.userId,
      displayName: participant.displayName,
      role: participant.role,
      activeResultId: participant.activeResultId ?? null,
      status: participant.status ?? 'online',
      lastSeenAt: new Date().toISOString()
    };

    const alreadyPresent = Array.from(state.connections.values()).some(
      (c) => c.userId === participant.userId
    );
    state.connections.set(connectionId, entry);

    if (!alreadyPresent) {
      this.publish(workspaceId, 'presence.joined', participant.userId, participant.userId, {
        display_name: entry.displayName,
        role: entry.role,
        active_result_id: entry.activeResultId,
        status: entry.status,
        participants: this.getPresence(workspaceId)
      });
    }

    return {
      connectionId,
      participants: this.getPresence(workspaceId)
    };
  }

  updatePresence(
    workspaceId: string,
    connectionId: string,
    patch: { activeResultId?: string | null; status?: PresenceStatus }
  ): PresenceParticipant[] {
    const state = this.workspaces.get(workspaceId);
    const entry = state?.connections.get(connectionId);
    if (!state || !entry) {
      return this.getPresence(workspaceId);
    }

    if (patch.activeResultId !== undefined) {
      entry.activeResultId = patch.activeResultId;
    }
    if (patch.status !== undefined) {
      entry.status = patch.status;
    }
    entry.lastSeenAt = new Date().toISOString();

    const participants = this.getPresence(workspaceId);
    this.publish(workspaceId, 'presence.updated', entry.userId, entry.userId, {
      display_name: entry.displayName,
      role: entry.role,
      active_result_id: entry.activeResultId,
      status: entry.status,
      participants
    });

    return participants;
  }

  leavePresence(workspaceId: string, connectionId: string): void {
    const state = this.workspaces.get(workspaceId);
    const entry = state?.connections.get(connectionId);
    if (!state || !entry) {
      return;
    }
    state.connections.delete(connectionId);

    const stillPresent = Array.from(state.connections.values()).some(
      (c) => c.userId === entry.userId
    );
    if (!stillPresent) {
      this.publish(workspaceId, 'presence.left', entry.userId, entry.userId, {
        display_name: entry.displayName,
        participants: this.getPresence(workspaceId)
      });
    }
  }

  publish(
    workspaceId: string,
    type: CollabEventType,
    resourceId: string,
    actorUserId: string | null,
    payload: Record<string, unknown> = {}
  ): CollabEvent {
    const state = this.getOrCreateState(workspaceId);
    state.sequence += 1;
    const event: CollabEvent = {
      event_id: `cevt_${crypto.randomUUID()}`,
      sequence: state.sequence,
      type,
      occurred_at: new Date().toISOString(),
      workspace_id: workspaceId,
      resource_id: resourceId,
      actor_user_id: actorUserId,
      payload
    };

    state.history.push(event);
    if (state.history.length > this.maxHistory) {
      state.history.splice(0, state.history.length - this.maxHistory);
    }

    for (const listener of state.listeners) {
      try {
        listener(event);
      } catch {
        // Isolate subscriber delivery errors
      }
    }

    return event;
  }

  getSince(workspaceId: string, afterSequence = 0): CollabEvent[] {
    const state = this.workspaces.get(workspaceId);
    if (!state) {
      return [];
    }
    return state.history.filter((evt) => evt.sequence > afterSequence);
  }

  subscribe(workspaceId: string, listener: CollabEventListener): () => void {
    const state = this.getOrCreateState(workspaceId);
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  }
}
