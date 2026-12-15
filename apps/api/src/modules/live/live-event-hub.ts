import type { LiveSessionEventRecord } from '@camera-intel/api-contracts';

export interface ClosableLiveSocket {
  close(code?: number, reason?: string): void;
}

export type LiveSessionEventListener = (event: LiveSessionEventRecord) => void;

interface SessionStreamState {
  workspaceId: string;
  history: LiveSessionEventRecord[];
  listeners: Set<LiveSessionEventListener>;
}

interface TrackedSocket {
  socket: ClosableLiveSocket;
  sessionId: string;
  workspaceId: string;
  deviceId: string | null;
}

/**
 * Per-session event hub (200-event ring buffer) and active WS connection registry
 * enabling ?after_seq=N catch-up and immediate 4003 DEVICE_REVOKED termination.
 */
export class LiveEventHub {
  private readonly sessions = new Map<string, SessionStreamState>();
  private readonly socketsBySession = new Map<string, Set<TrackedSocket>>();
  private readonly socketsByDevice = new Map<string, Set<TrackedSocket>>();

  constructor(private readonly maxHistory = 200) {}

  private sessionKey(workspaceId: string, sessionId: string): string {
    return `${workspaceId}::${sessionId}`;
  }

  private getOrCreateState(workspaceId: string, sessionId: string): SessionStreamState {
    const key = this.sessionKey(workspaceId, sessionId);
    let state = this.sessions.get(key);
    if (!state) {
      state = {
        workspaceId,
        history: [],
        listeners: new Set()
      };
      this.sessions.set(key, state);
    }
    return state;
  }

  publish(workspaceId: string, sessionId: string, event: LiveSessionEventRecord): void {
    const state = this.getOrCreateState(workspaceId, sessionId);
    if (state.history.every((item) => item.event_seq !== event.event_seq)) {
      state.history.push(event);
      if (state.history.length > this.maxHistory) {
        state.history.splice(0, state.history.length - this.maxHistory);
      }
    }

    for (const listener of state.listeners) {
      try {
        listener(event);
      } catch {
        // Never allow a faulty WebSocket subscriber to block publisher or peers
      }
    }
  }

  getSince(workspaceId: string, sessionId: string, afterSeq = 0): LiveSessionEventRecord[] {
    const state = this.sessions.get(this.sessionKey(workspaceId, sessionId));
    if (!state) {
      return [];
    }
    return state.history.filter((evt) => evt.event_seq > afterSeq);
  }

  subscribe(
    workspaceId: string,
    sessionId: string,
    listener: LiveSessionEventListener
  ): () => void {
    const state = this.getOrCreateState(workspaceId, sessionId);
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  }

  registerSocket(input: {
    socket: ClosableLiveSocket;
    sessionId: string;
    workspaceId: string;
    deviceId: string | null;
  }): () => void {
    const entry: TrackedSocket = {
      socket: input.socket,
      sessionId: input.sessionId,
      workspaceId: input.workspaceId,
      deviceId: input.deviceId
    };

    let sessSet = this.socketsBySession.get(input.sessionId);
    if (!sessSet) {
      sessSet = new Set();
      this.socketsBySession.set(input.sessionId, sessSet);
    }
    sessSet.add(entry);

    if (input.deviceId) {
      let devSet = this.socketsByDevice.get(input.deviceId);
      if (!devSet) {
        devSet = new Set();
        this.socketsByDevice.set(input.deviceId, devSet);
      }
      devSet.add(entry);
    }

    return () => {
      this.socketsBySession.get(input.sessionId)?.delete(entry);
      if (input.deviceId) {
        this.socketsByDevice.get(input.deviceId)?.delete(entry);
      }
    };
  }

  closeSessionSockets(sessionId: string, code: number, reason: string): number {
    const entries = Array.from(this.socketsBySession.get(sessionId) ?? []);
    let closed = 0;
    for (const entry of entries) {
      try {
        entry.socket.close(code, reason);
        closed += 1;
      } catch {
        // ignore already closed socket
      }
    }
    return closed;
  }

  revokeDeviceSockets(deviceId: string): number {
    const entries = Array.from(this.socketsByDevice.get(deviceId) ?? []);
    let closed = 0;
    for (const entry of entries) {
      try {
        entry.socket.close(4003, 'DEVICE_REVOKED');
        closed += 1;
      } catch {
        // ignore already closed socket
      }
    }
    return closed;
  }
}
