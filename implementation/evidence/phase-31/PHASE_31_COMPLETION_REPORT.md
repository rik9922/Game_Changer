# Phase 31 Completion Report — Repository Baseline, CI Recovery and Engineering Stabilization (`P31`)

**Phase:** `P31` — Repository Baseline, CI Recovery and Engineering Stabilization  
**Starting Baseline:** `af27f49` + `2aa4bf2` (verified PWA/origin checkpoint on `main`)  
**Status:** `READY_FOR_REVIEW` (`P29` physical validation and `P30` owner sign-off explicitly preserved unaccepted)

---

## 1. Requirements Addressed & Classification (`Section 7.6`)

| Requirement | Classification | Evidence / Notes |
| :--- | :--- | :--- |
| Baseline & `P00`–`P30` status reconciliation | `IMPLEMENTED_AND_VERIFIED` | Reconciled [README.md](../../../README.md), [PHASE_STATUS.md](../../status/PHASE_STATUS.md), [RISK_REGISTER.md](../../risks/RISK_REGISTER.md), [INSTALLATION_AND_UPGRADE_GUIDE.md](../../../docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md), and added [PHASE_29_STATUS_POINTER.md](../phase-29/PHASE_29_STATUS_POINTER.md). Preserves `P29` (`BLOCKED_BY_EXTERNAL_INPUT`) and `P30` (`READY_FOR_REVIEW`). |
| Least-privilege pnpm 11 build script policy | `IMPLEMENTED_AND_VERIFIED` | Configured explicit `allowBuilds` (`@biomejs/biome: true`, `esbuild: true` only) in [pnpm-workspace.yaml](../../../pnpm-workspace.yaml); verified `pnpm install --frozen-lockfile`. |
| Reproducible Python lockfile & CI parity | `IMPLEMENTED_AND_VERIFIED` | Added `ruff>=0.8` and `pyright>=1.1.390` to [pyproject.toml](../../../pyproject.toml), generated cross-platform [uv.lock](../../../uv.lock) (`66` packages), updated [justfile](../../../justfile) & [install-and-verify.sh](../../../scripts/release/install-and-verify.sh) to run `.venv/bin/*` via `uv sync --locked`. |
| Repair GitHub Actions CI (`ci.yml`) | `IMPLEMENTED_AND_VERIFIED` | Fixed [ci.yml](../../../.github/workflows/ci.yml): installed `ffmpeg` / `ffprobe` on `ubuntu-latest` in both jobs, provisioned `.venv` (`uv sync --locked --no-dev`) inside `node-and-postgres` for API Python subprocess tests, ran `db:migrate`/`db:status` + `pnpm audit --prod`, removed duplicate `uv venv .venv` in `python-and-security`, expanded `ruff` to `services/vision_worker tests/python`, added `pyright`, `bandit`, `pip-audit`, and `uv.lock` cache key. Verified green on GitHub Actions run `49084696913` (`4bc5f14`). |
| API Postgres test stabilization | `IMPLEMENTED_AND_VERIFIED` | Added [vitest.config.ts](../../../apps/api/vitest.config.ts) (`fileParallelism: false`, `testTimeout: 15_000`) eliminating shared `TEST_DATABASE_URL` `TRUNCATE TABLE` race/deadlocks and 5s CPU-contention timeouts. |
| Branch protection audit & recommendations | `IMPLEMENTED_AND_VERIFIED` | Verified `main` currently unprotected (`HTTP 404` via `gh api`); documented required CI checks and rules without mutating remote settings in [BRANCH_PROTECTION_AND_CI.md](../../../docs/operations/BRANCH_PROTECTION_AND_CI.md). |

---

## 2. Files Changed / Added

- **CI & Dependency Lockfiles:** [`.github/workflows/ci.yml`](../../../.github/workflows/ci.yml), [`pnpm-workspace.yaml`](../../../pnpm-workspace.yaml), [`pyproject.toml`](../../../pyproject.toml), [`uv.lock`](../../../uv.lock) (new), [`.gitignore`](../../../.gitignore)
- **Test Stabilization & Local Tooling:** [`apps/api/vitest.config.ts`](../../../apps/api/vitest.config.ts) (new), [`justfile`](../../../justfile), [`scripts/release/install-and-verify.sh`](../../../scripts/release/install-and-verify.sh)
- **Governance & Reconciliation Docs:** [`README.md`](../../../README.md), [`implementation/status/PHASE_STATUS.md`](../../status/PHASE_STATUS.md), [`implementation/risks/RISK_REGISTER.md`](../../risks/RISK_REGISTER.md), [`docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md`](../../../docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md), [`docs/operations/BRANCH_PROTECTION_AND_CI.md`](../../../docs/operations/BRANCH_PROTECTION_AND_CI.md) (new), [`implementation/evidence/phase-29/PHASE_29_STATUS_POINTER.md`](../phase-29/PHASE_29_STATUS_POINTER.md) (new), [`implementation/evidence/phase-31/PHASE_31_COMPLETION_REPORT.md`](PHASE_31_COMPLETION_REPORT.md) (new)

---

## 3. Executed Verification Commands & Observed Results

- `uv lock && uv sync --locked --dev`: **PASS** (`66` packages resolved cleanly).
- `bash scripts/release/install-and-verify.sh`: **PASS** (`pnpm install --frozen-lockfile`, `17` applied / `0` pending migrations, full workspace build).
- `pnpm format:check && just check`: **PASS**
  - `biome format .` & `biome check .`: `217` files checked, `0` errors.
  - `pnpm -r build` & `pnpm -r typecheck`: clean (`packages/api-contracts`, `apps/api`, `apps/web`).
  - `packages/api-contracts test`: `1` file, `20` tests passed.
  - `apps/web test`: `22` files, `50` tests passed.
  - `apps/api test`: `29` files, `79` tests passed (`57.85s`, `0` deadlocks).
  - `just test-py`: `.venv/bin/ruff check` + `.venv/bin/ruff format --check` (`35` files) + `.venv/bin/pyright` (`0` errors) + `.venv/bin/pytest` (`32 passed` in `1.48s`).
- `just security-full`: **PASS** (`gitleaks` `0` leaks across `47` commits, `osv-scanner` `0` issues across `283` npm + `65` PyPI packages, `pnpm audit --prod` `0` vulnerabilities, `.venv/bin/bandit` `0` issues, `.venv/bin/pip-audit --local` `0` vulnerabilities).

---

## 4. Known Limitations, Rollback & Next Phase Dependency

- **Zero DB migrations / zero breaking API changes:** Clean rollback via `git revert` on `P31` commits.
- **Deferred ML & Physical Defects:** Immutable dataset-to-training snapshot reconstruction (`R-07`) is scoped to **`P32`**; `transfer_mobilenet_onnx` misnaming and bounded trainer budgets (`R-09`) are scoped to **`P35`**; physical ChArUco/caliper/holdout validation (`R-08` / `P29`) remains blocked on owner domain selection and physical captures (`P33`–`P34`).
- **Pre-`P32` Gate:** **PASS** — Remote GitHub Actions CI run [`49084696913`](https://github.com/rik9922/Game_Changer/actions/runs/49084696913) at commit `4bc5f14` passed both `python-and-security` (`33s`: `uv sync --locked --dev`, `ruff`, `pyright`, `pytest`, `bandit`, `pip-audit`, `gitleaks`) and `node-and-postgres` (`3m1s`: `uv sync --locked --no-dev`, `pnpm install --frozen-lockfile`, `lint`, `format:check`, `build`, `typecheck`, Postgres 17 `db:migrate`/`db:status`, `pnpm test`, `pnpm audit --prod`).
