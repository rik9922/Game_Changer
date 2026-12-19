# Phase 67 Completion Report — Domain Holdout Audit & Cross-Pack Live Stability Soak + `P65`/`P66` Audit Fixes

**Phase ID:** `P67` (final gated milestone under P64 `P65`–`P67` roadmap)  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires project-owner sign-off; did NOT start `P68`)*  
**Evidence Tier:** Tier 0 Cross-Pack TCP Live Soak + Tier 1 Frozen Public Holdouts. **Extended 15/30-min Soaks: `NOT TESTED` · Tier 2 Physical Lab/Factory Specimens (`P63-B`): `BLOCKED_BY_EXTERNAL_INPUT` · Agriculture & Civil Domains: `DEFERRED`.**

---

## 1. Part A — Verified Fixes for `P65` & `P66` Audit Findings

1. **Microscopy Watershed Performance & Input Validation (`P66`):**
   - Replaced full-frame `comp_labels == cid` scans with ROI-sliced `sub_bool` indexing, added image/* MIME validation, and enabled adaptive peak smoothing (`smooth_scale=0.14`, `valley_ratio=0.72`, `min_sep_factor=0.80`) in [microscopy_morphology.py](../../../services/vision_worker/microscopy_morphology.py).
   - Reduced `HC1-02n.jpg` latency from `10.18 s` to `0.68–0.71 s` (`HC1` cold latency `10,668.87 ms -> 712.07 ms`, warm `p50` `161.14 ms`, `HC1` Count MAE `259.33 -> 56.33`, `HC2` `Det F1@0.5` `0.0410 -> 0.0738`).
   - Enforced `1..10` input count (`INVALID_INPUT_COUNT`) and `image/*` MIME checks (`UNSUPPORTED_INPUT_MIME`) in [adapters.py](../../../services/vision_worker/adapters.py) (`OpenCvMicroscopyMorphologyAdapter`) with unit tests in [test_p66_microscopy_morphology.py](../../../tests/python/test_p66_microscopy_morphology.py).

2. **`P63` Physical Validation Support for `microscopy-materials-morphology`:**
   - Added `microscopy-materials-morphology` repeat-stability handling in `_compute_repeat_stability()`, stage-micrometer parameter forwarding in `run_bundle_evaluation()`, and `task_pack_microscopy_present` readiness check in [physical_validation.py](../../../services/vision_worker/physical_validation.py).

3. **`P65` & `P66` PWA Live Telemetry & Batch Qualification Badges:**
   - Surfaced `glareSuppressedFraction` and `scoringMode` in [liveSessionMachine.ts](../../../apps/web/src/live/liveSessionMachine.ts), [liveStreamClient.ts](../../../apps/web/src/live/liveStreamClient.ts), [LiveAnalysisStudioPage.tsx](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx), and [p62-manufacturing-ui.test.tsx](../../../apps/web/test/p62-manufacturing-ui.test.tsx).
   - Added Zenodo non-clinical benchmark qualification pills to Spotlight and Result cards in [JobsQueuePanel.tsx](../../../apps/web/src/jobs/JobsQueuePanel.tsx).

---

## 2. Part B — Delivered `P67` Holdout Audit & Cross-Pack Soak

- Implemented [run_p67_holdout_audit_and_soak.py](../../../scripts/benchmarks/run_p67_holdout_audit_and_soak.py) producing [p67_holdout_audit_and_soak.json](./p67_holdout_audit_and_soak.json), [p67_holdout_regression_matrix.csv](./p67_holdout_regression_matrix.csv), [P67_DOMAIN_HOLDOUT_AUDIT_AND_CROSS_PACK_SOAK.md](../../../docs/research/benchmarks/p67/P67_DOMAIN_HOLDOUT_AUDIT_AND_CROSS_PACK_SOAK.md), and two visually inspected PNG charts ([p67_cross_pack_soak_rss_and_latency.png](./charts/p67_cross_pack_soak_rss_and_latency.png) & [p67_holdout_regression_summary.png](./charts/p67_holdout_regression_summary.png)):
  - **`particle-inspection@0.1.0` (`HC1` `n=3`):** `PASS` (`Mean F1 = 0.1581`, `HC1-05n F1 = 0.4329`, `p95 = 132.41 ms`, `border_lab_v1` rollback intact).
  - **`manufacturing-surface-inspection@0.1.0` & `@0.2.0` (VisA `capsules` `121/20` & `candle` `200/20`):** `PASS` (`capsules` Hybrid AUROC `0.7492`, AUPRC `0.4309`, `100%` blur/dark abstention, distinct `0.1.0`/`0.2.0` dispatch).
  - **`microscopy-materials-morphology@0.1.0` (`HC1` `n=3` + Brightfield + Micrometer) & Utilities:** `PASS` (`HC1 max = 675.58 ms`, brightfield `F1 = 1.0`, `calibrated_um` vs refused `pixel`, `0` live/batch mismatches, `baseline`/`color` deterministic, `P63-A READY`).
  - **`90.03 s` Cross-Pack Live TCP Soak (`10` buckets × `90` frames):** `PASS` (`900/900` frames, `100/100` blur gate checks, `0` errors, `161.23 -> 182.41 MiB` RSS, `slope = +3.027 MiB/min`, `thermal_latency_drift_ratio = 1.0093`, `clean_shutdown = True`).
- Added automated suite [test_p67_cross_pack_regression_and_soak.py](../../../tests/python/test_p67_cross_pack_regression_and_soak.py) (`4` tests covering all manifests/licences, bounded LRU cross-pack live isolation, `1280x960` `< 1500 ms` microscopy guard + `P63` bundle eval, and JSON artifact integrity).

---

## 3. Section 10 Classification Matrix

| Requirement / Gate | Classification | Verified Evidence |
| --- | --- | --- |
| `P65`/`P66` ROI + smooth fix, adapter validation, `P63` microscopy, UI telemetry/badges | **PASS** | `HC1-02n` `10.18 s -> 0.68 s`; Python, API & Web tests green |
| Frozen multi-domain Tier 1 holdout audit (`P60`/`P62`/`P65`/`P66` + rollback) | **PASS** | `p67_holdout_audit_and_soak.json` (`overall_status = PASS`) |
| `90 s` cross-pack real TCP `LiveInferenceSocketServer` stability soak | **PASS** | `900/900` frames, `100/100` blur gates, `0` errors, `+3.027 MiB/min`, clean exit |
| Manifest/licence governance (`zero GPL/AGPL/NC/Ultralytics`) & LRU engine isolation | **PASS** | `test_p67_cross_pack_regression_and_soak.py` (`4/4` passed) |
| Full CI checks (`just check`) & security scans (`just security-full`) | **PASS** | Verified after all final edits with exit code `0` |
| `15` / `30`-minute extended continuous soak | **NOT TESTED** | Bounded to `90 s` cross-pack soak in `P67`; deferred to release hardening |
| `P63-B` physical specimen/factory/lab metrology holdout | **BLOCKED_BY_EXTERNAL_INPUT** | Awaiting physical specimen captures with verified calibration targets |
| Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs | **DEFERRED** | Kept deferred per `P64` roadmap pending permissive mask datasets |
