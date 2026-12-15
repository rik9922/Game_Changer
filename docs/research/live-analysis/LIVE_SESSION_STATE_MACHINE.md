# Live Session State Machine (Part 5.3)

**Phase:** `P43` (`Phase 2`)  
**Invariant:** The UI MUST never present server-confirmed lifecycle states (`running`, `completed`, `expired`) as active before the API confirms the state transition. Optimistic local camera preparation states show explicit client badges (`Permission Required`, `Initialising Camera`).

---

## 1. State Diagram (`14` States)

```mermaid
stateDiagram-v2
  [*] --> created: POST /live-sessions
  created --> camera_permission_required: Require explicit user click
  camera_permission_required --> camera_initialising: Grant / Start Camera click
  camera_permission_required --> cancelled: User cancels before start
  camera_initialising --> ready: Camera preview active & caps valid
  camera_initialising --> failed: No camera / permission denied / busy
  ready --> starting: POST /live-sessions/:id/start
  starting --> running: Worker warmed + Media & Event WS ready
  starting --> failed: Worker busy (409) / Model load fail
  running --> paused: User Pause or tab backgrounded
  paused --> running: User Resume (POST /resume)
  running --> reconnecting: WS drop / temporary network loss
  reconnecting --> running: Reconnect + ?after_seq catch-up < 30s
  reconnecting --> expired: Heartbeat grace window (30s) exceeded
  running --> degraded: Slow inference / queue drops / quality fail / camera unplug
  degraded --> running: Condition cleared
  degraded --> paused: User pauses
  running --> stopping: Stop / Duration cap / pagehide beacon
  paused --> stopping: Stop
  degraded --> stopping: Stop
  reconnecting --> stopping: Explicit stop
  stopping --> completed: Summary persisted + tracks/buffers released
  running --> cancelled: User abort or Device revoked (4003)
  paused --> cancelled: User cancel
  completed --> [*]
  failed --> [*]
  cancelled --> [*]
  expired --> [*]
```

---

## 2. Transition Governance Table

| Transition | Owner | Persisted in PG? | Recoverable? | User Retryable? | Mandatory Cleanup Actions |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `[*] -> created` | Server (`API`) | Yes (`live_sessions`) | Yes | N/A | None |
| `created -> camera_permission_required` | Client | No (UI state) | Yes | Yes | Never auto-call `getUserMedia()` on mount |
| `camera_permission_required -> camera_initialising` | Client | No | Yes | Yes | Request stream only inside click handler |
| `camera_initialising -> ready` | Client | No | Yes | Yes | Store negotiated track settings |
| `camera_initialising -> failed` | Client -> Server | Yes (reason) | No | Start new camera attempt | Stop partial tracks; offer file-picker fallback |
| `ready -> starting -> running` | Server (`CAS`) | Yes (`started_at`, `running`) | Yes | Retry `/start` if transient `503` | Warm worker `ModelCache`; bind `live_stream_slot_0` |
| `running -> paused` | Client + Server | Yes (`event`) | Yes | Yes (`/resume`) | Pause scheduler; release `waitingSlot` bitmaps; keep camera preview selectable (or stop per setting) |
| `paused -> running` | Client + Server | Yes (`event`) | Yes | N/A | Reset gap counter so tracker marks discontinuity cleanly |
| `running -> degraded` | Client/Worker/Server | Yes (`warning` event) | Auto-recovers | Retry / lower target FPS | Emit explicit cause (`queue_drop`, `quality_fail`, `worker_lag`, `camera_unplugged`) |
| `running -> reconnecting` | Client / Server | Server holds `30s` lease | Yes | Manual Retry if `>30s` | Pause frame push; run WS backoff + `?after_seq=` |
| `reconnecting -> expired` | Server watchdog | Yes (`ended_at`, `expired`) | No | Create new session | Close sockets (`4008`), finalize partial summary, free worker slot |
| `* -> stopping -> completed` | Server (`CAS`) | Yes (`summary_json`, `ended_at`) | No (final) | View summary / Start new | Client `.stop()` all tracks & `.close()` all bitmaps; worker clears session tracker & transient frame buffer |
| `running -> cancelled` (incl. `DELETE /devices/:id`) | Server / User | Yes (`ended_at`, `cancelled`) | No (final) | Start new session | Immediate socket close (`4003`), track release, slot release |

### Unexpected Browser Close (`pagehide` / Tab Crash)
1. Client `pagehide` handler synchronously stops all `MediaStreamTrack`s, closes active bitmaps, and attempts `navigator.sendBeacon('/api/v1/live-sessions/:id/stop')`.
2. If crash/power-loss prevents beacon delivery, server heartbeat watchdog detects missing client ping after `30 s`, transitions `running -> expired`, flushes session summary metrics collected so far, and releases worker stream resources safely.
