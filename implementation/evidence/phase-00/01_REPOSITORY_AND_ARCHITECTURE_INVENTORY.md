# Phase 00 — Repository & Architecture Inventory

**Baseline commit:** `1f012cb08291acde2ccd91a043afc808be25ae8a`  
**Branch:** `main` (ahead of `origin/main` by 2 commits: `cd3b276`, `1f012cb`)  
**Tracked files at baseline:** 88 files

---

## 1. Repository Structure & Components

| Path | Component | Implemented? | Notes |
| :--- | :--- | :--- | :--- |
| `apps/api/` | Fastify 5 + TypeScript API | Baseline partial | Health, auth/session/CSRF, workspaces, projects, DB migrations, atomic local media adapter |
| `apps/web/` | React 19 + Vite 6 PWA shell | Baseline partial | Node readiness view, sign-in/sign-out, workspace & project list/create UI |
| `packages/api-contracts/` | Shared TypeBox schemas & TS types | Baseline partial | `common.ts`, `health.ts`, `auth.ts`, `workspaces.ts` |
| `database/` | SQL migrations & docs | Baseline partial | `0001_initial_core.sql` (10 domain tables + indexes) |
| `scripts/dev/health.sh` | Local health check script | Implemented | Curls `/health/live` and `/health/ready` |
| `docs/` | Architecture, PoCs, system design, agent kit, 15-phase plan | Complete baseline | `architecture/`, `technology/`, `licensing/`, `poc/`, `agent/`, `system-design/`, `phases/` |
| `services/vision-worker/` | Python vision worker | `NOT_IMPLEMENTED` | Deferred to `P08` |
| `task-packs/` | Domain Task Packs | `NOT_IMPLEMENTED` | Deferred to `P10`–`P11` |

---

## 2. Existing API Route Inventory (`apps/api/src/`)

| Method & Path | Auth / CSRF | Schema Contract | Web Consumer (`apps/web/src/lib/api.ts`) |
| :--- | :--- | :--- | :--- |
| `GET /health/live` | Public | `HealthLiveResponseSchema` | Used by `scripts/dev/health.sh` |
| `GET /health/ready` | Public | `HealthReadyResponseSchema` | `fetchNodeHealth()` |
| `GET /api/v1/node` | Public | `NodeSummaryResponseSchema` | `fetchNodeHealth()` |
| `POST /api/v1/auth/session` | Public (rate-limited 20/min) | `LoginRequestSchema` → `SessionResponseSchema` | `login()` |
| `DELETE /api/v1/auth/session` | `requireAuth` + CSRF | `{ ok: true }` | `logout()` |
| `GET /api/v1/me` | `requireAuth` | `MeResponseSchema` | `getCurrentSession()` |
| `GET /api/v1/workspaces` | `requireAuth` | `WorkspaceListResponseSchema` | `listWorkspaces()` |
| `POST /api/v1/workspaces` | `requireAuth` + CSRF | `CreateWorkspaceRequestSchema` → `WorkspaceSchema` | `createWorkspace()` |
| `GET /api/v1/workspaces/:workspaceId/projects` | `requireAuth` + membership | `ProjectListResponseSchema` | `listProjects()` |
| `POST /api/v1/workspaces/:workspaceId/projects` | `requireAuth` + CSRF + non-viewer | `CreateProjectRequestSchema` → `ProjectSchema` | `createProject()` |
| `GET /api/v1/projects/:projectId` | `requireAuth` + membership | `ProjectSchema` | API integration test only (not yet called by `apps/web`) |

---

## 3. Database Inventory (`camera_intel_dev` & `camera_intel_test`)

PostgreSQL server: `postgresql@17` (`17.10` on `127.0.0.1:5432`).  
Applied migration: `0001_initial_core.sql` (`Pending: 0`).

11 tables present in `public` schema:
1. `schema_migrations` (`filename`, `sha256`, `applied_at`)
2. `users` (`users_pkey`, `users_email_key`)
3. `user_sessions` (`user_sessions_pkey`, `user_sessions_token_hash_key`, `idx_user_sessions_user_id`)
4. `workspaces` (`workspaces_pkey`)
5. `memberships` (`memberships_pkey`, `idx_memberships_user_id`)
6. `projects` (`projects_pkey`, `idx_projects_workspace_id`)
7. `capture_sessions` (`capture_sessions_pkey`) — schema exists; no API routes yet
8. `media_assets` (`media_assets_pkey`, `media_assets_storage_key_key`, `idx_media_assets_project_sha256`) — schema exists; no API routes yet
9. `upload_sessions` (`upload_sessions_pkey`, `idx_upload_sessions_project_state`) — schema exists; no API routes yet
10. `upload_chunks` (`upload_chunks_pkey`) — schema exists; no API routes yet
11. `audit_events` (`audit_events_pkey`, `idx_audit_events_workspace_created`)

---

## 4. Media Storage, Camera & AI/CV Status

- **Media storage (`apps/api/src/storage/media-storage.ts`):** `LocalFilesystemMediaStorage` implements opaque key generation (`originals/YYYY/MM/<assetId>.<ext>`), path-traversal checks, atomic temp-file write + `fsync` + `rename` with SHA-256 hashing, read/exists/delete, and disk-space/writability health checks. Not yet exposed via HTTP upload/download endpoints.
- **Camera capture (`M05`):** `NOT_IMPLEMENTED` (explicit placeholder footer note in `apps/web/src/App.tsx`).
- **Wireless pairing (`M06`):** `NOT_IMPLEMENTED`.
- **Job orchestration (`M07`), Vision worker (`M08`), Calibration (`M09`), Task Packs (`M10`), Particle inspection (`M11`), Review/export (`M12`), Collaboration (`M13`):** `NOT_IMPLEMENTED`.

---

## 5. Missing / Incomplete Engineering Items (`P01` Scope)

1. No code formatter or linter configured (no ESLint, Biome, or Prettier config).
2. No GitHub Actions CI workflow (`.github/workflows/`).
3. No Python project manifest (`pyproject.toml`) or isolated `uv` virtual environment yet.
4. No root `dev` single-command launcher or `dev:stop` script yet (`dev:api` and `dev:web` are separate).
5. `apps/web` has only 1 unit smoke test and no DOM/Playwright browser tests.
