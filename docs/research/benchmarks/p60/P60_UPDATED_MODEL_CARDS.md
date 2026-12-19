# `P60` Updated Candidate Model & Algorithm Cards

> **Deployment Governance Gate (`§9.6`):** All candidates documented below remain at **experimental / benchmark candidate** lifecycle status. Production deployment stays blocked until independent qualification (`evaluation_p38.py`) and human owner sign-off pass. Physical specimen qualification (**Tier 2**) remains `BLOCKED_BY_EXTERNAL_INPUT`.

---

## Card 1 — `particle-inspection` Classical Engine Candidate (`adaptive_bimodal_v2`)

- **Component ID / Version:** `particle-inspection@0.1.0` (`opencv-particle-watershed-0.1`, strategy `adaptive_bimodal_v2`)
- **Source File:** [`services/vision_worker/particle_inspection.py`](../../../../services/vision_worker/particle_inspection.py)
- **Key Changes in P60:**
  1. Replaced $O(K \cdot H \cdot W)$ full-frame label mask scans with `scipy.ndimage.find_objects` tight bounding-box slicing (`~70×–180×` speedup; warm p95 `11.86 s -> 132 ms` on `HC1`/`HC2` SEM micrographs, `30.23 s -> 165 ms` on MAHLI outcrops).
  2. Automatic border-variance routing (`border_l_std >= 12.0`): preserves exact `border_lab_v1` behavior on clean matte laboratory trays (`border_l_std < 12.0`), and uses Gaussian-smoothed (`5×5`, $\sigma=1.0$) Otsu foreground + zero-leakage per-CC Euclidean Voronoi splitting on border-occupied/monochrome micrographs without eroding dark grain hemispheres.
- **Measured Performance:**
  - `HC2` Val (`n=11`): `Det F1 = 0.0949` (`default`) / **`0.1725`** (`min_particle_area_px=150`) vs `0.0279` (`v1`); `Union IoU = 0.2027` / **`0.2938`** vs `0.0900`.
  - `HC1` Untouched Holdout (`n=3`): `Det F1 = 0.1581` / **`0.1598`** vs `0.0523`; `Union IoU = 0.2006` vs `0.0863`.
- **Failure Modes & Abstention:** Preserves `dense_occluded_pile` (`largest_cc > 15%`), blur (`sharpness_score < 25.0`), under/overexposure, and uncalibrated-pixel fallbacks. Tightly packed cemented rock surfaces (e.g., `Track A2 MAHLI`) appropriately abstain (`7/8`) rather than hallucinating thousands of texture fragments.
- **Rollback Plan:** Pass `"_segmentation_mode": "border_lab_v1"` in Task Pack runtime parameters or revert `adaptive_bimodal_v2` branch without schema or DB migration.

---

## Card 2 — `compact_grid_detector_onnx` Trainer & Decoder Candidate (`v2 focal + 3×3 peak`)

- **Architecture ID:** `compact_grid_detector_onnx` (`[1, 3, 128, 128] -> [1, 5+C, 16, 16]`)
- **Source File:** [`services/vision_worker/training_det_seg.py`](../../../../services/vision_worker/training_det_seg.py)
- **Preprocessing Contract:** `p36.rgb_tensor_128x128_unit.v1`
- **Key Changes in P60:**
  1. Sparse-foreground bias initialization `head_b[4] = -2.2` (`~0.10` prior).
  2. CenterNet-style Gaussian-relaxed `(1-y)^4` focal loss normalized by `pos_count` (`fl_pos + 0.5 * fl_neg`) with full-box interior `cls_mask` supervision.
  3. Shared `3×3` local-peak filter in `decode_grid_detector_outputs`.
- **Measured Performance (Tier 0 Synthetic Verification, `epochs=12, lr=0.02, seed=42`):**
  - Test `F1@0.5 = 0.7500` (vs `0.0645`), `AP50 = 0.7500` (vs `0.0179`), `mAP50:95 = 0.2750`, `FP = 1` (vs `56`), `Count MAE = 0.0`, warm p95 `0.2911 ms`, ONNX SHA-256 `7746ab16a6a6d7b0bfc2f8ae2f44945e7b0d0de2399a58a0c332a8562f7b4f2d` (`11,179` B), CPU ONNX parity `1.43e-6`.
- **Known Limitations:** Tier 0 synthetic verification ONLY; not yet benchmarked on real public multi-class detection datasets (awaiting unblocked `VisA`/`GRAIN` or physical samples); `CoreMLExecutionProvider` falls back safely to `CPUExecutionProvider` (`max_abs_diff = 0.002596`).

---

## Card 3 — `quality_restoration` Noise-Compensated Sharpness Extension

- **Module:** [`services/vision_worker/quality_restoration.py`](../../../../services/vision_worker/quality_restoration.py) (`compute_quality_metrics`)
- **Change:** Added `denoised_laplacian_var` (`3×3` $\sigma=0.8$ Gaussian pre-smooth before Laplacian) and `sharpness_to_noise_ratio`.
- **Measured Effect (`Track B`, `40` real public images):** Cuts Gaussian noise inflation from **`2.289×`** (`laplacian_var`) down to **`1.162×`** (`denoised_laplacian_var`), while keeping `defocus_blur` (`25.10`) cleanly below `clean` (`130.47`). `DEFAULT_THRESHOLDS` left unchanged for backward compatibility.

---

## Card 4 — `compact_unet_instance_seg_onnx` on `2048×1536` SEM (`EXP-P60-04` — `REJECTED_CANDIDATE`)

- **Artifact SHA-256:** `f2a7913eb4e9dd88a16e051ba4ef5dbd26c31065402bdb26c180bdc69ad18463` (`8,727` B)
- **Measured Untouched `HC1` Holdout Result:** `Det F1@0.5 = 0.0170`, `Count MAE = 231.0`, `Pixel F1 = 0.1619`, warm p95 `2,621.23 ms`.
- **Disposition (`§9.6`):** **`REJECTED_CANDIDATE`**. `128×128` global resizing washes out small-grain gaps in `2048×1536` SEM micrographs, underperforming improved classical CV (`adaptive_bimodal_v2`, `Det F1 = 0.1598`, `134 ms`). Keep classical `adaptive_bimodal_v2` as the active candidate; any future neural segmentation for high-res SEM would require tiled patching or higher-resolution input only after classical limits are exhausted.
