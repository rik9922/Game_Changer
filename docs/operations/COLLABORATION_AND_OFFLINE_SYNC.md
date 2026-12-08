# Collaboration & Offline Synchronisation (`M13`)

## 1. Architecture Overview

Module `M13` adds multi-user collaboration and offline resilience without weakening server authority:

- **Authenticated Workspace Presence & Event Stream (`GET /api/v1/workspaces/:workspaceId/collab/ws`):**
  - Enforces WebSocket origin validation (`isOriginAllowedForWs`), session cookie authentication, and active PostgreSQL workspace membership (`1008` on rejection).
  - Sends an initial `presence.snapshot` on connect, replays missed workspace events via `?after_seq=<n>`, and broadcasts `presence.joined`, `presence.updated`, `presence.left`, `annotation.created`, `annotation.updated`, `draft.updated`, and `review.recorded`.
  - WebSocket frames accept only `presence.ping`; data mutations sent over WS are rejected with `WS_MUTATIONS_NOT_ALLOWED`.
- **Non-Authoritative Shared Drafts (`GET/PUT /api/v1/results/:resultId/draft`):**
  - Backed by `annotation_drafts` (`authoritative: false`).
  - Optimistic concurrency (`expected_revision`) increments `revision` atomically and returns `409 REVISION_CONFLICT` with the current `server_record` when stale.
  - Restricted to `owner`/`admin`/`member` (`viewer` -> `403`, outsider -> `404`).
- **Offline Cache & Reconnect Batch Sync (`POST /api/v1/workspaces/:workspaceId/sync/batch`):**
  - Browser clients cache result snapshots and queue offline draft/annotation operations in IndexedDB (`camera_intel_offline_v1`, per-workspace isolated).
  - On reconnect, batched operations are processed with idempotency receipts (`sync_operation_receipts` keyed on `(workspace_id, actor_user_id, client_op_id)` -> `duplicate` on replay), `audit_events` (`via_offline_sync: true`), and explicit `conflict` reporting rather than silent overwrites.
  - Queued official actions (`review.create`, `measurement.create`) are explicitly rejected (`OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY`).

## 2. Conflict Resolution Workflow in the Web UI

When `CollaborationPanel` detects `outcome: 'conflict'` during reconnect sync, it pauses that edit in **Sync Conflicts Requiring Explicit Decision**, displaying both the server draft revision/content and the user's local edit with two explicit choices:
1. **Keep Server Version**: discards the conflicting local draft edit and adopts the server revision.
2. **Overwrite with My Edit**: submits `PUT /api/v1/results/:resultId/draft` against the server's latest revision so peers receive the resolved edit live over WebSocket.
