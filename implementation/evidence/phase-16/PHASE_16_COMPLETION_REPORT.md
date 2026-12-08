# Phase 16 Completion Report — Image Quality Assessment & Controlled Restoration Engine (`M16`)

**Phase:** `P16` (`M16`) — Quality & Restoration Engine  
**Baseline Starting Commit:** `e7a56c08a902b683b66cb90db94a912bb4f8c6c2` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P17`–`P19` remain `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Implemented the `P16` (`M16`) Quality Assessment & Controlled Restoration Engine strictly within authorized `P16` scope (zero `P17`–`P19` changes, zero paid dependencies, CPU-native OpenCV/NumPy on Apple Silicon):

1. **Database Migration (`0011_quality_and_restoration.sql`) & Drizzle Schema (`apps/api/src/db/schema.ts`):**
   - Added `quality_profiles` and `restoration_profiles` with canonical `profile_sha256`, version uniqueness (`(workspace_id, name, version)` / `uq_quality_profiles_global_scope` / `uq_restoration_profiles_global_scope`), and `status IN ('active', 'deprecated')`.
   - Enforced `TC-07` / Final Technical Correction B immutability via PostgreSQL `BEFORE UPDATE OR DELETE` triggers (`trg_quality_profiles_immutable`, `trg_restoration_profiles_immutable`): blocks all `DELETE` operations and all `UPDATE` operations except `status: 'active' -> 'deprecated'`.
   - Added `quality_assessments` and `restoration_runs` referencing `media_assets(id)`, `media_derivatives(id)`, and profiles with `ON DELETE RESTRICT`.
   - Added nullable provenance columns (`input_derivative_id`, `restoration_run_id`, `quality_assessment_id`) onto `job_inputs` with `ON DELETE RESTRICT`.

2. **Shared API Contracts (`packages/api-contracts`):**
   - Added `packages/api-contracts/src/quality.ts` (`QualityProfileSchema`, `RestorationProfileSchema`, `QualityAssessmentSchema`, `RestorationRunSchema`, request/response schemas) and exported from `packages/api-contracts/src/index.ts`.
   - Updated `calibration.ts` (`invalid_unvalidated_restoration`, optional `derivative_id` / `restoration_run_id`), `jobs.ts` (optional `input_derivative_id`, `restoration_run_id`, `quality_assessment_id`), and `reviews-exports.ts` (`quality_assessment` and `restoration_run` on `SourceMediaProvenanceSchema`).

3. **Python Vision Quality & Restoration Engine (`services/vision_worker/quality_restoration.py`):**
   - Implemented deterministic classical CV quality assessment (`laplacian_var`, `tenengrad_energy`, `mean_luminance`, `underexposed_ratio`, `overexposed_ratio`, `glare_ratio`, `illumination_nonuniformity`, `rms_contrast`, `p95_p05_contrast`, `noise_sigma`) returning structured `verdict`, `warnings`, and `recommendations`.
   - Implemented controlled classical restoration (`denoise_bilateral`, `denoise_nlm`, `clahe_contrast`, `unsharp_mask`, `illumination_normalize`, `white_balance_grayworld`) producing separate PNG derivatives with before/after quality metrics, `psnr_vs_original_db`, and `caution_flags` while preserving original bytes untouched.

4. **Backend Services, Metrology Safety Gate & Provenance (`apps/api`):**
   - Added `apps/api/src/modules/quality/quality-restoration.runner.ts`, `quality.service.ts` (built-in global profile syncing, new-version-only publishing, deprecation, `409 ASSET_REQUIRES_VERIFICATION` legacy gate, `409 PROFILE_DEPRECATED`, bounded resource-slot acquisition, derivative staging), and `quality.routes.ts`.
   - Wired `QualityService` into `apps/api/src/app.ts`, `calibration.routes.ts`, `jobs.service.ts` (`422 INVALID_UNVALIDATED_RESTORATION` enforcement for calibrated `planar_mm` measurements and calibrated jobs referencing unvalidated restoration outputs), and `provenance.service.ts` (`p12.provenance.v1`).

5. **Web Workbench UI & Operations Documentation (`apps/web`, `docs/operations`):**
   - Built light-mode `apps/web/src/quality/QualityRestorationPanel.tsx` with verified-image selection, quality assessment verdicts/warnings, side-by-side Original vs. Restored preview (`naturalWidth > 0`), metrology caution badges, and admin-only new-version publishing / deprecation controls.
   - Wired API client helpers into `apps/web/src/lib/api.ts`, mounted `QualityRestorationPanel` in `apps/web/src/App.tsx` (footer updated to `M00`–`M16`), added unit tests in `apps/web/test/quality-api.test.ts`, and documented operations in `docs/operations/QUALITY_AND_RESTORATION.md`.

---

## 2. Verification Summary (All Run After Final Code Edits)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format & Lint (`Biome` 138 files) | `pnpm lint` (`just check`) | **PASS** (0 errors) |
| TypeScript Build & Typecheck (`api-contracts`, `web`, `api`) | `pnpm build && pnpm typecheck` (`just check`) | **PASS** (0 errors) |
| Shared Contracts Tests | `packages/api-contracts/test/contracts.test.ts` | **PASS** (16/16 tests) |
| Web Unit Tests (incl. `quality-api.test.ts`) | `apps/web` `vitest run` (7 files) | **PASS** (12/12 tests) |
| Python Lint, Format, Typecheck & `quality_restoration` Unit Tests | `just test-py` (`ruff`, `pyright`, `pytest`) | **PASS** (20/20 tests, 0 pyright errors) |
| P00–P15 API Regression Suite | `apps/api` `vitest run` (23 pre-existing test files) | **PASS** (60/60 tests) |
| P16 Immutable Profile DB Triggers & Monotonic Versioning (`TC-07`) | `quality-restoration.integration.test.ts` (SQL `UPDATE`/`DELETE` trigger error, `v1` unchanged when `v2` published, deprecation `409`) | **PASS** (1/1 comprehensive integration suite) |
| P16 Quality Assessment & Legacy Gate (`409 ASSET_REQUIRES_VERIFICATION`) | `quality-restoration.integration.test.ts` | **PASS** |
| P16 Controlled Restoration Derivative & Original SHA-256 Immutability | `quality-restoration.integration.test.ts` | **PASS** |
| P16 Quantitative Metrology Guard (`422 INVALID_UNVALIDATED_RESTORATION` vs pixel-only & validated profile) | `quality-restoration.integration.test.ts` | **PASS** |
| P16 P12 Provenance Surface (`p12.provenance.v1`) | `quality-restoration.integration.test.ts` | **PASS** |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0011`) | `pnpm db:status` | **PASS** (11 applied, 0 pending) |
| Full 38-Table Backup & Restore Drill | `bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** (38 tables restored & SHA-256 verified) |
| Live Full-Stack Playwright E2E (Quality Verdict, Side-by-Side Original/Restored `<img>`, Metrology Caution Banner) | Headless Chromium against local API (`:4000`) + Vite (`:5173`) | **PASS** (`PLAYWRIGHT_P16_E2E_OK`, 0 post-login console/page errors, clean teardown) |

---

## 3. Known Limitations & Notes for Future Phases

- **Profile Validation Thresholds:** `restoration_profiles.allowed_for_quantitative_measurement = true` enforces non-empty `validation_evidence` metadata when published by an `owner`/`admin`; automated empirical MTF/distortion benchmark validation harnesses remain part of task-pack qualification workflows.
- **Standalone Python Worker Polling:** `PythonQualityRestorationRunner` invokes bounded Python execution via `services/vision_worker/quality_restoration.py` within PostgreSQL-leased `runtime_resource_slots` rather than requiring a second always-on daemon process for interactive quality/restoration actions.
- **`P17`–`P19` Scope Deferred:** Dataset curation, training authorization provenance, split leakage guards, model training, and deployment bindings remain `NOT_STARTED (LOCKED)` pending owner acceptance of `P16`.

---

## 4. Readiness Determination

All `P16` acceptance criteria, Final Technical Correction B (`TC-07`) DB-trigger immutability requirements, quantitative metrology safety gates, security scans, 38-table backup/restore verification, and live Playwright UI checks passed without regressions across `P00`–`P15`.

**Recommendation:** Ready for human owner review and `ACCEPTED` sign-off before authorizing `P17`.
