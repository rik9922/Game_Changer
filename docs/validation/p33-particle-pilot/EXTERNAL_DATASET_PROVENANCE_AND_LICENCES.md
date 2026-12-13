# P33 External Dataset Provenance & Licence Policy (`§6.3.5`)

**Policy ID:** `p33.external_datasets.v1`  
**Phase:** `P33` — Flagship Domain Pilot and Real Dataset Acquisition Foundation  

---

## 1. Zero-Budget & Commercial Licence Gate

1. Public downloadability on GitHub, Kaggle, Zenodo, or academic mirrors **is not** permission for reuse or commercial-compatible deployment.
2. Before any external dataset is downloaded, imported, or referenced alongside this platform:
   - Inspect exact upstream licence text (MIT, Apache-2.0, BSD-2/3-Clause, CC0-1.0, CC-BY-4.0 are potentially eligible subject to attribution; **`CC-BY-NC*`**, **`NC` academic-only**, **`AGPL` data stipulations**, and **missing/unclear licences** are **REJECTED** for commercial-capable platform distribution).
   - Verify no privacy/PII, face recognition, or third-party watermark restrictions exist.
   - Verify exact label ontology & domain geometry match (`§6.3.1` overhead tray inspection vs. microscopy/industrial conveyors).

---

## 2. Current P33 Pilot Posture on External Datasets

| Candidate Category | Licence / Source Audit Status | Decision for `P33` Particle Pilot |
| :--- | :--- | :--- |
| Synthetic generated PNG test fixtures (`makeClassPng`, `particle_eval.py` circles) | Internal Apache/MIT repo test code | **Software/unit debugging ONLY (`is_synthetic_debug = true`).** Prohibited as physical accuracy evidence or `P33` real-data validation. |
| Unaudited public Roboflow Universe / Kaggle "sand / granule / pebble" packs | Frequently mixed `CC-BY-NC-4.0`, scraped web images, or missing source provenance and mismatched optical scale | **EXCLUDED (`NOT APPROVED`)** unless individually audited by owner with verified permissive licence + domain fit. |
| Locally captured physical tray specimens (Laptop webcam / Paired Mobile Companion) | 100% owner-captured original visual evidence with explicit `training_authorizations` and `reuse_basis` | **PRIMARY & MANDATORY SOURCE** for `P33`–`P39` validation. |

---

## 3. Pre-Merge Governance Rule

If an audited external permissive dataset is ever added later (`data_source = 'verified_external_dataset'`), it **must**:
1. Be stored in a clearly tagged batch/project or flagged in `source_reference` & `reuse_basis`.
2. Record exact SPDX licence ID, upstream URL, version/commit hash, and explicit label mapping (`external_label -> p33_taxonomy_label`).
3. Never be mixed invisibly into the owner's physical untouched holdout split (`test` holdout metrics must always report real local hardware captures separately).
