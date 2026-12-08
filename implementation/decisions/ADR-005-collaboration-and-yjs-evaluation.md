# ADR-005: Real-Time Collaboration, Offline Synchronisation & Yjs Evaluation (`M13`)

- **Date:** 2026-12-08
- **Phase:** `P13 — Collaboration & Offline Synchronisation (M13)`
- **Status:** Accepted for `M13`

## Context

`M13` requires multi-user workspace presence, real-time shared annotations/drafts, and offline browser queueing with predictable conflict handling, while preserving strict workspace authorization and scientific integrity:
- Original AI results, official measurements (`P09`), human corrections (`P11`), and official review approvals (`P12`) must remain server-authoritative in PostgreSQL with full audit trails.
- Silent CRDT auto-merging of scientific numbers or official sign-offs is prohibited (`docs/system-design/04_WORKFLOW_DESIGN.md` §4.10).
- The platform runs local-first on a 16 GB Apple-silicon host with a strict zero-budget constraint.

## Evaluation of Yjs vs. Revisioned PostgreSQL + WebSocket Sync

We evaluated integrating Yjs (`yjs`, `y-websocket`, `y-indexeddb`) against a lightweight PostgreSQL revisioned draft + authenticated WebSocket + IndexedDB outbox design:

| Criterion | Yjs (`yjs` + `y-websocket`) | Chosen Architecture (`annotation_drafts` + `sync_operation_receipts` + IndexedDB) |
| :--- | :--- | :--- |
| Server-side RBAC per operation | Requires decoding opaque binary Yjs update frames on every WS broadcast and filtering per user/role | Native TypeBox + Fastify REST/batch validation checks membership and role (`viewer` denied) before persistence or broadcast |
| Optimistic conflict visibility | Silently merges concurrent character/keystrokes inside CRDT state vector, obscuring concurrent edits | Enforces explicit `expected_revision`; surfaces deterministic `REVISION_CONFLICT` with both server and local values so users choose consciously |
| Auditability & idempotency | Binary CRDT snapshots do not map 1:1 to semantic audit actions | Every mutation writes PostgreSQL rows, `audit_events` (`via_offline_sync`), and `sync_operation_receipts` keyed by `client_op_id` |
| Official record boundary | Risk of treating CRDT convergence as official review/measurement truth | Physically separates `annotation_drafts` (`authoritative: false`) and rejects `review.create` / `measurement.create` in offline sync (`OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY`) |
| Footprint & dependency surface | Adds extra binary protocol & Yjs persistence complexity | Zero new NPM runtime dependencies; reuses `@fastify/websocket`, PostgreSQL, TypeBox, and native IndexedDB |

## Decision

1. Adopt **revisioned PostgreSQL persistence (`annotation_drafts`, `sync_operation_receipts`)**, an **authenticated read-only WebSocket collaboration hub (`CollaborationHub`)**, and an **IndexedDB client outbox (`camera_intel_offline_v1`)** as the `M13` baseline.
2. Keep WebSockets strictly for server-to-client broadcast, `after_seq` reconnect replay, and `presence.ping` heartbeats; reject any client mutation frames over WS (`WS_MUTATIONS_NOT_ALLOWED`).
3. Reject offline-queued official review decisions and measurements explicitly (`OFFICIAL_RECORD_REQUIRES_ONLINE_AUTHORITY`) so official scientific records always pass live server authorization and provenance checks.
4. Defer adopting Yjs (`yjs`) unless future field feedback demonstrates a validated need for simultaneous sub-second character-level rich-text co-editing inside non-authoritative scratchpads.

## Consequences

- Zero new runtime dependencies added; simple single-node operational model.
- Multi-node horizontal WebSocket fan-out across separate API instances would require adding a pub/sub broker (out of scope for local single-node M13).
