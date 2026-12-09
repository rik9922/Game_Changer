# Product Verification and Regression Strategy (`P21`–`P30`)

Every phase implementation must prove real user-visible behaviour, preserve `P00`–`P19` functionality, and distinguish synthetic checks from real-media and real-device validation.

---

## 1. Multi-Layer Test Pyramid

| Layer | Tools & Scope | Execution Cadence |
| :--- | :--- | :--- |
| **1. Static Analysis & Supply Chain** | `biome check .`, `tsc --noEmit` across all workspaces, `ruff`, `pyright`, `gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit` | Every PR / pre-commit / phase gate (`just check && just security-full`) |
| **2. Contract & Unit Tests** | TypeBox `api-contracts` (`vitest`), Web API client & utility tests (`vitest`), Fastify state-machine/math/validation unit tests, Python `pytest` + `hypothesis` property tests | Every code edit |
| **3. API + PostgreSQL Integration Tests** | Ephemeral temp `VAR_ROOT` + live `camera_intel_test` DB with real `0001`–`0014+` migrations, RBAC (`owner`/`admin`/`member`/`viewer`), DB trigger immutability, `ON DELETE RESTRICT`, lease fencing (`409 LEASE_LOST`), cross-process `heavy_compute_slot_0` exclusion | Every phase PR (`pnpm --filter @camera-intel/api test`) |
| **4. Python + ONNX Parity Tests** | Real image decoding, OpenCV/scikit-image ops, ONNX Runtime CPU vs CoreML numeric parity (`max_abs_diff <= 1e-3`), memory ceiling assertions (`resource.getrusage`) | `P21`, `P26`, `P28`, `P29` (`just test-py`) |
| **5. Full-Stack Browser E2E Tests** | Playwright against live API (`:4000`) + Vision Worker + built/served Vite UI (`:5173`) across desktop (`1440x900`) and mobile (`390x844`): mouse/canvas drawing, form validation, WebSocket sync, `0` console/page/unexpected `4xx`/`5xx` errors | Every UI/workflow phase (`P21`–`P30`) |
| **6. Real-Device & Network Fault Tests** | Physical smartphone (iOS Safari + Android Chrome) over LAN HTTPS (`mkcert`) + throttled/interrupted chunked upload recovery | `P24`, `P30` |
| **7. Real-Media & Domain ML Evaluation** | Verified open-licensed (`Apache-2.0`/`CC0`) real inspection datasets + physical M5 camera captures under calibrated setups; strictly separated group-aware holdout test set | `P26`, `P29` |
| **8. Backup, Restore & Chaos Tests** | `upgrade.sh --cleanup-backup` (all tables + SHA-256 media manifest), clean-venv install test, worker crash/restart mid-job, API restart, sleep/wake lease reclaim | `P21`, `P30`, every release |

---

## 2. Mandatory Regression Gates Before Marking Any Phase `READY_FOR_REVIEW`

No future phase (`P21`–`P30`) may advance unless ALL of the following pass after the final edit:

1. **Zero Regressions Across Accepted `P00`–`P19` Suites:**
   - All existing `67+` API tests, `15+` Web tests, `19+` Contract tests, and `22+` Python tests execute cleanly without skipped assertions or weakened tolerances.
2. **Database & API Backward Compatibility (`Expand -> Migrate -> Contract`):**
   - `pnpm db:migrate` applies cleanly on top of existing populated dev/test databases.
   - `bash scripts/release/upgrade.sh --cleanup-backup` verifies full PostgreSQL dump/restore + media SHA-256 integrity.
   - Historical `analysis_results`, `model_deployments`, `model_deployment_events`, and `training_dataset_versions` hashes remain bit-for-bit identical.
3. **Worker Deployment Unification Regression Gate (Added for `P21+`):**
   - Standard queued jobs must honor active `model_deployments` bindings; worker process must not silently bypass deployed models with hardcoded OpenCV fallback unless no active deployment exists.
4. **M5 16 GB Resource & Thermal Budget:**
   - Idle combined footprint (API + Python Worker + Postgres): `< 400 MB` RSS.
   - Peak single inference job: `<= 2.5 GB` RSS worker limit.
   - Peak bounded local training job (`P28`): `<= 8 GB` unified memory (`torch.mps.set_per_process_memory_fraction <= 0.5`), no sustained swap exhaustion.
5. **Responsive & Zero-Console-Error Browser Gate:**
   - Desktop (`1440x900`) and Mobile (`390x844`): `document.documentElement.scrollWidth <= window.innerWidth` on all studio routes.
   - `0` uncaught `pageerror`, `0` unexpected `console.error`, and `0` spurious initial `401` fetches on unauthenticated load.
6. **Security & Licensing Gate:**
   - `just security-full` passes (`0` secrets in `gitleaks`, `0` high/critical CVEs).
   - No `AGPL-3.0` / proprietary / non-commercial weights or code introduced without explicit owner approval.
   - Post-commit `gitleaks detect --no-banner --source .` verified immediately after committing.

---

## 3. Evidence Classification Standard

All future completion reports must classify every item strictly as:
- **`PASS`**: Executed after the final edit with observed output confirming expected behaviour.
- **`FAIL`**: Executed and failed (blocks phase completion).
- **`NOT TESTED`**: Explicitly scoped out or deferred with explanation (e.g., physical iPhone hardware outside CI).
- **`BLOCKED`**: External prerequisite/hardware unavailable.

**Synthetic vs Real-World Honesty Rule:** Passing unit tests on generated `48x48` PNGs proves *pipeline mechanics*, **never** *real-world scientific accuracy*. Only `P29` independent holdout evaluations against calibrated real captures may report domain accuracy metrics.
