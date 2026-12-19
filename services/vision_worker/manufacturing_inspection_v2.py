"""Manufacturing Surface Inspection v0.2.0: Glare Suppression & Translation-Invariant Coreset (P65).

Extends `P62` (`manufacturing-surface-inspection@0.1.0`) cleanly while keeping
`0.1.0` immutable for rollback:
1. Localized specular-highlight attenuation (`compute_specular_glare_mask`) so
   mirror reflections on glossy surfaces do not dominate anomaly maps, while
   severe global glare still abstains as `CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`.
2. Zero-reference foreground chromaticity outlier scoring paired with local Lab
   and Laplacian texture residuals (`compute_glare_suppressed_anomaly_map`).
3. Translation-invariant `16x16` normal patch coreset (`fit_patch_coreset_bank`,
   `score_with_patch_coreset`) that matches each test patch against a `K`-vector
   bank of normal patches regardless of planar object translation.
"""

from __future__ import annotations

import hashlib
import math
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

from vision_worker.calibration import (
    measure_planar_distance,
    validate_runtime_calibration_payload,
)
from vision_worker.contracts import AnalysisResultEnvelope, JobInputManifestItem
from vision_worker.manufacturing_inspection import DATASET_ATTRIBUTION
from vision_worker.processors import ProcessingError, get_process_rss_mb
from vision_worker.runtime_providers import detect_runtime_capabilities
from vision_worker.training_p37 import classify_quality_vs_defect_separation

ALGORITHM_VERSION = "opencv-surface-coreset-v2-0.2"


def compute_specular_glare_mask(bgr: NDArray[np.uint8]) -> NDArray[np.bool_]:
    """Detect small localized near-white specular highlights without masking wide white parts."""
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    min_ch = np.min(bgr, axis=2)
    raw = (min_ch >= 242).astype(np.uint8)
    if not np.any(raw):
        return np.zeros((h, w), dtype=np.bool_)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(raw, connectivity=8)
    # Keep only compact specular streaks/spots (<= 1.5% of image) so wide light parts stay active
    max_spot_area = max(8, int(round(0.015 * float(h * w))))
    out = np.zeros((h, w), dtype=np.uint8)
    for lbl in range(1, int(num_labels)):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if area <= max_spot_area:
            out[labels == lbl] = 1
    if not np.any(out):
        return np.zeros((h, w), dtype=np.bool_)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    dilated = cv2.dilate(out, kernel, iterations=1)
    return dilated > 0


def _attenuate_specular_pixels(
    bgr: NDArray[np.uint8], glare_mask: NDArray[np.bool_]
) -> NDArray[np.uint8]:
    """Replace compact specular highlight pixels with smooth blurred surround."""
    if not np.any(glare_mask):
        return bgr
    blurred = cv2.GaussianBlur(bgr, (9, 9), 3.0)
    out = bgr.copy()
    out[glare_mask] = blurred[glare_mask]
    return out


def compute_glare_suppressed_anomaly_map(
    working_bgr: NDArray[np.uint8],
    *,
    glare_suppression: bool = True,
) -> tuple[NDArray[np.float64], float]:
    """Compute glare-attenuated Lab+Laplacian + foreground chromaticity anomaly map."""
    h, w = int(working_bgr.shape[0]), int(working_bgr.shape[1])
    max_side = max(h, w)
    if max_side > 512:
        scale = 512.0 / float(max_side)
        sw = max(32, int(round(w * scale)))
        sh = max(32, int(round(h * scale)))
        proc_bgr = np.asarray(
            cv2.resize(working_bgr, (sw, sh), interpolation=cv2.INTER_AREA), dtype=np.uint8
        )
    else:
        proc_bgr = working_bgr

    glare_mask = (
        compute_specular_glare_mask(proc_bgr)
        if glare_suppression
        else np.zeros(proc_bgr.shape[:2], dtype=np.bool_)
    )
    glare_frac = round(float(np.mean(glare_mask)), 4)
    clean_bgr = _attenuate_specular_pixels(proc_bgr, glare_mask) if glare_suppression else proc_bgr

    lab = cv2.cvtColor(clean_bgr, cv2.COLOR_BGR2Lab).astype(np.float32)
    lab_smooth = cv2.GaussianBlur(lab, (21, 21), 5.0)
    lab_diff = np.sqrt(np.sum((lab - lab_smooth) ** 2, axis=2))

    gray = cv2.cvtColor(clean_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    lap_abs = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3))
    lap_smooth = cv2.GaussianBlur(lap_abs, (21, 21), 5.0)
    tex_diff = np.maximum(0.0, lap_abs - lap_smooth)

    med_lab = float(np.median(lab_diff))
    mad_lab = float(np.median(np.abs(lab_diff - med_lab))) * 1.4826
    z_lab = np.maximum(0.0, (lab_diff - med_lab) / max(4.0, mad_lab))

    med_tex = float(np.median(tex_diff))
    mad_tex = float(np.median(np.abs(tex_diff - med_tex))) * 1.4826
    z_tex = np.maximum(0.0, (tex_diff - med_tex) / max(3.0, mad_tex))
    z_local = 0.65 * z_lab + 0.35 * z_tex

    # Foreground chromaticity outlier map (highlights whole discolored objects cleanly)
    ph, pw = int(lab.shape[0]), int(lab.shape[1])
    b_pix = max(4, int(round(0.05 * min(ph, pw))))
    border = np.concatenate(
        [
            lab[:b_pix, :, :].reshape(-1, 3),
            lab[-b_pix:, :, :].reshape(-1, 3),
            lab[:, :b_pix, :].reshape(-1, 3),
            lab[:, -b_pix:, :].reshape(-1, 3),
        ],
        axis=0,
    )
    bg_med = np.median(border, axis=0)
    bg_dist = np.sqrt(np.sum((lab - bg_med.reshape(1, 1, 3)) ** 2, axis=2))
    fg_mask = bg_dist > 14.0
    fg_ratio = float(np.mean(fg_mask))
    z_chroma = np.zeros((ph, pw), dtype=np.float32)
    if 0.05 <= fg_ratio <= 0.85:
        fg_ab = lab[:, :, 1:3][fg_mask]
        ab_med = np.median(fg_ab, axis=0)
        ab_dist = np.sqrt(np.sum((lab[:, :, 1:3] - ab_med.reshape(1, 1, 2)) ** 2, axis=2))
        mad_ab = float(np.median(ab_dist[fg_mask])) * 1.4826
        raw_zc = np.maximum(0.0, (ab_dist - float(np.median(ab_dist[fg_mask]))) / max(5.0, mad_ab))
        z_chroma = np.where(fg_mask, raw_zc, 0.0).astype(np.float32)

    combined = (0.55 * z_local + 0.45 * z_chroma).astype(np.float64)
    if glare_suppression and np.any(glare_mask):
        combined = np.where(glare_mask, combined * 0.15, combined)
    if combined.shape != (h, w):
        combined = cv2.resize(combined, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.asarray(combined, dtype=np.float64), glare_frac


def extract_patch_grid_features(
    bgr: NDArray[np.uint8],
    *,
    grid_hw: tuple[int, int] = (16, 16),
    glare_suppression: bool = True,
) -> tuple[NDArray[np.float32], float]:
    """Extract `(gh*gw, 12)` glare-suppressed Lab + gradient/texture descriptors."""
    gh, gw = int(grid_hw[0]), int(grid_hw[1])
    target_h, target_w = gh * 16, gw * 16
    resized = np.asarray(
        cv2.resize(bgr, (target_w, target_h), interpolation=cv2.INTER_AREA),
        dtype=np.uint8,
    )
    glare_mask = (
        compute_specular_glare_mask(resized)
        if glare_suppression
        else np.zeros((target_h, target_w), dtype=np.bool_)
    )
    glare_frac = round(float(np.mean(glare_mask)), 4)
    clean = _attenuate_specular_pixels(resized, glare_mask) if glare_suppression else resized

    lab = cv2.cvtColor(clean, cv2.COLOR_BGR2Lab).astype(np.float32)
    gray = cv2.cvtColor(clean, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    sobel = np.sqrt(gx * gx + gy * gy)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3))

    # Reshape into (gh, 16, gw, 16, C) then reduce over cell axes (1, 3)
    lab_cells = lab.reshape(gh, 16, gw, 16, 3)
    lab_mean = lab_cells.mean(axis=(1, 3))
    lab_std = lab_cells.std(axis=(1, 3))
    lab_span = np.quantile(lab_cells, 0.90, axis=(1, 3)) - np.quantile(lab_cells, 0.10, axis=(1, 3))

    sob_cells = sobel.reshape(gh, 16, gw, 16)
    sob_mean = sob_cells.mean(axis=(1, 3))[..., None]
    sob_std = sob_cells.std(axis=(1, 3))[..., None]
    lap_mean = lap.reshape(gh, 16, gw, 16).mean(axis=(1, 3))[..., None]

    feats = np.concatenate([lab_mean, lab_std, lab_span, sob_mean, sob_std, lap_mean], axis=2)
    return feats.reshape(gh * gw, 12).astype(np.float32), glare_frac


def fit_patch_coreset_bank(
    train_normal_bgrs: list[NDArray[np.uint8]],
    *,
    max_coreset_size: int = 256,
    grid_hw: tuple[int, int] = (16, 16),
    glare_suppression: bool = True,
    seed: int = 42,
) -> dict[str, Any]:
    """Fit a deterministic greedy k-center normal patch coreset bank (`$0`, CPU-fast)."""
    if not train_normal_bgrs:
        raise ValueError("train_normal_bgrs must be non-empty")

    patch_batches = [
        extract_patch_grid_features(b, grid_hw=grid_hw, glare_suppression=glare_suppression)[0]
        for b in train_normal_bgrs
    ]
    all_patches = np.concatenate(patch_batches, axis=0).astype(np.float32)
    feat_mean = np.mean(all_patches, axis=0).astype(np.float32)
    feat_std = np.maximum(np.std(all_patches, axis=0), 1.0).astype(np.float32)

    rng = np.random.default_rng(seed)
    pool_limit = min(6000, int(all_patches.shape[0]))
    if all_patches.shape[0] > pool_limit:
        idx = rng.choice(all_patches.shape[0], size=pool_limit, replace=False)
        pool = all_patches[idx]
    else:
        pool = all_patches
    pool_norm = ((pool - feat_mean) / feat_std).astype(np.float32)

    k_target = max(1, min(max_coreset_size, int(pool_norm.shape[0])))
    selected_indices: list[int] = [0]
    min_sq_dist = np.sum((pool_norm - pool_norm[0:1]) ** 2, axis=1)
    for _ in range(1, k_target):
        next_idx = int(np.argmax(min_sq_dist))
        selected_indices.append(next_idx)
        d_new = np.sum((pool_norm - pool_norm[next_idx : next_idx + 1]) ** 2, axis=1)
        min_sq_dist = np.minimum(min_sq_dist, d_new)

    coreset = pool_norm[np.asarray(selected_indices, dtype=np.int64)]
    return {
        "schema_version": "p65.patch_coreset_bank.v1",
        "grid_hw": [int(grid_hw[0]), int(grid_hw[1])],
        "glare_suppression": bool(glare_suppression),
        "feature_mean": feat_mean,
        "feature_std": feat_std,
        "coreset": coreset,
        "coreset_size": int(coreset.shape[0]),
    }


def score_with_patch_coreset(
    bgr: NDArray[np.uint8],
    bank: dict[str, Any],
) -> tuple[float, NDArray[np.float64]]:
    """Compute translation-invariant L2 minimum distance per patch against normal coreset."""
    grid_hw = (int(bank["grid_hw"][0]), int(bank["grid_hw"][1]))
    glare_suppression = bool(bank.get("glare_suppression", True))
    feats, _ = extract_patch_grid_features(
        bgr,
        grid_hw=grid_hw,
        glare_suppression=glare_suppression,
    )
    mean = np.asarray(bank["feature_mean"], dtype=np.float32)
    std = np.asarray(bank["feature_std"], dtype=np.float32)
    coreset = np.asarray(bank["coreset"], dtype=np.float32)

    q = ((feats - mean) / std).astype(np.float32)
    q_norm = np.sum(q * q, axis=1, keepdims=True)
    c_norm = np.sum(coreset * coreset, axis=1, keepdims=True).T
    sq_dists = np.maximum(0.0, q_norm + c_norm - 2.0 * (q @ coreset.T))
    nearest = np.sqrt(np.min(sq_dists, axis=1)).reshape(grid_hw[0], grid_hw[1])
    flat = np.sort(nearest.reshape(-1))
    top_k = flat[-min(4, flat.size) :]
    return round(float(np.mean(top_k)), 4), nearest.astype(np.float64)


def _score_map_to_8x8(anomaly_map: NDArray[np.float64]) -> list[list[float]]:
    grid = cv2.resize(anomaly_map.astype(np.float32), (8, 8), interpolation=cv2.INTER_AREA)
    return [[round(float(grid[r, c]), 4) for c in range(8)] for r in range(8)]


def analyze_surface_image_v2(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    *,
    max_pixels: int,
    parameters: dict[str, Any],
    timings_out: dict[str, float] | None = None,
    coreset_bank: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Run v0.2.0 glare-suppressed anomaly detection with optional patch coreset bank."""
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha.lower() != manifest.sha256.lower():
        raise ProcessingError(
            "INPUT_HASH_MISMATCH",
            f"Asset {manifest.asset_id} SHA-256 mismatch during surface v2 inspection",
            retryable=False,
        )

    t_dec0 = time.perf_counter()
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    t_dec1 = time.perf_counter()
    if bgr is None or bgr.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE", f"Cannot decode {manifest.asset_id}", retryable=False
        )

    orig_h, orig_w = int(bgr.shape[0]), int(bgr.shape[1])
    if orig_h * orig_w > max_pixels:
        raise ProcessingError(
            "IMAGE_TOO_LARGE",
            f"{orig_w}x{orig_h} exceeds max_pixels={max_pixels}",
            retryable=False,
        )

    working: NDArray[np.uint8] = np.asarray(bgr, dtype=np.uint8)
    inv_scale = 1.0
    downscaled = False
    max_dim = max(orig_h, orig_w)
    if max_dim > 1280:
        scale = 1280.0 / float(max_dim)
        inv_scale = 1.0 / scale
        working = np.asarray(
            cv2.resize(
                bgr,
                (max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))),
                interpolation=cv2.INTER_AREA,
            ),
            dtype=np.uint8,
        )
        downscaled = True

    gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)
    raw_glare_fraction = round(float(np.mean(gray >= 248)), 4)

    sep = classify_quality_vs_defect_separation(working)
    q_metrics = dict(sep.get("metrics", {}))
    mean_luminance = float(q_metrics.get("mean_luminance", float(np.mean(gray))))
    sharpness_score = float(
        q_metrics.get("laplacian_var", float(np.var(cv2.Laplacian(gray, cv2.CV_64F))))
    )
    t_prep1 = time.perf_counter()

    min_sharpness = float(parameters.get("min_sharpness_variance", 20.0))
    max_glare_fraction = float(parameters.get("max_glare_fraction", 0.15))
    anomaly_threshold = float(parameters.get("anomaly_threshold", 4.5))
    pixel_z_threshold = float(
        parameters.get("pixel_z_threshold", max(2.8, anomaly_threshold * 0.72))
    )
    abstain_margin = float(parameters.get("abstain_margin", 0.08))
    min_region_area_px = max(4, int(parameters.get("min_region_area_px", 24)))
    surface_category = str(parameters.get("surface_category", "general_bench_surface"))
    glare_suppression = bool(parameters.get("glare_suppression", True))

    quality_flags: list[str] = [str(code).lower() for code in sep.get("warning_codes", [])]
    if downscaled:
        quality_flags.append("downscaled_for_bounds")
    if raw_glare_fraction >= max_glare_fraction:
        quality_flags.append("excessive_specular_glare")

    abstention_reasons: list[str] = []
    if bool(sep.get("is_capture_quality_failure")):
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: {', '.join(sep.get('warning_codes', []))}"
        )
    if sharpness_score < min_sharpness:
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: sharpness ({sharpness_score:.1f}) "
            f"below threshold ({min_sharpness:.1f})"
        )
    if raw_glare_fraction >= max_glare_fraction:
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: specular glare ({raw_glare_fraction:.3f}) "
            f">= max ({max_glare_fraction:.3f})"
        )

    if abstention_reasons:
        t_inf_fail = time.perf_counter()
        if timings_out is not None:
            timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
            timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
            timings_out["inference"] = round(max(0.0, (t_inf_fail - t_prep1) * 1000.0), 3)
        return {
            "asset_id": manifest.asset_id,
            "sha256": actual_sha,
            "original_dimensions_px": {"width": orig_w, "height": orig_h},
            "mean_luminance": round(mean_luminance, 2),
            "sharpness_score": round(sharpness_score, 2),
            "glare_fraction": raw_glare_fraction,
            "glare_suppressed_fraction": 0.0,
            "capture_quality_verdict": "fail",
            "quality_vs_defect_separation": sep,
            "quality_flags": sorted(set(quality_flags)),
            "abstained": True,
            "abstention_reasons": abstention_reasons,
            "anomaly_score": 0.0,
            "threshold": round(anomaly_threshold, 4),
            "is_anomalous": False,
            "predicted_label": "insufficient_evidence_quality_fail",
            "human_review_required": True,
            "anomaly_map_8x8": [[0.0] * 8 for _ in range(8)],
            "defect_candidate_count": 0,
            "defect_candidates": [],
            "coordinate_space": "pixel",
            "surface_category": surface_category,
            "scoring_mode": "coreset_patch_v2"
            if coreset_bank is not None
            else "classical_glare_suppressed_v2",
        }

    anomaly_map, glare_suppressed_frac = compute_glare_suppressed_anomaly_map(
        working, glare_suppression=glare_suppression
    )
    if coreset_bank is not None:
        coreset_score, coreset_map_16 = score_with_patch_coreset(working, coreset_bank)
        image_score = coreset_score
        scoring_mode = "coreset_patch_v2"
        map_for_8x8 = coreset_map_16
    else:
        image_score = round(float(np.quantile(anomaly_map, 0.995)), 4)
        scoring_mode = "classical_glare_suppressed_v2"
        map_for_8x8 = anomaly_map

    raw_cal = parameters.get("calibration")
    calibration_cfg = raw_cal if isinstance(raw_cal, dict) else None
    has_planar_cal, cal_refusal_reason, valid_calibration_cfg = (
        validate_runtime_calibration_payload(calibration_cfg)
    )
    active_calibration = valid_calibration_cfg if has_planar_cal else None
    if calibration_cfg is not None and not has_planar_cal and cal_refusal_reason:
        quality_flags.append(f"calibration_refused:{cal_refusal_reason}")

    band_low = anomaly_threshold * (1.0 - abstain_margin)
    band_high = anomaly_threshold * (1.0 + abstain_margin)

    binary = (anomaly_map >= pixel_z_threshold).astype(np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    binary = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, kernel)

    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(binary, connectivity=8)
    candidates: list[dict[str, Any]] = []
    coordinate_space = "pixel"

    for lbl in range(1, int(num_labels)):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if area < min_region_area_px:
            continue
        x_w = int(stats[lbl, cv2.CC_STAT_LEFT])
        y_w = int(stats[lbl, cv2.CC_STAT_TOP])
        bw_w = int(stats[lbl, cv2.CC_STAT_WIDTH])
        bh_w = int(stats[lbl, cv2.CC_STAT_HEIGHT])
        cx_w = float(centroids[lbl, 0])
        cy_w = float(centroids[lbl, 1])

        sl_y = slice(y_w, y_w + bh_w)
        sl_x = slice(x_w, x_w + bw_w)
        region_scores = anomaly_map[sl_y, sl_x][labels[sl_y, sl_x] == lbl]
        peak_cand = float(np.max(region_scores)) if region_scores.size else 0.0
        mean_cand = float(np.mean(region_scores)) if region_scores.size else 0.0

        orig_x = int(round(x_w * inv_scale))
        orig_y = int(round(y_w * inv_scale))
        orig_bw = max(1, int(round(bw_w * inv_scale)))
        orig_bh = max(1, int(round(bh_w * inv_scale)))
        orig_area = max(1, int(round(float(area) * (inv_scale**2))))
        orig_cx = round(cx_w * inv_scale, 2)
        orig_cy = round(cy_w * inv_scale, 2)

        cand: dict[str, Any] = {
            "candidate_id": f"sfc_{len(candidates) + 1}",
            "label": "surface_anomaly_candidate",
            "bbox_px": {"x": orig_x, "y": orig_y, "width": orig_bw, "height": orig_bh},
            "centroid_px": {"x": orig_cx, "y": orig_cy},
            "area_px": orig_area,
            "peak_score": round(peak_cand, 3),
            "mean_score": round(mean_cand, 3),
            "confidence": round(
                min(0.99, 1.0 / (1.0 + math.exp(-(peak_cand - anomaly_threshold)))), 4
            ),
        }
        if has_planar_cal and active_calibration is not None:
            meas_w = measure_planar_distance(
                (float(orig_x), float(orig_y)),
                (float(orig_x + orig_bw), float(orig_y)),
                calibration=active_calibration,
            )
            if meas_w["coordinate_space"] == "planar_mm":
                coordinate_space = "planar_mm"
                width_mm = float(meas_w["value"])
                eq_d_mm = width_mm
                cand["width_mm"] = round(width_mm, 3)
                cand["equivalent_diameter_mm"] = round(eq_d_mm, 3)
                cand["area_mm2"] = round(math.pi * (0.5 * eq_d_mm) ** 2, 3)
                cand["uncertainty_mm"] = meas_w["uncertainty"]["abs_uncertainty"]
        candidates.append(cand)

    candidates.sort(key=lambda item: float(item["peak_score"]), reverse=True)
    candidates = candidates[:50]

    is_anomalous = image_score >= anomaly_threshold and (
        len(candidates) > 0 or coreset_bank is not None
    )
    in_abstain_band = abstain_margin > 0.0 and (band_low <= image_score <= band_high)
    verdict = str(sep.get("capture_quality_verdict", "pass"))
    human_review_required = bool(is_anomalous or in_abstain_band or verdict != "pass")

    t_inf1 = time.perf_counter()
    if timings_out is not None:
        timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
        timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
        timings_out["inference"] = round(max(0.0, (t_inf1 - t_prep1) * 1000.0), 3)

    return {
        "asset_id": manifest.asset_id,
        "sha256": actual_sha,
        "original_dimensions_px": {"width": orig_w, "height": orig_h},
        "mean_luminance": round(mean_luminance, 2),
        "sharpness_score": round(sharpness_score, 2),
        "glare_fraction": raw_glare_fraction,
        "glare_suppressed_fraction": glare_suppressed_frac,
        "capture_quality_verdict": verdict,
        "quality_vs_defect_separation": sep,
        "quality_flags": sorted(set(quality_flags)),
        "abstained": False,
        "abstention_reasons": [],
        "anomaly_score": image_score,
        "threshold": round(anomaly_threshold, 4),
        "abstain_band": [round(band_low, 4), round(band_high, 4)],
        "is_anomalous": is_anomalous,
        "predicted_label": (
            "uncertain_review"
            if in_abstain_band
            else ("anomalous_candidate" if is_anomalous else "normal")
        ),
        "human_review_required": human_review_required,
        "anomaly_map_8x8": _score_map_to_8x8(map_for_8x8),
        "defect_candidate_count": len(candidates),
        "defect_candidates": candidates,
        "coordinate_space": coordinate_space,
        "surface_category": surface_category,
        "scoring_mode": scoring_mode,
    }


def run_manufacturing_surface_inspection_v2(
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    """Run batch manufacturing surface inspection v0.2.0 over 1..10 images."""
    started = time.perf_counter()
    items: list[dict[str, Any]] = []
    all_flags: set[str] = set()
    abstained_count = 0
    anomalous_count = 0
    total_candidates = 0
    human_review_required = False
    worst_quality = "pass"
    coord_space = "pixel"
    all_abstention_reasons: list[str] = []
    top_candidates: list[dict[str, Any]] = []
    surface_category = str(parameters.get("surface_category", "general_bench_surface"))

    for idx, (manifest, raw_bytes) in enumerate(inputs):
        if progress_cb is not None:
            progress_cb(
                f"surface_inspect_v2_{idx + 1}_of_{len(inputs)}",
                int(round(((idx + 1) / max(1, len(inputs))) * 80)),
            )
        res = analyze_surface_image_v2(
            manifest, raw_bytes, max_pixels=max_pixels, parameters=parameters
        )
        items.append(res)
        for flag in res.get("quality_flags", []):
            all_flags.add(str(flag))
        if res["abstained"]:
            abstained_count += 1
            all_abstention_reasons.extend(res["abstention_reasons"])
        if res["is_anomalous"]:
            anomalous_count += 1
        if res["human_review_required"]:
            human_review_required = True
        if res["capture_quality_verdict"] == "fail":
            worst_quality = "fail"
        elif res["capture_quality_verdict"] == "warn" and worst_quality == "pass":
            worst_quality = "warn"
        if res["coordinate_space"] == "planar_mm":
            coord_space = "planar_mm"

        cands = res.get("defect_candidates", [])
        total_candidates += len(cands)
        if len(top_candidates) < 50:
            for cand in cands:
                if len(top_candidates) >= 50:
                    break
                top_candidates.append(
                    {
                        "asset_id": manifest.asset_id,
                        "candidate_id": cand["candidate_id"],
                        "label": cand["label"],
                        "bbox": cand["bbox_px"],
                        "centroid": cand["centroid_px"],
                        "area_px": cand["area_px"],
                        "peak_score": cand["peak_score"],
                    }
                )

    if abstained_count == len(inputs):
        status = "insufficient_evidence"
    elif abstained_count > 0:
        status = "partial"
    else:
        status = "complete"

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()
    payload: dict[str, Any] = {
        "coordinate_space": coord_space,
        "evidence_category": "model_derived_anomaly_candidate",
        "benchmark_status": "tier1_public_visa_benchmark_not_factory_qualified",
        "surface_category": surface_category,
        "abstained": abstained_count == len(inputs),
        "abstention_reasons": list(dict.fromkeys(all_abstention_reasons)),
        "capture_quality_verdict": worst_quality,
        "defect_candidate_count": total_candidates,
        "anomalous_image_count": anomalous_count,
        "human_review_required": human_review_required,
        "glare_suppression_enabled": bool(parameters.get("glare_suppression", True)),
        "threshold_semantics": {
            "default_anomaly_threshold": float(parameters.get("anomaly_threshold", 4.5)),
            "abstain_margin": float(parameters.get("abstain_margin", 0.08)),
            "interpretation": (
                "Glare-attenuated surface deviation candidates requiring human inspection; "
                "severe blur, exposure failure, or excessive specular glare abstain separately."
            ),
        },
        "dataset_attribution": DATASET_ATTRIBUTION,
        "evidence_taxonomy": {
            "observed": [
                "original_dimensions_px",
                "mean_luminance",
                "sharpness_score",
                "glare_fraction",
                "glare_suppressed_fraction",
            ],
            "model_derived": [
                "anomaly_score",
                "anomaly_map_8x8",
                "defect_candidates",
                "capture_quality_verdict",
            ],
            "calibrated_physical": (
                ["width_mm", "equivalent_diameter_mm", "area_mm2"]
                if coord_space == "planar_mm"
                else []
            ),
        },
        "defect_candidates": top_candidates[:50],
        "items": items,
    }

    return AnalysisResultEnvelope(
        schema_version="1.0",
        status=status,
        payload=payload,
        quality={
            "flags": sorted(all_flags),
            "input_count": len(items),
            "abstained_count": abstained_count,
            "capture_quality_verdict": worst_quality,
        },
        limitations=[
            (
                "Benchmark-stage on Amazon VisA (CC BY 4.0 capsules & candle); "
                "NOT factory-qualified for production parts without physical factory validation."
            ),
            (
                "Capture-quality failures (blur, underexposure, excessive specular glare) trigger "
                "abstention rather than defect classification."
            ),
            (
                "Measurements remain in pixel units unless a verified co-planar calibration "
                "profile is supplied."
            ),
        ],
        execution={
            "algorithm_version": ALGORITHM_VERSION,
            "runtime": "python",
            "python_version": caps.python_version,
            "opencv_version": caps.opencv_version,
            "onnxruntime_version": caps.onnxruntime_version,
            "available_providers": caps.onnxruntime_providers,
            "active_provider": "CPUExecutionProvider",
            "torch_mps_available": caps.torch_mps_available,
            "worker_id": worker_id,
            "elapsed_ms": elapsed_ms,
            "peak_rss_mb": get_process_rss_mb(),
        },
    )
