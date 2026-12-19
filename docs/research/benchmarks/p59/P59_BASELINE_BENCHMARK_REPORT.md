# `P59` Baseline Benchmark Report (`Existing AI/ML & Classical CV Performance`)

- **Generated From:** [`p59_baseline_metrics.json`](../../../../implementation/evidence/phase-59/p59_baseline_metrics.json) & [`p59_baseline_summary.csv`](../../../../implementation/evidence/phase-59/p59_baseline_summary.csv) (`2026-12-17T16:24:55Z`, runtime `3m36s`)
- **Hardware:** Apple Silicon MacBook Air (`macOS-27.2.1-arm64`), peak RSS `1495.53 MiB`
- **Important Note:** All metrics below are strictly baseline observations of **unmodified `P57`/`P58` code**. Zero model weights or thresholds were tuned in `P59`. Tier 0, Tier 1, and Tier 2 metrics are kept strictly separate.

---

## 1. Tier 1 Public Benchmark — Track A1 (`Zenodo SEM Particles`, `10.5281/zenodo.23498332`)

**Dataset scope:** `N = 14` paired full-frame micrographs (`2048×1347`–`2048×1536`, `2` physical stub groups: `HC1` `n=3`, `HC2` `n=11`) with exact bit-packed SAM instance masks.

| Model / Task Pack | Abstention Rate | Count MAE | Count RMSE | Count Signed Bias | Det Precision@0.5 `[95% CI]` | Det Recall@0.5 `[95% CI]` | Det F1@0.5 `[95% CI]` | Union Mask IoU `[95% CI]` | Cold (ms) | Warm p50 (ms) | Warm p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **`particle-inspection@0.1.0`** | `14.29%` (`2/14`) | `600.214` | `663.687` | `+485.643` | `0.1702` `[0.0214, 0.3770]` | `0.0451` `[0.0255, 0.0681]` | **`0.0331`** `[0.0166, 0.0564]` | `0.0892` `[0.0574, 0.1238]` (`Dice 0.1574`) | `100.92` | `6,896.54` | **`11,856.51`** |
| **`baseline-inspection@0.1.0`** | `0.0%` (`0/14`) | `193.786` | `212.635` | `+163.500` | `0.6729` `[0.5000, 0.8115]` | `0.3205` `[0.2424, 0.3871]` | **`0.4279`** `[0.3194, 0.5182]` | `0.4770` `[0.3973, 0.5611]` | `12.57` | `11.65` | **`12.38`** |

### Per-Stub Group Breakdown (`particle-inspection@0.1.0`, `§8.4` Independent Groups)

| Stub Group | Images (`n`) | Abstained | GT Count Range | Pred Count Range | Group Count MAE | Group Signed Bias | Mean Det F1@0.5 | Mean Union IoU | Per-Image Summary |
|---|---|---|---|---|---|---|---|---|---|
| **`HC1`** *(Holdout Stub in P60)* | `3` | `2/3` (`66.7%`) | `149..630` | `0..157` | `270.000` | `-264.667` | `0.0523` | `0.0863` | `HC1-02n` (`630` GT) & `HC1-04n` (`172` GT) abstained (`dense_occluded_pile`); `HC1-05n` (`149` GT, `157` Pred, `F1=0.1569`, `UnionIoU=0.2590`) |
| **`HC2`** *(Val Stub in P60)* | `11` | `0/11` (`0.0%`) | `44..142` | `526..1,375` | `690.273` | `+690.273` | `0.0279` | `0.0899` | `11/11` non-abstained images over-fragmented (`526–1,375` Pred) and hit the `200`-instance output cap |

### Morphology Comparison (`particle-inspection@0.1.0` non-abstained `12/14` micrographs)

| Descriptor (Pixel Units) | GT SAM / CSV Median | `particle-inspection@0.1.0` Pred Median | Observed Divergence |
|---|---|---|---|
| Particle Area (`px²`) | `2,162.5` | `102.0` | **`-95.3%` (`21.2×` smaller — severe over-fragmentation)** |
| Aspect Ratio | `1.012` | `1.705` | `+68.5%` (elongated surface highlights / edge crescent fragments) |
| Circularity ($4\pi A / P^2$) | `0.768` | `0.535` | `-30.3%` (non-circular partial shell arcs) |

**Key Track A1 Takeaways:**
1. Surprisingly, the simpler **`baseline-inspection@0.1.0` outscores `particle-inspection@0.1.0` by ~`12.9×` on Det F1 (`0.4279` vs `0.0331`) and `5.3×` on Union IoU (`0.4770` vs `0.0892`), while running ~`957×` faster (`12.38 ms` vs `11,856.51 ms` warm p95)** on real SEM images.
2. `particle-inspection@0.1.0` exceeds its `180 ms` live inference budget by **~`66×`** on `HC2` images (`11.86 s`), rendering it unusable on realistic multi-hundred-particle images at high resolution without algorithmic redesign.
3. Dense `HC1-02n` (`630` particles) and `HC1-04n` (`172` particles) triggered `dense_occluded_pile` (`largest connected component > 15% of frame`), abstaining with zero detections.
4. `HC2` micrographs are not dense piles (`44–142` particles), yet `particle-inspection@0.1.0` predicted **`526–1,375`** tiny fragments per image and triggered the hard `200`-instance output cap on every `HC2` frame (`192–200 FPs`).

---

## 2. Tier 1 Public Benchmark — Track A2 (`Zenodo Optical Grain Size / Mars MAHLI`, `10.5281/zenodo.12572878`)

**Dataset scope:** `N = 8` RGB outcrops (`1584×1184`, `8` independent sample groups), `7` outer ImageJ full-frame ROI artifact rows filtered.

| Model / Task Pack | Abstention Rate | Count MAE | Count RMSE | Count Signed Bias | Det Precision@0.5 `[95% CI]` | Det Recall@0.5 `[95% CI]` | Det F1@0.5 `[95% CI]` | Cold (ms) | Warm p50 (ms) | Warm p95 (ms) |
|---|---|---|---|---|---|---|---|---|---|---|
| **`particle-inspection@0.1.0`** | `25.0%` (`2/8`) | `1,849.625` | `2,314.867` | `+1,708.625` | `0.2525` `[0.0025, 0.6250]` | `0.0015` `[0.0000, 0.0035]` | **`0.0019`** `[0.0000, 0.0045]` | `12,946.52` | `12,131.72` | **`30,227.86`** |
| **`baseline-inspection@0.1.0`** | `0.0%` (`0/8`) | `538.375` | `736.176` | `+499.125` | `0.0075` `[0.0025, 0.0125]` | `0.0010` `[0.0003, 0.0020]` | **`0.0018`** `[0.0005, 0.0034]` | `28.27` | `29.69` | **`38.91`** |

**Key Track A2 Takeaways:** Both zero-background classical assumptions (`border Lab median` and `global Otsu`) fail completely (`Det F1 ≈ 0.0018–0.0019`) on tightly packed, touching sandstone grains cemented into rock matrix, where background pixels do not exist at all and top/bottom MAHLI subframe strips skew border color estimation, producing up to **`5,096`** spurious rock-texture fragments in `30.2 s` (`1295MH...`).

---

## 3. Tier 1 Public Benchmark — Track B (`Image Quality & Separation Gate` on `40` Real Images)

Evaluated via `classify_quality_vs_defect_separation` (`min_laplacian_var_warn=40.0`, `min_laplacian_var_fail=8.0`) across `32` SEM + `8` MAHLI images (`40` total per condition):

| Perturbation Condition | Pass / Warn / Fail Counts | Abstention (`fail`) Rate `[95% Wilson CI]` | Median `laplacian_var` | p95 Latency (ms) | Diagnostic Finding |
|---|---|---|---|---|---|
| `clean` | `38 / 2 / 0` | `0.0%` `[0.0000, 0.0876]` | `952.60` | `38.77` | `0%` false-reject abstention on real micrographs/outcrops |
| `lighting_bright` | `32 / 8 / 0` | `0.0%` `[0.0000, 0.0876]` | `1,066.32` | `35.45` | Mild warn shift (`2 -> 8`), no abstentions |
| `lighting_dark` | `30 / 10 / 0` | `0.0%` `[0.0000, 0.0876]` | `402.78` | `37.95` | `10` low-luminance warnings; no clipping failure |
| `defocus_blur` (`5×5`, $\sigma=1.2$) | `21 / 17 / 2` | **`5.0%`** `[0.0138, 0.1650]` | **`42.88`** | `31.82` | **Permissive fail threshold gap:** 52.5% still rated `pass` despite heavy blur (`median lap=42.88 > fail=8.0`) |
| `camera_noise` (Gaussian $\sigma=18$) | `39 / 1 / 0` | `0.0%` `[0.0000, 0.0876]` | **`2,180.21`** | `38.05` | **Sharpness metric inflation:** sensor noise **2.3× inflates** raw Laplacian variance (`952.6 -> 2,180.2`), masking blur warnings |
| `jpeg_compression` | `37 / 3 / 0` | `0.0%` `[0.0000, 0.0876]` | `778.41` | `31.86` | Well tolerated |
| `distance_scale` (`0.5×`) | `25 / 13 / 2` | `5.0%` `[0.0138, 0.1650]` | `76.93` | `33.98` | Downscale softening pushes `13` images to `warn`, `2` to `fail` |
| `perspective_tilt` | `35 / 5 / 0` | `0.0%` `[0.0000, 0.0876]` | `497.77` | `37.50` | Geometric resampling mildly softens edges (`952.6 -> 497.8`) |

---

## 4. Tier 0 Engineering Verification — Track C (`9` Trainable ML Architectures)

*Tier 0 synthetic data verifies training convergence, contract compliance, calibration outputs, and ONNX runtime mechanics — **NOT real-world accuracy**.*

| Architecture | Task Type | Val Primary Metric | Test Primary Metric | Secondary Quality / Error Metric | NumPy–ONNX CPU Diff | CoreML Selected / Fallback | Cold / Warm p95 (ms) | Artifact Size (B) |
|---|---|---|---|---|---|---|---|---|
| `classical_logreg_features` | Classification | `F1=1.0`, `ECE=0.0191` | `F1=1.0`, `Acc=1.0` | `ECE=0.0188` | N/A (JSON) | N/A (`is_onnx=False`) | `0.353 / 0.224` | `4,762` |
| `classical_mlp_features` | Classification | `F1=1.0`, `ECE=0.0164` | `F1=1.0`, `Acc=1.0` | `ECE=0.0244` | N/A (JSON) | N/A (`is_onnx=False`) | `0.485 / 0.407` | `28,594` |
| `classical_logreg_onnx` | Classification | `F1=1.0`, `ECE=0.0191` | `F1=1.0`, `Acc=1.0` | `ECE=0.0188` | `3.0e-8` | Fallback: `cpu_faster_or_equal` | `0.629 / 0.473` | `1,753` |
| `classical_multiscale_mlp_onnx` | Classification | `F1=1.0`, `ECE=0.0129` | `F1=1.0`, `Acc=1.0` | `ECE=0.0128` | `5.0e-8` | Fallback: `cpu_faster_or_equal` | `0.729 / 0.580` | `13,217` |
| `compact_conv_image_onnx` | Classification | `F1=1.0`, `ECE=0.0038` | `F1=1.0`, `Acc=1.0` | `ECE=0.0038` | `0.0` | Fallback: `cpu_faster_or_equal` | `0.720 / 0.567` | `2,041` |
| **`compact_grid_detector_onnx`** | **Detection** | `F1=0.0645`, `AP50=0.0175` | **`F1=0.0645`**, **`AP50=0.0179`** | `mAP50:95=0.0081`, **`56 FPs / 2 FNs`**, `MAE=27.0` | `4.8e-7` | Fallback: **`parity_failed` (`0.002388`)** | `3.988 / 3.829` | `11,179` |
| `compact_unet_instance_seg_onnx` | Segmentation | `F1=1.0`, `mIoU=0.9351` | `F1=1.0`, `mIoU=0.9342` | `AP50=1.0`, `mAP50:95=0.90`, `Pixel F1=0.9660` | `2.67e-5` | Fallback: **`parity_failed` (`0.043999`)** | `2.489 / 2.180` | `9,165` |
| `normal_patch_memory_anomaly_onnx` | Anomaly | `AUROC=1.0`, `F1=1.0` | `AUROC=1.0`, `F1=1.0` | `FPR=0.0`, normal `0.826` vs anom `5,590.96` (`thr=2,796.09`) | `1.201e-5` | Fallback: **`parity_failed` (`0.067397`)** | `1.802 / 1.625` | `5,431` |
| `compact_visual_regressor_onnx` | Regression | `R²=0.9894`, `MAE=1.813%` | `R²=0.9885`, `MAE=1.432%` | `RMSE=1.749%`, `within_2σ=1.00` (`σ=1.828%`) | `3.052e-5` | Fallback: `cpu_faster_or_equal` | `1.268 / 1.104` | `2,648` |
| `pretrained_mobilenet_v3_small_onnx` | Classification | — | — | — | — | — | — | **`NOT_TESTED_NO_LOCAL_IMAGENET_WEIGHTS`** |

**Critical Tier 0 Discovery:** Even on simple `128×128` 2-box synthetic scenes (`train=4, val=2, test=2`, 6 epochs), **`compact_grid_detector_onnx` completely fails (`F1=0.0645`, `AP50=0.0179`, `56 FPs` across 2 test images, zero recall on `ore`)**, whereas **`compact_unet_instance_seg_onnx` trained on the exact same spatial data achieves `F1=1.0`, `AP50=1.0`, `mean_mask_iou=0.9342` in `2.18 ms`**!

---

## 5. Tier 0 Engineering Verification — Track D (`Live Video Tracking & Parity`, `640×480` × `30` Frames)

| Task Pack | Scenario | IDF1 | MOTA | Det Prec / Rec | ID Switches | Unique Track Error | Abstained Frames | Live–Batch Diff Max | Warm p50 / p95 (ms) | Mean Inference FPS |
|---|---|---|---|---|---|---|---|---|---|---|
| `particle-inspection` | `nominal_flow` | **`1.0000`** | **`1.0000`** | `1.000 / 1.000` | `0` | `0` (`3/3`) | `0/30` | **`0`** | `10.37 / 10.88` | `95.93` |
| `particle-inspection` | `crossing_occlusion` | `0.9486` | `0.9222` | `1.000 / 0.944` | **`2`** | `0` (`3/3`) | `0/30` | **`0`** | `10.32 / 10.71` | `98.32` |
| `particle-inspection` | `fast_pan_and_blur_burst` | `0.8500` | `0.7556` | `1.000 / 0.778` | **`2`** | `0` (`3/3`) | `5/30` (`blur` burst `t=12..16`) | **`0`** | `10.43 / 10.86` | `104.50` |
| `baseline-inspection` | `nominal_flow` | `0.9492` | `0.9556` | `1.000 / 0.967` | **`1`** | `0` (`3/3`) | `0/30` | **`0`** | `1.68 / 1.72` | `592.90` |
| `baseline-inspection` | `crossing_occlusion` | `0.9655` | `0.9333` | `1.000 / 0.933` | `0` | `0` (`3/3`) | `0/30` | **`0`** | `1.66 / 1.72` | `599.40` |
| `baseline-inspection` | `fast_pan_and_blur_burst` | `0.9655` | `0.9333` | `1.000 / 0.933` | `0` | `0` (`3/3`) | `0/30` | **`0`** | `1.76 / 1.97` | `557.03` |

---

## 6. Prioritized Accuracy & Runtime Improvement Backlog for `P60`

| Priority | Observed Gap (`P59` Evidence) | Affected Module(s) | Recommended Target for `P60` |
|---|---|---|---|
| **P0 (Critical)** | `particle-inspection@0.1.0` achieves **`0.0331` Det F1** on real SEM (`+485.6` count bias, `-95%` median area) and **`0.0019` Det F1** on optical MAHLI due to `_estimate_border_background_lab()` failing when particles touch borders and watershed shattering shaded 3D grains. | [`particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py) | Replace border-strip Lab background assumption with adaptive local/Otsu bimodal + CLAHE/illumination normalization, refine watershed smoothing (`h-maxima` / larger min peak spacing), and support packed/touching grain mode vs isolated tray mode. |
| **P0 (Critical)** | `particle-inspection@0.1.0` runtime reaches **`11,856.5 ms`** (SEM) and **`30,227.9 ms`** (optical outcrops), plus `instances[]` is silently capped at **`200`**. | [`particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py) | Eliminate $O(K \cdot H \cdot W)$ per-label `ws_labels == label_id` boolean scans in `range(2, next_marker)` — use single-pass vectorized bounding-box cropping / `ndimage.find_objects` / `regionprops` and lift/expose instance cap transparently. |
| **P1 (High)** | `compact_grid_detector_onnx` fails even Tier 0 2-object synthetic detection (`F1=0.0645`, `AP50=0.0179`, `56 FPs` in `2` images) because grid cell assignment / negative objectness suppression does not converge reliably vs `compact_unet_instance_seg_onnx` (`F1=1.0`). | [`training_det_seg.py`](../../../../services/vision_worker/training_det_seg.py) | Fix grid detector target assignment / focal objectness loss / confidence decoding or promote U-Net box extraction / anchor-free heatmap CenterNet head before Tier 1 ML training. |
| **P1 (High)** | Track B quality gate `min_laplacian_var_fail = 8.0` passes 52.5% (`21/40`) of strongly blurred (`5×5`, $\sigma=1.2$) real textures, while additive noise `2.3×` inflates `laplacian_var` (`952.6 -> 2,180.2`). | [`quality_restoration.py`](../../../../services/vision_worker/quality_restoration.py), [`training_p37.py`](../../../../services/vision_worker/training_p37.py) | Calibrate noise-compensated sharpness (e.g. slight pre-smoothing or Tenengrad/high-frequency ratio) and review Task Pack blur thresholds empirically on blurred real micrographs. |
| **P2 (Medium)** | `CoreMLExecutionProvider` fails numerical parity (`max_abs_diff = 0.0024–0.0674`) on `compact_grid_detector_onnx`, `compact_unet_instance_seg_onnx`, and `normal_patch_memory_anomaly_onnx` and triggers safe fallback to `CPUExecutionProvider`. | [`runtime_providers.py`](../../../../services/vision_worker/runtime_providers.py), [`training_p37.py`](../../../../services/vision_worker/training_p37.py) | Audit CoreML float16 precision sensitivity (large variance/division scales like anomaly `threshold=2,796`), add float32 MLCompute hint or scale normalization if CoreML acceleration is required. |
| **P2 (Medium)** | Track D live ByteTrack (`confirm_hits=2`, `max_lost_ms=1000`) incurs `2` ID switches during 30-frame crossing occlusion & blur recovery (`IDF1` drops `1.0 -> 0.85`), and `baseline-inspection` had `1` early-frame ID switch in `nominal_flow`. | [`live_tracker.py`](../../../../services/vision_worker/live_tracker.py), [`live_inference.py`](../../../../services/vision_worker/live_inference.py) | Inspect lost-track re-association IoU margin (`iou_match_thresh_low=0.15`) and post-abstention velocity prediction clamping across `abstained_frames`. |
