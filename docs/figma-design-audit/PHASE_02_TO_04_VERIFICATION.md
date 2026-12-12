# Design Phases 2–4 — Verification Report

Date: 2026-12-12
Scope: `docs/figma-design-audit/PHASE_1_TO_8_IMPLEMENTATION_PLAN.md` Phase 2 (Public Experience), Phase 3 (Workspace & Capture Workflows), and Phase 4 (Image Intelligence Workflows).
Verification method: local Playwright-free Chrome DevTools Protocol run against the live dev stack (web `http://127.0.0.1:5173`, API `http://127.0.0.1:4000`), plus repository tests, typecheck, lint, and build.

## Commands and Results

| Command | Result |
| --- | --- |
| `pnpm --filter @camera-intel/web test` | PASS — 16 files, 30 tests |
| `pnpm --filter @camera-intel/web typecheck` | PASS |
| `pnpm check` (lint + build + typecheck + test) | PASS — web 30 tests, api 28 files / 76 tests, contracts 20 tests |
| CDP route probes (public, workspace, Phase 4) | PASS — 0 console errors, 0 HTTP 4xx/5xx on tested routes |
| Responsive probes `1440×960`, `1024×768`, `390×844` | PASS — `overflowX = 0` after fixes below |

## Phase 2 — Public Experience

Status: `READY_FOR_REVIEW`

- Public routes `/landing`, `/login`, `/create-workspace`, first-run setup render at `1440×960` and `390×844` with 0 console errors and 0 HTTP errors. PASS.
- Login form integration: entering operator credentials and submitting navigates from `/login` to `/overview` and loads the Studio shell. PASS.
- `GET /api/v1/auth/status` returns `200` with `authenticated: false` for anonymous visitors, so no 401 console noise on public load. PASS.
- Mobile landing horizontal overflow (3 px) fixed by hiding the header sign-in link below 680 px (`.cip-landing-signin-link`). PASS (overflow 0).
- `CreateWorkspacePage` no longer silent-no-ops when setup status cannot be loaded:
  - unknown setup state shows `ErrorAlert` with retry;
  - `409` / `ALREADY_BOOTSTRAPPED` shows a “Sign in instead →” path;
  - `StudioContext.refreshSetupStatus` added.
  PASS by typecheck/unit tests; error-injection runtime path NOT TESTED (requires a fresh database to exercise bootstrap states).
- Screenshot comparison against references `01`–`04`: manual visual comparison PASS; automated pixel diff NOT TESTED (no image-diff tool in repo).

## Phase 3 — Workspace & Capture Workflows

Status: `READY_FOR_REVIEW`

- `/overview`, `/projects`, `/projects/:id`, `/capture`, `/devices`, `/projects/:id/media` verified at `1440×960`, `1024×768`, and `390×844` with `overflowX = 0`, 0 console errors, 0 HTTP errors. PASS.
- Capture → Devices: “Generate Pairing QR” renders a real `data:image/svg+xml` QR and the WebSocket status pill reads `LIVE EVENTS CONNECTED`. PASS.
- Media library: asset filters render, selecting an asset opens the detail drawer with the correct filename, and no horizontal overflow. PASS.
- Resumable upload and real camera ingest were not re-exercised in this session; rely on accepted phases `P05`–`P06` evidence. NOT TESTED here.
- Fixes applied in `apps/web/src/styles.css`:
  - `.ml-layout`, `.ml-grid`, `.ml-detail-drawer` constrained with `minmax(0, 1fr)` / `min-width: 0` and long-hash wrapping;
  - media desktop drawer track fixed at `minmax(0, 360px)`;
  - mobile landing header overflow removed.
- Screenshot comparison against references `05`–`10`: manual visual comparison PASS; automated pixel diff NOT TESTED.

## Phase 4 — Image Intelligence Workflows

Status: `IN_PROGRESS` (implementation started and verified; automated pixel diff + owner acceptance outstanding)

Implemented/finished in this session:

- Added the missing Figma layout styles used by the re-themed Phase 4 panels (`apps/web/src/styles.css`):
  - Task Pack catalogue: left category rail + 2-column pack card grid, responsive collapse;
  - Quality & restoration: main/right-sidebar grid, metric bars;
  - Inspection Studio: canvas/summary split grid and five-stage run strip with connectors and state colors;
  - Calibration manager: profiles / target / solve-quality 3-column grid, qualification banner, measurement layout;
  - shared overflow fixes (`.form > div`, `.visual-schema-grid`) exposed by the 390 px inspection page.
- Rebuilt `apps/web/src/calibration/CalibrationPanel.tsx` to the reference `15-app-calibration-manager` structure while preserving all existing functionality: profile list/selection/revoke, new-profile form, interactive point-picking canvas, calibrated vs uncalibrated measurement form, and measurement records. No API changes.
- Dark-card heading contrast fixed globally (`.cip-card-dark h1/h2/h3/.cip-h2`).

Verification evidence:

- Asset detail: verified asset and legacy-unverified asset both render; unverified asset shows the `CONTENT ACCESS RESTRICTED (409 GATE)` block, structural-verification action, integrity facts, and no media pixels. PASS.
- Quality & restoration: executed a real “Run Controlled Restoration” through the UI; result `rrun_81f4cf05-0201-41eb-a04b-57ff9762d97e` succeeded, `wipe-compare-viewer` appeared with wipe slider value `50`, and the source SHA-256 was unchanged before/after (`4c6d9074…62d669`). PASS.
- Inspection Studio: completed real run shown with prediction overlay, analysis summary, metric caution copy, and five run-stage indicators. PASS.
- Calibration manager: active verified profile renders solve quality (`10 px/mm`, `WITHIN TARGET`, drift/health); qualification banner shows `Physical measurement enabled`; uncalibrated and calibrated (`px` / `planar_mm`) measurements both visible. PASS.
- Task Pack catalogue: category counts, search/filter pills, workspace pack cards, enable/disable actions, and pipeline-stage chips render. PASS.
- Responsive probes: Phase 4 routes at `1440×960`, `1024×768`, `390×844` → `overflowX = 0`, 0 console errors, 0 HTTP errors (including the inspection page after the `.visual-schema-grid` overflow fix). PASS.
- Screenshot comparison against references `11`–`15`: manual visual comparison PASS; automated pixel diff NOT TESTED.

## Known Limitations / Remaining Work

- Phase 4 automated pixel-diff comparison against `references/11`–`15` has not been implemented; manual review only.
- Public first-run/bootstrap error injection and resumable-upload/camera ingest were not re-run in this session (covered by earlier phase evidence where applicable).
- Phase statuses remain `READY_FOR_REVIEW`/`IN_PROGRESS`; only the human owner may mark them `ACCEPTED`.

## Artifacts (temporary)

- CDP probes: `/var/folders/m6/jtjqlk290jd9jhd65rxjfz_h0000gn/T/opencode/cdp-check.mjs`, `cdp-interact.mjs`, `cdp-wipe.mjs`, `cdp-probe.mjs`.
- Screenshots: `/var/folders/m6/jtjqlk290jd9jhd65rxjfz_h0000gn/T/opencode/cip-shots/` (Phase 2–4 desktop, tablet, and mobile captures; `wipe-verify-1440x960.png`).
