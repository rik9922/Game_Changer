---
name: regression-protection
description: Protect previously accepted modules by running pre-change baselines, post-change regression suites, and stopping immediately on regressions.
---

# Regression Protection

1. **Before changes:** Identify all accepted modules in `implementation/status/PHASE_STATUS.md`, inspect shared API/DB/storage interfaces, record the Git commit, and run `pnpm build`, `pnpm typecheck`, `pnpm test`, and `pnpm db:status`.
2. **During changes:** Keep edits small and additive; maintain backward-compatible API and SQL contracts (Expand → Migrate → Contract).
3. **After changes:** Re-run full workspace build, typecheck, unit, integration, API contract, and security boundary tests (401/403/404 isolation).
4. **On regression:** Stop forward feature work immediately, identify root cause, repair the regression, re-run the entire regression suite, and document the fix.
