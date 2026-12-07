# Phase Completion Report — `P05` Camera Capture

- **Phase ID:** `P05`
- **Phase Name:** Camera Capture
- **Status:** `READY_FOR_REVIEW`
- **Pre-change Baseline Commit:** `8e641019a60df624c2b6e060525a9e8e8274e8a5` (`main`)

---

## 1. Implementation Summary

Implemented `P05 — Camera Capture` (`M05`) on top of the verified `P04` media storage and ingestion pipeline without adding breaking DB migrations (using the existing `capture_sessions` table and `media_assets.capture_session_id` column from `0001_initial_core.sql`) and without regressing `P00`–`P04`:

- Extended `packages/api-contracts/src/media.ts` with `CreateCaptureSessionRequestSchema`, `EndCaptureSessionRequestSchema`, `CaptureSessionSchema`, `CaptureSessionListResponseSchema`, `FinalizeUploadRequestSchema`, and optional `capture_session_id` on `MediaAssetSchema`.
- Added `apps/api/src/modules/media/capture-sessions.routes.ts` and registered it in `apps/api/src/app.ts`, providing authenticated, role-enforced endpoints to start (`POST /api/v1/projects/:projectId/capture-sessions`), list (`GET /api/v1/projects/:projectId/capture-sessions`), and idempotently end (`POST /api/v1/capture-sessions/:sessionId/end`) capture sessions with audit trail logging.
- Updated `POST /api/v1/uploads/:uploadId/finalize` and `serializeAsset` in `apps/api/src/modules/media/media.routes.ts` to validate optional `capture_session_id` against the upload's workspace/project before finalizing, attach it to `media_assets.capture_session_id`, and log it in `media.asset.ingested`.
- Created `apps/web/src/camera/camera-utils.ts` implementing camera capability detection, MIME negotiation for `MediaRecorder`, structured error classification (`PERMISSION_DENIED`, `NO_CAMERA_FOUND`, `CAMERA_BUSY`, `CONSTRAINTS_UNSUPPORTED`, `INSECURE_CONTEXT`), resilient `stopMediaStream()` track cleanup, and non-destructive client-side frame quality diagnostics (`low_resolution`, `underexposed`, `overexposed`, `blur`).
- Created accessible `apps/web/src/camera/CameraCapturePanel.tsx` and mounted it in `apps/web/src/App.tsx` (hidden for `viewer` role): explicit user activation only (never auto-starts on mount), `aria-live="polite"` status indicator (`CAMERA OFF` / `CAMERA ACTIVE` / `RECORDING`), camera device selector + front/rear switch, lossless PNG still capture, bounded 60s video recording, retake/discard/save preview with `<progress>`, fallback `<input type="file" capture="environment">`, and strict track/session release on stop, project switch, `pagehide`, and unmount.
- Added optional LAN HTTPS support in `apps/web/vite.config.ts` (`VITE_HTTPS_CERT` / `VITE_HTTPS_KEY`), `dev:lan` script in `apps/web/package.json`, `scripts/dev/setup-lan-https.sh`, and `docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md`.

## 2. Files Changed

| File | Action | Purpose |
| :--- | :--- | :--- |
| `packages/api-contracts/src/media.ts` | Modified | Added capture session & upload finalize request schemas + optional `capture_session_id` on `MediaAssetSchema` |
| `packages/api-contracts/test/contracts.test.ts` | Modified | Added unit tests for `CreateCaptureSessionRequestSchema`, `CaptureSessionSchema`, `CaptureSessionListResponseSchema`, and `FinalizeUploadRequestSchema` |
| `apps/api/src/modules/media/capture-sessions.routes.ts` | Created | `POST/GET /api/v1/projects/:projectId/capture-sessions` and `POST /api/v1/capture-sessions/:sessionId/end` |
| `apps/api/src/modules/media/media.routes.ts` | Modified | Validated & stored `capture_session_id` on finalize and exposed it in asset serialization |
| `apps/api/src/app.ts` | Modified | Registered `captureSessionRoutes` |
| `apps/api/test/capture-sessions.integration.test.ts` | Created | Integration tests for session lifecycle, asset linkage, cross-project/workspace isolation, auth, viewer `403`, and audit events |
| `apps/web/src/lib/api.ts` | Modified | Added capture session API client helpers and extended `uploadProjectFile` with `UploadFileOptions` (`captureSessionId`, dimensions, `capturedAt`, `metadata`, `onProgress`) |
| `apps/web/src/camera/camera-utils.ts` | Created | Capability check, error mapping, MIME selection, track cleanup, filename builder, and read-only quality analysis |
| `apps/web/src/camera/CameraCapturePanel.tsx` | Created | Accessible React camera capture UI component with still/video preview, warnings, and fallback picker |
| `apps/web/src/App.tsx` & `apps/web/src/styles.css` | Modified | Integrated `CameraCapturePanel` for non-viewer roles and added capture/focus/coarse-pointer styles |
| `apps/web/test/camera-utils.test.ts` | Created | Unit tests for error classification, MIME selection, track stop cleanup, quality diagnostics, and filenames |
| `apps/web/vite.config.ts` & `apps/web/package.json` | Modified | Added optional `VITE_HTTPS_CERT`/`VITE_HTTPS_KEY` HTTPS config, `dev:lan` script, and `@types/node` |
| `scripts/dev/setup-lan-https.sh` | Created | Executable `mkcert` helper generating gitignored `certs/` LAN SAN certs |
| `docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md` | Created | Capture privacy/lifecycle guarantees, `mkcert` LAN HTTPS runbook, and verification matrix |
| `implementation/status/PHASE_STATUS.md` | Modified | Set `P04` to `ACCEPTED` and `P05` to `READY_FOR_REVIEW` |
| `implementation/evidence/phase-05/PHASE_05_COMPLETION_REPORT.md` | Created | Section 10 completion report |

## 3. Acceptance Criteria

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Capture works on target Mac browser (synthetic stream verification) | `PASS (synthetic Chrome fake-device stream)` | Headless Chrome with `--use-fake-device-for-media-stream` verified no auto-start, explicit **Start Camera** (`CAMERA ACTIVE · fake_device_0`), PNG still capture & preview, **Save to Project**, `Verify SHA-256` intact, WebM clip recording & save, and **Stop Camera** releasing `srcObject` cleanly. |
| Capture works on interactive Mac laptop camera & physical mobile device/browser over LAN HTTPS | `NOT TESTED` | Physical `MacBook Air Camera` macOS TCC permission prompt and physical phone browser capture over LAN HTTPS require owner interactive execution (`mkcert -install` + `scripts/dev/setup-lan-https.sh`) and real mobile hardware. |
| Permissions and camera errors handled gracefully with fallback picker | `PASS` | `camera-utils.test.ts` tests `NotAllowedError`, `NotFoundError`, `NotReadableError`, `OverconstrainedError`, `SecurityError`, and insecure origin classification; `CameraCapturePanel` surfaces structured alert + emphasized `<input type="file" capture="environment">` fallback. |
| Captured media stored via existing `P04` ingestion system with original integrity preserved | `PASS` | Headless Chrome E2E + `capture-sessions.integration.test.ts` verify PNG still & WebM video clips ingest via `/uploads` -> chunks -> `/finalize` with `capture_session_id` linked and `GET /assets/:id/verify` `valid: true`; `analyzeImageQuality` verified not to mutate pixel buffer. |
| Camera resources released when no longer required | `PASS` | `camera-utils.test.ts` verifies `stopMediaStream()` calls `stop()` on every track even when a track throws; `CameraCapturePanel` releases tracks & closes capture session on Stop Camera, project change, `pagehide`, and unmount; Chrome E2E confirms `srcObject === null` after Stop Camera. |

## 4. Testing Results

| Test Category | Result | Evidence |
| :--- | :--- | :--- |
| Unit testing | `PASS` | `api-contracts`: 7/7; `apps/web`: 6/6 (`smoke.test.ts` + `camera-utils.test.ts`); `apps/api` unit suites + Python `pytest`: 2/2 |
| Integration testing | `PASS` | `capture-sessions.integration.test.ts` (3/3) + `media-ingestion` (3/3), `identity-workspace` (2/2), `api` (3/3), `runtime-lifecycle` (4/4) — 29/29 tests across 9 files in `apps/api` |
| API / contract testing | `PASS` | All 7 TypeBox contract tests + live `/health/live`, `/health/ready` (`200`) during runtime & E2E verification |
| End-to-end (Browser UI) | `PASS (synthetic Chrome)` / `NOT TESTED (physical Mac/mobile)` | Headless Chrome (`--use-fake-ui-for-media-stream --use-fake-device-for-media-stream`) executed full login -> Start Camera -> still capture -> Save -> Verify SHA-256 -> clip record -> Save -> Stop Camera -> cleanup with 0 page errors and 0 unexpected HTTP errors |
| Regression testing | `PASS` | `just check && pnpm db:status` exited `0` (Biome 66 files, 3 package builds + typechecks, 42 JS/TS tests, Python `ruff`/`pyright`/2 `pytest` tests, `gitleaks` 0 leaks) |
| Security testing | `PASS` | Viewer `403`, unauthenticated `401`, cross-project & cross-workspace `capture_session_id` rejected `404` without corrupting open uploads, `gitleaks` scanned commits with 0 leaks |
| Performance testing | `NOT TESTED` | High-resolution sustained capture & 16 GB worker benchmarks scheduled in `P08` |

## 5. Previously Accepted Functionality

- `P00`–`P04` (repo hygiene, `just check`, API/PostgreSQL startup/shutdown, session/CSRF/roles/audit, chunked uploads, SHA-256 verification, orphan reconciliation) — all regression suites ran cleanly (`just check` exit `0`, plus `scripts/dev/start.sh` -> `health.sh` -> `stop.sh`).

## 6. Data and Security

- Reuses existing `capture_sessions` and `media_assets.capture_session_id` columns from `0001_initial_core.sql` (`0001` and `0002` unmodified; `Pending (0)`).
- Live camera access is gated by explicit user button click and secure context check (`isSecureContext`); `mkcert` CA trust (`mkcert -install`) was intentionally not executed automatically so macOS Keychain is not modified without interactive owner action.
- Both synthetic media assets created during the Chrome E2E verification run were deleted through the UI afterward.

## 7. Performance

- `analyzeImageQuality()` uses bounded odd-step pixel sampling (`max dimension / 320`) on read-only `ImageData` and writes lossless `image/png` through browser native `canvas.toBlob()`. Video recording enforces a 60s cap (`MAX_VIDEO_DURATION_MS = 60_000`) and streams in 1 MiB chunks (`uploadProjectFile`).

## 8. Known Limitations

- Real physical camera hardware capture (`MacBook Air Camera` permission dialog) and mobile Safari/Chrome capture over Wi-Fi LAN (`https://<lan-ip>:5173`) are `NOT TESTED` in automated headless verification and await manual owner verification per `docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md`.
- Interactive fallback file-picker upload in `<CameraCapturePanel>` was verified at the component/API contract level (via `uploadProjectFile` and `capture-sessions.integration.test.ts`), not clicked with a mobile OS camera sheet.
- `apps/web` TypeScript & Vite production build warns about nothing and outputs `dist/assets/index-DfoJp8au.js` (`256.30 kB`).

## 9. Risks and Blockers

- Active risk register in `implementation/risks/RISK_REGISTER.md`.
- Mobile live camera testing requires the human operator to run `mkcert -install`, `bash scripts/dev/setup-lan-https.sh`, and trust `$(mkcert -CAROOT)/rootCA.pem` on the test phone before unlocking `P06` LAN transfer testing.

## 10. Recovery Procedure

- Code rollback: `git revert` back to `8e641019a60df624c2b6e060525a9e8e8274e8a5`.
- Database state: no new migration was added in `P05`; `0001_initial_core.sql` and `0002_media_derivatives.sql` remain backward-compatible.

## 11. Final Recommendation

- **Recommendation:** `READY_FOR_REVIEW`
- **Human approval requested:** `YES` (please run quick manual check with `MacBook Air Camera` and/or phone over LAN HTTPS if desired before approving `P05`)
- **Next phase:** `P06 — Device Pairing & Wireless Transfer` is **LOCKED** until explicit owner approval of `P05`.
