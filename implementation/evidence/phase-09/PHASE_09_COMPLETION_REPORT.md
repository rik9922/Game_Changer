# Phase 09 Completion Report — Calibration & Measurement (`M09`)

**Phase ID:** `P09`  
**Phase Name:** Calibration & Measurement (`M09`)  
**Status:** `READY_FOR_REVIEW`  
**Git Base Commit (`P08`):** `db1b2d0be787bfc4263d929d811670469de9833e` (`main`)

---

## 1. Implementation Summary

Delivered the `M09` Calibration & Measurement vertical slice across database schema, shared TypeBox contracts, TypeScript API geometry & uncertainty math, REST endpoints, Python/OpenCV worker calibration primitives, Web Calibration UI, documentation, and verification suites:

- **PostgreSQL Schema & Drizzle ORM (`0005_calibration_measurement.sql`):** Added `calibration_profiles` (method, camera model/mode, version lineage via `supersedes_profile_id`, reference target metadata, uncertainty JSON, expiry `valid_until`, status lifecycle `active`/`superseded`/`invalid`/`revoked`) and `measurements` (`distance`/`angle`/`area`, `pixel`/`planar_mm`, server-computed value/unit, uncertainty JSON, provenance JSON, validity status, warnings).
- **Shared API Contracts (`packages/api-contracts/src/calibration.ts`):** Added strict TypeBox schemas for calibration profiles, 2D points, measurement requests, validity enums, and response lists.
- **API Math & Routes (`apps/api/src/modules/calibration/`):**
  - Pure TS Hartley-normalized DLT homography solver, Brown-Conrady iterative undistortion, planar distance/angle/area computation, quadrature uncertainty propagation, edge/foreshortening warning detection, and strict refusal gates (`uncalibrated_pixel_only`, `out_of_plane_unsupported`).
  - Workspace/project endpoints (`POST/GET /api/v1/workspaces/:workspaceId/calibration-profiles`, `GET /api/v1/calibration-profiles/:profileId`, `POST /api/v1/calibration-profiles/:profileId/revoke`, `POST/GET /api/v1/projects/:projectId/measurements`) enforcing RBAC (`viewer` denied `403`, cross-workspace denied `404`), version supersession, `422 INVALID_CALIBRATION` on expired/revoked/high-reprojection profiles, and audit logging.
- **Python OpenCV Calibration Engine (`services/vision_worker/calibration.py`, `processors.py`):**
  - OpenCV `5.1.0` `calibrate_checkerboard`, `calibrate_charuco` (`DICT_4X4_50`), `undistort_image`, `undistort_points_px`, `estimate_planar_homography`, `measure_planar_distance`, `measure_planar_angle`, `calibration-check` task dispatch, and optional calibrated `bbox_mm` augmentation inside `baseline-inspection`.
- **Web UI (`apps/web/src/calibration/CalibrationPanel.tsx`):** Integrated workspace calibration profile management (`reference_scale`, `planar_homography`, superseding, revocation) and project measurement runner with uncalibrated/calibrated/out-of-plane state toggles, uncertainty bounds, and warning display.

---

## 2. Files Changed

| Action | Path | Purpose |
| :--- | :--- | :--- |
| Modified | `implementation/status/PHASE_STATUS.md` | Marked `P08` `ACCEPTED`; transitioned `P09` to `IN_PROGRESS` then `READY_FOR_REVIEW`. |
| Created | `database/migrations/0005_calibration_measurement.sql` | Additive `calibration_profiles` & `measurements` tables and indexes. |
| Modified | `apps/api/src/db/schema.ts` | Drizzle schema definitions for `calibrationProfiles` and `measurements`. |
| Modified | `apps/api/test/runtime-lifecycle.test.ts` | Updated expected `applied_count` from `4` to `5`. |
| Created | `packages/api-contracts/src/calibration.ts` | Shared TypeBox calibration & measurement contracts. |
| Modified | `packages/api-contracts/src/index.ts` | Exported calibration contracts. |
| Modified | `packages/api-contracts/test/contracts.test.ts` | Added `P09` TypeBox contract validation test. |
| Created | `apps/api/src/modules/calibration/calibration.math.ts` | Pure TS planar homography solver, undistortion, measurement & uncertainty engine. |
| Created | `apps/api/src/modules/calibration/calibration.routes.ts` | Fastify REST routes for calibration profiles & authoritative server measurements. |
| Modified | `apps/api/src/app.ts` | Registered `calibrationRoutes`. |
| Created | `services/vision_worker/calibration.py` | Python OpenCV checkerboard/ChArUco calibration, undistortion, homography & measurement module. |
| Modified | `services/vision_worker/processors.py` | Added `calibration-check` dispatch and calibrated `planar_mm` support in `baseline-inspection`. |
| Modified | `apps/web/src/lib/api.ts` | Added calibration profile & measurement API client methods. |
| Created | `apps/web/src/calibration/CalibrationPanel.tsx` | Web UI for calibration lifecycle & pixel/planar measurement computation. |
| Modified | `apps/web/src/App.tsx` | Mounted `CalibrationPanel` and updated footer status for `P09`. |
| Created | `apps/api/test/calibration-math.test.ts` | Unit tests for DLT homography, Brown-Conrady undistortion, uncertainty & refusals. |
| Created | `apps/api/test/calibration-measurement.integration.test.ts` | Fastify + PostgreSQL integration tests across full calibration lifecycle & RBAC. |
| Created | `tests/python/test_calibration_measurement.py` | OpenCV checkerboard/ChArUco/homography/parallax Python tests. |
| Created | `docs/operations/CALIBRATION_AND_MEASUREMENT.md` | Operational specification, uncertainty model & synthetic vs. physical validation boundary. |
| Created | `implementation/evidence/phase-09/PHASE_09_COMPLETION_REPORT.md` | Section 10 completion evidence report. |

---

## 3. Acceptance Criteria Classification

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Uncalibrated images report pixel measurements only | `PASS` | Verified in `calibration-math.test.ts`, `calibration-measurement.integration.test.ts`, `test_calibration_measurement.py`, and Playwright UI E2E (`coordinate_space: pixel`, `unit: px`, `uncalibrated_pixel_only`). |
| Physical measurements include units, uncertainty & calibration provenance | `PASS` | `value`, `unit`, `uncertainty` (`abs_uncertainty`, `relative_uncertainty_pct`), and `provenance` (`calibration_profile_id`, `version`, `method`, `camera_mode`, `reference_target`) persisted and verified via API & UI. |
| Invalid calibration rejected / warned | `PASS` | `422 INVALID_CALIBRATION` on high reprojection error (`> 1.5 px`), singular/high-residual homography, expired/revoked/superseded profiles; `CalibrationError` in Python; edge/foreshortening `warning_high_tilt_or_edge`. |
| Controlled planar accuracy benchmark (`<= 2%` target error) | `PASS` (synthetic) / `NOT TESTED` (physical camera) | Synthetic perspective-tilted distorted ground truth (`25 mm`, `50 mm`, `100 mm`) achieved `0.0%` relative error (`<= 2%`) and `90.0°` rectified angle; physical printed checkerboard + caliper across multiple real cameras is `NOT TESTED`. |
| Calibration versioning & provenance retained | `PASS` | `supersedes_profile_id` increments `version` (`v1 -> v2`) inside DB transaction and marks previous profile `superseded`. |
| Unsupported 3D / out-of-plane measurements never presented as valid | `PASS` | `out_of_plane: true` forces `validity_status: out_of_plane_unsupported` and `coordinate_space: pixel`; demonstrated `+3.318 mm` bias on `Z = -20 mm` offset if unguarded. |

---

## 4. Testing Results

| Suite | Command | Scope & Outcome |
| :--- | :--- | :--- |
| Format & Lint | `pnpm format && just check` | Biome checked `92` files cleanly (0 errors); Ruff check & format cleanly passed across `13` Python files. |
| Builds & Typecheck | `just check` | `api-contracts`, `apps/api`, `apps/web` TypeScript builds + Vite production bundle + `--noEmit` typechecks + `pyright` (`0` errors, `0` warnings) passed. |
| Unit & Integration (JS/TS) | `just check` (`pnpm test`) | **63 passed (0 failed, 0 skipped):** `api-contracts` `10/10`, `apps/web` `9/9` across `4` files, `apps/api` `44/44` across `15` files (`calibration-math` 4 tests, `calibration-measurement.integration` 1 comprehensive scenario, plus all prior `P01`–`P08` suites). |
| Python CV & Worker Tests | `just test-py` | `pytest`: **10 passed** in `0.65s` (6 existing `P08` runtime tests + 4 new `P09` OpenCV calibration/measurement tests). |
| Security Scan | `just security` (`gitleaks detect`) | Scanned `15` commits (`~1.09 MB`); `0` secret leaks found. |
| Backup & Restore Drill | `./scripts/db/backup.sh` + `./scripts/db/restore-verify.sh` | Verified SHA-256 manifest (`./database.sql: OK`) and isolated restore of all `21` tables cleanly. |
| Browser E2E (Headless Chrome) | Live API + Vite + Playwright Chromium | Signed in as `operator@local.dev`, recorded uncalibrated `250 px` (`uncalibrated_pixel_only`), created `reference_scale v1` (`500 px / 50 mm`), measured `25 mm` (`planar_mm`, `valid`), and verified `out_of_plane_unsupported` refusal (`250 px`). |
| Real Printed Target & Multi-Device Capture | Physical calibration board + caliper | `NOT TESTED` (requires physical printed checkerboard/ChArUco target and physical camera captures). |

---

## 5. Previously Accepted Functionality (`P00`–`P08` Regressions)

All previously accepted functionality passed without regression:
- `P01` Engineering foundation & contracts (`contracts.test.ts`, Biome, Ruff/Pyright).
- `P02` Runtime lifecycle & diagnostics (`runtime-lifecycle.test.ts` updated solely for expected `applied_count: 5`).
- `P03` Identity, workspace RBAC & audit events (`identity-workspace.integration.test.ts`, viewer `403`, outsider `404`).
- `P04` Media ingestion & backup/restore (`media-ingestion.integration.test.ts`, `backup.sh`/`restore-verify.sh` across `21` tables).
- `P05` Camera capture utilities (`camera-utils.test.ts`, `capture-sessions.integration.test.ts`).
- `P06` Device pairing, resumable upload & WebSocket events (`device-pairing.integration.test.ts`, `resumable-upload.test.ts`).
- `P07` Durable job orchestration (`jobs-orchestration.integration.test.ts`, `jobs-state-machine.test.ts`).
- `P08` Python vision worker runtime (`test_vision_worker_runtime.py`).

---

## 6. Data and Security

- `calibration_profiles` and `measurements` enforce strict workspace ownership and cascade/restrict FK integrity.
- Server derives all physical values, uncertainty metrics, and provenance from validated inputs and DB-backed profiles; clients cannot spoof `value`, `unit`, `validity_status`, or bypass expired/revoked profiles.
- Viewer role cannot create or revoke calibration profiles or create measurements (`403 FORBIDDEN`); non-members receive `404 RESOURCE_NOT_FOUND`.

---

## 7. Performance

- Synthetic `800×600` multi-view checkerboard calibration, ChArUco detection/calibration, homography estimation, and calibrated `baseline-inspection` ran in `0.65s` total across all `10` Python tests in `.venv/bin/pytest`.
- Checkerboard calibration (`7×5`, 5 valid distorted views): RMS reprojection `0.0368 px`, peripheral edge error reduced from `16.757 px` to `0.074 px`.
- ChArUco calibration (`5×7`, `DICT_4X4_50`, 4 views): RMS reprojection `0.2186 px`.
- Tilted planar homography (`k1=-0.18, k2=0.04` undistorted first): `rms_residual_mm = 1e-5 mm`, `0.0%` distance error (`25/50/100 mm`), `90.0°` angle accuracy.

---

## 8. Known Limitations

- **Physical hardware validation pending (`NOT TESTED`):** Printed calibration boards, optical autofocus breathing, rolling shutter effects, and real digital-caliper ground truth across MacBook camera and mobile phones were not tested in this automated local pass.
- **Intrinsics estimation UI:** `CalibrationPanel` currently creates `reference_scale` and `planar_homography` profiles interactively; `checkerboard` / `charuco` multi-view intrinsics calibration runs via the Python worker (`calibration-check` Task Pack) or API profile creation.

---

## 9. Risks and Blockers

- **No open technical blockers for `P09`.**
- **Scientific risk if operator misuses single-plane calibration:** If an operator checks `coplanar_verified` for a non-coplanar elevated object without checking `out_of_plane`, single-camera geometry cannot detect optical-axis `Z` offset (demonstrated `+3.318 mm` bias at `Z = -20 mm`). The UI & API retain explicit warnings and limitations on all records.

---

## 10. Recovery Procedure

If `P09` causes issues:
1. Revert the `P09` commit or disable `calibrationRoutes` in `apps/api/src/app.ts`.
2. Additive schema (`calibration_profiles`, `measurements` from `0005_calibration_measurement.sql`) leaves all `P00`–`P08` tables completely intact; no destructive rollback required.
3. Restore database + media from any verified `./scripts/db/backup.sh` snapshot using `./scripts/db/restore-verify.sh`.

---

## 11. Final Recommendation

- **Status:** `READY_FOR_REVIEW`
- **Human approval requested:** `YES` (confirm `P09` acceptance and authorize unlocking `P10 — Task Pack Runtime`)
- **Next phase:** `LOCKED` until explicit owner approval (`P10`)
