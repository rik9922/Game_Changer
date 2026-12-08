# Phase 17 Completion Report — Dataset Curation, Split Management & Leakage Prevention (`M17`)

**Phase:** `P17` (`M17`) — Dataset Curation, Split Management & Leakage Prevention  
**Baseline Starting Commit:** `7c4f6111de93d6b26a6740119553be12276a4fa1` (`main`)  
**Status Requested:** `READY_FOR_REVIEW` (awaiting human owner `ACCEPTED` sign-off; `P18`–`P19` remain `NOT_STARTED (LOCKED)`)

---

## 1. Scope Delivered

Implemented the `P17` (`M17`) Dataset Curation, Split Management & Leakage Prevention lifecycle strictly within authorized `P17` scope (zero `P18`–`P19` changes, zero paid dependencies, CPU-native OpenCV/NumPy on Apple Silicon):

1. **Database Migration (`0012_datasets_and_authorizations.sql`) & Drizzle Schema (`apps/api/src/db/schema.ts`):**
   - Added 13 tables (`51` total public base tables) with `ON DELETE RESTRICT` integrity constraints: `training_authorizations` (`TC-09` typed scope columns + `chk_training_authorizations_scope_target`), `training_eligibility_records`, `training_eligibility_events`, `asset_annotations`, `asset_annotation_versions`, `media_acquisition_groups`, `media_perceptual_hashes`, `training_datasets`, `training_dataset_versions` (`TC-08`), `training_dataset_samples` (`input_source_type = 'original'`), `dataset_near_duplicate_reviews`, `dataset_compliance_events`, and `dataset_compliance_status`.
   - Enforced `TC-08` immutability and append-only guarantees via PostgreSQL triggers: `trg_training_eligibility_events_append_only`, `trg_asset_annotation_versions_immutable`, `trg_dataset_compliance_events_append_only`, `trg_training_dataset_versions_immutable`, and `trg_training_dataset_samples_immutable`.

2. **Shared API Contracts (`packages/api-contracts`) & Python Perceptual Hashing (`services/vision_worker`):**
   - Added `packages/api-contracts/src/datasets.ts`, re-exported from `packages/api-contracts/src/index.ts`, and validated schemas in `packages/api-contracts/test/contracts.test.ts`.
   - Implemented deterministic CPU-native perceptual signatures (`dHash`, DCT `pHash`, normalized 32-bin HSV histogram) and reviewable similarity heuristics in `services/vision_worker/dataset_hashing.py` with unit tests in `tests/python/test_dataset_hashing.py`.

3. **Backend Services, Canonical Snapshot Hashing, Conflict Resolution & P15 Hooks (`apps/api`):**
   - Built `apps/api/src/modules/datasets/snapshot-hash.ts` (`canonicalJsonStringify`, `canonicalJsonSha256`, `buildDatasetSnapshotManifest` producing `p17.dataset_snapshot.v1`), `perceptual-hash.runner.ts`, `datasets.service.ts`, and `datasets.routes.ts`.
   - Implemented PostgreSQL `NOW()` authorization conflict resolution (`resolveAssetTrainingAuthorization`: `asset > capture_session > project`, fail-closed same-level withdrawal, explicit `supersedes_authorization_id` re-granting, `training_enabled` non-grant, `ephemeral` rejection, legacy-unverified `409 ASSET_REQUIRES_VERIFICATION` gate).
   - Enforced exact SHA-256 duplicate blocking, near-duplicate review gating (`409 UNRESOLVED_NEAR_DUPLICATES`), group-aware deterministic splitting, and post-publish withdrawal compliance event propagation without mutating published `training_dataset_versions` or `snapshot_sha256`.
   - Registered `published_dataset` and `annotation` `DeletionBlockerProvider` implementations plus `PurgeExceptionHook` (`onAssetPurgedByException`) in `apps/api/src/modules/media/media-lifecycle.service.ts` and `apps/api/src/app.ts`.

4. **Web Workbench UI & Documentation (`apps/web`, `docs/operations`):**
   - Built light-mode `apps/web/src/datasets/DatasetsCurationPanel.tsx`, added API client helpers in `apps/web/src/lib/api.ts`, added unit tests in `apps/web/test/datasets-api.test.ts`, mounted in `apps/web/src/App.tsx` (footer `M00`–`M17`), and wrote `docs/operations/DATASET_CURATION.md`.

---

## 2. Verification Summary (All Run After Final Code Edits)

| Check / Requirement | Command / Evidence | Outcome |
| :--- | :--- | :--- |
| Format & Lint (`Biome` 146 files) | `pnpm lint` (`just check`) | **PASS** (0 errors) |
| TypeScript Build & Typecheck (`api-contracts`, `web`, `api`) | `pnpm build && pnpm typecheck` (`just check`) | **PASS** (0 errors) |
| Shared Contracts Tests | `packages/api-contracts/test/contracts.test.ts` | **PASS** (17/17 tests) |
| Web Unit Tests (incl. `datasets-api.test.ts`) | `apps/web` `vitest run` (8 files) | **PASS** (13/13 tests) |
| Python Lint, Format, Typecheck & `dataset_hashing` Unit Tests | `just test-py` (`ruff`, `pyright`, `pytest`) | **PASS** (21/21 tests, 0 pyright errors) |
| P00–P16 API Regression Suite | `apps/api` `vitest run` (24 pre-existing test files) | **PASS** (61/61 tests) |
| P17 Authorization Precedence, Withdrawals, Superseding & Non-Grant (`training_enabled`, `expired`, cross-project) | `datasets-curation.integration.test.ts` #1 | **PASS** |
| P17 Exact/Near-Dup & Group Leakage, Deterministic `snapshot_sha256`, DB Triggers (`TC-08`), Post-Publish Withdrawals & P15 Deletion/Purge Hooks | `datasets-curation.integration.test.ts` #2 | **PASS** (2/2 comprehensive suites) |
| Security & Vulnerability Audit | `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`) | **PASS** (0 leaks, 0 CVEs/findings) |
| Migration Status (`0001`–`0012`) | `pnpm db:status` | **PASS** (12 applied, 0 pending) |
| Full 51-Table Backup & Restore Drill | `bash scripts/release/upgrade.sh --cleanup-backup` | **PASS** (51 tables restored & SHA-256 verified) |
| Live Full-Stack Playwright E2E (Auth Grant, Annotation, Draft, Publish `snapshot_sha256`, Withdraw -> `withdrawal_affected` with Unchanged Hash) | Headless Chromium against local API (`:4000`) + Vite (`:5173`) | **PASS** (`PLAYWRIGHT_P17_E2E_OK`, 0 post-login console/page errors, clean teardown) |

---

## 3. Known Limitations & Notes for Future Phases

- **Originals Only in `P17`:** Per `TC-09`, only verified ready original assets (`input_source_type = 'original'`) may participate in `P17` datasets; training on restored derivatives remains disallowed unless explicitly extended in a future governance change.
- **Perceptual Near-Duplicate Scope:** `dataset_hashing.py` provides fast CPU-native `dHash`/`pHash`/HSV heuristic review signals; exact SHA-256 deduplication is enforced unconditionally while perceptual review relies on human curator confirmation (`confirmed_same_group` vs `confirmed_distinct`).
- **`P18`–`P19` Scope Deferred:** Local training execution (`training_jobs`, `training_runs`, `model_evaluations`), model registry lifecycle, cryptographic signing, and deployment bindings remain `NOT_STARTED (LOCKED)` pending owner acceptance of `P17`.

---

## 4. Readiness Determination

All `P17` acceptance criteria, `TC-08` and `TC-09` immutability and authorization conflict-resolution rules, deterministic `snapshot_sha256` invariance checks, P15 deletion/purge integration, security scans, 51-table restore verification, and live Playwright UI checks passed with zero regressions across `P00`–`P16`.

**Recommendation:** Ready for human owner review and `ACCEPTED` sign-off before authorizing `P18`.
