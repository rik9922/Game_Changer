# Phase 68 Completion Report — Cross-Pack Review/Export Fixes + Microscopy `v0.2.0`, Multi-Version Pinning & Live Stage-Micrometer Controls

**Phase ID:** `P68`  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires project-owner sign-off; did NOT start `P69`)*  
**Evidence Tier:** Tier 0 Engineering Verification (vignetted brightfield, micrometer gating, parity, abstention) + Tier 1 Public Benchmarks (`CC BY 4.0` Zenodo SEM `HC2`/`HC1`, Optical MAHLI). **Tier 2 Physical Lab/Factory Specimens (`P63-B`): `BLOCKED_BY_EXTERNAL_INPUT` · Extended 15/30-min Soaks: `NOT TESTED` · Agriculture & Civil Domains: `DEFERRED`.**

---

## 1. Part A — Verified `P62`–`P67` Cross-Pack Review, Export & Lineage Fixes

1. **Overlay PNG Export (`defect_candidates` & `features`):** Updated [export-overlay-png.ts](../../../apps/api/src/modules/reviews/export-overlay-png.ts) (`extractResultOverlayBoxes`) to render `defect_candidates` (`tone: 'foreign'`, `peak_score` suffix) and microscopy `features` (`tone: 'particle'`, `um`/`px` diameter suffix).
2. **HTML / CSV / PDF Provenance Reports:** Updated [provenance.service.ts](../../../apps/api/src/modules/reviews/provenance.service.ts) (`renderCsvReport` `result_metric` rows and `renderHtmlReport` domain-aware summaries for `defect_candidate_count`, `feature_count`, and `morphology_summary`) and [export-pdf.ts](../../../apps/api/src/modules/reviews/export-pdf.ts) (`features_count` and `defect_candidates_count`).
3. **Domain-Aware Review Queue UI:** Updated [ReviewExportPanel.tsx](../../../apps/web/src/reviews/ReviewExportPanel.tsx) to export `getQueuePriority()` (`human_review_required === true` → `HIGH`, `defect_candidate_count > 0` → `MEDIUM`) and `getReviewPrimarySummary()` (fallback `visible_particle_count` → `defect_candidate_count` → `feature_count` → `detected_region_count`), and surfaced `morphology_summary` (`D50`, `Circularity / Solidity`), `capture_quality_verdict`, and VisA / Zenodo qualification `StatusPill` badges in the `ACTIVE RESULT` panel.
4. **Export Render Tests:** Extended [export-render.test.ts](../../../apps/api/test/export-render.test.ts) covering CSV, HTML, PDF, and Overlay PNG boxes for both `manufacturing-surface-inspection@0.2.0` and `microscopy-materials-morphology@0.1.0`.

---

## 2. Part B — Delivered `P68` Implementation

### 2.1 Microscopy `v0.2.0` Shading-Resistant Morphology (Immutable Rollback Preserved)
- Created [microscopy_morphology_v2.py](../../../services/vision_worker/microscopy_morphology_v2.py) (`ALGORITHM_VERSION = "opencv-microscopy-morphology-0.2"`, `SEGMENTATION_MODE = "shading_resistant_v2"`) with `flatten_illumination()`, dynamic-range-aware CLAHE gating (`dyn_range < 110.0`), `_fill_enclosed_holes()`, scale-aware `auto_min_area`, ROI-sliced adaptive watershed peak smoothing, and strict `stage_micrometer_verified` gating. [microscopy_morphology.py](../../../services/vision_worker/microscopy_morphology.py) (`v0.1.0`) remains untouched.
- Added nested manifest [pack.json](../../../task-packs/microscopy-materials-morphology/versions/0.2.0/pack.json) (`adapter: "opencv_microscopy_morphology_v2"`, MIT licence, additive `illumination_flatten`, `fill_internal_holes`, `auto_min_area`, `stage_micrometer_um_per_px` `minimum: 0.0001`). Top-level `task-packs/` directories remain unchanged (`phase5-public-website-seo.test.tsx` unaffected).
- Wired `OpenCvMicroscopyMorphologyV2Adapter` in [adapters.py](../../../services/vision_worker/adapters.py), `v0.2.0` live branch & `segmentation_mode` telemetry in [live_inference.py](../../../services/vision_worker/live_inference.py), `'opencv_microscopy_morphology_v2'` in [task-packs.validator.ts](../../../apps/api/src/modules/task-packs/task-packs.validator.ts), and `opencv-microscopy-morphology-v2@0.2.0` in [task-packs.service.ts](../../../apps/api/src/modules/task-packs/task-packs.service.ts).

### 2.2 PWA Multi-Version Pinning & Live Stage-Micrometer Controls
- Updated [JobsQueuePanel.tsx](../../../apps/web/src/jobs/JobsQueuePanel.tsx) with `listTaskPackVersions` loading, `data-testid="batch-pack-version-select"` (`(latest)` / `(rollback)`), version-driven `schemaFields`/`supportsCalibration`, and `task_pack_version` forwarding on job submission.
- Updated [LiveAnalysisStudioPage.tsx](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx) with exported `buildMicroscopyLiveParameters()`, `listTaskPackVersions` loading, `data-testid="live-pack-version-select"`, live stage-micrometer & polarity controls (`data-testid="live-microscopy-controls"`), and `task_pack_version` + `config.parameters` forwarding into `createLiveSession`.

### 2.3 Benchmarks, Overlays & Tests
- Ran [run_p68_microscopy_v2_benchmark.py](../../../scripts/benchmarks/run_p68_microscopy_v2_benchmark.py) → [p68_microscopy_v2_benchmark.json](./p68_microscopy_v2_benchmark.json), documented honestly in [P68_MICROSCOPY_V2_AND_GOVERNANCE_UX.md](../../../docs/research/benchmarks/p68/P68_MICROSCOPY_V2_AND_GOVERNANCE_UX.md), with 3 visually inspected PNG overlays:
  - [sem_hc2_v1_vs_v2_morphology.png](./overlays/sem_hc2_v1_vs_v2_morphology.png) (`HC2-57n`: `F1 0.051 → 0.569`, `IoU 0.297 → 0.646`)
  - [sem_hc1_holdout_v1_vs_v2_morphology.png](./overlays/sem_hc1_holdout_v1_vs_v2_morphology.png) (`HC1-05n`: `F1 0.380 → 0.258`, `IoU 0.382 → 0.319`)
  - [vignetted_brightfield_v1_vs_v2.png](./overlays/vignetted_brightfield_v1_vs_v2.png) (`F1 0.588 → 1.000`, `calibrated_um`)
- Key benchmark results: **SEM `HC2` (`n=11`)** `Count MAE 614.0 → 20.0` (30.7× drop), `Det F1 0.0738 → 0.5047` (6.8× gain), `Union IoU 0.3065 → 0.5179`; **Vignetted Brightfield** `F1 0.5882 → 1.0`; **SEM `HC1` (`n=3`)** cold latency `717.56 ms → 146.47 ms` (4.9× faster), `Union IoU 0.1947 → 0.2188`, `Precision 0.2425 → 0.3384`, with honest dense-sphere recall trade-off on `HC1-02n` (`Det F1 0.1979 → 0.1534`) addressed by preserving `0.1.0` rollback pinning; **Optical MAHLI (`n=8`)** `MAE 549.125 → 174.375`, `F1 0.0074 → 0.0088` (still out-of-envelope).
- Added/updated tests: [test_p68_microscopy_v2.py](../../../tests/python/test_p68_microscopy_v2.py), [p66-microscopy-task-pack.integration.test.ts](../../../apps/api/test/p66-microscopy-task-pack.integration.test.ts), [p68-version-pinning-and-review.test.tsx](../../../apps/web/test/p68-version-pinning-and-review.test.tsx), and [export-render.test.ts](../../../apps/api/test/export-render.test.ts).

---

## 3. Section 10 Classification Matrix

| Requirement / Gate | Classification | Verified Evidence |
| --- | --- | --- |
| Part A cross-pack Overlay PNG, CSV, HTML, PDF exports & `ReviewExportPanel` | **PASS** | `export-render.test.ts`, `p68-version-pinning-and-review.test.tsx` |
| `microscopy-materials-morphology@0.2.0` + preserved `0.1.0` rollback | **PASS** | `test_p68_microscopy_v2.py`, `p66-microscopy-task-pack.integration.test.ts` |
| PWA multi-version pinning dropdowns & live stage-micrometer controls | **PASS** | `JobsQueuePanel.tsx`, `LiveAnalysisStudioPage.tsx`, `p68-version-pinning-and-review.test.tsx` |
| Tier 0/1 benchmark (`HC2`, `HC1`, `MAHLI`, vignetted BF) + 3 inspected overlays | **PASS** | `p68_microscopy_v2_benchmark.json` (`blur`/`dark` `1.0`, `0` parity mismatches) |
| Full CI checks (`just check`) & security scans (`just security-full`) | **PASS** | Verified post-edit (exit code `0`; see final verification summary) |
| `15` / `30`-minute extended continuous soak | **NOT TESTED** | Out of scope for `P68`; deferred to release hardening |
| `P63-B` physical specimen/factory/lab metrology holdout | **BLOCKED_BY_EXTERNAL_INPUT** | Awaiting physical specimen captures with verified calibration targets |
| Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs | **DEFERRED** | Kept deferred per `P64` roadmap |
