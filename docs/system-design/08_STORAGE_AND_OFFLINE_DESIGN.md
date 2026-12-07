# 08 — Media Storage, Offline Operation and Synchronisation

## 8.1 Storage classes

| Data | Authoritative location | Browser copy |
|---|---|---|
| User/workspace/membership | PostgreSQL | Cached view only |
| Job state/results metadata | PostgreSQL | Cached snapshot |
| Original media | Local media store | Temporary pending upload only |
| Derivatives/overlays | Local media store | On-demand cache |
| Model/Task Pack assets | Managed local asset directory + registry metadata | None by default |
| Draft offline annotations | Server + collaboration store | IndexedDB local document |
| Pending operations | Server after acceptance | IndexedDB queue until acknowledged |
| Secrets | OS secret store/environment | Never persist in browser app storage |

## 8.2 Media storage layout

Use opaque storage keys, not user filenames as paths.

Illustrative:
```text
var/
  data/
    media/
      originals/
        2026/
          12/
            <opaque-asset-id>.<ext>
      derivatives/
        thumbnails/
        previews/
        overlays/
      temporary/
        uploads/
        processing/
    models/
    task-packs/
    exports/
  backups/
```

Database stores the storage key and metadata. The storage adapter resolves it safely. Never accept raw filesystem paths from clients.

## 8.3 Original/derivative policy

- Original capture is immutable.
- EXIF/metadata extraction does not mutate original bytes.
- Normalised/rotated/compressed versions are derivatives.
- Every derivative records parent asset, transform version and hash.
- UI labels original vs derivative.
- Analysis input specifies which derivative or original was used.

## 8.4 Upload design

Preferred initial approach: resumable chunked HTTP upload over LAN.

Requirements:
- Configurable chunk size.
- Per-chunk integrity hash.
- Idempotent chunk retry.
- Upload session expiry.
- Server-confirmed received ranges/chunks.
- Final assembled hash.
- Atomic publish into original storage.
- Safe cleanup of incomplete sessions.
- Backpressure and upload concurrency limits.

Do not add a distributed object store or message broker just to support the first local node.

## 8.5 IndexedDB design

Use IndexedDB for:
- Pending capture metadata.
- Pending upload references/chunks where storage quota allows.
- Upload resume state.
- Cached project/evidence summaries.
- Draft annotations.
- Outbox of idempotent operations.

Do not assume browser storage is permanent or unlimited. Browser may evict it. Show pending data status and encourage upload/export before clearing site data.

## 8.6 Offline queue model

Each pending operation contains:
- `operation_id` stable UUID.
- `operation_type`.
- `workspace_id`.
- `resource_id` if known.
- `idempotency_key`.
- `created_at_client`.
- `payload_version`.
- `payload`.
- `state`: pending, sending, acknowledged, rejected, needs_user_action.
- `last_error_code`.

On reconnect:
1. Re-authenticate.
2. Fetch current workspace permission and resource state.
3. Reconcile server-known operation IDs.
4. Resume uploads using server-confirmed chunk state.
5. Send operations in dependency order.
6. Mark acknowledged only after server confirmation.
7. Show rejected operations and reason to user.

## 8.7 Conflict policy

- Media upload: idempotent, content-addressed verification.
- Draft annotation: CRDT may merge concurrent changes.
- Project metadata: optimistic concurrency; show conflict when both changed.
- Official measurements: immutable revisions; no automatic overwrite.
- Review decision: explicit versioned action; conflicting decisions require resolution.
- Permissions: server authoritative; revoked permission blocks queued operation.

## 8.8 Backup and recovery

A backup plan must include both PostgreSQL and media files. Database-only backup is incomplete; media-only backup leaves orphaned or unreferenced assets.

Define:
- Consistent database backup.
- Media snapshot/backup.
- Manifest of asset IDs and hashes.
- Restore ordering and integrity reconciliation.
- Recovery-point and recovery-time objectives.
- Disk capacity alerts.
- Periodic restore drills.

Zero-budget initial backup may use a second local/external drive if available; do not assume the user owns one. Do not promise backup safety until tested.
