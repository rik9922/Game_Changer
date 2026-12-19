# `P59` Benchmark Protocols, Mathematical Metric Definitions & Track Rules

- **Harness Script:** [`scripts/benchmarks/run_p59_baseline_benchmarks.py`](../../../../scripts/benchmarks/run_p59_baseline_benchmarks.py)
- **Unit Tests:** [`tests/python/test_p59_baseline_benchmarks.py`](../../../../tests/python/test_p59_baseline_benchmarks.py)
- **Primary Data Manifest:** [`DATASET_ACQUISITION_MANIFEST.json`](../../datasets/DATASET_ACQUISITION_MANIFEST.json)

---

## 1. Execution Environment

Recorded directly in [`p59_baseline_metrics.json`](../../../../implementation/evidence/phase-59/p59_baseline_metrics.json) during the canonical run (`2026-12-17T16:24:55Z`):

| Runtime Property | Observed Value |
|---|---|
| Operating System / Architecture | `macOS-27.2.1-arm64-arm-64bit` (`arm64` Apple Silicon) |
| Python Version | `3.12.14` |
| OpenCV Version | `5.1.0` |
| NumPy Version | `2.5.5` |
| ONNX Runtime Version | `1.32.0` |
| Available ONNX Providers | `CoreMLExecutionProvider`, `AzureExecutionProvider`, `CPUExecutionProvider` |
| `torch.backends.mps.is_available()` | `False` |
| Peak Process RSS (Full `P59` Suite) | `1495.53 MiB` (`1.46 GiB`, well inside 16 GB budget) |

---

## 2. Track Separation & Evidence Tier Discipline

The `P59` suite enforces strict isolation across benchmark tracks and evidence tiers. **Tracks are never aggregated into a single headline metric.**

| Track ID | Evidence Tier | Dataset / Generator | Scope & What It Proves / Does Not Prove | Status |
|---|---|---|---|---|
| `Track_A1_Zenodo_SEM` | **Tier 1** (`Public Benchmark`) | [`zenodo_sem_particles_23498332`](../../datasets/DATASET_CARDS/ZENODO_SEM_PARTICLES_23498332.md) (`N=14` paired full-frame micrographs across `2` stub groups: `HC1`, `HC2`) | Evaluates real-world zero-shot SEM particle segmentation, counting, morphology, abstention, and latency vs bit-packed SAM masks. *Does not prove optical/color grain performance or calibrated physical mm accuracy.* | **`MEASURED`** |
| `Track_A2_Zenodo_Optical` | **Tier 1** (`Public Benchmark`) | [`zenodo_optical_grains_12572878`](../../datasets/DATASET_CARDS/ZENODO_OPTICAL_GRAINS_12572878.md) (`N=8` RGB `1584×1184` MAHLI outcrops across `8` independent sample groups) | Evaluates natural mineral/sandstone grain detection & counting in textured optical rock images vs ImageJ grain ROIs. *Only point-sampled grain ROIs are ground-truthed (not exhaustive dense panoptic masks).* | **`MEASURED`** |
| `Track_B_QualityGate` | **Tier 1** (`Public Benchmark`) | `40` real public images (`32` SEM micrographs + `8` MAHLI outcrops) × `clean` + `7` deterministic perturbations | Evaluates [`classify_quality_vs_defect_separation`](../../../../services/vision_worker/training_p37.py) pass/warn/fail calibration, sharpness (`laplacian_var`), false-reject rate, and blur/exposure response on genuine domain textures. | **`MEASURED`** |
| `Track_C_Tier0_ML_Baselines` | **Tier 0** (`Engineering Verification`) | Deterministic synthetic datasets generated in-memory (`classification`: `36/18/18`, `detection`/`segmentation`: `4/2/2`, `anomaly`: `6 train normal / 6 val / 6 test`, `regression`: `8/4/3`) | Verifies end-to-end training convergence, ONNX export, CPU vs CoreML execution parity, confusion/calibration outputs, and inference latency across all `9` local trainable architectures. *Never claimed as real-world visual generalisation.* | **`MEASURED`** *(Pretrained MobileNet: `NOT_TESTED_NO_LOCAL_IMAGENET_WEIGHTS`)* |
| `Track_D_Live_Video_Tracking` | **Tier 0** (`Engineering Verification`) | Deterministic `640×480` 30-frame sequences (`nominal_flow`, `crossing_occlusion`, `fast_pan_and_blur_burst`) on `particle-inspection` & `baseline-inspection` | Verifies `LiveInferenceEngine` ByteTrack+Kalman MOTA/IDF1/IDSW, blur-burst abstention, and exact frame-level live-vs-batch count parity (`live_batch_count_diff_max`). *Does not validate physical camera motion blur.* | **`MEASURED`** |
| `Track_A-GRAIN` | **Tier 1** (`Public Benchmark`) | `grain_v1_0` (`10.17632/b935grbkxm.1`) | Exhaustive optical particle segmentation (`6,006` items). | **`BLOCKED_BY_EXTERNAL_INPUT`** (Cloudflare anti-bot challenge; `--grain-local-zip` ready) |
| `Track_B-PVM` | **Tier 1** (`Public Benchmark`) | `strathclyde_pvm_sample` (`10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0`) | Optical particle density / bubble / blur-vs-occlusion dynamics. | **`BLOCKED_BY_EXTERNAL_INPUT`** (Cloudflare anti-bot challenge; `--strathclyde-local-zip` ready) |
| `Track_C-VisA` | **Tier 1** (`Public Benchmark`) | `amazon_visa_20220922` (`VisA_20220922.tar`) | Zero-shot & trained industrial surface anomaly localization. | **`BLOCKED_BY_EXTERNAL_INPUT`** (`PARTIAL_RESUMABLE_CACHED` at `478,674,944 / 1,929,840,640` B = `24.8%`) |
| `Track_D-Barchan` | **Tier 1** (`Public Benchmark`) | `barchan_obstacles_v1` & `barchan_porous_barriers_v2` | Real physical particle-flow tracking MP4 benchmarks. | **`BLOCKED_BY_EXTERNAL_INPUT`** (Cloudflare anti-bot challenge; local ZIP flags ready) |
| *Physical Domain Samples* | **Tier 2** (`Product Qualification`) | Physical benchtop specimens + ChArUco board + calibrated mobile/laptop cameras | End-to-end physical measurement uncertainty and real-camera envelope qualification. | **`BLOCKED_BY_EXTERNAL_INPUT`** (no physical samples provided) |

---

## 3. Exact Mathematical Definitions & Unit Reconciliation

### 3.1 Count Metrics (`Track A1`, `Track A2`)

For $N$ images with ground-truth count $y_i$ and predicted count $\hat{y}_i$ (note: for `abstained = True`, $\hat{y}_i = 0$):
- **Signed Count Bias:** $\frac{1}{N}\sum_{i=1}^N (\hat{y}_i - y_i)$ (positive = systematic over-counting/fragmentation)
- **Count MAE:** $\frac{1}{N}\sum_{i=1}^N |\hat{y}_i - y_i|$
- **Count RMSE:** $\sqrt{\frac{1}{N}\sum_{i=1}^N (\hat{y}_i - y_i)^2}$
- **Mean Relative Count Error:** $\frac{1}{N}\sum_{i=1}^N \frac{|\hat{y}_i - y_i|}{\max(1, y_i)}$
- **Important Cap Disclosure (`particle-inspection@0.1.0`):** While `visible_particle_count` reflects the uncapped watershed label count (so count errors reflect true over-segmentation counts up to `5,096`), [`particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py) truncates the returned `instances[]` list to `200` elements. Instance-level IoU@0.5 precision/recall and union masks computed from `instances[]` are explicitly affected by this `200`-instance cap whenever $\hat{y}_i > 200$.

### 3.2 Detection & Segmentation Metrics (`Track A1`, `Track A2`, `Track C`)

- **Pairwise Box IoU (`_bbox_iou_xywh`):** Standard 2D axis-aligned intersection-over-union in pixel units (`xywh`).
- **One-to-One Bipartite Matching (`greedy_iou_match`):** Uses SciPy `linear_sum_assignment(1.0 - iou_mat)` maximizing matched pairs with $\text{IoU} \ge 0.5$:
  - Precision = $\frac{\text{TP}}{\text{TP} + \text{FP}}$, Recall = $\frac{\text{TP}}{\text{TP} + \text{FN}}$, $\text{F1} = \frac{2PR}{P+R}$ (when zero predicted and non-zero GT, abstained precision is defined conventionally as `1.0` with recall `0.0`, F1 `0.0`).
- **Union Mask IoU & Dice (`Track A1`):** Computed directly against bit-packed SAM masks (`unpack_sam_npz_masks` via `np.unpackbits(..., axis=-1)`):
  - $\text{Union IoU} = \frac{|M_{\text{gt}} \cap M_{\text{pred}}|}{|M_{\text{gt}} \cup M_{\text{pred}}|}$, $\text{Dice} = \frac{2|M_{\text{gt}} \cap M_{\text{pred}}|}{|M_{\text{gt}}| + |M_{\text{pred}}|}$.
- **ImageJ Boundary Artifact Filtering (`Track A2`, `load_imagej_grain_csv`):** Upstream ImageJ CSVs include full-frame outer ROI rows spanning `Width = 1512 px`, `Circ. = 0.002` (not individual grains). Filtering `width > 1000.0 or circ < 0.05 or area <= 0.0` removes `7` such rows across the `8` CSVs, retaining genuine grain measurements cleanly (`test_unpack_sam_npz_masks_and_imagej_csv_filter`).
- **Pixel Unit Reconciliation:** Because external datasets omit calibrated planar mm homographies tied to CIP target cameras (`Track A1` carries micrograph pixel sizes + notebook scale text; `Track A2` is uncalibrated rock close-ups), all `P59` measurements operate strictly in **pixel units (`px`, `px²`)** (`coordinate_space="pixel"`). Morphologies use pixel area, `minAreaRect` aspect ratio (`Track A1` GT uses `Area_pixels`, `Aspect_Ratio`, `Circularity` = $4\pi A / P^2$).

### 3.3 Confidence Intervals & Leakage Grouping (`Track A1`, `Track A2`, `Track B`)

- **Percentile Bootstrap 95% CIs (`_bootstrap_ci_mean`):** `1,000` deterministic bootstrap resamples (`seed=42`) across per-image metric vectors.
  - **Disclosure on Group Clustering (`Track A1`):** `Track A1` has `14` images across only `2` physical SEM specimen stubs (`HC1`: `3` images; `HC2`: `11` images). `HC1` vs `HC2` must never be mixed across train/test splits in future ML phases (`P60+`). `Track A2` has `8` independent outcrop sample locations (`8` groups).
- **Wilson Score 95% CIs (`_wilson_ci_95`):** Used for binomial abstention rates across `40` images in `Track B` quality gate sweeps.

### 3.4 Multi-Object Tracking & Parity Metrics (`Track D`)

- Computed via `compute_tracking_metrics(frames_gt, frames_pred, iou_thresh=0.3)` using frame-wise Hungarian matching (`linear_sum_assignment`):
  - **MOTA:** $1 - \frac{\sum_t (\text{FN}_t + \text{FP}_t + \text{IDSW}_t)}{\sum_t \text{GT}_t}$
  - **IDF1:** Optimal global bijection (`linear_sum_assignment(-pair_counts)`) between GT IDs and predicted track IDs: $\frac{2 \cdot \text{IDTP}}{\sum_g |\text{GT}_g| + \sum_p |\text{Pred}_p|}$.
  - **ID Switches (`IDSW`):** Count of frames where a matched GT object's assigned `track_id` differs from its previous matched `track_id`.
  - **Live-vs-Batch Parity (`live_batch_count_diff_max`):** Maximum `|len(current_frame.detections) - batch_count|` audited at frame indices `5` and `20` comparing `LiveInferenceEngine.process_frame()` against direct batch `analyze_particle_image` / `_analyze_single_image`.

### 3.5 Classification calibration, Anomaly, and Regression (`Track C`)

- **10-bin ECE:** Weighted $|\text{acc}(b) - \text{conf}(b)|$ across uniform `[0.0, 1.0]` probability bins.
- **Anomaly:** AUROC, balanced F1 at `threshold`, false-positive rate on held-out normal captures, and quality-separation abstention rate.
- **Regression:** MAE, RMSE, $R^2$, residual std $\sigma$, and `within_2sigma_rate`.

---

## 4. Exact Reproducibility Command

```bash
# Run offline unit tests for benchmark math, mask unpacking & Track D extraction (0 network required)
.venv/bin/pytest tests/python/test_p59_baseline_benchmarks.py -v

# Run full P59 benchmark suite (reproduces JSON, CSV, and all 6 overlays in ~3m36s)
.venv/bin/python scripts/benchmarks/run_p59_baseline_benchmarks.py
```
