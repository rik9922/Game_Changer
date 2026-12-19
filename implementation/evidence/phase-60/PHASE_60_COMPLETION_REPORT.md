# Section 10 Completion Report — Phase `P60` (`Accuracy Improvement and Model Optimisation`)

- **Phase ID:** `P60` (Program `P58`–`P64`: Public-Data AI/ML Accuracy Program)
- **Status Classification:** **`READY_FOR_REVIEW`** *(only human project owner can mark `ACCEPTED`)*
- **Date:** `2026-12-18`
- **Baseline Verified Commit:** `0779d842bbf5f7497419f081e8492042a42ec2e1` (`main`, tag `v0.2.0`)
- **Zero-Regression Protection:** Preserved `task-packs/particle-inspection/pack.json` schema, ONNX graph I/O shapes, deterministic checkpoint resume bit-for-bit parity (`test_p36_detection_segmentation.py`), controlled benchtop `border_lab_v1` rollback (`_segmentation_mode="border_lab_v1"`), and `P00`–`P59` behavior across all regression suites.

---

## 1. Summary of P60 Implementations & Evidence

1. **Vectorized & Adaptive Particle Engine ([`particle_inspection.py`](../../../services/vision_worker/particle_inspection.py)):**
   - Replaced $O(K \cdot H \cdot W)$ full-frame mask loops with `scipy.ndimage.find_objects` tight slicing (**`~70×–180×` speedup**: `11.86 s -> 124.80–132.02 ms` p95 on `HC2`/`HC1` SEM micrographs; `30.23 s -> 165.26 ms` p95 on MAHLI outcrops).
   - Added `adaptive_bimodal_v2` border-variance routing (`border_l_std >= 12.0` -> Gaussian-smoothed Otsu + zero-leakage Euclidean Voronoi split on large touching clusters) while keeping `border_lab_v1` for uniform studio trays & instant rollback:
     - **Tier 1 `HC2` Val (`n=11`):** `Det F1` improved **`0.0279 -> 0.0949`** (`default`) / **`0.1725`** (`min_particle_area_px=150`, **`6.2×`**); `Union IoU` **`0.0900 -> 0.2938`** (`3.3×`); `Count MAE` **`690.273 -> 216.636`** (`3.2×` lower).
     - **Tier 1 Untouched `HC1` Holdout (`n=3`):** `Det F1` improved **`0.0523 -> 0.1581`** (`default`) / **`0.1598`** (`min_area=150`, **`3.1×`**); `Union IoU` **`0.0863 -> 0.2006`** (`2.3×`); `HC1-04n` recovered cleanly (`abstention 66.7% -> 33.3%`); `HC1-05n` improved **`F1 0.1569 -> 0.4367`**, **`IoU 0.2590 -> 0.4431`**.
2. **Grid Object Detector Convergence Fix ([`training_det_seg.py`](../../../services/vision_worker/training_det_seg.py)):**
   - Added sparse-foreground bias initialization (`head_b[4] = -2.2`), CenterNet-style Gaussian-relaxed `(1-y)^4` focal loss normalized by `pos_count`, dense GT-box `cls_mask`, and `3×3` local-peak suppression in `decode_grid_detector_outputs`.
   - **Tier 0 (`Track C`, `epochs=12, lr=0.02`):** **`Test F1` improved `0.0645 -> 0.7500` (`11.6×`)**, **`AP50` improved `0.0179 -> 0.7500` (`42×`)**, **`FP` dropped `56 -> 1` (`56×` fewer)**, **`Count MAE` dropped `27.0 -> 0.0`**, CPU ONNX parity `1.43e-6`.
3. **Noise-Compensated Sharpness Extension ([`quality_restoration.py`](../../../services/vision_worker/quality_restoration.py)):**
   - Added additive `denoised_laplacian_var` (`3×3`, $\sigma=0.8$) and `sharpness_to_noise_ratio` to `compute_quality_metrics()`.
   - **Tier 1 (`Track B`, `40` real public images):** Cuts Gaussian noise sharpness inflation from **`2.289×`** down to **`1.162×`**.
4. **Fair ML vs Classical Comparison (`EXP-P60-04`, Tier 1 `HC2 -> HC1` Holdout):**
   - Trained `compact_unet_instance_seg_onnx` on `HC2` SAM masks and evaluated on untouched `HC1`: `Det F1 = 0.0170`, `Count MAE = 231.0`, `warm p95 = 2,621.23 ms`. Honestly classified **`REJECTED_CANDIDATE`** relative to classical `adaptive_bimodal_v2` (`Det F1 = 0.1598`, `134.00 ms`) per `§1.1` & `§9.6`.
5. **Mandatory Documentation, Reproducible Experiment Suite & Tests:**
   - Suite: [`run_p60_accuracy_experiments.py`](../../../scripts/benchmarks/run_p60_accuracy_experiments.py) -> [`p60_experiment_register.json`](./p60_experiment_register.json), [`p60_ablation_comparison.csv`](./p60_ablation_comparison.csv), and `4` visually inspected overlays under [`overlays/`](./overlays/).
   - Unit/Regression Tests: [`test_p60_accuracy_improvements.py`](../../../tests/python/test_p60_accuracy_improvements.py) (`4/4` passed).
   - `4` Reports under [`docs/research/benchmarks/p60/`](../../../docs/research/benchmarks/p60/): [`P60_EXPERIMENT_REGISTER_AND_HYPOTHESES.md`](../../../docs/research/benchmarks/p60/P60_EXPERIMENT_REGISTER_AND_HYPOTHESES.md), [`P60_ABLATION_AND_BENCHMARK_COMPARISON.md`](../../../docs/research/benchmarks/p60/P60_ABLATION_AND_BENCHMARK_COMPARISON.md), [`P60_PARITY_AND_REGRESSION_REPORT.md`](../../../docs/research/benchmarks/p60/P60_PARITY_AND_REGRESSION_REPORT.md), and [`P60_UPDATED_MODEL_CARDS.md`](../../../docs/research/benchmarks/p60/P60_UPDATED_MODEL_CARDS.md).

---

## 2. Section 10 Gate Classification

| Category / Requirement | Status | Observed Evidence |
|---|---|---|
| **`EXP-P60-01`: Classical Particle CV (`Tier 1 HC2 Val -> HC1 Holdout`)** | `PASS` | `ACCEPTED_CANDIDATE`: `HC1` `Det F1` `0.0523 -> 0.1598` (`3.1×`), `Union IoU` `0.0863 -> 0.2006` (`2.3×`), warm p95 `165.46 -> 132.02 ms` (`~90×` faster than `P59` `11.86 s`) |
| **`EXP-P60-02`: `compact_grid_detector_onnx` Convergence (`Tier 0`)** | `PASS` | `ACCEPTED_CANDIDATE`: `Test F1` `0.0645 -> 0.7500`, `AP50` `0.0179 -> 0.7500`, `FPs` `56 -> 1`, `MAE` `27.0 -> 0.0`, `P36` resume parity preserved |
| **`EXP-P60-03`: Noise-Compensated Sharpness (`Tier 1`, `n=40`)** | `PASS` | `ACCEPTED_CANDIDATE`: Noise inflation drops `2.289× -> 1.162×` via `denoised_laplacian_var` |
| **`EXP-P60-04`: `compact_unet_instance_seg_onnx` on `HC1` (`Tier 1`)** | `REJECTED` *(Candidate Rejected)* | `REJECTED_CANDIDATE`: `Det F1=0.0170`, `2.62 s` vs classical `0.1598`, `134 ms` — classical CV wins fairly per `§9.6` |
| **`EXP-P60-05`: Train / Eval / Batch / Live Parity (`§9.4`)** | `PASS` | `tensor_diff = 0.0`, `onnx_parity = 1.43e-6`, `declarative_pipeline_exact_match = True`, `live_batch_count_diff_max = 0` |
| **Mandatory `P60` Docs, Experiment Register & Model Cards** | `PASS` | All 4 docs under [`docs/research/benchmarks/p60/`](../../../docs/research/benchmarks/p60/), overlays, CSV/JSON register, and `0` broken links |
| **Blocked Public Data (`GRAIN`, `PVM`, `Barchan`, `VisA` full)** | `BLOCKED_BY_EXTERNAL_INPUT` | Cloudflare anti-bot challenges / partial `24.8%` `VisA` cache unchanged (`P58`/`P59`) |
| **Physical Domain Specimens (`Tier 2` Product Validation)** | `BLOCKED_BY_EXTERNAL_INPUT` | No physical samples or target camera-caliper references supplied |
| **Repository Quality & Security Gates (`just check` / `just security-full`)** | `PASS` | Verified after final edits across TypeScript, Biome, Ruff, Pyright, Vitest, Pytest, Gitleaks, OSV, Bandit, and pip-audit |

---

## 3. Acceptance Gate

`P60` stops strictly at **`READY_FOR_REVIEW`**. All model candidates remain non-deployed pending qualification and owner sign-off (`§9.6`). **Phase `P61` (`Video, Tracking and Live AI Qualification`) must NOT begin until the human project owner reviews `P60`.**
