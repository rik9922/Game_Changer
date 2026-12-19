# P62 Manufacturing Surface Inspection Task Pack Specification (`manufacturing-surface-inspection@0.1.0`)

- **Task Pack ID:** `manufacturing-surface-inspection` (`v0.1.0`)
- **Domain:** `manufacturing`
- **Trusted Adapter:** `opencv_surface_anomaly` ([`OpenCvSurfaceAnomalyAdapter`](../../../../services/vision_worker/adapters.py) -> [`manufacturing_inspection.py`](../../../../services/vision_worker/manufacturing_inspection.py))
- **Manifest:** [`task-packs/manufacturing-surface-inspection/pack.json`](../../../../task-packs/manufacturing-surface-inspection/pack.json)
- **Stage & Qualification Status:** **`tier1_public_visa_benchmark_not_factory_qualified`** (`MIT` pack licence; benchmarked on `CC BY 4.0` Amazon VisA `capsules` and `candle` subsets only)

---

## 1. Purpose, Intended Use & Non-Goals

### Intended Use
1. Local-first bench-top surface anomaly candidate localization (scratches, discoloration, foreign inclusions, surface blemishes) for discrete parts on matte inspection benches.
2. Explicit separation between capture-quality failures (`blur`, `underexposure`, `excessive specular glare`) and candidate surface defects (`CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`).
3. Structured human-in-the-loop review with deterministic bounding boxes (`defect_candidates[]`), `8×8` spatial heatmaps (`anomaly_map_8x8`), and server-verified planar calibration (`planar_mm`) or pixel fallback (`pixel`).

### Explicit Non-Goals & Scientific Integrity Boundaries
- **NOT factory-qualified:** Does **not** certify production parts or perform autonomous pass/fail factory release without physical factory samples, lens/lighting envelope definition, and human review (`human_review_required: true`).
- **No cross-domain leakage:** Never mixes particle-counting (`visible_particle_count`, `granular_particle`) or soil-grading labels into manufacturing outputs.
- **Single-RGB-view limit:** Does not detect hidden/internal cracks, porosity below the opaque surface, chemical composition, alloy grade, or mass.

---

## 2. Architecture, Contracts & Security

| Layer | File | Key Contract / Safeguard |
|---|---|---|
| Immutable Manifest | [`pack.json`](../../../../task-packs/manufacturing-surface-inspection/pack.json) | Declares `additionalProperties: false` parameter schema, strict `result_schema`, `live.supports_live_input: true`, `max_fps: 6`, `licence.pack: "MIT"`, and non-factory limitations |
| Vision Engine | [`manufacturing_inspection.py`](../../../../services/vision_worker/manufacturing_inspection.py) | Verifies input SHA-256 against manifest, bounds working resolution (`<= 1280px` long edge / `<= 512px` anomaly map), runs `classify_quality_vs_defect_separation` + glare check (`glare_fraction >= max_glare_fraction`), returns `abstained: true` on quality failures (`defect_candidate_count = 0`), enforces server-verified `validate_runtime_calibration_payload` |
| Adapter & Live Stream | [`adapters.py`](../../../../services/vision_worker/adapters.py), [`live_inference.py`](../../../../services/vision_worker/live_inference.py) | Registers `opencv_surface_anomaly` in `TRUSTED_ADAPTERS`; adds `"manufacturing-surface-inspection"` to `_resolve_pack_live_defaults` (`stationary_bench`, `abstain_on_blur=True`, `abstain_on_exposure_fail=True`, `min_sharpness_variance=20.0`) and `LiveInferenceEngine.process_frame()` with 0 batch/live mismatch |
| API Validation & Registry | [`task-packs.validator.ts`](../../../../apps/api/src/modules/task-packs/task-packs.validator.ts), [`task-packs.service.ts`](../../../../apps/api/src/modules/task-packs/task-packs.service.ts) | Adds `'opencv_surface_anomaly'` to `APPROVED_ADAPTERS` and `opencv-surface-anomaly-baseline@0.1.0` to `BUILTIN_MODEL_SPECS` |
| Web / PWA UI | [`VisualCanvasViewer.tsx`](../../../../apps/web/src/components/VisualCanvasViewer.tsx), [`LiveAnalysisStudioPage.tsx`](../../../../apps/web/src/live/LiveAnalysisStudioPage.tsx), [`JobsQueuePanel.tsx`](../../../../apps/web/src/jobs/JobsQueuePanel.tsx), [`MobileLiveStreamPanel.tsx`](../../../../apps/web/src/devices/MobileLiveStreamPanel.tsx), [`publicCatalogData.ts`](../../../../apps/web/src/public/publicCatalogData.ts) | Renders `defect_candidates[]` overlays (`foreign` alert tone + peak score), shows capture-quality verdict & VisA non-factory disclaimer, and supports batch + live + mobile flows |

---

## 3. Evidence Taxonomy

- **Observed:** `original_dimensions_px`, `mean_luminance`, `sharpness_score`, `glare_fraction`.
- **Model-derived:** `anomaly_score`, `anomaly_map_8x8`, `defect_candidates[]` (`surface_anomaly_candidate`), `capture_quality_verdict`.
- **Calibrated physical (conditional):** `width_mm`, `equivalent_diameter_mm`, `area_mm2`, `uncertainty_mm` — emitted **only** when a server-verified co-planar calibration profile is supplied; otherwise strictly `coordinate_space: "pixel"`.

---

## 4. Operating Envelope, Preprocessing, Labels & Attribution (`§11.3`)

- **Camera & Lighting Recommendations:** Fixed nadir bench stand (`20–35 cm`, tilt `<= 2°`), diffused glare-free matte lighting (`min_sharpness_variance >= 20.0`, `max_glare_fraction < 0.15`), native capture `>= 1280 × 720` with locked focus/exposure where supported; uncalibrated setups fall back strictly to `pixel`.
- **Surface Categories & Labels:** Benchmark categories `capsules` and `candle` plus generic `general_bench_surface`; image-level outputs are `normal`, `anomalous_candidate`, or `uncertain_review`, and spatial boxes carry `surface_anomaly_candidate`.
- **Preprocessing & Threshold Semantics:** Images are SHA-256 verified, downscaled to `<= 1280px` long edge (with `<= 512px` working anomaly map in CIE `Lab` + `Laplacian` residuals), scored against `anomaly_threshold` (default `4.5`, `pixel_z_threshold` default `max(2.8, anomaly_threshold * 0.72)`) and `abstain_margin` (`0.08`); benchmark evaluation recommends calibrating production thresholds on held-out `val_normal_q95`/`q99` rather than single-point F1 sweeps.
- **Result & Report Schema Attribution:** Structured envelope requires `coordinate_space`, `evidence_category`, `benchmark_status`, `abstained`, `capture_quality_verdict`, `defect_candidate_count`, `human_review_required`, and `items[]`, with `dataset_attribution` (`Amazon Visual Anomaly (VisA)`, `CC BY 4.0`, [`MIT` pack](../../../../LICENSE)).
