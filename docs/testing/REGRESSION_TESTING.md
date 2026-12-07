# Regression Testing Strategy & Conventions

This document implements Section 6 of [docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md](../phases/IMPLEMENTATION_PLAN_P00_TO_P14.md).

## 1. Pre-Change Baseline (Required Before Every Phase)

Before modifying code for a newly authorised phase:

1. Confirm clean Git state and record commit hash:
   ```bash
   git status && git rev-parse HEAD
   ```
2. Run the full baseline verification suite and confirm all checks pass:
   ```bash
   pnpm lint
   pnpm format:check
   pnpm typecheck
   pnpm build
   pnpm test
   pnpm db:status
   ```
3. Inspect `implementation/status/PHASE_STATUS.md` and identify all previously accepted modules whose interfaces or schemas are touched.

## 2. Post-Change Regression Suite

After completing implementation for an authorised phase, run:

1. **Static & formatting checks:** `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `ruff check`, `ruff format --check`, `pyright`.
2. **Build verification:** `pnpm build` across `@camera-intel/api-contracts`, `@camera-intel/api`, and `@camera-intel/web`.
3. **Contract tests:** `pnpm --filter @camera-intel/api-contracts test` (valid and invalid schema envelopes).
4. **Unit & integration tests:** `pnpm --filter @camera-intel/api test` (including `camera_intel_test` DB integration, auth/CSRF/isolation, and storage tests) and `pnpm --filter @camera-intel/web test`.
5. **Python tests:** `.venv/bin/pytest` (plus `hypothesis` property checks).
6. **Secret & dependency scans:** `gitleaks detect --no-banner --source .` (and `osv-scanner` / `pip-audit` when dependencies change).
7. **Live runtime smoke:** Start API and run `bash scripts/dev/health.sh` (`/health/live` and `/health/ready` return `200`).

## 3. Regression Failure Protocol

- If **any** previously accepted test or endpoint regresses:
  1. **Stop forward work immediately.**
  2. Identify root cause and all affected accepted modules.
  3. Repair the regression without deleting tests or weakening assertions.
  4. Re-run the full regression suite (`just check` + `pnpm db:status`).
  5. Document the root cause and fix in the phase completion report.
