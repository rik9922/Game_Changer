# Phase 13 Completion Report — Collaboration & Offline Synchronisation (`M13`)

**Phase ID:** `P13`  
**Phase Name:** Collaboration & Offline Synchronisation (`M13`)  
**Status:** `READY_FOR_REVIEW`  
**Git Base Commit (`P12`):** `c4ef334b56a130561c92635c9c1b22657e829c08` (`main`)

---

## 1. Implementation Summary

Delivered the `M13` workspace collaboration, live presence, non-authoritative shared drafts, and offline synchronisation subsystem—maintaining server-side authorization, explicit conflict resolution, and official record authority:

- **PostgreSQL Additive Migration (`0009_collaboration_offline_sync.sql`) & Drizzle Schema:** Added `annotation_drafts` (optimistic revisioned per-result shared scratchpad) and `sync_operation_receipts` (`(workspace_id, actor_user_id, client_op_id)` uniqueness for idempotent offline batch replay).
- **Shared Contracts (`packages/api-contracts/src/collaboration.ts`):** TypeBox schemas for presence participants, collaboration events, shared drafts (`authoritative: false`), and idempotent offline batch sync operations/outcomes (`applied | conflict | rejected | duplicate`).
- **Real-Time Hub & REST/WS Endpoints (`collaboration.hub.ts`, `collaboration.routes.ts`, `reviews-exports.routes.ts`):**
  - Authenticated workspace WebSocket `/api/v1/workspaces/:workspaceId/collab/ws` with origin/cookie/membership checks, `presence.snapshot`, `after_seq` replay, live broadcast on review/annotation/draft mutations, and strict ping-only client frame policy (`WS_MUTATIONS_NOT_ALLOWED`).
  - `GET /api/v1/workspaces/:workspaceId/presence`, `GET/PUT /api/v1/results/:resultId/draft` (`409 REVISION_CONFLICT`), and `POST /api/v1/workspaces/:workspaceId/sync/batch` (rejecting offline `review.create`/`measurement.create` with `OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY`).
- **Browser Offline Cache & Collaboration Panel (`offline-store.ts`, `CollaborationPanel.tsx`, `App.tsx`):** Zero-dependency IndexedDB (`camera_intel_offline_v1`) cache & per-workspace FIFO outbox with Node test fallback, live presence viewer, shared draft co-editing, manual/browser offline queue toggle, reconnect auto-sync, and explicit conflict resolution UI (**Keep Server Version** / **Overwrite with My Edit**).
- **Yjs Architectural Evaluation (`ADR-005`):** Evaluated Yjs vs. revisioned PostgreSQL + WebSocket + IndexedDB outbox and recorded rationale for keeping official records and semantic conflict visibility outside CRDT auto-merge.

---

## 2. Files Changed

| Action | Path | Purpose |
| :--- | :--- | :--- |
| Modified | `implementation/status/PHASE_STATUS.md` | Marked `P12` `ACCEPTED`; transitioned `P13` to `IN_PROGRESS` then `READY_FOR_REVIEW`. |
| Created | `database/migrations/0009_collaboration_offline_sync.sql` | Additive `annotation_drafts` and `sync_operation_receipts` tables + indexes. |
| Modified | `apps/api/src/db/schema.ts` | Drizzle schema definitions for `annotationDrafts` and `syncOperationReceipts`. |
| Modified | `apps/api/test/runtime-lifecycle.test.ts` | Updated expected migration `applied_count` from `8` to `9`. |
| Created | `packages/api-contracts/src/collaboration.ts` | Shared TypeBox schemas for `P13` collaboration, presence, drafts, and batch sync. |
| Modified | `packages/api-contracts/src/index.ts` | Exported `collaboration.ts`. |
| Modified | `packages/api-contracts/test/contracts.test.ts` | Added `P13` contract validation test suite. |
| Modified | `apps/api/src/modules/devices/devices.routes.ts` | Exported `isOriginAllowedForWs` for reuse without duplication. |
| Created | `apps/api/src/modules/collaboration/collaboration.hub.ts` | Per-workspace `CollaborationHub` managing presence & monotonic event replay. |
| Created | `apps/api/src/modules/collaboration/collaboration.routes.ts` | WS `/collab/ws`, `/presence`, `/draft`, and `/sync/batch` routes with RBAC & idempotency. |
| Modified | `apps/api/src/modules/reviews/reviews-exports.routes.ts` | Broadcast `annotation.*` and `review.recorded` events to `CollaborationHub`. |
| Modified | `apps/api/src/app.ts` | Wired `CollaborationHub` and registered `collaborationRoutes`. |
| Modified | `apps/web/src/lib/api.ts` | Added `getWorkspacePresence`, `getResultDraft`, `upsertResultDraft`, and `syncOfflineBatch`. |
| Created | `apps/web/src/collaboration/offline-store.ts` | IndexedDB result cache and workspace-isolated pending operation outbox. |
| Created | `apps/web/src/collaboration/CollaborationPanel.tsx` | Live presence, shared draft, offline queue, conflict resolution, and activity feed UI. |
| Modified | `apps/web/src/App.tsx` | Mounted `CollaborationPanel` and updated footer to `P13` active / `P14` next. |
| Created | `apps/web/test/offline-store.test.ts` | Unit tests for snapshot caching, FIFO ordering, and workspace queue isolation. |
| Created | `apps/api/test/collaboration-sync.integration.test.ts` | WS auth/origin/isolation, presence, live broadcast, replay, optimistic concurrency, deduplication & official authority tests. |
| Created | `implementation/decisions/ADR-005-collaboration-and-yjs-evaluation.md` | Yjs vs. server-authoritative revisioned sync ADR. |
| Created | `docs/operations/COLLABORATION_AND_OFFLINE_SYNC.md` | Operational & conflict-handling documentation for `M13`. |
| Created | `implementation/evidence/phase-13/PHASE_13_COMPLETION_REPORT.md` | Section 10 completion evidence report. |

---

## 3. Acceptance Criteria Classification

| Criterion | Status | Evidence |
| :--- | :--- | :--- |
| Authorised users collaborate with presence & live updates | `PASS` | `CollaborationHub`, `/collab/ws`, `collaboration-sync.integration.test.ts`, and dual-user Playwright E2E confirmed real-time join/leave presence and live draft/annotation updates across two isolated browser contexts. |
| Unauthorised users, bad origins & cross-workspace actors blocked | `PASS` | Unauthenticated, mismatched origin, and workspace outsider WS upgrades rejected (`1008`); REST endpoints return `404` for outsiders and `403` for `viewer` edits. |
| Offline edits queue safely & sync reliably on reconnect | `PASS` | IndexedDB `camera_intel_offline_v1` outbox + `POST /sync/batch` verified idempotent replay (`duplicate` with zero duplicate DB rows) in `collaboration-sync.integration.test.ts` and Playwright dual-user E2E. |
| Conflicts handled predictably (no silent merge overwrites) | `PASS` | Stale `expected_revision` triggers `409` / `outcome: 'conflict'` returning `server_record`; UI surfaces explicit Keep Server vs. Overwrite choice. |
| Official measurements/approvals remain server-authoritative | `PASS` | Offline `review.create` and `measurement.create` rejected (`OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY`); Yjs CRDT evaluation recorded in `ADR-005`. |
| Multi-node horizontal WebSocket fan-out / Yjs rich-text buffers | `NOT TESTED` | Intentionally deferred (`ADR-005`); single-node in-memory `CollaborationHub` matches current local-first deployment topology. |

---

## 4. Testing Results

| Suite | Command | Scope & Outcome |
| :--- | :--- | :--- |
| Format & Lint | `pnpm format && just check` | Biome (`119` files, `0` errors); Ruff check & format (`18` Python files cleanly formatted). |
| Builds & Typecheck | `just check` | All 3 TS packages + Vite bundle built & typechecked cleanly; `pyright` (`0` errors). |
| JS/TS Unit & Integration | `just check` (`pnpm test`) | **77 passed (0 failed, 0 skipped):** `api-contracts` `14/14`, `apps/web` `10/10` (`offline-store.test.ts`), `apps/api` `53/53` across `21` files (`collaboration-sync.integration.test.ts`, plus all `P01`–`P12` suites). |
| Python CV & Worker | `just test-py` | `pytest`: **14 passed**. |
| Migrations | `pnpm db:status` | `9` applied (`0001`–`0009`), `0` pending on both `camera_intel_dev` and `camera_intel_test`. |
| Security Scan | `just security` (`gitleaks`) | `19` commits scanned, `0` leaks. |
| Backup & Restore Drill | `./scripts/db/backup.sh` + `./scripts/db/restore-verify.sh` | SHA-256 manifest `OK` and isolated restore of all `30` tables cleanly verified. |
| Dual-User Live E2E (Playwright) | Live API + Vite (`5173`) + 2 isolated Chromium contexts (`operator@local.dev` & `analyst@local.dev`) | Verified dual presence (`Local Operator` + `Lab Analyst`), live WS draft propagation (`rev 1`), WS leave on offline toggle, IndexedDB queuing (`pending=2`), concurrent online edit conflict surfacing server vs. local text on reconnect, offline annotation live broadcast, and explicit `Overwrite with My Edit` resolution reaching `pending=0` with live sync back to Peer A. |

---

## 5. Previously Accepted Functionality (`P00`–`P12` Regressions)

All previously accepted `P00`–`P12` suites passed with zero regressions (`runtime-lifecycle.test.ts` updated solely for expected `applied_count: 9`).

---

## 6. Recommended Next Phase

After owner review and approval of `P13`, proceed to **`P14 — Security, Packaging & Release (M14)`**.
