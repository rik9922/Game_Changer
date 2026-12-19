"""Microscopy & Materials Lab Morphology Engine v0.2.0 (P68).

Shading-resistant, illumination-flattened upgrade for
`microscopy-materials-morphology@0.2.0` while keeping `microscopy_morphology.py`
(`v0.1.0`) completely untouched for immutable rollback.

Key improvements over `v0.1.0`:
1. **Morphological Illumination Flattening (`illumination_flatten=True`):**
   Estimates low-frequency background illumination on a bounded downsampled grid
   and subtracts/normalizes vignetting across uneven brightfield (`dark_on_bright`)
   and darkfield/SEM (`bright_on_dark`) scenes.
2. **Dynamic-Range-Aware Contrast (`use_clahe` auto mode):**
   Skips destructive CLAHE when global dynamic range (`p95 - p5 >= 110`) already
   separates foreground from background, avoiding intra-sphere gradient breakup
   on 3D shaded SEM micrographs.
3. **Internal Shadow Hole Closing (`fill_internal_holes=True`):**
   Fills dark shadow pockets enclosed inside foreground contours prior to
   watershed distance transforms so shaded spheres stay intact instead of
   splitting into highlight cap + dark crescent fragments.
4. **Scale-Aware Speckle Floor (`auto_min_area=True`):**
   When `min_feature_area_px` is not explicitly provided, scales the minimum
   feature area proportionally to image area (`max(20, round(W * H * 0.00008))`).

Scientific Integrity Rules:
- Strictly non-clinical materials, granular, and lab-specimen morphology only.
- Enforces strict stage-micrometer verification (`stage_micrometer_verified: true`)
  before emitting `calibrated_um` units (`>= 2.0%` uncertainty floor).
- Capture-quality failures abstain as `CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE`.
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
from scipy import ndimage

from vision_worker.contracts import AnalysisResultEnvelope, JobInputManifestItem
from vision_worker.microscopy_morphology import (
    DATASET_ATTRIBUTION,
    MAX_MORPHOLOGY_INSTANCES,
    _percentile_val,
    _resolve_micrometer_scale,
    _resolve_polarity,
)
from vision_worker.particle_inspection import (
    _estimate_border_background_lab,
    _merge_watershed_peaks_adaptive,
)
from vision_worker.processors import ProcessingError, get_process_rss_mb
from vision_worker.runtime_providers import detect_runtime_capabilities

ALGORITHM_VERSION = "opencv-microscopy-morphology-0.2"
SEGMENTATION_MODE = "shading_resistant_v2"


def flatten_illumination(gray: NDArray[np.uint8], polarity: str) -> NDArray[np.uint8]:
    """Normalize low-frequency illumination gradients using downsampled morphological bg."""
    h, w = int(gray.shape[0]), int(gray.shape[1])
    max_side = max(h, w)
    scale = min(1.0, 256.0 / float(max(1, max_side)))
    sw = max(24, int(round(w * scale)))
    sh = max(24, int(round(h * scale)))
    small = cv2.resize(gray, (sw, sh), interpolation=cv2.INTER_AREA)

    k_size = max(15, min(61, (min(sw, sh) // 4) | 1))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_size, k_size))
    if polarity == "dark_on_bright":
        bg_small = cv2.morphologyEx(small, cv2.MORPH_CLOSE, kernel)
    else:
        bg_small = cv2.morphologyEx(small, cv2.MORPH_OPEN, kernel)

    bg_full = cv2.GaussianBlur(
        cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR),
        (0, 0),
        sigmaX=max(2.0, min(8.0, float(min(h, w)) * 0.015)),
    )

    g_f = gray.astype(np.float32)
    b_f = bg_full.astype(np.float32)
    if polarity == "dark_on_bright":
        # Bright-normalized foreground becomes bright (255) on dark (0) background.
        denom = np.maximum(b_f, 32.0)
        rel = np.clip((denom - g_f) / denom, 0.0, 1.0)
        return np.asarray(np.clip(rel * 255.0, 0.0, 255.0), dtype=np.uint8)
    # Dark background subtraction: foreground remains bright on flat 0 background.
    diff = np.clip(g_f - b_f, 0.0, 255.0)
    p99 = float(np.percentile(diff, 99.5))
    if p99 > 20.0:
        diff = np.clip((diff / p99) * 255.0, 0.0, 255.0)
    return np.asarray(diff, dtype=np.uint8)


def _fill_enclosed_holes(binary_mask: NDArray[np.uint8], min_area_px: int) -> NDArray[np.uint8]:
    """Fill dark internal shadow pockets enclosed within foreground contours."""
    contours, _ = cv2.findContours(binary_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    filled = np.zeros_like(binary_mask, dtype=np.uint8)
    keep_min = max(4, min_area_px // 2)
    for cnt in contours:
        if float(cv2.contourArea(cnt)) >= float(keep_min):
            cv2.drawContours(filled, [cnt], -1, 255, thickness=-1)
    return filled


def analyze_microscopy_image_v2(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    parameters: dict[str, Any],
    *,
    max_pixels: int = 12_000_000,
    timings_out: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Run shading-resistant v0.2.0 morphology segmentation on a single micrograph."""
    if not raw_bytes:
        raise ProcessingError(
            "EMPTY_IMAGE_BYTES",
            f"Asset {manifest.asset_id} has empty content",
            retryable=False,
        )

    t_dec0 = time.perf_counter()
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    t_dec1 = time.perf_counter()
    if decoded is None or decoded.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE_DECODE",
            f"Asset {manifest.asset_id} could not be decoded as a valid image",
            retryable=False,
        )

    orig_h, orig_w = int(decoded.shape[0]), int(decoded.shape[1])
    working = np.asarray(decoded, dtype=np.uint8)
    scale_factor = 1.0
    downscaled = False
    if orig_w * orig_h > max_pixels:
        scale_factor = (max_pixels / float(orig_w * orig_h)) ** 0.5
        new_w = max(1, int(round(orig_w * scale_factor)))
        new_h = max(1, int(round(orig_h * scale_factor)))
        working = np.asarray(
            cv2.resize(decoded, (new_w, new_h), interpolation=cv2.INTER_AREA),
            dtype=np.uint8,
        )
        downscaled = True

    work_h, work_w = int(working.shape[0]), int(working.shape[1])
    gray = np.asarray(cv2.cvtColor(working, cv2.COLOR_BGR2GRAY), dtype=np.uint8)
    mean_luminance = float(np.mean(gray))
    sharpness_score = float(np.var(cv2.Laplacian(gray, cv2.CV_64F)))

    min_sharpness = float(parameters.get("min_sharpness_variance", 8.0))
    min_luminance = float(parameters.get("min_mean_luminance", 8.0))
    auto_min_area = bool(parameters.get("auto_min_area", True))
    if "min_feature_area_px" in parameters and parameters["min_feature_area_px"] is not None:
        min_area = max(4, int(parameters["min_feature_area_px"]))
    elif auto_min_area:
        min_area = max(20, min(600, int(round(float(orig_w * orig_h) * 0.00008))))
    else:
        min_area = 20

    max_area = max(
        min_area + 1,
        int(parameters.get("max_feature_area_px", int(orig_w * orig_h * 0.45))),
    )
    use_watershed = bool(parameters.get("split_touching", True))
    illumination_flatten = bool(parameters.get("illumination_flatten", True))
    fill_internal_holes = bool(parameters.get("fill_internal_holes", True))
    explicit_clahe = parameters.get("use_clahe")
    peak_ratio = max(0.1, min(0.95, float(parameters.get("watershed_peak_ratio", 0.35))))
    requested_polarity = str(parameters.get("background_polarity", "auto"))

    quality_flags: list[str] = []
    abstention_reasons: list[str] = []
    if downscaled:
        quality_flags.append("downscaled_for_memory_budget")

    if mean_luminance < min_luminance:
        quality_flags.append("underexposed_dark_frame")
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE: luminance ({mean_luminance:.1f}) "
            f"below threshold ({min_luminance:.1f})"
        )
    elif mean_luminance >= 248.0 and sharpness_score < 12.0:
        quality_flags.append("overexposed_whiteout_frame")
        abstention_reasons.append(
            "CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE: sensor saturation / whiteout"
        )

    if sharpness_score < min_sharpness:
        quality_flags.append("blur_warning")
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE: sharpness ({sharpness_score:.1f}) "
            f"below threshold ({min_sharpness:.1f})"
        )

    has_um_cal, um_per_px, unc_pct, cal_refusal = _resolve_micrometer_scale(parameters)
    if cal_refusal:
        quality_flags.append(f"calibration_refused:{cal_refusal}")

    polarity_used = _resolve_polarity(gray, requested_polarity)
    t_prep1 = time.perf_counter()

    empty_summary: dict[str, Any] = {
        "feature_count": 0,
        "d10_px": 0.0,
        "d50_px": 0.0,
        "d90_px": 0.0,
        "mean_circularity": 0.0,
        "mean_solidity": 0.0,
        "mean_aspect_ratio": 0.0,
        "foreground_area_fraction": 0.0,
        "border_touching_count": 0,
    }

    if abstention_reasons:
        t_abstain = time.perf_counter()
        if timings_out is not None:
            timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
            timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
            timings_out["inference"] = round(max(0.0, (t_abstain - t_prep1) * 1000.0), 3)
        return {
            "asset_id": manifest.asset_id,
            "sha256": actual_sha,
            "original_dimensions_px": {"width": orig_w, "height": orig_h},
            "mean_luminance": round(mean_luminance, 2),
            "sharpness_score": round(sharpness_score, 2),
            "polarity_used": polarity_used,
            "segmentation_mode": SEGMENTATION_MODE,
            "effective_min_area_px": min_area,
            "capture_quality_verdict": "fail",
            "quality_flags": sorted(set(quality_flags)),
            "abstained": True,
            "abstention_reasons": abstention_reasons,
            "coordinate_space": "pixel",
            "calibration_verified": has_um_cal,
            "feature_count": 0,
            "features": [],
            "morphology_summary": empty_summary,
        }

    # Dynamic-range-aware contrast + morphological illumination flattening.
    p5, p95 = np.percentile(gray, [5, 95])
    dyn_range = float(p95 - p5)
    apply_clahe = bool(explicit_clahe) if explicit_clahe is not None else (dyn_range < 110.0)

    if illumination_flatten:
        signal = flatten_illumination(gray, polarity_used)
        if apply_clahe and dyn_range < 85.0:
            clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
            signal = np.asarray(clahe.apply(signal), dtype=np.uint8)
        blurred_gray = cv2.GaussianBlur(signal, (5, 5), 0)
        # Flattened signal always encodes foreground as bright on dark background.
        _, fg_mask = cv2.threshold(blurred_gray, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    else:
        signal = gray
        if apply_clahe:
            clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
            signal = np.asarray(clahe.apply(signal), dtype=np.uint8)
        blurred_gray = cv2.GaussianBlur(signal, (5, 5), 0)
        thresh_flag = (
            cv2.THRESH_BINARY_INV if polarity_used == "dark_on_bright" else cv2.THRESH_BINARY
        )
        _, fg_mask = cv2.threshold(blurred_gray, 0, 255, thresh_flag | cv2.THRESH_OTSU)

    # Secondary Lab contrast guard if foreground mask blows out across > 72% of frame.
    fg_fraction_otsu = float(np.count_nonzero(fg_mask)) / max(1.0, float(work_h * work_w))
    if fg_fraction_otsu > 0.72:
        lab_img = np.asarray(cv2.cvtColor(working, cv2.COLOR_BGR2Lab), dtype=np.uint8)
        bg_lab = _estimate_border_background_lab(lab_img)
        lab_dist = np.sqrt(np.sum((lab_img.astype(np.float64) - bg_lab) ** 2, axis=2))
        fg_mask = np.asarray((lab_dist >= 16.0), dtype=np.uint8) * 255

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    fg_clean = cv2.morphologyEx(fg_mask, cv2.MORPH_OPEN, kernel, iterations=1)
    fg_clean = cv2.morphologyEx(fg_clean, cv2.MORPH_CLOSE, kernel, iterations=2)

    min_area_work = (
        max(4, int(round(float(min_area) * (scale_factor**2)))) if downscaled else min_area
    )
    max_area_work = (
        max(min_area_work + 1, int(round(float(max_area) * (scale_factor**2))))
        if downscaled
        else max_area
    )

    if fill_internal_holes:
        fg_clean = _fill_enclosed_holes(np.asarray(fg_clean, dtype=np.uint8), min_area_work)

    blurred_bgr = cv2.GaussianBlur(working, (5, 5), 0)
    num_comp, comp_labels, comp_stats, _ = cv2.connectedComponentsWithStats(fg_clean)

    if not use_watershed:
        ws_labels = np.where(comp_labels > 0, comp_labels + 1, 1).astype(np.int32)
        next_marker = int(num_comp) + 1
    else:
        markers = np.ones((work_h, work_w), dtype=np.int32)
        markers[fg_clean > 0] = 0
        next_marker = 2
        for cid in range(1, int(num_comp)):
            area_c = int(comp_stats[cid, cv2.CC_STAT_AREA])
            x = int(comp_stats[cid, cv2.CC_STAT_LEFT])
            y = int(comp_stats[cid, cv2.CC_STAT_TOP])
            w = int(comp_stats[cid, cv2.CC_STAT_WIDTH])
            h = int(comp_stats[cid, cv2.CC_STAT_HEIGHT])
            sub_bool = comp_labels[y : y + h, x : x + w] == cid
            if area_c < max(4, min_area_work // 2):
                markers[y : y + h, x : x + w][sub_bool] = 1
                continue
            sub_mask = (sub_bool * 255).astype(np.uint8)
            sub_dist = cv2.distanceTransform(sub_mask, cv2.DIST_L2, 5)
            peaks = _merge_watershed_peaks_adaptive(
                sub_dist,
                sub_mask,
                peak_ratio,
                smooth_scale=0.14,
                valley_ratio=0.72,
                min_sep_factor=0.80,
            )
            if len(peaks) <= 1:
                markers[y : y + h, x : x + w][sub_bool] = next_marker
                next_marker += 1
            else:
                for px, py in peaks:
                    cv2.circle(markers[y : y + h, x : x + w], (px, py), 2, next_marker, -1)
                    next_marker += 1

        ws_labels = cv2.watershed(blurred_bgr.copy(), markers.copy())

    inv_scale = (1.0 / scale_factor) if downscaled and scale_factor > 0 else 1.0
    label_slices = ndimage.find_objects(ws_labels)
    features: list[dict[str, Any]] = []
    border_touching_count = 0
    total_fg_area_orig = 0.0

    for label_id in range(2, next_marker):
        slice_idx = label_id - 1
        if slice_idx < 0 or slice_idx >= len(label_slices):
            continue
        sl = label_slices[slice_idx]
        if sl is None:
            continue
        sl_y, sl_x = sl[0], sl[1]
        off_y, off_x = int(sl_y.start), int(sl_x.start)
        inst_mask = (ws_labels[sl_y, sl_x] == label_id).astype(np.uint8) * 255
        area_px = int(cv2.countNonZero(inst_mask))
        if area_px < min_area_work or area_px > max_area_work:
            continue

        contours, _ = cv2.findContours(inst_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        cnt = max(contours, key=cv2.contourArea)
        perim_px = max(1.0, float(cv2.arcLength(cnt, True)))
        bx_s, by_s, bw, bh = cv2.boundingRect(cnt)
        bx, by = bx_s + off_x, by_s + off_y
        border_touch = bx <= 1 or by <= 1 or (bx + bw) >= work_w - 1 or (by + bh) >= work_h - 1
        if border_touch:
            border_touching_count += 1

        rect = cv2.minAreaRect(cnt)
        side_a, side_b = float(rect[1][0]), float(rect[1][1])
        major_px = max(side_a, side_b, 1.0)
        minor_px = max(min(side_a, side_b), 1.0)
        orientation_deg = round(float(rect[2]), 2)
        aspect_ratio = major_px / minor_px
        hull = cv2.convexHull(cnt)
        hull_area = max(1.0, float(cv2.contourArea(hull)))
        solidity = min(1.0, float(area_px) / hull_area)
        circularity = min(1.0, (4.0 * math.pi * float(area_px)) / (perim_px * perim_px))
        eq_diam_px = 2.0 * math.sqrt(float(area_px) / math.pi)

        moments = cv2.moments(cnt)
        if moments["m00"] > 0:
            cx = float(moments["m10"] / moments["m00"]) + off_x
            cy = float(moments["m01"] / moments["m00"]) + off_y
        else:
            cx = bx + bw * 0.5
            cy = by + bh * 0.5

        approx = cv2.approxPolyDP(cnt, max(1.0, 0.015 * perim_px), True)
        pts = approx.reshape(-1, 2)
        if len(pts) > 16:
            step = max(1, len(pts) // 16)
            pts = pts[::step][:16]
        contour_polygon = [
            [
                int(round(float(pt[0] + off_x) * inv_scale)),
                int(round(float(pt[1] + off_y) * inv_scale)),
            ]
            for pt in pts.tolist()
        ]

        area_orig = max(1.0, float(area_px) * (inv_scale**2))
        total_fg_area_orig += area_orig
        eq_orig = eq_diam_px * inv_scale
        major_orig = major_px * inv_scale
        minor_orig = minor_px * inv_scale
        perim_orig = perim_px * inv_scale

        confidence = round(min(0.99, max(0.5, 0.55 + 0.25 * solidity + 0.15 * circularity)), 4)

        feat: dict[str, Any] = {
            "feature_id": f"morph_{len(features) + 1}",
            "label": "morphology_feature",
            "bbox_px": {
                "x": int(round(bx * inv_scale)),
                "y": int(round(by * inv_scale)),
                "width": max(1, int(round(bw * inv_scale))),
                "height": max(1, int(round(bh * inv_scale))),
            },
            "centroid_px": {"x": round(cx * inv_scale, 2), "y": round(cy * inv_scale, 2)},
            "area_px": round(area_orig, 2),
            "perimeter_px": round(perim_orig, 2),
            "equivalent_diameter_px": round(eq_orig, 2),
            "major_axis_px": round(major_orig, 2),
            "minor_axis_px": round(minor_orig, 2),
            "orientation_deg": orientation_deg,
            "aspect_ratio": round(aspect_ratio, 3),
            "circularity": round(circularity, 3),
            "solidity": round(solidity, 3),
            "border_touching": border_touch,
            "confidence": confidence,
            "contour_polygon_px": contour_polygon,
        }
        if has_um_cal and um_per_px is not None:
            eq_um = eq_orig * um_per_px
            major_um = major_orig * um_per_px
            minor_um = minor_orig * um_per_px
            area_um2 = area_orig * (um_per_px**2)
            feat["equivalent_diameter_um"] = round(eq_um, 3)
            feat["major_axis_um"] = round(major_um, 3)
            feat["minor_axis_um"] = round(minor_um, 3)
            feat["area_um2"] = round(area_um2, 3)
            feat["uncertainty_um"] = round(max(um_per_px, eq_um * (unc_pct / 100.0)), 3)

        features.append(feat)
        if len(features) >= MAX_MORPHOLOGY_INSTANCES:
            quality_flags.append("feature_count_capped")
            break

    features.sort(key=lambda item: float(item["area_px"]), reverse=True)
    for idx, feat in enumerate(features, start=1):
        feat["feature_id"] = f"morph_{idx}"

    diams_px = [float(f["equivalent_diameter_px"]) for f in features]
    circs = [float(f["circularity"]) for f in features]
    sols = [float(f["solidity"]) for f in features]
    ars = [float(f["aspect_ratio"]) for f in features]

    summary: dict[str, Any] = {
        "feature_count": len(features),
        "d10_px": _percentile_val(diams_px, 10),
        "d50_px": _percentile_val(diams_px, 50),
        "d90_px": _percentile_val(diams_px, 90),
        "mean_circularity": round(float(np.mean(circs)), 3) if circs else 0.0,
        "mean_solidity": round(float(np.mean(sols)), 3) if sols else 0.0,
        "mean_aspect_ratio": round(float(np.mean(ars)), 3) if ars else 0.0,
        "foreground_area_fraction": round(
            min(1.0, total_fg_area_orig / max(1.0, float(orig_w * orig_h))), 4
        ),
        "border_touching_count": border_touching_count,
    }
    if has_um_cal and um_per_px is not None:
        diams_um = [float(f["equivalent_diameter_um"]) for f in features]
        summary["d10_um"] = _percentile_val(diams_um, 10)
        summary["d50_um"] = _percentile_val(diams_um, 50)
        summary["d90_um"] = _percentile_val(diams_um, 90)
        summary["um_per_px"] = round(um_per_px, 6)
        summary["uncertainty_pct"] = unc_pct

    coordinate_space = "calibrated_um" if (has_um_cal and um_per_px is not None) else "pixel"
    if len(features) == 0:
        quality_flags.append("no_foreground_features_detected")

    t_end = time.perf_counter()
    if timings_out is not None:
        timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
        timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
        timings_out["inference"] = round(max(0.0, (t_end - t_prep1) * 1000.0), 3)

    return {
        "asset_id": manifest.asset_id,
        "sha256": actual_sha,
        "original_dimensions_px": {"width": orig_w, "height": orig_h},
        "mean_luminance": round(mean_luminance, 2),
        "sharpness_score": round(sharpness_score, 2),
        "polarity_used": polarity_used,
        "segmentation_mode": SEGMENTATION_MODE,
        "effective_min_area_px": min_area,
        "capture_quality_verdict": "pass" if len(features) > 0 else "warn",
        "quality_flags": sorted(set(quality_flags)),
        "abstained": False,
        "abstention_reasons": [],
        "coordinate_space": coordinate_space,
        "calibration_verified": has_um_cal,
        "feature_count": len(features),
        "features": features,
        "morphology_summary": summary,
    }


def run_microscopy_morphology_v2(
    inputs: list[JobInputManifestItem],
    parameters: dict[str, Any],
    load_asset_bytes: Callable[[JobInputManifestItem], bytes],
    *,
    worker_id: str = "worker-local",
    max_pixels: int = 12_000_000,
) -> AnalysisResultEnvelope:
    """Batch entry point for `microscopy-materials-morphology@0.2.0`."""
    if not inputs:
        raise ProcessingError(
            "NO_INPUTS",
            "No input assets were provided for microscopy morphology v2",
        )

    started = time.perf_counter()
    items: list[dict[str, Any]] = []
    all_flags: set[str] = set()
    all_abstentions: list[str] = []
    all_features_preview: list[dict[str, Any]] = []
    abstained_count = 0
    total_feature_count = 0
    coord_space = "pixel"
    cal_verified = False

    for manifest in inputs:
        if not manifest.mime_type.lower().startswith("image/"):
            raise ProcessingError(
                "UNSUPPORTED_INPUT_MIME",
                (
                    "microscopy-materials-morphology supports image/* inputs only "
                    f"(got {manifest.mime_type})"
                ),
                retryable=False,
            )
        raw_bytes = load_asset_bytes(manifest)
        item = analyze_microscopy_image_v2(
            manifest,
            raw_bytes,
            parameters,
            max_pixels=max_pixels,
        )
        items.append(item)
        all_flags.update(item.get("quality_flags", []))
        if item.get("abstained"):
            abstained_count += 1
            all_abstentions.extend(item.get("abstention_reasons", []))
        total_feature_count += int(item.get("feature_count", 0))
        if item.get("coordinate_space") == "calibrated_um":
            coord_space = "calibrated_um"
        if item.get("calibration_verified"):
            cal_verified = True
        for feat in item.get("features", [])[:15]:
            all_features_preview.append(
                {
                    "asset_id": manifest.asset_id,
                    "feature_id": feat["feature_id"],
                    "label": feat["label"],
                    "bbox": feat["bbox_px"],
                    "centroid": feat["centroid_px"],
                    "area_px": feat["area_px"],
                    "equivalent_diameter_px": feat["equivalent_diameter_px"],
                    "circularity": feat["circularity"],
                    "solidity": feat["solidity"],
                }
            )

    if abstained_count == len(inputs):
        status = "insufficient_evidence"
    elif abstained_count > 0:
        status = "partial"
    else:
        status = "complete"

    primary_summary = (
        dict(items[0].get("morphology_summary", {}))
        if items
        else {
            "feature_count": 0,
            "d10_px": 0.0,
            "d50_px": 0.0,
            "d90_px": 0.0,
            "mean_circularity": 0.0,
            "mean_solidity": 0.0,
            "mean_aspect_ratio": 0.0,
            "foreground_area_fraction": 0.0,
            "border_touching_count": 0,
        }
    )

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()

    payload: dict[str, Any] = {
        "coordinate_space": coord_space,
        "calibration_verified": cal_verified,
        "segmentation_mode": SEGMENTATION_MODE,
        "evidence_category": "model_derived_morphology_segmentation",
        "benchmark_status": "tier1_public_zenodo_benchmark_not_lab_qualified",
        "abstained": abstained_count == len(inputs),
        "abstention_reasons": list(dict.fromkeys(all_abstentions)),
        "feature_count": total_feature_count,
        "morphology_summary": primary_summary,
        "dataset_attribution": DATASET_ATTRIBUTION,
        "evidence_taxonomy": {
            "observed": [
                "original_dimensions_px",
                "mean_luminance",
                "sharpness_score",
                "polarity_used",
            ],
            "model_derived": [
                "features",
                "morphology_summary",
                "equivalent_diameter_px",
                "circularity",
                "solidity",
                "aspect_ratio",
            ],
            "calibrated_physical": [
                "equivalent_diameter_um",
                "major_axis_um",
                "minor_axis_um",
                "area_um2",
                "uncertainty_um",
            ]
            if coord_space == "calibrated_um"
            else [],
        },
        "features": all_features_preview[:50],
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
        },
        limitations=[
            (
                "Benchmark-stage on public Zenodo SEM (10.5281/zenodo.23498332) and "
                "Optical MAHLI (10.5281/zenodo.12572878) micrographs (CC BY 4.0); "
                "NOT qualified for production metrology without verified lab specimens."
            ),
            (
                "Non-clinical materials morphology only: does not infer chemical "
                "composition, mineral phase, clinical pathology, or diagnostic outcomes."
            ),
            (
                "Measurements remain strictly in pixel coordinates unless "
                "`stage_micrometer_verified: true` with positive scale or a verified "
                "co-planar calibration profile is supplied."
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
