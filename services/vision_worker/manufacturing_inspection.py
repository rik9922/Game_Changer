"""Manufacturing Surface Inspection & Anomaly Candidate Engine (P62).

Classical + optional normal-reference surface anomaly candidate engine for
`manufacturing-surface-inspection@0.1.0`.

Scientific Integrity Rules (`§11.3` / `§11.4`):
- Explicitly separates capture-quality failures (blur, exposure, glare) from
  product defect candidates (`CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`).
- Labels spatial findings as `surface_anomaly_candidate` requiring human review
  rather than claiming autonomous factory pass/fail certification.
- Remains benchmark-stage (`tier1_public_visa_benchmark_not_factory_qualified`)
  until physical factory samples and independent metrology qualification exist.
- Never mixes particle or soil labels into manufacturing outputs.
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
from vision_worker.processors import ProcessingError, get_process_rss_mb
from vision_worker.runtime_providers import detect_runtime_capabilities
from vision_worker.training_p37 import classify_quality_vs_defect_separation

ALGORITHM_VERSION = "opencv-surface-anomaly-0.1"
DATASET_ATTRIBUTION: dict[str, Any] = {
    "name": "Amazon Visual Anomaly (VisA)",
    "licence": "CC BY 4.0",
    "benchmark_categories": ["capsules", "candle"],
    "qualified_for_factory_production": False,
}


def _compute_local_anomaly_map(working_bgr: NDArray[np.uint8]) -> NDArray[np.float64]:
    """Compute local Lab color residual + Laplacian/Sobel high-frequency deviation map."""
    h, w = int(working_bgr.shape[0]), int(working_bgr.shape[1])
    # Bound working size to <= 512px long edge so runtime remains deterministic and fast on M5 CPU.
    max_side = max(h, w)
    if max_side > 512:
        scale = 512.0 / float(max_side)
        sw = max(32, int(round(w * scale)))
        sh = max(32, int(round(h * scale)))
        proc_bgr = cv2.resize(working_bgr, (sw, sh), interpolation=cv2.INTER_AREA)
    else:
        proc_bgr = working_bgr

    lab = cv2.cvtColor(proc_bgr, cv2.COLOR_BGR2Lab).astype(np.float32)
    lab_smooth = cv2.GaussianBlur(lab, (21, 21), 5.0)
    lab_diff = np.sqrt(np.sum((lab - lab_smooth) ** 2, axis=2))

    gray = cv2.cvtColor(proc_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    lap_abs = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3))
    lap_smooth = cv2.GaussianBlur(lap_abs, (21, 21), 5.0)
    tex_diff = np.maximum(0.0, lap_abs - lap_smooth)

    # Combine normalized Lab local contrast anomaly with local texture spike energy.
    med_lab = float(np.median(lab_diff))
    mad_lab = float(np.median(np.abs(lab_diff - med_lab))) * 1.4826
    z_lab = np.maximum(0.0, (lab_diff - med_lab) / max(3.5, mad_lab))

    med_tex = float(np.median(tex_diff))
    mad_tex = float(np.median(np.abs(tex_diff - med_tex))) * 1.4826
    z_tex = np.maximum(0.0, (tex_diff - med_tex) / max(2.5, mad_tex))

    combined = (0.65 * z_lab + 0.35 * z_tex).astype(np.float64)
    if combined.shape != (h, w):
        combined = cv2.resize(combined, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.asarray(combined, dtype=np.float64)


def _score_map_to_8x8(anomaly_map: NDArray[np.float64]) -> list[list[float]]:
    grid = cv2.resize(anomaly_map.astype(np.float32), (8, 8), interpolation=cv2.INTER_AREA)
    return [[round(float(grid[r, c]), 4) for c in range(8)] for r in range(8)]


def analyze_surface_image(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    *,
    max_pixels: int,
    parameters: dict[str, Any],
    timings_out: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Run capture-quality separation and surface anomaly localization on a single image."""
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha.lower() != manifest.sha256.lower():
        raise ProcessingError(
            "INPUT_HASH_MISMATCH",
            f"Asset {manifest.asset_id} SHA-256 mismatch against job manifest",
            retryable=False,
        )

    t_dec0 = time.perf_counter()
    decoded = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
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

    gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)
    glare_fraction = round(float(np.mean(gray >= 248)), 4)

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

    quality_flags: list[str] = [str(code).lower() for code in sep.get("warning_codes", [])]
    if downscaled:
        quality_flags.append("downscaled_for_memory_budget")

    abstention_reasons: list[str] = []
    if sep.get("is_capture_quality_failure"):
        codes = ", ".join(sep.get("warning_codes", []))
        abstention_reasons.append(f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: {codes}")
    if sharpness_score < min_sharpness and "blur_warning" not in quality_flags:
        quality_flags.append("blur_warning")
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: sharpness ({sharpness_score:.1f}) "
            f"below threshold ({min_sharpness:.1f})"
        )
    if glare_fraction > max_glare_fraction:
        quality_flags.append("specular_glare_excessive")
        abstention_reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: glare fraction ({glare_fraction:.3f}) "
            f"exceeds limit ({max_glare_fraction:.3f})"
        )

    raw_cal = parameters.get("calibration")
    calibration_cfg = raw_cal if isinstance(raw_cal, dict) else None
    has_planar_cal, cal_refusal_reason, valid_calibration_cfg = (
        validate_runtime_calibration_payload(calibration_cfg)
    )
    active_calibration = valid_calibration_cfg if has_planar_cal else None
    if calibration_cfg is not None and not has_planar_cal and cal_refusal_reason:
        quality_flags.append(f"calibration_refused:{cal_refusal_reason}")

    band_low = anomaly_threshold * max(0.0, 1.0 - abstain_margin)
    band_high = anomaly_threshold * (1.0 + abstain_margin)

    if abstention_reasons:
        t_inf_abstain = time.perf_counter()
        if timings_out is not None:
            timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
            timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
            timings_out["inference"] = round(max(0.0, (t_inf_abstain - t_prep1) * 1000.0), 3)
        return {
            "asset_id": manifest.asset_id,
            "sha256": actual_sha,
            "original_dimensions_px": {"width": orig_w, "height": orig_h},
            "mean_luminance": round(mean_luminance, 2),
            "sharpness_score": round(sharpness_score, 2),
            "glare_fraction": glare_fraction,
            "capture_quality_verdict": "fail",
            "quality_vs_defect_separation": sep,
            "quality_flags": sorted(set(quality_flags)),
            "abstained": True,
            "abstention_reasons": abstention_reasons,
            "anomaly_score": 0.0,
            "threshold": round(anomaly_threshold, 4),
            "abstain_band": [round(band_low, 4), round(band_high, 4)],
            "is_anomalous": False,
            "predicted_label": None,
            "human_review_required": True,
            "anomaly_map_8x8": [[0.0] * 8 for _ in range(8)],
            "defect_candidate_count": 0,
            "defect_candidates": [],
            "coordinate_space": "pixel",
            "surface_category": surface_category,
            "scoring_mode": "classical_local_lab_texture_v1",
        }

    anomaly_map = _compute_local_anomaly_map(working)
    flat_sorted = np.sort(anomaly_map.ravel())
    top_k = max(1, int(round(0.005 * flat_sorted.size)))
    peak_val = float(flat_sorted[-1]) if flat_sorted.size > 0 else 0.0
    topk_mean = float(np.mean(flat_sorted[-top_k:])) if flat_sorted.size > 0 else 0.0
    image_score = round(0.5 * peak_val + 0.5 * topk_mean, 4)

    hot_mask = (anomaly_map >= pixel_z_threshold).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    hot_clean = cv2.morphologyEx(hot_mask, cv2.MORPH_OPEN, kernel)
    hot_clean = cv2.morphologyEx(hot_clean, cv2.MORPH_CLOSE, kernel)

    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(hot_clean)
    inv_scale = 1.0 / scale_factor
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

    is_anomalous = image_score >= anomaly_threshold and len(candidates) > 0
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
        "glare_fraction": glare_fraction,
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
        "anomaly_map_8x8": _score_map_to_8x8(anomaly_map),
        "defect_candidate_count": len(candidates),
        "defect_candidates": candidates,
        "coordinate_space": coordinate_space,
        "surface_category": surface_category,
        "scoring_mode": "classical_local_lab_texture_v1",
    }


def run_manufacturing_surface_inspection(
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    """Execute `manufacturing-surface-inspection@0.1.0` over a batch of 1..10 surface images."""
    if not inputs:
        raise ProcessingError(
            "MISSING_JOB_INPUTS",
            "manufacturing-surface-inspection requires at least one image input",
            retryable=False,
        )

    started = time.perf_counter()
    items: list[dict[str, Any]] = []
    all_flags: set[str] = set()
    all_abstention_reasons: list[str] = []
    top_candidates: list[dict[str, Any]] = []
    total_candidates = 0
    anomalous_count = 0
    abstained_count = 0
    human_review_required = False
    worst_quality = "pass"
    coord_space = "pixel"
    surface_category = str(parameters.get("surface_category", "general_bench_surface"))

    for idx, (manifest, raw_bytes) in enumerate(inputs):
        if progress_cb is not None:
            pct = min(90, max(15, int(((idx + 0.5) / float(len(inputs))) * 80)))
            progress_cb(f"inspecting_surface_{idx + 1}_of_{len(inputs)}", pct)
        if not manifest.mime_type.startswith("image/"):
            raise ProcessingError(
                "UNSUPPORTED_INPUT_MIME",
                (
                    f"manufacturing-surface-inspection supports image/* inputs only "
                    f"(got {manifest.mime_type})"
                ),
                retryable=False,
            )

        res = analyze_surface_image(
            manifest, raw_bytes, max_pixels=max_pixels, parameters=parameters
        )
        items.append(res)
        for flag in res.get("quality_flags", []):
            all_flags.add(str(flag))
        all_abstention_reasons.extend(res.get("abstention_reasons", []))
        if res.get("abstained"):
            abstained_count += 1
        if res.get("is_anomalous"):
            anomalous_count += 1
        if res.get("human_review_required"):
            human_review_required = True
        if res.get("coordinate_space") == "planar_mm":
            coord_space = "planar_mm"
        verdict = str(res.get("capture_quality_verdict", "pass"))
        if verdict == "fail":
            worst_quality = "fail"
        elif verdict == "warn" and worst_quality == "pass":
            worst_quality = "warn"

        cands = list(res.get("defect_candidates", []))
        total_candidates += len(cands)
        for cand in cands[:20]:
            top_candidates.append(
                {
                    "asset_id": res["asset_id"],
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
        "threshold_semantics": {
            "default_anomaly_threshold": float(parameters.get("anomaly_threshold", 4.5)),
            "abstain_margin": float(parameters.get("abstain_margin", 0.08)),
            "interpretation": (
                "High anomaly scores flag surface deviation candidates requiring human inspection; "
                "capture-quality failures abstain separately and are never labelled defects."
            ),
        },
        "dataset_attribution": DATASET_ATTRIBUTION,
        "evidence_taxonomy": {
            "observed": [
                "original_dimensions_px",
                "mean_luminance",
                "sharpness_score",
                "glare_fraction",
            ],
            "model_derived": [
                "anomaly_score",
                "anomaly_map_8x8",
                "defect_candidates",
                "capture_quality_verdict",
            ],
            "calibrated_physical": ["width_mm", "equivalent_diameter_mm", "area_mm2"]
            if coord_space == "planar_mm"
            else [],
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
                "NOT factory-qualified for production parts without physical factory "
                "specimen validation."
            ),
            (
                "Capture-quality failures (blur, underexposure, glare) trigger abstention "
                "rather than defect classification."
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
