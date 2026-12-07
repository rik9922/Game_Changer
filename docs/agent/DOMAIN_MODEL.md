# Domain Model and Data Ownership

This is a conceptual model. Inspect the actual repository and existing schema before implementing or migrating.

## 1. Core entities

- **User:** authenticated principal.
- **Workspace:** security and collaboration boundary.
- **Membership:** user-to-workspace relationship with role and status.
- **Project:** named body of work within a workspace.
- **Device:** paired capture device with revocable credentials and capability metadata.
- **PairingSession:** short-lived, one-time pairing challenge/token with expiry and replay protection.
- **CaptureSession:** a capture activity with operator, device, timestamps and capture settings.
- **MediaAsset:** original image/video or derivative with storage locator, MIME type, byte size, hash and provenance.
- **MediaMetadata:** dimensions, duration, orientation, EXIF-derived fields where retained, capture time and quality observations.
- **CalibrationProfile:** camera/device and calibration-method-specific parameters, validity and calibration evidence.
- **TaskPack:** domain workflow definition and version.
- **ModelArtifact:** model file, checksum, runtime requirements, licence and provenance.
- **AnalysisJob:** request to execute a Task Pack against one or more evidence assets.
- **JobEvent:** durable lifecycle/progress/failure event.
- **AnalysisResult:** typed output, linked to job, input hashes, Task Pack and model/algorithm versions.
- **Measurement:** numeric value, unit, coordinate space, method, calibration reference, uncertainty and review state.
- **Annotation:** geometry/region/label/comment with author and revision.
- **Review:** reviewer decision and rationale.
- **AuditEvent:** security- and integrity-relevant event.
- **ExportArtifact:** generated report/package and reproducibility manifest.

## 2. Provenance requirements

Every result must be traceable to:
- Original media asset ID and cryptographic hash.
- Capture metadata and device where known.
- Preprocessing configuration/version.
- Task Pack ID and version.
- Algorithm/model identifier, version and checksum.
- Runtime and relevant configuration.
- Calibration profile and reference target where measurement is involved.
- Execution timestamp and worker/runtime identity.
- Human review or correction history where applicable.

If provenance is unavailable, represent it as unknown—not as a guessed value.

## 3. Data ownership rules

- Backend authorisation is authoritative.
- Database state is authoritative for job status, permissions, approvals and official measurements.
- Original media is immutable after ingest; edits create derivatives.
- A user correction creates a revision or review event; it must not erase the machine result.
- Yjs collaboration is for draft annotations/notes and presence only unless a future decision explicitly defines a safe merge model.
- Model and Task Pack versions must remain identifiable after updates; old results must not silently appear to have used new versions.

## 4. Result schema principles

A Task Pack result should be typed and versioned. At minimum include:
- `schema_version`
- `task_pack_id` and `task_pack_version`
- `status`: complete, partial, insufficient_evidence, or failed
- `inputs`: asset IDs and hashes
- `outputs`: domain-specific structured values
- `quality`: quality flags and warnings
- `uncertainty`: defined measures where applicable
- `limitations`: explicit scope boundaries
- `execution`: algorithm/model/runtime version metadata
- `created_at`

Do not force unrelated domains into a giant generic table of ambiguous fields. Use stable common metadata plus versioned Task Pack-specific payload schemas.
