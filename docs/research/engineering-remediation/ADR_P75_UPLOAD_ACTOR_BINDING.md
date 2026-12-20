# ADR-P75-01 — Actor-Authenticated Creator-Bound Upload Sessions (`REM-12`)

**Date:** `2026-12-19`  
**Phase:** `P75` *(adapted from Master Prompt proposed `P72`)*  
**Status:** `ACCEPTED_FOR_REVIEW`

## Context

`upload_sessions.upload_token_hash` (`database/migrations/0001_initial_core.sql:88`) was populated with the SHA-256 of a random 24-byte `rawToken` during `POST /api/v1/projects/:projectId/uploads`, but `rawToken` was never returned in `UploadSessionResponseSchema` and `upload_token_hash` was never queried or validated by any endpoint. All upload routes already authenticate every request via `requireUserOrDeviceAuth` (session cookie + CSRF for browser actors; short-lived revocable Bearer token for paired devices) and workspace RBAC.

## Decision

Choose **explicit actor-authenticated, creator-bound upload sessions** rather than introducing a second redundant per-upload bearer capability token:

1. Persist `created_by` (already `NOT NULL`) and additive `created_by_device_id` (`0023_p75_upload_integrity_and_dedup.sql`) when a paired device initiates a session.
2. Enforce `assertUploadActorOwnership` on chunk upload and finalisation: workspace `owner`/`admin` retain recovery authority; `member` and paired devices may only mutate upload sessions they created (matching `created_by_device_id` for device sessions).
3. Stop generating and discarding unused random `rawToken` values; populate `upload_token_hash` with a deterministic non-secret sentinel (`sha256("actor-bound:" + uploadId)`) to satisfy the existing `NOT NULL` constraint without a destructive column drop (**Expand → Migrate → Contract**).

## Consequences

- Zero secret-token leaks or dead capability semantics.
- Cross-member and cross-device upload hijacking within the same workspace is blocked with `403 UPLOAD_ACTOR_MISMATCH`.
- Fully backward compatible with existing PWA and mobile companion upload clients.
