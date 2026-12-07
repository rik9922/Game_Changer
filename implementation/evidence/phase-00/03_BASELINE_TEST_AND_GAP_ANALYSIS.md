# Phase 00 — Baseline Testing Report & Gap Analysis

## 1. Baseline Verification Results (Commit `1f012cb`)

| Check / Command | Status | Observed Evidence |
| :--- | :--- | :--- |
| `pnpm db:status` | `PASS` | `Applied (1): 0001_initial_core.sql`, `Pending (0): none` |
| `pnpm build` | `PASS` | Built `@camera-intel/api-contracts`, `@camera-intel/api`, and `@camera-intel/web` (`vite v6.4.6`: `dist/assets/index-zgnP8MCJ.js 232.62 kB`) |
| `pnpm typecheck` | `PASS` | `tsc --noEmit` exited `0` across all 3 workspace packages |
| `pnpm test` (`@camera-intel/api`) | `PASS` | 2 test files, **6 passed**: `api.integration.test.ts` (3 tests), `media-storage.test.ts` (3 tests) |
| `pnpm test` (`@camera-intel/web`) | `PASS` | 1 test file, **1 passed**: `smoke.test.ts` (1 test) |
| `pnpm test` (`@camera-intel/api-contracts`) | `PASS` | `contracts ok` (smoke check only) |
| Live API smoke (`GET /health/live`) | `PASS` | HTTP `200`, `{"status":"ok",...}` |
| Live API smoke (`GET /health/ready`) | `PASS` | HTTP `200`, `status: "ready"` (database, migrations, media_storage, disk_space all `ok`) |
| Live API smoke (`GET /api/v1/node`) | `PASS` | HTTP `200`, `node_name: "One-Piece.local"`, `free_bytes: 126843404288` |
| Live API smoke (`GET /api/v1/me` unauth) | `PASS` | HTTP `401`, `error.code: "UNAUTHORIZED"` |
| Browser E2E / UI click-through (`apps/web`) | `NOT TESTED` | Vite production bundle built cleanly; live browser DOM/E2E tests not yet added |
| Mobile camera / LAN HTTPS (`mkcert`) | `NOT TESTED` | `P05`/`P06` scope; `mkcert -install` pending interactive CA trust |

---

## 2. Existing Bugs & Limitations (Separated from Future Features)

1. **`apps/web` Vite dev server lacks live browser tests:** Only `ApiClientError` unit smoke test exists; React UI components in `apps/web/src/App.tsx` are verified by `tsc` + `vite build`, not rendered runtime tests.
2. **Database connection & pool shutdown in `server.ts`:** `server.ts` has `SIGINT`/`SIGTERM` handlers, but graceful-shutdown behaviour under in-flight requests and port-conflict error reporting have no automated tests yet (address in `P02`).
3. **Seed script password default:** `apps/api/src/db/seed.ts` falls back to `local-dev-change-me` when `SEED_PASSWORD` is unset — strictly for local dev; `P03` should add explicit local-owner bootstrap/recovery hygiene and reject default seed credentials in production mode.
4. **No formatting/linting or CI automation yet:** Neither JS/TS linter/formatter nor CI workflow exists (address in `P01`).

---

## 3. Roadmap Gap Analysis (`1f012cb` vs `P01`–`P14`)

Because commit `1f012cb` implemented an initial vertical skeleton before adopting the 15-phase plan, `P01`–`P04` already have partial foundations that **must be preserved and hardened, not rewritten**:

- **`P01` (Engineering Foundation):** Preserve existing `pnpm` workspace + TS + Vitest setup; add formatting/linting, static analysis, CI workflow, isolated Python `uv` environment (`services/vision-worker` prep without building CV features yet), and regression test scripts.
- **`P02` (Local Node & Runtime):** Preserve existing `/health/*`, `/api/v1/node`, and `env.ts`; add port-conflict detection/diagnostics, unified start/stop lifecycle scripts, and shutdown/restart tests.
- **`P03` (Identity & Workspace):** Preserve existing `scrypt` cookie/CSRF auth, workspaces, projects, and `audit_events`; add workspace membership/role endpoints (`GET/POST /members`), viewer/member/admin authorization matrix tests, and owner recovery procedures.
- **`P04` (Media Storage & Ingestion):** Preserve `LocalFilesystemMediaStorage` and `media_assets` / `upload_sessions` / `upload_chunks` tables; add streaming upload endpoints, file-signature validation, duplicate SHA-256 detection, thumbnails/derivatives, orphan reconciliation, and backup/restore tests.
- **`P05`–`P14`:** Not started (`0%` implemented).
