# Live Control, Media & Event Stream Protocol (Part 5.4, 5.5 & 5.6)

**Phase:** `P43` (`Phase 2`)  
**Convention Alignment:** Matches `/api/v1` Fastify + TypeBox (`@sinclair/typebox`) + `ErrorEnvelopeSchema` + existing cookie/CSRF/device-Bearer auth patterns.  
*Note: Spec only — implementation belongs to Phases 7–11 (`P48`–`P52`).*

---

## 1. Control Plane REST Endpoints (`/api/v1`)

| Method & Path | Auth & RBAC Scope | Behaviour & Idempotency |
| :--- | :--- | :--- |
| **`POST /api/v1/projects/:projectId/live-sessions`** | Cookie+CSRF OR `devtok_` Bearer; workspace `member`/`admin`/`owner` | Supports `Idempotency-Key`. Validates Task Pack exists, `live.supports_live_input === true`, optional active `calibration_profile_id` belongs to project/device, and checks M5 slot availability (`409` if training busy). Audits `live_session.created`. |
| **`GET /api/v1/projects/:projectId/live-sessions`** | Workspace `viewer`+ | Cursor-paginated session history (`created_at DESC`, status, Task Pack version, summary totals). |
| **`GET /api/v1/live-sessions/:sessionId`** | Workspace `viewer`+ (or owning `devtok_`) | Returns full authoritative session state, config, runtime placement, calibration link, and current sequence high-water mark. |
| **`POST /api/v1/live-sessions/:sessionId/start`** | `member`+ or owning `devtok_` | CAS transition `ready -> starting -> running`; issues stream lease & opens worker slot (`409` if worker down). |
| **`POST /api/v1/live-sessions/:sessionId/pause`** | `member`+ or owning `devtok_` | Transition `running / degraded -> paused`; keeps session metadata open, clears in-flight frames. |
| **`POST /api/v1/live-sessions/:sessionId/resume`** | `member`+ or owning `devtok_` | Transition `paused / reconnecting -> running`; resets tracker gap timer honestly. |
| **`POST /api/v1/live-sessions/:sessionId/stop`** | `member`+ or owning `devtok_` | Transition `-> stopping -> completed`; finalizes immutable summary metrics & audits `live_session.completed`. Accepts `navigator.sendBeacon` or standard fetch w/ CSRF. |
| **`PATCH /api/v1/live-sessions/:sessionId/config`** | `member`+ | Updates **only** Task Pack schema-validated live parameters (e.g., `target_fps <= pack.max_fps`, overlay filters) without altering model/pack version mid-session. |
| **`GET /api/v1/live-sessions/:sessionId/summary`** | `viewer`+ | Returns final (or interim snapshot) `live.session_summary.v1` including provenance, versions, quality stats, and abstention counts. |
| **`GET /api/v1/live-sessions/:sessionId/events`** | `viewer`+ | Paginated/cursor (`after_seq`, `limit <= 200`) retrieval of persisted milestone events & alerts. |
| **`POST /api/v1/live-sessions/:sessionId/snapshots`** | `member`+ or owning `devtok_` | Explicitly uploads a user-captured still PNG/JPEG into P15 `media_assets` (`quarantined -> verified -> ready`) with `capture_context.live_session_id` + frame telemetry provenance. |

**Rate Limits & Security:** Create `20/min`, State transitions `60/min`, Replay `120/min`; origin validation + strict project/workspace membership checks (`403 FORBIDDEN` on cross-workspace access); standard `ErrorEnvelopeSchema` (`{ error: { code, message, request_id } }`).

---

## 2. Media Plane Binary WebSocket (`GET /api/v1/live-sessions/:sessionId/media/ws`)

- **Authentication & Handshake:**
  - Browser workstation: existing Origin-checked session cookie auth.
  - Paired mobile companion: scoped short-lived stream ticket issued by `POST /api/v1/live-sessions/:sessionId/stream-token` (or validated `devtok_` + session check at upgrade — avoids putting long-lived tokens in URL query strings!). Rejects revoked devices immediately (`4003 DEVICE_REVOKED`).
- **Binary Packet Framing (`Client -> API -> Worker`):**
  - `[4 bytes uint32BE header_length][header_length bytes UTF-8 JSON FramePayload][encoded frame bytes]`
  - Max header size `8 KB`; max total binary frame `2 MiB` (close code `1009` on abuse).
- **Part 5.5 Frame Payload Envelope (`live.frame.v1`):**
```jsonc
{
  "schema_version": "live.frame.v1",
  "session_id": "lsn_01...",
  "stream_id": "str_01...",
  "seq": 142,
  "capture_ts_ms": 1765809600123.4,
  "monotonic_ms": 48210.2,
  "device_id": "dev_01... | null",
  "camera_label": "FaceTime HD Camera",
  "width": 640,
  "height": 480,
  "rotation_deg": 0,
  "mime_type": "image/jpeg",
  "task_pack_id": "particle-inspection",
  "task_pack_version": "0.2.0",
  "calibration_profile_id": "cal_01... | null",
  "client_quality_hint": { "mean_luminance": 142.1, "sharpness_var": 88.4 }
}
```
  *Never accepted from client:* filesystem paths, authoritative approval status, model overrides, or claimed physical scales (`jobs.service.ts` calibration verification rules apply server-side).
- **Flow-Control ACK (`Server -> Client` over Media WS):**
  `{ "type": "frame_ack", "seq": 142, "accepted": true, "dropped_superseded": 1, "worker_queue_depth": 1, "server_rx_ms": 1765809600129 }`

---

## 3. Event Plane Sequenced WebSocket (`GET /api/v1/live-sessions/:sessionId/events/ws?after_seq=N`)

- Mirrors existing `TransferEventHub` pattern: monotonically increasing `event_seq` per session; supports `?after_seq=N` catch-up from ring buffer (`maxHistory = 200`) + latest state snapshot on reconnect; JSON text frames only.
- **Event Types:** `session.state`, `live.frame_result`, `live.metrics_window`, `live.alert`, `live.quality_warning`, `live.error`.

### Part 5.6 Live Result Envelope (`live.result.v1`)
```jsonc
{
  "schema_version": "live.result.v1",
  "session_id": "lsn_01...",
  "event_seq": 310,
  "frame_seq": 142,
  "capture_ts_ms": 1765809600123.4,
  "completed_ts_ms": 1765809600168.1,
  "task_pack_id": "particle-inspection",
  "task_pack_version": "0.2.0",
  "model_version": "opencv-particle-watershed-baseline@0.1.0",
  "coordinate_space": "pixel", // or "planar_mm" ONLY when server-verified
  "calibration_profile_id": null,
  "evidence_taxonomy": "model_derived", // "observed" | "model_derived" | "calibrated_physical"
  "quality_flags": [],
  "abstained": false,
  "abstention_reasons": [],
  "current_frame": {
    "detection_count": 18,
    "detections": [
      {
        "track_id": 7,
        "track_state": "active",
        "class_label": "grain",
        "confidence": 0.91,
        "confidence_basis": "heuristic_score",
        "bbox_norm": [0.12, 0.24, 0.08, 0.07],
        "measurements": { "area_px": 412, "unit": "px2", "uncertainty": null }
      }
    ]
  },
  "session_aggregate": {
    "active_tracks": 18,
    "unique_session_count": 18,
    "counting_semantics": "stationary_bench",
    "repeated_observations": 124
  },
  "timings_ms": { "decode": 1.2, "preprocess": 0.8, "inference": 41.2, "postprocess": 1.5, "worker_total": 44.7 }
}
```

---

## 4. Expand-Only Persistence Blueprint (`0022_live_analysis_sessions.sql` — Spec Only)

- **`live_sessions`:** `id`, `workspace_id`, `project_id`, `device_id`, `created_by_user_id`, `task_pack_id`, `task_pack_version`, `task_pack_manifest_hash`, `model_deployment_id` (`ON DELETE RESTRICT`), `calibration_profile_id` (`ON DELETE RESTRICT`), `processing_location`, `status` (CHECK 14 states), `config_json`, `summary_json`, `started_at`, `ended_at`, `last_heartbeat_at`, `created_at`.
- **`live_session_events`:** `id`, `session_id` (`ON DELETE CASCADE`), `event_seq`, `event_type`, `severity`, `payload_json`, `occurred_at`, UNIQUE `(session_id, event_seq)`. (Stores milestones/alerts/sampled metric windows — **never** 30 FPS raw detection dumps.)
- **`live_session_snapshots`:** `id`, `session_id` (`ON DELETE RESTRICT`), `media_asset_id` (`ON DELETE RESTRICT`), `frame_seq`, `capture_ts_ms`, `result_snapshot_json`, `created_by_user_id`, `created_at`.
