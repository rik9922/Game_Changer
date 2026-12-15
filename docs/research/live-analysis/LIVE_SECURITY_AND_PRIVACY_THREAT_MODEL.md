# Live Streaming Security & Privacy Threat Model (Part 14)

**Phase:** `P43` (`Phase 2`)  
**Security Posture Reference:** Preserves `docs/agent/SECURITY_PRIVACY.md` (`P03` RBAC/CSRF, `P06`/`P24` QR device pairing, `P15` media quarantine) and `docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md`.

---

## 1. Threat Matrix (`21` Part 14 Threat Vectors)

| # | Threat Vector | Attack / Failure Scenario | Server-Side & Runtime Mitigation | Audited Action / Evidence |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Camera permission hijack** | Page quietly invokes `getUserMedia()` on mount | Strictly forbidden; `camera_permission_required` requires direct user gesture + `aria-live` indicator | `POC-01` & E2E check |
| 2 | **Insecure context leakage** | Plain HTTP LAN (`http://192.168.x.x`) breaks WebCrypto/camera or exposes LAN frames in clear | Enforce `mkcert` LAN TLS (`https://<lan-ip>`) + show file-picker fallback if `!window.isSecureContext` | `CAMERA_CAPTURE_AND_LAN_HTTPS.md` |
| 3 | **LAN HTTPS MITM** | Untrusted rogue certificate on local Wi-Fi | Device trusts workstation `mkcert` root CA manually; mobile companion pins same origin | TLS setup script |
| 4 | **WebSocket authentication bypass** | Unauthenticated WS client subscribes to `/live-sessions/:id/events/ws` or `/media/ws` | Validate session cookie (browser) or short-lived session-bound `stream-token` + `devtok_` hash lookup at WS upgrade before handshake | HTTP 401/403 pre-upgrade rejection |
| 5 | **Future WebRTC auth spoof** | Rogue peer answers ICE SDP offer if WebRTC ever added later | Signed per-session peer token bound to `session_id` + `workspace_id`; DTLS-SRTP required (WebRTC currently deferred per `ADR-015`) | Deferred gate |
| 6 | **Cross-Site WebSocket Hijacking / CSRF** | Malicious external origin opens cookie-authenticated WS | Reuse existing strict Origin allowlist check in `origin.ts` + CSRF token on POST/PATCH/DELETE control routes | `origin.test.ts` pattern |
| 7 | **Session token / role escalation** | Paired companion (`devtok_`) tries admin endpoints or reads other workspaces' live sessions | `devtok_` Bearer strictly scoped to `workspace_id`, `device_id`, and upload/session-media paths only (never admin/RBAC) | `live_session.access_denied` audit |
| 8 | **Frame flooding / WS DoS** | Compromised client sends 1,000 frames/sec to crash node | Hard `2 MiB` WS `maxPayload`; latest-frame slot drops unstarted backlog (`O(1)` RAM); close `1009`/`1008` on abuse burst | `POC-02` / `POC-04` burst test |
| 9 | **Malformed frame payload / parser bomb** | Crafted corrupt JPEG headers crash `cv2.imdecode` or spike RAM | Check magic bytes (`FFD8FF`/`RIFF WEBP`), `max_pixels` resize cap (`<= 1280x720`), catch decode exceptions safely, auto-close after 10 consecutive bad frames | Worker invalid decode tests |
| 10 | **Oversized recorded video** | Operator leaves `MediaRecorder` running indefinitely | Enforce existing `MAX_VIDEO_DURATION_MS` (`60 s`) or workspace quota + chunk size limits (`P04`/`P15`) | P15 quota check |
| 11 | **16 GB M5 RAM exhaustion** | Concurrent live stream + neural training exhausts unified memory -> swap death | Enforce `ADR-018` `heavy_compute_slot_0` vs `live_stream_slot_0` arbitration + Python RSS cap `2048 MB` | `p30-chaos-recovery` extension |
| 12 | **Unauthorised workspace access** | Logged-in user from Workspace B requests Workspace A `live_sessions/:id` | Every REST/WS handler resolves `memberships` (`active`) for target project's `workspace_id` -> `403 FORBIDDEN` | Cross-workspace isolation tests |
| 13 | **Cross-workspace event eavesdropping** | Wildcard subscription or stale WS room leaks detections | Event hub keyed strictly by verified `(workspace_id, session_id)` verified at upgrade | Multi-tenant WS test |
| 14 | **Revoked device continues streaming** | Admin runs `DELETE /devices/:deviceId` mid-session | Deletion hook immediately notifies Media & Control WS registry -> `socket.close(4003, 'DEVICE_REVOKED')` & transitions session | `device.revoked` + `4003` close test |
| 15 | **Expired session replay** | Client tries `/start` or WS attach on `completed`/`expired` session | Server CAS refuses terminal states (`409 SESSION_NOT_ACTIVE`); stream tickets expire with session | Terminal-state rejection tests |
| 16 | **Browser crash orphaned camera/worker** | Tab killed mid-session leaves server worker active | `pagehide` fires `sendBeacon('/stop')`; server `30 s` missing heartbeat watchdog expires session cleanly | Watchdog timeout test |
| 17 | **Worker process crash / restart** | Python worker OOMs or restarts cleanly | API marks active session `degraded` -> `paused/failed` honestly; never loops stale counts; restarts clean | Chaos recovery test |
| 18 | **Unintended raw stream persistence** | Live frames secretly saved to disk or dataset | Raw frames NEVER written to disk or `media_assets`; only explicit `Save Snapshot` / `Record Clip` enter P15 quarantine (`ADR-019`) | Retention policy verification |
| 19 | **Private metadata / token log leaks** | Raw JPEG bytes, `devtok_`, or cookies logged on error | Structured OTel/Fastify logger redacts headers/tokens and logs only numeric `seq`/`byte_size`/`latency_ms` + `correlation_id` | Redaction assertions + `gitleaks` |
| 20 | **IndexedDB offline exposure** | Cached sensitive frames remain unencrypted on shared browser | Do NOT cache raw video streams in IndexedDB; cache only session metadata/summaries + explicit pending snapshots cleared on sync | Storage audit |
| 21 | **Audit trail omission or tampering** | Privileged config changes or session revocations go unlogged | Record `live_session.{created,started,paused,stopped,snapshot_promoted,revoked,expired}` in append-only `audit_events` | DB audit integration check |
