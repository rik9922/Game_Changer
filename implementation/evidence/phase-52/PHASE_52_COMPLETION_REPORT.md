# Section 10 Phase Completion Report — Phase `P52` (`Phase 11`: Mobile-to-Workstation Live Streaming & Studio Live Stream Integration)

- **Phase ID:** `P52` (Master Directive `Phase 11`: Mobile-to-Workstation Live Streaming & Studio Live Stream Integration)
- **Status Classification:** **`READY_FOR_REVIEW`** *(only human project owner can mark `ACCEPTED`)*
- **Date:** 2026-12-16
- **Zero Regressions Enforced:** Preserved all `53` routes, all `0.1.0` Task Pack version IDs, all `22` SQL migrations (`0001`–`0022`), all `P45`/`P47`/`P48`/`P51` data contracts and UI harness test hooks, and all `P00`–`P51` accepted/verified baselines.

---

## 1. Delivered Behavior & Files Changed

1. **Device-Authenticated Live REST Helpers & Session Records**:
   - [`apps/web/src/lib/api.ts`](../../../apps/web/src/lib/api.ts): Added optional `deviceToken?: string` (`Authorization: Bearer <devtok_>`, `credentials: 'omit'`, bypassing cookie CSRF headers) to all Live Control Plane helpers (`createLiveSession`, `listProjectLiveSessions`, `getLiveSession`, `startLiveSession`, `pauseLiveSession`, `resumeLiveSession`, `stopLiveSession`, `sendLiveHeartbeat`, `updateLiveSessionConfig`, `getLiveSessionSummary`, `listLiveSessionEvents`, `issueLiveStreamTicket`, `promoteLiveSnapshot`).
   - [`apps/web/src/live/liveSessionMachine.ts`](../../../apps/web/src/live/liveSessionMachine.ts): Widened `LiveTelemetryMetrics['sourceMode']` to include `'live_worker_stream'` and added optional `deviceId?: string | null` and `serverBacked?: boolean` fields to `LiveSessionRecord`.

2. **WebSocket Streaming Client & Worker-to-Overlay Mapper ([`apps/web/src/live/liveStreamClient.ts`](../../../apps/web/src/live/liveStreamClient.ts))**:
   - `buildLiveWsUrl` & `encodeLiveFramePacket`: Constructs `ws:` / `wss:` endpoints cleanly and serializes binary `live.frame.v1` packets (`[4-byte UInt32BE header length][UTF-8 JSON header][JPEG image bytes]`).
   - `mapLiveResultToUiOverlay`: Maps `LiveResultEnvelopeV1Contract` into `LiveOverlayCanvas` bounding boxes (`heuristic` vs `calibrated` confidence, `primary`/`foreign`/`warning` category styling), calibrated `planar_mm` uncertainty vs uncalibrated `px` basis, abstention flags, and tracking degradation states.
   - `LiveStreamClient`: Manages parallel `/events/ws?after_seq=N` and `/media/ws` channels, keeps transient `live.frame_result` (`lrt_*`) sequence numbers isolated from persistent DB `afterSeq` cursor tracking, automatically stops both sockets cleanly without reconnect loops on `4003 DEVICE_REVOKED` or `4008 SESSION_EXPIRED`, isolates `4009` media pauses while keeping `/events/ws` connected, and handles transient `1006` disconnects with exponential backoff and `refreshTicket()` token renewal.

3. **Mobile Companion Live Streaming ([`apps/web/src/devices/MobileLiveStreamPanel.tsx`](../../../apps/web/src/devices/MobileLiveStreamPanel.tsx) & [`apps/web/src/devices/MobileCompanionView.tsx`](../../../apps/web/src/devices/MobileCompanionView.tsx))**:
   - Added `Live Stream (LAN)` / `Still / Clip Upload` mode switcher inside the Capture tab of `MobileCompanionView` while preserving all existing pairing, upload queue, and `Still / Clip Upload` workflows.
   - Built `MobileLiveStreamPanel` with built-in compatible live Task Pack selector (`particle-inspection`, `baseline-inspection`, `sample-color-stats`), target FPS cap (`1`–`8` FPS), rear/front lens selection, visible LAN privacy notice, explicit consent-gated **`Start Mobile Camera`**, **`Start Live Stream`** (`CameraFrameScheduler` `maxQueue=1` + `LiveStreamClient` + `15 s` heartbeat), **`Pause` / `Resume`**, **`Save Snapshot`** (P15 quarantine promotion via `/snapshots`), **`Stop Live Stream`** (with `IndexedDB` `liveOfflineStore` outbox fallback if offline), `pagehide`/unmount camera cleanup, and immediate camera hardware stop + session token wipe on `4003 DEVICE_REVOKED`.

4. **Desktop Live Studio Server & Remote Monitoring Integration ([`apps/web/src/live/LiveAnalysisStudioPage.tsx`](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx))**:
   - Updated `LiveSetupPreflightPage` to create authoritative PostgreSQL `lsn_*` sessions via `createLiveSession` when a workspace project is selected (with clean offline/unassigned fallback), cache metadata via `cacheLiveSessionSummary`, and replace the `(LAN Streaming P52)` device source label placeholder.
   - Updated `LiveWorkspacePage` to hydrate direct-URL server sessions (`getLiveSession`), drive `Start Live Analysis` through `CameraFrameScheduler` (`frame.close()` resource disposal) and `LiveStreamClient` (`media_and_events`), support remote paired mobile stream observation (`events_only` on `/events/ws`), sync Pause/Resume/Snapshot/Stop with PostgreSQL (`liveOfflineStore` fallback on network loss), maintain `resultAgeMs` freshness timing, and retain all `P47` UI Harness controls untouched.

5. **Unit & API Integration Coverage**:
   - Created [`apps/web/test/phase11-mobile-live-streaming.test.tsx`](../../../apps/web/test/phase11-mobile-live-streaming.test.tsx) (`3` test suites covering URL/packet encoding, overlay mapping, `MockWebSocket` `afterSeq` isolation, `1006` backoff reconnect + `refreshTicket`, permanent termination on `4003`/`4008`, `4009` media pause isolation, and `MobileLiveStreamPanel` SSR safety).
   - Extended [`apps/api/test/p51-live-control-plane.integration.test.ts`](../../../apps/api/test/p51-live-control-plane.integration.test.ts) to verify persisted `device_revoked` `cancelled` event delivery, immediate `4003` close on reconnect attempts with an old stream ticket after device deletion, and `401` rejection on `/stream-token` with a revoked `devtok_` Bearer token.

---

## 2. Section 10 Gate Classification

| Criterion | Status | Notes |
| :--- | :--- | :--- |
| Device Bearer authentication on Live REST & WS helpers | `PASS` | `apps/web/src/lib/api.ts` + `liveStreamClient.ts`; tested in `p51-live-control-plane.integration.test.ts` (`401` after revocation) |
| WebSocket `LiveStreamClient` (`live.frame.v1`, `?after_seq`, `1006` backoff, `4003`/`4008` permanent termination) | `PASS` | `phase11-mobile-live-streaming.test.tsx` (`3/3` tests passing) |
| Mobile Companion `Live Stream (LAN)` UI + `Still / Clip Upload` mode preservation | `PASS` | `MobileLiveStreamPanel.tsx` + `MobileCompanionView.tsx`; `phase7-mobile-companion.test.tsx` (`2/2`) + `phase11` SSR passing |
| Live Studio server preflight, workstation live streaming, remote mobile event monitoring & P15 snapshot sync | `PASS` | `LiveAnalysisStudioPage.tsx`; `phase6-live-analysis-ux.test.tsx` (`5/5`) + `phase7-frame-scheduler.test.ts` (`6/6`) passing |
| Full format, build, typecheck, Vitest, Ruff, Pyright, Pytest & security gate | `PASS` | Verified after final edit (`just check` + `just security-full` exited `0`) |
| Physical mobile hardware LAN validation (real iOS Safari / Android Chrome device over Wi-Fi + `mkcert` HTTPS) | `BLOCKED_BY_EXTERNAL_INPUT` | Workstation simulation & WS revocation verified automatically; requires human operator with physical mobile hardware on local LAN |

---

## 3. Physical Mobile LAN Verification Checklist (Owner Execution Required)

1. Ensure local HTTPS (`mkcert`) or localhost trust is active (`just dev` / local stack running) and PostgreSQL has `22` migrations applied.
2. Open **Devices & Pairing** (`/devices`) on desktop, generate a workspace pairing QR code, and scan/open the `/pair?pair=...` link from an iOS Safari or Android Chrome phone on the same Wi-Fi LAN.
3. Complete pairing, switch to the mobile **Capture** tab -> **Live Stream (LAN)**, grant permission via **Start Mobile Camera**, and tap **Start Live Stream** at `2 FPS`.
4. Confirm detections and unique track counts update on both the phone preview overlay and the desktop **Live Studio** (`/live/session/<sessionId>` -> **Connect Remote Mobile Stream**).
5. Tap **Save Snapshot** on mobile and verify the promoted `MediaAsset` appears quarantined-then-`ready` inside the project Media Library.
6. Revoke the paired phone from desktop **Devices** (`DELETE /api/v1/devices/:id`) while streaming and confirm the mobile phone camera stream halts immediately (`DEVICE_REVOKED`) and returns to the pairing screen.

---

## 4. Post-Audit Verified Addendum (2026-12-16)

- Fixed built-in Task Pack version literals (`'1.0.0'` -> `'0.1.0'`) across `MobileLiveStreamPanel.tsx` and `LiveAnalysisStudioPage.tsx` so session creation matches seeded `pack.json` versions (`phase11-mobile-live-streaming.test.tsx` verifies all presets match `'0.1.0'`).
- Wired remaining `P51`–`P52` endpoints across `/live`, `/live/session/$sessionId`, `/summary`, `/live/sessions`, and `/live/sessions/$sessionId`: `syncPendingLiveOps` offline flush on mount/`online`, `listProjectLiveSessions` merge + **"Monitor Live Stream →"**, `updateLiveSessionConfig` on FPS change, `getLiveSessionSummary`, and `listLiveSessionEvents` timeline hydration.
