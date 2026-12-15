# 01 — Repository Baseline Report (Phase 0)

**Audit Date:** 2026-12-15  
**Scope:** Phase 0 ONLY (Read-Only Repository Rehydration & Baseline Verification per Master Directive PART 2, PART 15 Phase 0, PART 21)  
**Zero Code Changes Enforced:** Yes — zero tracked files modified; all pre-existing uncommitted design files preserved untouched.

---

## 1. Repository Identity, Branch & Working Tree State

| Attribute | Verified Value |
| :--- | :--- |
| Remote `origin` | `https://github.com/rik9922/Game_Changer.git` |
| Active branch | `main` |
| Current `HEAD` commit | `4cc9dbdb75f6ea3191625a4e1d89dac272c8860c` (`fix(p00-p40): sync baseline docs and make db backup/restore scripts portable`) |
| Tracked working-tree diff (`git diff --name-only`) | Empty (`0` modified tracked files) |
| Staged diff (`git diff --cached --name-only`) | Empty (`0` staged files) |
| Pre-existing untracked files (`git status -s`) | `?? docs/design/` (`19` files under `docs/design/cip-redesign-v2/` from prior design-redesign turns; **preserved untouched**) |

### Uncommitted Directory Inventory (`docs/design/cip-redesign-v2/`, 19 files)
- `docs/design/cip-redesign-v2/DESIGN_QA_LOG.md`
- `docs/design/cip-redesign-v2/DESIGN_SYSTEM_FOUNDATIONS.md`
- `docs/design/cip-redesign-v2/PHASE_01_REFERENCE_AND_PRODUCT_AUDIT.md`
- `docs/design/cip-redesign-v2/SCREEN_INDEX.md`
- `docs/design/cip-redesign-v2/completion_register.json` (`538,527` bytes)
- `docs/design/cip-redesign-v2/tools/build_register.py`
- `docs/design/cip-redesign-v2/tools/catalogue.txt`
- `docs/design/cip-redesign-v2/assets/brand/BRAND-SYMBOL-LIGHT.jpg`
- `docs/design/cip-redesign-v2/assets/brand/BRAND-SYMBOL-MONO.jpg`
- `docs/design/cip-redesign-v2/assets/hero/HERO-LENS-DARK-DESKTOP.jpg`
- `docs/design/cip-redesign-v2/assets/hero/HERO-LENS-LIGHT-DESKTOP.jpg`
- `docs/design/cip-redesign-v2/assets/hero/HERO-LENS-LIGHT-MOBILE.jpg`
- `docs/design/cip-redesign-v2/screens/admin/ADM-02-DESKTOP-DARK.jpg`
- `docs/design/cip-redesign-v2/screens/admin/ADM-02-DESKTOP-LIGHT.jpg`
- `docs/design/cip-redesign-v2/screens/admin/ADM-21-DESKTOP-LIGHT.jpg`
- `docs/design/cip-redesign-v2/screens/live-analysis/LIVE-03-DESKTOP-DARK.jpg`
- `docs/design/cip-redesign-v2/screens/live-analysis/LIVE-03-DESKTOP-LIGHT.jpg`
- `docs/design/cip-redesign-v2/screens/public/PUB-01-DESKTOP-DARK.jpg`
- `docs/design/cip-redesign-v2/screens/public/PUB-01-DESKTOP-LIGHT.jpg`

---

## 2. CI/CD Status (`.github/workflows/ci.yml`)

GitHub Actions defines two jobs (`node-and-postgres` + `python-and-security`). The last 5 runs on `main` all completed with `success`:

| Run ID | Created At (UTC) | Head SHA | Conclusion | Scope Verified in CI |
| :--- | :--- | :--- | :--- | :--- |
| [`49333391591`](https://github.com/rik9922/Game_Changer/actions/runs/49333391591) | `2026-12-14T16:20:17Z` | `4cc9dbd` | `success` | Both jobs (`pnpm lint && format:check`, `build`, `typecheck`, Postgres 17 `21` migrations, `pnpm test`, `pnpm audit --prod`, `ruff`, `pyright`, `pytest`, `bandit`, `pip-audit`, `gitleaks`) |
| `49331816575` | `2026-12-14T16:13:07Z` | `a776d02` | `success` | P40 release qualification, MIT `LICENSE`, `SBOM.cdx.json` |
| `49329385034` | `2026-12-14T16:01:57Z` | `c84e740` | `success` | P39 particle inspection completion |
| `49325306485` | `2026-12-14T15:43:09Z` | `0564d97` | `success` | P38 independent evaluation & qualification |
| `49319866556` | `2026-12-14T15:18:13Z` | `4d199b7` | `success` | P37 anomaly detection & regression training |

Note: At P40 (`4cc9dbd`), local/CI runs verified `166` JS/TS tests + `48` pytest tests, `0` leaks/CVEs, and `59` restored PostgreSQL tables (`21` migrations).

---

## 3. Target Hardware & Local Environment Inventory

| Component | Verified Value / Version |
| :--- | :--- |
| CPU / Architecture | `Apple M5` (`arm64`) |
| Unified Memory | `17,179,869,184` bytes (`16 GiB`) |
| Operating System | macOS (darwin arm64; P40 benchmarks recorded `macOS-27.2.1-arm64`, 10 cores) |
| Node.js | `v26.7.0` |
| pnpm | `11.22.0` (`allowBuilds`: `@biomejs/biome`, `esbuild`) |
| Python (`.venv`) | `Python 3.12.14` (`uv.lock`; system python3 is `3.9.6`) |
| PostgreSQL CLI / Server | `psql (PostgreSQL) 17.10 (Homebrew)` |
| Licensing & SBOM | Root `LICENSE` (`MIT`), `THIRD_PARTY_NOTICES.md`, CycloneDX 1.5 `SBOM.cdx.json` (`289` components, `0` restricted licences) |

---

## 4. Monorepo Structure & Artifact Scale

| Area | Verified Scale / Details |
| :--- | :--- |
| `apps/api` | Fastify `5.3.2`, Drizzle ORM `0.45.2`, `@fastify/websocket 11.3.8`; **`16` modules**, **`170` registered HTTP/WS routes**, **`58` Drizzle `pgTable()` definitions** (`apps/api/src/db/schema.ts`) |
| `apps/web` | React `19.1.0`, Vite `6.2.5`, TanStack Router `1.171.0` (**`33` child routes + `rootRoute`**), TanStack Query `5.108.7`, `uqr 0.1.3`, PWA `manifest.webmanifest` + `sw.js` (`cip-shell-v1`), light-only Forest/Sage tokens (`tokens.css`) |
| `packages/api-contracts` | Shared TypeBox (`@sinclair/typebox`) / JSON-Schema contracts (`WorkspaceRoleSchema`, `TaskPackManifestSchema`, media/jobs/datasets/training/calibration/reviews/devices) |
| `services/vision_worker` | **`27` Python modules** (OpenCV `5.1.0`, ONNX Runtime `1.32.0`, NumPy `2.5.5`, Pydantic `>=2.10`, OpenTelemetry; `torch` optional/absent from base `pyproject.toml`) |
| `database/migrations` | **`21` SQL migrations** (`0001_initial_core.sql`–`0021_p38_independent_evaluation_and_qualification.sql`) creating **`58` application tables** (`+ 1 schema_migrations = 59` DB tables) |
| `task-packs` | **`4` built-in Task Packs** (`baseline-inspection`, `calibration-check`, `particle-inspection`, `sample-color-stats`), all `version: "0.1.0"` |
| Automated Test Files | **`79` test files** (+ `1` test helper): `38` in `apps/api/test/`, `22` in `apps/web/test/`, `1` in `packages/api-contracts/test/`, `18` in `tests/python/` |

---

## 5. Part 2.2 Mandatory Documentation Reconciliation

| Document Group | Verified State | Key Governing Constraints Reconciled |
| :--- | :--- | :--- |
| `AGENTS.md` | Present at root | Zero-budget local-first (`16 GB` M5); `1` heavy job at a time; strict scientific integrity; `P00`–`P14` + `P15+` phase gates; never self-mark `ACCEPTED`. |
| `docs/agent/` | **`11` files** (10 named + `DECISION_LOG_TEMPLATE.md`) | Epistemic categories (`Observed`, `Detected/segmented`, `Measured`, `Estimated`, `Inferred`, `Unknown/insufficient evidence`); declarative Task Packs only; LAN untrusted without TLS + short-lived pairing; no clinical/face-ID/composition-from-RGB claims. |
| `docs/system-design/` | **All `18` files** present | Four local processes (`api`, `worker-vision`, `postgres`, optional `proxy`) + PWA; `/api/v1` REST + WS replayable notifications; 11 mandatory UX states per screen; explicit `DEV`/`POC`/deferred tagging. |
| `docs/figma-design-audit/` | **`7` `.md` + `31` PNGs + `3` SVG/token assets** | Figma v1 Forest/Sage (`#21483C`, light-only) across 31 artboards; `9` honesty deviations (`DEV-01`–`DEV-09`); `PHASE_8_QA_COMPLETION_REPORT.md` `READY_FOR_REVIEW`. |
| `docs/p20-audit-and-roadmap/` | **`11` `.md` + `phase-instructions/` (`11` files)** | `ADR-001`–`ADR-010` (`TanStack`, shared `<canvas>`, unified `heavy_compute_slot_0`, CoreML parity `<= 1e-3`, `ADR-005` forbid `AGPL-3.0`/`ultralytics`, native COCO annotation, PG registry, OTel JSONL, `just dev`, declarative pipelines); `GAP-11` & `GAP-12` remain open physical blockers. |
| `docs/technology/P35`–`P38` | All **`4`** present | Honest ML architectures (`compact_conv_image_onnx`, `compact_grid_detector_onnx`, `compact_unet_instance_seg_onnx`, `normal_patch_memory_anomaly_onnx`, `compact_visual_regressor_onnx`); frozen-weight evaluation; `is_synthetic_only=true` unconditionally blocks deployment (`422 QUALIFICATION_GATE_FAILED`). |
| `docs/validation/p39-particle-product/` & `p40-release-qualification/` | Present | P39 particle envelope (`<= 0.72` fg fraction, sharpness `>= 25.0`); P40 recommends **Manufacturing Bench Surface & Defect QC** as next domain while deferring Civil & Agriculture; measured M5 benchmarks recorded; physical specimen holdouts & multi-hour neural soak remain open. |
| `docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md` & `docs/poc/POC_01_CAMERA_CAPTURE.md` | Present | Explicit **Start Camera** user action only; track release on stop/`pagehide`/route change; LAN mobile camera requires `https://<lan-ip>:5173` (`mkcert`) + file-picker fallback; physical iOS/Android hardware testing remains unexecuted. |
| `implementation/status/PHASE_STATUS.md` | Present (`P00`–`P40`) | `P00`–`P28` `ACCEPTED`; `P29`–`P40` `READY_FOR_REVIEW`; next valid phase ID = **`P41`**. |
