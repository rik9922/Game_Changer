# Phase 67 — Frozen Domain Holdout Audit & Cross-Pack Live Stability Soak

**Status:** `READY_FOR_REVIEW`  
**Audit Driver:** [run_p67_holdout_audit_and_soak.py](../../../../scripts/benchmarks/run_p67_holdout_audit_and_soak.py)  
**Machine Evidence:** [p67_holdout_audit_and_soak.json](../../../../implementation/evidence/phase-67/p67_holdout_audit_and_soak.json) & [p67_holdout_regression_matrix.csv](../../../../implementation/evidence/phase-67/p67_holdout_regression_matrix.csv)  
**Scope Alignment:** Executes the `P67` milestone defined in [P64_NEXT_TASK_PACK_RECOMMENDATION_AND_ROADMAP.md](../../roadmap/p64/P64_NEXT_TASK_PACK_RECOMMENDATION_AND_ROADMAP.md) while keeping `Agriculture (2.70)` and `Civil Engineering (2.49)` **`DEFERRED`**.

---

## 1. Evidence & Honesty Classification

- **Tier 0 Engineering Verification:** `90.03 s` real subprocess `LiveInferenceSocketServer` TCP soak cycling all `5` live-enabled Task Pack versions across `10` consecutive sessions (`900/900` frames), `100/100` blur-burst quality-gate validations, synthetic brightfield (`8/8`) & micrometer gating, determinism checks, and `LiveInferenceEngine(max_sessions=3)` LRU isolation.
- **Tier 1 Frozen Public Holdouts (`CC BY 4.0`):** Untouched Zenodo SEM `HC1` Holdout (`n=3`) for `particle-inspection@0.1.0` & `microscopy-materials-morphology@0.1.0`, plus frozen `seed=42` VisA `capsules` (`121/20`) & `candle` (`200/20`) for `manufacturing-surface-inspection@0.1.0` / `@0.2.0`.
- **Explicit Exclusions (`NOT TESTED` / `BLOCKED_BY_EXTERNAL_INPUT`):** `15`/`30`-minute extended continuous soaks remain `NOT TESTED` in `P67`; physical `P63-B` hardware/specimen metrology remains `BLOCKED_BY_EXTERNAL_INPUT` awaiting owner specimen captures.

---

## 2. Frozen Multi-Domain Holdout Regression Results

| Track & Pack | Dataset / Scope | Primary Metric | Secondary / Rollback Check | Latency / Integrity | Gate |
| --- | --- | --- | --- | --- | --- |
| `particle-inspection@0.1.0` | Zenodo SEM `HC1` Holdout (`n=3`) | `Mean Det F1@0.5 = 0.1581`; `HC1-05n = 0.4329` | `_segmentation_mode="border_lab_v1"` rollback intact | `p95 = 132.41 ms`; `abstained = 1` (`HC1-02n` packed monolayer) | **PASS** |
| `manufacturing-surface-inspection@0.1.0` & `@0.2.0` | VisA `capsules` (`121/20`) | `v0.2.0` Hybrid AUROC `0.7492` (`AUPRC 0.4309`, `v0.1.0 = 0.7124`) | `v0.1.0` & `v0.2.0` adapters dispatch distinctly; `100%` blur/dark abstention | Disjoint `seed=42` normal-only coreset bank | **PASS** |
| `manufacturing-surface-inspection@0.1.0` & `@0.2.0` | VisA `candle` (`200/20`) | `v0.2.0` Coreset AUROC `0.5640`; Hybrid `0.3260`; `v0.1.0 = 0.4965` | Glare-suppressed chroma (`0.1953`) documented for fixed-layout wax | Preserves `v0.1.0` / `P62` comparative evidence | **PASS** |
| `microscopy-materials-morphology@0.1.0` | Zenodo SEM `HC1` (`n=3`) + Brightfield | `HC1 Mean F1 = 0.1979`; Brightfield `8/8` (`F1 = 1.0`) | Verified `calibrated_um` vs refused `pixel` (`stage_micrometer_verified`) | `HC1 max = 675.58 ms` (`p50 = 207.262 ms` after ROI + smooth fix); `0` live/batch mismatches | **PASS** |
| `baseline-inspection@0.1.0` & `sample-color-stats@0.1.0` | Deterministic repeat + `P63-A` | `0` diff across repeated calls | `evaluate_p63_readiness` -> `p63_a_status = "READY"` | `p63_b_status = "BLOCKED_BY_EXTERNAL_INPUT"` | **PASS** |

![Holdout Summary Chart](../../../../implementation/evidence/phase-67/charts/p67_holdout_regression_summary.png)

---

## 3. Cross-Pack `90 s` Live TCP Stability Soak (`10` Buckets × `2` Rounds)

- **Configuration:** Real TCP `python -m vision_worker.live_inference --host 127.0.0.1 --port 0` subprocess paced at `10.0 FPS` across `2` full rotations of all `5` live packs (`900` frames total, `9.0 s` / `90` frames per session bucket, `10` injected blur frames per bucket after pre-soak warmup).
- **Overall Totals:** `900/900` processed, `100/100` blur gate checks passed (`80/80` quantitative `abstained=True` with empty `detections`, `20/20` `baseline-inspection` `blur_variance_below_threshold` flagged), `total_errors = 0`, `rss_start = 161.23 MiB`, `rss_peak = 182.41 MiB`, `rss_end = 182.41 MiB`, OLS `rss_slope = +3.027 MiB/min`, **`thermal_latency_drift_ratio = 1.0093`**, `clean_shutdown = True`.

| Bucket | Pack Version | Frames (Blur) | `e2e p50 / p95` (ms) | `worker p50 / p95` (ms) | Server RSS (MiB) | CPU % | Errors |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| `0` (R1) | `particle-inspection@0.1.0` | `90 (10/10)` | `19.280 / 22.642` | `18.335 / 21.744` | `175.41` | `25.5` | `0` |
| `1` (R1) | `manufacturing@0.1.0` | `90 (10/10)` | `30.928 / 32.357` | `30.498 / 31.908` | `181.23` | `31.7` | `0` |
| `2` (R1) | `manufacturing@0.2.0` | `90 (10/10)` | `28.760 / 29.899` | `28.354 / 29.523` | `181.73` | `30.7` | `0` |
| `3` (R1) | `microscopy@0.1.0` | `90 (10/10)` | `18.964 / 21.549` | `18.281 / 20.750` | `182.14` | `22.2` | `0` |
| `4` (R1) | `baseline@0.1.0` | `90 (10/10)` | `6.473 / 7.864` | `5.632 / 6.996` | `182.14` | `6.8` | `0` |
| `5` (R2) | `particle-inspection@0.1.0` | `90 (10/10)` | `19.930 / 21.848` | `19.139 / 21.139` | `182.30` | `24.6` | `0` |
| `6` (R2) | `manufacturing@0.1.0` | `90 (10/10)` | `30.940 / 32.210` | `30.539 / 31.783` | `182.30` | `32.7` | `0` |
| `7` (R2) | `manufacturing@0.2.0` | `90 (10/10)` | `28.651 / 29.768` | `28.246 / 29.377` | `182.36` | `33.7` | `0` |
| `8` (R2) | `microscopy@0.1.0` | `90 (10/10)` | `19.334 / 21.130` | `18.583 / 20.369` | `182.39` | `20.6` | `0` |
| `9` (R2) | `baseline@0.1.0` | `90 (10/10)` | `6.521 / 7.872` | `5.638 / 7.062` | `182.41` | `5.7` | `0` |

Notice how server RSS plateaued from bucket `3` through bucket `9` (`182.14 -> 182.41 MiB`, `< 0.3 MiB` total change across 6 consecutive cross-pack sessions and `max_sessions` LRU evictions).

![Cross-Pack Live Stability Chart](../../../../implementation/evidence/phase-67/charts/p67_cross_pack_soak_rss_and_latency.png)

Full implementation inventory and test results are documented in [PHASE_67_COMPLETION_REPORT.md](../../../../implementation/evidence/phase-67/PHASE_67_COMPLETION_REPORT.md).
