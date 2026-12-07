import crypto from 'node:crypto';
import type { TransferProgressEvent, TransferProgressEventType } from '@camera-intel/api-contracts';

export type TransferEventListener = (event: TransferProgressEvent) => void;

interface WorkspaceEventState {
  sequence: number;
  history: TransferProgressEvent[];
  listeners: Set<TransferEventListener>;
}

/** In-memory per-workspace monotonic transfer/pairing event hub with bounded replay buffer. */
export class TransferEventHub {
  private readonly workspaces = new Map<string, WorkspaceEventState>();

  constructor(private readonly maxHistory = 100) {}

  private getOrCreateState(workspaceId: string): WorkspaceEventState {
    let state = this.workspaces.get(workspaceId);
    if (!state) {
      state = {
        sequence: 0,
        history: [],
        listeners: new Set()
      };
      this.workspaces.set(workspaceId, state);
    }
    return state;
  }

  publish(
    workspaceId: string,
    type: TransferProgressEventType,
    resourceId: string,
    payload: Record<string, unknown> = {}
  ): TransferProgressEvent {
    const state = this.getOrCreateState(workspaceId);
    state.sequence += 1;
    const event: TransferProgressEvent = {
      event_id: `evt_${crypto.randomUUID()}`,
      sequence: state.sequence,
      type,
      occurred_at: new Date().toISOString(),
      workspace_id: workspaceId,
      resource_id: resourceId,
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
        // Never allow a faulty WebSocket subscriber to disrupt publisher or sibling clients
      }
    }

    return event;
  }

  getSince(workspaceId: string, afterSequence = 0): TransferProgressEvent[] {
    const state = this.workspaces.get(workspaceId);
    if (!state) {
      return [];
    }
    return state.history.filter((event) => event.sequence > afterSequence);
  }

  subscribe(workspaceId: string, listener: TransferEventListener): () => void {
    const state = this.getOrCreateState(workspaceId);
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  }
}
