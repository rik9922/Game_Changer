# Review, Cryptographic Provenance & Verifiable Export (`M12`)

## 1. Purpose & Design Invariants

Module `M12` implements structured evidence review, full cryptographic provenance manifests, result comparison, and verifiable local export generation while preserving strict scientific and security invariants:

- **Immutable Original AI Output:** Original `analysis_results` rows are never overwritten by annotations, human corrections (`P11`), or official review approvals.
- **Role-Based Review Governance:**
  - `viewer`: read-only access to provenance, annotations, reviews, comparisons, and export downloads.
  - `member`: may add/resolve annotations and generate exports in addition to viewing.
  - `owner` / `admin`: exclusive authority to record official review decisions (`approved`, `rejected`, `reanalysis_requested`) via `POST /api/v1/results/:resultId/reviews`.
  - Workspace non-members receive `404 RESOURCE_NOT_FOUND` across all endpoints.
- **Annotation Optimistic Concurrency:** Updates via `PATCH /api/v1/annotations/:annotationId` require `expected_revision` and return `409 REVISION_CONFLICT` if another update incremented the revision concurrently.

## 2. Cryptographic Provenance Manifest (`p12.provenance.v1`)

`GET /api/v1/results/:resultId/provenance` (default `?redact=true`) assembles a canonical SHA-256 provenance manifest (`provenance_sha256`) linking:

1. **Result & Job Identity:** `result.id`, `job.id`, `task_pack_id`, `task_pack_version`, `manifest_sha256`, `worker_id`, parameters, and execution summary.
2. **Task Pack Provenance:** version record, `manifest_sha256`, and licence metadata.
3. **Live Source Media Integrity:** every `job_inputs` media asset is checked live on local storage (`mediaStorage.exists` + `hashStoredFile`) and compared against `media_assets.sha256`, yielding `verified`, `mismatch`, or `missing` (`all_source_media_verified`).
4. **Calibration & Measurements:** linked `calibration_profiles` and counts of `validated` / `uncalibrated` / `invalid` `measurements`.
5. **Human Overlay Summary:** open/resolved `annotations`, net particle/foreign deltas from `result_corrections`, and latest official review decision plus snapshot hash.

## 3. Metadata Redaction & Safe Rendering

- **Default Redaction (`redact_sensitive_metadata: true`):** Recursively strips keys matching GPS/location/coordinate/serial/IMEI/MAC/IP/email/phone/owner PII patterns from `capture_context_json`, `asset.metadata_json`, and job parameters before serialization or export.
- **Export Formats (`json`, `csv`, `html`):**
  - Stored atomically under `<varRoot>/data/media/exports/<exportId>.<format>`.
  - `csv` applies spreadsheet formula-injection neutralization for non-numeric cells starting with `=`, `+`, `@`, or `-`.
  - `html` renders a standalone local-only printable report (zero external CDN requests) with strict HTML entity escaping (`&`, `<`, `>`, `"`, `'`).
  - Native binary PDF generation is intentionally deferred until a vetted zero-cost offline headless/library printer is justified; the standalone HTML report covers local print-to-PDF workflows cleanly.

## 4. Verifiable Downloads

`GET /api/v1/exports/:exportId/download` re-verifies existence and computes a live SHA-256 checksum on the stored export artifact before serving bytes. Any missing file or checksum discrepancy returns `409 EXPORT_INTEGRITY_ERROR`. Successful downloads return `X-Export-Sha256` and emit `export.downloaded` in `audit_events`.
