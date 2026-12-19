from __future__ import annotations

import hashlib
import resource
import sys
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

from vision_worker.calibration import (
    CalibrationError,
    calibrate_charuco,
    calibrate_checkerboard,
    measure_planar_distance,
    validate_runtime_calibration_payload,
)
from vision_worker.contracts import (
    AnalysisResultEnvelope,
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
)
from vision_worker.runtime_providers import ModelCache, detect_runtime_capabilities


class ProcessingError(Exception):
    def __init__(self, error_code: str, message: str, *, retryable: bool = False) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message
        self.retryable = retryable


def get_process_rss_mb() -> float:
    raw_rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if sys.platform == "darwin":
        return round(raw_rss / (1024.0 * 1024.0), 2)
    return round(raw_rss / 1024.0, 2)


def _analyze_single_image(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    *,
    max_pixels: int,
    min_region_area_px: int,
    calibration: dict[str, Any] | None = None,
    timings_out: dict[str, float] | None = None,
) -> dict[str, Any]:
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha.lower() != manifest.sha256.lower():
        raise ProcessingError(
            "INPUT_HASH_MISMATCH",
            f"Asset {manifest.asset_id} SHA-256 mismatch against job manifest",
            retryable=False,
        )

    t_dec0 = time.perf_counter()
    buf = np.frombuffer(raw_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    t_dec1 = time.perf_counter()
    if decoded is None or decoded.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE_DECODE",
            f"Asset {manifest.asset_id} could not be decoded as a valid image",
            retryable=False,
        )

    orig_h, orig_w = int(decoded.shape[0]), int(decoded.shape[1])
    working = decoded
    downscaled = False
    scale_factor = 1.0

    if orig_w * orig_h > max_pixels:
        scale_factor = (max_pixels / float(orig_w * orig_h)) ** 0.5
        new_w = max(1, int(round(orig_w * scale_factor)))
        new_h = max(1, int(round(orig_h * scale_factor)))
        working = cv2.resize(decoded, (new_w, new_h), interpolation=cv2.INTER_AREA)
        downscaled = True

    work_h, work_w = int(working.shape[0]), int(working.shape[1])
    gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)

    mean_luminance = float(np.mean(gray))
    laplacian = cv2.Laplacian(gray, cv2.CV_64F)
    sharpness_score = float(np.var(laplacian))
    t_prep1 = time.perf_counter()

    quality_flags: list[str] = []
    if orig_w < 640 or orig_h < 480:
        quality_flags.append("low_resolution")
    if mean_luminance < 40.0:
        quality_flags.append("underexposed")
    elif mean_luminance > 225.0:
        quality_flags.append("overexposed")
    if sharpness_score < 35.0:
        quality_flags.append("blur_warning")
    if downscaled:
        quality_flags.append("downscaled_for_memory_budget")

    # Classical Otsu foreground segmentation + morphological opening
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # Invert if background covers majority as bright (>55% foreground likely inverted sheet)
    if float(np.count_nonzero(binary)) / float(work_w * work_h) > 0.6:
        binary = cv2.bitwise_not(binary)

    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    opened = cv2.morphologyEx(binary, cv2.MORPH_OPEN, kernel)

    num_labels, _labels, stats, centroids = cv2.connectedComponentsWithStats(opened)

    regions: list[dict[str, Any]] = []
    foreground_area_px = 0
    for label_idx in range(1, int(num_labels)):
        area = int(stats[label_idx, cv2.CC_STAT_AREA])
        if area < min_region_area_px:
            continue
        foreground_area_px += area
        x = int(stats[label_idx, cv2.CC_STAT_LEFT])
        y = int(stats[label_idx, cv2.CC_STAT_TOP])
        w = int(stats[label_idx, cv2.CC_STAT_WIDTH])
        h = int(stats[label_idx, cv2.CC_STAT_HEIGHT])
        cx = round(float(centroids[label_idx, 0]), 2)
        cy = round(float(centroids[label_idx, 1]), 2)
        region_entry: dict[str, Any] = {
            "bbox_px": {"x": x, "y": y, "width": w, "height": h},
            "area_px": area,
            "centroid_px": {"x": cx, "y": cy},
        }
        if calibration is not None:
            width_meas = measure_planar_distance(
                (float(x), float(y)),
                (float(x + w), float(y)),
                calibration=calibration,
            )
            height_meas = measure_planar_distance(
                (float(x), float(y)),
                (float(x), float(y + h)),
                calibration=calibration,
            )
            if (
                width_meas["coordinate_space"] == "planar_mm"
                and height_meas["coordinate_space"] == "planar_mm"
            ):
                region_entry["bbox_mm"] = {
                    "width_mm": width_meas["value"],
                    "height_mm": height_meas["value"],
                    "width_uncertainty_mm": width_meas["uncertainty"]["abs_uncertainty"],
                    "height_uncertainty_mm": height_meas["uncertainty"]["abs_uncertainty"],
                }
        regions.append(region_entry)

    regions.sort(key=lambda item: int(item["area_px"]), reverse=True)
    t_inf1 = time.perf_counter()
    if timings_out is not None:
        timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
        timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
        timings_out["inference"] = round(max(0.0, (t_inf1 - t_prep1) * 1000.0), 3)

    return {
        "asset_id": manifest.asset_id,
        "sha256": actual_sha,
        "original_dimensions_px": {"width": orig_w, "height": orig_h},
        "analyzed_dimensions_px": {"width": work_w, "height": work_h},
        "downscale_factor": round(scale_factor, 4),
        "mean_luminance": round(mean_luminance, 2),
        "sharpness_score": round(sharpness_score, 2),
        "quality_flags": quality_flags,
        "detected_region_count": len(regions),
        "foreground_area_px": foreground_area_px,
        "regions": regions[:50],
    }


def run_baseline_inspection(
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    if not inputs:
        raise ProcessingError(
            "MISSING_JOB_INPUTS",
            "baseline-inspection requires at least one input image",
            retryable=False,
        )

    started = time.perf_counter()
    raw_min_area = parameters.get("minimum_object_area_px", 16)
    min_area_px = max(1, int(raw_min_area)) if isinstance(raw_min_area, (int, float)) else 16
    raw_calibration = parameters.get("calibration")
    has_planar_calibration, cal_refusal_reason, valid_calibration_cfg = (
        validate_runtime_calibration_payload(
            raw_calibration if isinstance(raw_calibration, dict) else None
        )
    )
    calibration_cfg = valid_calibration_cfg if has_planar_calibration else None

    per_image_results: list[dict[str, Any]] = []
    all_flags: set[str] = set()
    if raw_calibration is not None and not has_planar_calibration and cal_refusal_reason:
        all_flags.add(f"calibration_refused:{cal_refusal_reason}")
    total = len(inputs)

    for idx, (manifest, raw_bytes) in enumerate(inputs):
        if progress_cb is not None:
            pct = min(95, max(10, int(((idx + 0.5) / total) * 85)))
            progress_cb(f"analyzing_input_{idx + 1}_of_{total}", pct)

        if not manifest.mime_type.startswith("image/"):
            raise ProcessingError(
                "UNSUPPORTED_INPUT_MIME",
                f"baseline-inspection supports image/* inputs only (got {manifest.mime_type})",
                retryable=False,
            )

        res = _analyze_single_image(
            manifest,
            raw_bytes,
            max_pixels=max_pixels,
            min_region_area_px=min_area_px,
            calibration=calibration_cfg,
        )
        per_image_results.append(res)
        all_flags.update(res["quality_flags"])

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()
    total_regions = sum(int(item["detected_region_count"]) for item in per_image_results)
    total_area_px = sum(int(item["foreground_area_px"]) for item in per_image_results)

    coordinate_space = "planar_mm" if has_planar_calibration else "pixel"
    limitations = (
        [
            (
                "Calibrated 2D planar analysis only; co-planarity with the reference plane is "
                "operator-verified. No depth, mass, or chemical composition inferred."
            )
        ]
        if has_planar_calibration
        else [
            (
                "Uncalibrated 2D pixel analysis only; no physical units, depth, mass, "
                "or chemical composition inferred."
            )
        ]
    )

    payload: dict[str, Any] = {
        "coordinate_space": coordinate_space,
        "detected_region_count": total_regions,
        "foreground_area_px": total_area_px,
        "minimum_object_area_px": min_area_px,
        "calibration_provenance": {
            "measurement_coordinate_system": (
                "calibrated_planar" if has_planar_calibration else "pixel_space"
            ),
            "calibration_profile_id": (
                calibration_cfg.get("calibration_profile_id")
                if has_planar_calibration and calibration_cfg is not None
                else None
            ),
            "intrinsics_undistortion_applied": (
                has_planar_calibration
                and calibration_cfg is not None
                and isinstance(calibration_cfg.get("camera_matrix"), list)
                and isinstance(calibration_cfg.get("dist_coeffs"), list)
            ),
            "unsupported_coordinate_systems": ["reconstructed_3d"],
        },
        "items": per_image_results,
    }
    if has_planar_calibration and calibration_cfg is not None:
        payload["calibration_profile_id"] = calibration_cfg.get("calibration_profile_id")

    return AnalysisResultEnvelope(
        schema_version="1.0",
        status="complete",
        payload=payload,
        quality={
            "flags": sorted(all_flags),
            "input_count": len(per_image_results),
        },
        limitations=limitations,
        execution={
            "algorithm_version": "opencv-baseline-0.1",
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


def run_calibration_check(
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    worker_id: str,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    if len(inputs) < 3:
        raise ProcessingError(
            "INSUFFICIENT_CALIBRATION_VIEWS",
            "calibration-check requires at least 3 multi-view calibration target images",
            retryable=False,
        )

    started = time.perf_counter()
    decoded_images: list[np.ndarray[Any, np.dtype[np.uint8]]] = []
    for idx, (manifest, raw_bytes) in enumerate(inputs):
        if progress_cb is not None:
            progress_cb(f"decoding_view_{idx + 1}_of_{len(inputs)}", 20 + idx * 10)
        actual_sha = hashlib.sha256(raw_bytes).hexdigest()
        if actual_sha.lower() != manifest.sha256.lower():
            raise ProcessingError(
                "INPUT_HASH_MISMATCH",
                f"Asset {manifest.asset_id} SHA-256 mismatch against job manifest",
                retryable=False,
            )
        decoded = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        if decoded is None or decoded.size == 0:
            raise ProcessingError(
                "INVALID_IMAGE_DECODE",
                f"Asset {manifest.asset_id} could not be decoded as a valid image",
                retryable=False,
            )
        decoded_images.append(np.asarray(decoded, dtype=np.uint8))

    if progress_cb is not None:
        progress_cb("calibrating_intrinsics", 80)

    target_type = str(parameters.get("target_type", "checkerboard"))
    try:
        if target_type == "charuco":
            cal_result = calibrate_charuco(
                decoded_images,
                int(parameters.get("squares_x", 5)),
                int(parameters.get("squares_y", 7)),
                float(parameters.get("square_length_mm", 20.0)),
                float(parameters.get("marker_length_mm", 14.0)),
                max_reprojection_error_px=float(parameters.get("max_reprojection_error_px", 1.5)),
            )
        else:
            cal_result = calibrate_checkerboard(
                decoded_images,
                int(parameters.get("cols", 7)),
                int(parameters.get("rows", 5)),
                float(parameters.get("square_size_mm", 20.0)),
                max_reprojection_error_px=float(parameters.get("max_reprojection_error_px", 1.5)),
            )
    except CalibrationError as exc:
        raise ProcessingError(exc.error_code, exc.message, retryable=False) from exc

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()
    return AnalysisResultEnvelope(
        schema_version="1.0",
        status="complete",
        payload=cal_result,
        quality={
            "valid_views": cal_result["valid_views"],
            "total_views": cal_result["total_views"],
            "reprojection_error_px": cal_result["reprojection_error_px"],
        },
        limitations=[
            (
                "Intrinsics calibration only; planar scale or homography is required "
                "for mm measurements."
            )
        ],
        execution={
            "algorithm_version": "opencv-calibration-0.1",
            "runtime": "python",
            "python_version": caps.python_version,
            "opencv_version": caps.opencv_version,
            "worker_id": worker_id,
            "elapsed_ms": elapsed_ms,
            "peak_rss_mb": get_process_rss_mb(),
        },
    )


def dispatch_task_pack(
    task_pack_id: str,
    task_pack_version: str,
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    job_id: str = "job_local",
    task_pack_spec: TaskPackExecutionSpec | None = None,
    onnx_cache: ModelCache | None = None,
    model_loader: Callable[[TaskPackModelArtifactRef], bytes] | None = None,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    from vision_worker.adapters import execute_trusted_task_pack

    return execute_trusted_task_pack(
        task_pack_id,
        task_pack_version,
        inputs,
        parameters,
        max_pixels=max_pixels,
        worker_id=worker_id,
        job_id=job_id,
        task_pack_spec=task_pack_spec,
        onnx_cache=onnx_cache,
        model_loader=model_loader,
        progress_cb=progress_cb,
    )
