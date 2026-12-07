# 03 — Domain Model, Data Ownership and Persistence Design

## 3.1 Aggregate boundaries

| Aggregate | Root | Invariants |
|---|---|---|
| Workspace | Workspace | Membership and role scope; owner cannot be accidentally orphaned |
| Device | Device | Pairing/revocation lifecycle; credentials never exposed |
| Capture | CaptureSession | Capture provenance and device/operator association |
| Evidence | MediaAsset | Immutable original, unique content hash policy, valid storage state |
| Task Pack | TaskPackVersion | Immutable published version and manifest checksum |
| Job | AnalysisJob | Valid state transitions, idempotency and lease ownership |
| Result | AnalysisResult | Immutable execution provenance; corrections are revisions |
| Calibration | CalibrationProfile | Method, device, target, validity and uncertainty |
| Review | ReviewRecord | Reviewer identity, explicit decision and audit history |

## 3.2 Conceptual ER model

```mermaid
erDiagram
  USER ||--o{ MEMBERSHIP : has
  WORKSPACE ||--o{ MEMBERSHIP : contains
  WORKSPACE ||--o{ PROJECT : owns
  PROJECT ||--o{ CAPTURE_SESSION : groups
  DEVICE ||--o{ CAPTURE_SESSION : used_for
  CAPTURE_SESSION ||--o{ MEDIA_ASSET : produces
  PROJECT ||--o{ MEDIA_ASSET : contains
  TASK_PACK ||--o{ TASK_PACK_VERSION : versions
  TASK_PACK_VERSION ||--o{ ANALYSIS_JOB : executes
  MEDIA_ASSET ||--o{ JOB_INPUT : input_to
  ANALYSIS_JOB ||--o{ JOB_EVENT : records
  ANALYSIS_JOB ||--o| ANALYSIS_RESULT : produces
  ANALYSIS_RESULT ||--o{ MEASUREMENT : contains
  ANALYSIS_RESULT ||--o{ ANNOTATION : includes
  CALIBRATION_PROFILE ||--o{ MEASUREMENT : supports
  ANALYSIS_RESULT ||--o{ REVIEW_RECORD : reviewed_by
  USER ||--o{ AUDIT_EVENT : actor
  WORKSPACE ||--o{ AUDIT_EVENT : scopes
```

## 3.3 Core tables (logical)

### Identity and workspace
- `users`: id, display_name, email/username, auth fields or external identity reference, status, created_at.
- `workspaces`: id, name, owner_user_id, settings_json, created_at.
- `memberships`: workspace_id, user_id, role, status, joined_at.
- `projects`: id, workspace_id, name, description, status, created_by, created_at.

### Device and pairing
- `devices`: id, workspace_id, label, platform, browser, capability_json, status, last_seen_at, revoked_at.
- `pairing_sessions`: id, workspace_id, token_hash, expires_at, consumed_at, created_by, created_at.
- `device_sessions`: id, device_id, session_hash, expires_at, revoked_at, last_seen_at.

### Evidence
- `capture_sessions`: id, workspace_id, project_id, device_id, operator_user_id, started_at, ended_at, capture_context_json.
- `media_assets`: id, workspace_id, project_id, capture_session_id, parent_asset_id, asset_kind, storage_key, original_filename, mime_type, byte_size, sha256, width, height, duration_ms, captured_at, ingested_at, state, metadata_json.
- `media_derivatives`: id, source_asset_id, derivative_kind, storage_key, sha256, transform_version, created_at.
- `upload_sessions`: id, asset_id, upload_token_hash, expected_size, chunk_size, received_bytes, state, expires_at.

### Task Packs and models
- `task_packs`: id, publisher, current_status.
- `task_pack_versions`: id, task_pack_id, version, manifest_json, manifest_sha256, compatibility_json, licence_json, status, published_at.
- `model_artifacts`: id, name, version, framework, storage_key, sha256, licence_json, provenance_json, runtime_requirements_json, status.

### Jobs and results
- `analysis_jobs`: id, workspace_id, project_id, task_pack_version_id, requested_by, idempotency_key, state, priority, parameters_json, input_manifest_json, worker_id, lease_expires_at, heartbeat_at, attempt, max_attempts, created_at, started_at, finished_at, error_code.
- `job_inputs`: job_id, media_asset_id, role, input_order.
- `job_events`: id, job_id, sequence, event_type, progress, message_code, safe_details_json, created_at.
- `analysis_results`: id, job_id, schema_version, status, payload_json, quality_json, limitations_json, execution_json, created_at.
- `result_artifacts`: id, result_id, artifact_kind, storage_key, mime_type, sha256, metadata_json.

### Measurement and review
- `calibration_profiles`: id, workspace_id, device_id, method, camera_model, parameters_json, reference_target_json, uncertainty_json, valid_from, valid_until, status.
- `measurements`: id, result_id, calibration_profile_id, value, unit, coordinate_space, geometry_json, uncertainty_json, method, validity_status, created_at.
- `annotations`: id, result_id, author_user_id, geometry_json, label, body, revision, status, created_at, updated_at.
- `review_records`: id, result_id, reviewer_user_id, decision, rationale, revision, created_at.

### Governance
- `audit_events`: id, workspace_id, actor_user_id, action, resource_type, resource_id, outcome, request_id, safe_metadata_json, created_at.

## 3.4 Database rules

- Use UUID/ULID-like opaque identifiers; do not expose sequential internal IDs if that creates enumeration risk.
- Use foreign keys and explicit unique constraints.
- Workspace-scoped rows must carry workspace scope or be reachable through a strictly enforced parent relationship.
- Use database transactions for state transitions and finalisation.
- Use optimistic concurrency (`version` or `updated_at`) for mutable review/annotation records.
- Keep high-volume job events append-oriented; archive/compact only with a defined retention policy.
- Store domain-specific payloads as versioned JSON where flexibility is necessary, but keep frequently queried and security-relevant fields relational.
- Do not store large image/video blobs in ordinary relational rows.
- Define backup/restore and media/database consistency procedures.

## 3.5 Asset state machine

`initiated → uploading → verifying → available`

Failure paths:
- `uploading → expired`
- `verifying → rejected`
- `available → quarantined` (security/integrity concern)
- `available → deletion_pending → deleted`

A failed upload never creates an `available` asset. A result may only reference available, authorised inputs.

## 3.6 Job state machine

`queued → leased → running → succeeded`

Alternative terminal or retry paths:
- `leased → queued` when lease expires before execution and attempts remain.
- `running → retry_wait → queued` for classified transient failures.
- `queued/leased/running → cancelled` when cancellation is accepted.
- `running → failed` for terminal failures or exhausted retries.

All transitions are validated by the application/worker protocol and persisted. A client cannot set job state.

## 3.7 Provenance manifest

Every result stores or references:
- Input asset IDs and SHA-256 hashes.
- Capture metadata snapshot.
- Task Pack ID, version and manifest checksum.
- Model/algorithm IDs, versions and checksums.
- Preprocessing configuration and version.
- Worker/runtime versions.
- Calibration profile and reference target where applicable.
- Job parameters and execution timestamp.
- Human review/correction lineage.

## 3.8 Retention and deletion

Deletion must be a controlled workflow:
1. Authorise request.
2. Mark resource deletion pending.
3. Prevent new jobs using the resource.
4. Check legal/retention holds if implemented.
5. Delete derivatives and originals according to policy.
6. Remove or anonymise metadata where appropriate.
7. Record a minimal audit event without retaining deleted content.
8. Verify storage cleanup and reconcile orphan files.

Do not implement irreversible bulk deletion without explicit user confirmation and tested recovery/backup.
