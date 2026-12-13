# P33 Pilot Dataset Schema & Versioning Procedure

**Schema ID:** `p33.dataset_schema.v1`  
**Phase:** `P33` — Flagship Domain Pilot and Real Dataset Acquisition Foundation  

---

## 1. Training Candidate Metadata Contract (`§6.3.3`)

Every visual asset considered for P33 pilot curation carries verified system provenance plus structured acquisition metadata stored cleanly in `media_assets`, `capture_sessions`, `media_acquisition_groups`, `quality_assessments`, and `training_authorizations`:

| Field | Authoritative Location | Enforcement |
| :--- | :--- | :--- |
| `specimen_id` | `media_assets.metadata_json.specimen_id` + `media_acquisition_groups.specimen_id` | Groups repeated/multi-angle/multi-device captures of the same physical preparation (`specimen:<id>`). |
| `batch_id` | `media_assets.metadata_json.batch_id` + `media_acquisition_groups` (`batch:<id>`) | Prevents physical batch leakage when specimen IDs are not distinct. |
| `scene_id` | `media_assets.metadata_json.scene_id` + `media_acquisition_groups.scene_id` | Identifies workstation / lighting fixture geometry. |
| `capture_session_id` | `media_assets.capture_session_id` (`capture_sessions.id`) | Links upload/stream back to device session and operator. |
| `device_id` | `capture_sessions.device_id` & `media_assets.metadata_json.device_label` | Identifies laptop/mobile imaging sensor used. |
| `acquisition_protocol_id` | `media_assets.metadata_json.acquisition_protocol_id` | Expected `'p33.particle_tray.v1'` for structured tray captures. |
| `physical_reference_record` | `media_assets.metadata_json.physical_reference_record` | Structured JSON (`reference_method`, `expected_particle_count`, `expected_foreign_count`, `sample_material`, `foreign_object_class`, `reference_notes`). |
| `data_source` | `media_assets.metadata_json.data_source` | One of `'local_camera_capture'`, `'mobile_paired_capture'`, `'local_file_import'`, `'verified_external_dataset'`; explicitly distinguishes synthetic test assets (`is_synthetic_debug: true`). |
| `reuse_basis` | `media_assets.metadata_json.reuse_basis` + `training_authorizations` | Documents permission & reuse basis alongside active project/session/asset authorization grant (`training_authorizations` remains authoritative for `allow`/`withdraw`). |
| `capture_quality_status` | `quality_assessments` (`pass` / `warn` / `fail`) + client capture diagnostics | Quality checks never silently overwrite original bytes (`originals/` stays immutable; derivatives live separately in `derivatives/`). |

API updates flow through `PUT /api/v1/assets/:assetId/pilot-metadata` (RBAC-enforced, audit-logged) and readiness is evaluated live via `GET /api/v1/projects/:projectId/pilot-readiness`.

---

## 2. Dataset Versioning & Split Leakage Procedure (`§6.3.7`)

1. **Ingest & Quarantine Probe:** Every capture enters `quarantined` and promotes to `ready` (`verified_probed_at IS NOT NULL`) only after SHA-256 and FFprobe/Pillow structural verification.
2. **Quality & Reference Screening:** Run Quality Assessment (`P16`); verify physical reference tally & pilot metadata completeness.
3. **Training Authorization Gate:** Owner/Admin grants explicit `training_authorizations` (`authorized_basis`, `source_reference`, non-ephemeral retention).
4. **Annotation & Dual Verification:** Annotators label verified originals (`asset_annotation_versions`); reviewer approves (`verified` / `approved`). Rejected annotations (`annotation_rejected`) and mismatched annotation types (`annotation_type_mismatch`) are excluded automatically per `P32`.
5. **Near-Duplicate Triage & Leakage-Safe Splitting:**
   - Group keys resolve deterministically by `specimen:` -> `batch:` -> `scene:` -> `video:` -> `session:` -> `ingest_window:`.
   - Near-duplicate perceptual pairs (`dHash`/`pHash`) are reviewed and merged if depicting the same specimen.
   - Target splits reserve an **untouched `test` holdout** (minimum 15%–20% of distinct physical specimens/batches, zero shared specimens/batches with `train`/`val`).
6. **Immutable Snapshot Publication:** Publish `training_dataset_versions` with frozen `annotation_version_id`, `annotation_payload_sha256`, `asset_sha256`, and deterministic `snapshot_sha256`.

---

## 3. Real-Data Acquisition Checklist (`§6.3.6`)

- [ ] Owner selects target dry granular material & distinguishable foreign-object class.
- [ ] Physical inspection workstation configured per [`CAPTURE_SOP.md`](CAPTURE_SOP.md) (matte tray, diffused light, rigid tripod/stand).
- [ ] Calibration board/scale photographed in same focal plane (`P34` prep).
- [ ] Minimum recommended pilot batch captured (`>= 15` distinct specimens / batches, `>= 2` repeat captures per specimen, covering clean + seeded foreign-object cases, with `>= 3` specimens strictly held out in untouched `test` split).
- [ ] Every capture carries complete `specimen_id`, `batch_id`, `acquisition_protocol_id`, `physical_reference_record`, `data_source`, and `reuse_basis`.
- [ ] Physical ground-truth reference tallies independently verified (`manual_physical_tally` / `seeded_contaminant_count`).
- [ ] Dual annotation review completed; published dataset snapshot `snapshot_sha256` verified.
