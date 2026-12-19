"""Deterministic classical image quality assessment and controlled restoration (P16 / M16)."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np

MAX_IMAGE_PIXELS = 25_000_000
ASSESSMENT_VERSION = "p16-classical-v1"
ALGORITHM_VERSION = "p16-restoration-v1"

ALLOWED_RESTORATION_OPS = frozenset(
    {
        "denoise_bilateral",
        "denoise_nlm",
        "clahe_contrast",
        "unsharp_mask",
        "illumination_normalize",
        "white_balance_grayworld",
    }
)

DEFAULT_THRESHOLDS: dict[str, float] = {
    "min_width": 64.0,
    "min_height": 64.0,
    "min_laplacian_var_warn": 40.0,
    "min_laplacian_var_fail": 8.0,
    "min_luminance_warn": 35.0,
    "min_luminance_fail": 15.0,
    "max_luminance_warn": 225.0,
    "max_luminance_fail": 245.0,
    "max_overexposed_ratio_warn": 0.15,
    "max_glare_ratio_warn": 0.10,
    "min_rms_contrast_warn": 15.0,
    "max_noise_sigma_warn": 18.0,
    "max_illumination_nonuniformity_warn": 35.0,
}


def _sha256_file(path: Path) -> tuple[str, int]:
    hasher = hashlib.sha256()
    total = 0
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            hasher.update(chunk)
            total += len(chunk)
    return hasher.hexdigest(), total


def _estimate_noise_sigma(gray: np.ndarray) -> float:
    h, w = int(gray.shape[0]), int(gray.shape[1])
    if h < 5 or w < 5:
        return 0.0
    kernel = np.array([[1.0, -2.0, 1.0], [-2.0, 4.0, -2.0], [1.0, -2.0, 1.0]], dtype=np.float64)
    filtered = cv2.filter2D(gray.astype(np.float64), cv2.CV_64F, kernel)
    denom = 6.0 * float((w - 2) * (h - 2))
    sigma = float(np.sum(np.abs(filtered))) * math.sqrt(0.5 * math.pi) / max(1.0, denom)
    return round(sigma, 4)


def _compute_illumination_nonuniformity(gray: np.ndarray) -> float:
    h, w = int(gray.shape[0]), int(gray.shape[1])
    if h < 8 or w < 8:
        return 0.0
    means: list[float] = []
    for r in range(4):
        y0 = (r * h) // 4
        y1 = ((r + 1) * h) // 4
        for c in range(4):
            x0 = (c * w) // 4
            x1 = ((c + 1) * w) // 4
            patch = gray[y0:y1, x0:x1]
            if patch.size > 0:
                means.append(float(np.mean(patch)))
    if len(means) < 2:
        return 0.0
    return round(float(np.std(means)), 4)


def compute_quality_metrics(bgr: np.ndarray) -> dict[str, float | int]:
    """Compute classical quantitative image quality indicators from decoded BGR pixels."""
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY) if len(bgr.shape) == 3 else bgr

    laplacian = cv2.Laplacian(gray, cv2.CV_64F)
    laplacian_var = round(float(np.var(laplacian)), 4)

    gray_denoised = cv2.GaussianBlur(gray, (3, 3), 0.8)
    denoised_laplacian_var = round(float(np.var(cv2.Laplacian(gray_denoised, cv2.CV_64F))), 4)

    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    tenengrad = round(float(np.mean(gx * gx + gy * gy)), 4)

    mean_lum = round(float(np.mean(gray)), 4)
    rms_contrast = round(float(np.std(gray)), 4)
    p5, p95 = np.percentile(gray, [5, 95])
    p95_p05_contrast = round(float(p95 - p5), 4)

    under_ratio = round(float(np.mean(gray < 10)), 4)
    over_ratio = round(float(np.mean(gray > 245)), 4)
    glare_ratio = round(float(np.mean(gray >= 250)), 4)

    noise_sigma = _estimate_noise_sigma(gray)
    sharpness_to_noise_ratio = round(
        denoised_laplacian_var / max(1.0, float(noise_sigma) * float(noise_sigma)), 4
    )
    illum_nonunif = _compute_illumination_nonuniformity(gray)

    return {
        "width": w,
        "height": h,
        "megapixels": round((w * h) / 1_000_000.0, 5),
        "laplacian_var": laplacian_var,
        "denoised_laplacian_var": denoised_laplacian_var,
        "sharpness_to_noise_ratio": sharpness_to_noise_ratio,
        "tenengrad_score": tenengrad,
        "mean_luminance": mean_lum,
        "rms_contrast": rms_contrast,
        "p95_p05_contrast": p95_p05_contrast,
        "underexposed_ratio": under_ratio,
        "overexposed_ratio": over_ratio,
        "glare_ratio": glare_ratio,
        "noise_sigma": noise_sigma,
        "illumination_nonuniformity": illum_nonunif,
    }


def _evaluate_thresholds(
    metrics: dict[str, float | int],
    raw_thresholds: dict[str, Any] | None = None,
) -> tuple[str, list[dict[str, Any]], list[dict[str, Any]]]:
    t = dict(DEFAULT_THRESHOLDS)
    if raw_thresholds:
        for k, v in raw_thresholds.items():
            if isinstance(v, (int, float)):
                t[k] = float(v)

    warnings: list[dict[str, Any]] = []
    recommendations: list[dict[str, Any]] = []

    width = float(metrics["width"])
    height = float(metrics["height"])
    lap = float(metrics["laplacian_var"])
    lum = float(metrics["mean_luminance"])
    over = float(metrics["overexposed_ratio"])
    glare = float(metrics["glare_ratio"])
    contrast = float(metrics["rms_contrast"])
    noise = float(metrics["noise_sigma"])
    illum = float(metrics["illumination_nonuniformity"])

    if width < t["min_width"] or height < t["min_height"]:
        warnings.append(
            {
                "code": "LOW_RESOLUTION",
                "severity": "fail",
                "metric": "width",
                "observed": min(width, height),
                "threshold": min(t["min_width"], t["min_height"]),
                "message": (
                    f"Image resolution {int(width)}x{int(height)} is below minimum "
                    f"{int(t['min_width'])}x{int(t['min_height'])}"
                ),
            }
        )
        recommendations.append(
            {
                "action": "Recapture at higher camera resolution",
                "reason": "Low spatial resolution prevents reliable structural analysis",
                "suggested_restoration_profile": None,
            }
        )

    if lap < t["min_laplacian_var_fail"]:
        warnings.append(
            {
                "code": "SEVERE_BLUR",
                "severity": "fail",
                "metric": "laplacian_var",
                "observed": lap,
                "threshold": t["min_laplacian_var_fail"],
                "message": f"Severe motion or defocus blur (laplacian_var={lap})",
            }
        )
        recommendations.append(
            {
                "action": "Stabilize camera and refocus target before recapture",
                "reason": (
                    "Severe blur destroys true boundary geometry and cannot be safely restored"
                ),
                "suggested_restoration_profile": None,
            }
        )
    elif lap < t["min_laplacian_var_warn"]:
        warnings.append(
            {
                "code": "LOW_SHARPNESS",
                "severity": "warn",
                "metric": "laplacian_var",
                "observed": lap,
                "threshold": t["min_laplacian_var_warn"],
                "message": f"Focus sharpness below recommended threshold (laplacian_var={lap})",
            }
        )
        recommendations.append(
            {
                "action": "Apply preview clarity enhancement or verify focus",
                "reason": "Mild softness may elevate edge localization uncertainty",
                "suggested_restoration_profile": "preview-unsharp-clarity",
            }
        )

    if lum < t["min_luminance_fail"]:
        warnings.append(
            {
                "code": "SEVERE_UNDEREXPOSURE",
                "severity": "fail",
                "metric": "mean_luminance",
                "observed": lum,
                "threshold": t["min_luminance_fail"],
                "message": f"Severely underexposed image (mean_luminance={lum})",
            }
        )
        recommendations.append(
            {
                "action": "Increase scene lighting or exposure time",
                "reason": "Dark regions fall into sensor quantization noise",
                "suggested_restoration_profile": "preview-clahe-contrast",
            }
        )
    elif lum < t["min_luminance_warn"]:
        warnings.append(
            {
                "code": "UNDEREXPOSED",
                "severity": "warn",
                "metric": "mean_luminance",
                "observed": lum,
                "threshold": t["min_luminance_warn"],
                "message": f"Underexposed capture (mean_luminance={lum})",
            }
        )
        recommendations.append(
            {
                "action": "Preview local contrast boost (CLAHE)",
                "reason": "Low brightness reduces foreground separation visibility",
                "suggested_restoration_profile": "preview-clahe-contrast",
            }
        )

    if lum > t["max_luminance_fail"]:
        warnings.append(
            {
                "code": "SEVERE_OVEREXPOSURE",
                "severity": "fail",
                "metric": "mean_luminance",
                "observed": lum,
                "threshold": t["max_luminance_fail"],
                "message": f"Severely overexposed / clipped image (mean_luminance={lum})",
            }
        )
    elif lum > t["max_luminance_warn"] or over > t["max_overexposed_ratio_warn"]:
        warnings.append(
            {
                "code": "OVEREXPOSED_CLIPPING",
                "severity": "warn",
                "metric": "overexposed_ratio",
                "observed": over,
                "threshold": t["max_overexposed_ratio_warn"],
                "message": f"Highlight saturation detected (overexposed_ratio={over})",
            }
        )

    if glare > t["max_glare_ratio_warn"]:
        warnings.append(
            {
                "code": "SPECULAR_GLARE",
                "severity": "warn",
                "metric": "glare_ratio",
                "observed": glare,
                "threshold": t["max_glare_ratio_warn"],
                "message": f"Specular glare fraction {glare} exceeds warning limit",
            }
        )

    if contrast < t["min_rms_contrast_warn"]:
        warnings.append(
            {
                "code": "LOW_CONTRAST",
                "severity": "warn",
                "metric": "rms_contrast",
                "observed": contrast,
                "threshold": t["min_rms_contrast_warn"],
                "message": f"Low tonal contrast (rms_contrast={contrast})",
            }
        )
        recommendations.append(
            {
                "action": "Run CLAHE contrast preview restoration",
                "reason": "Low contrast suppresses weak structural edges",
                "suggested_restoration_profile": "preview-clahe-contrast",
            }
        )

    if noise > t["max_noise_sigma_warn"]:
        warnings.append(
            {
                "code": "HIGH_SENSOR_NOISE",
                "severity": "warn",
                "metric": "noise_sigma",
                "observed": noise,
                "threshold": t["max_noise_sigma_warn"],
                "message": f"Elevated sensor/compression noise (noise_sigma={noise})",
            }
        )
        recommendations.append(
            {
                "action": "Run edge-preserving bilateral denoise preview",
                "reason": "High noise can trigger spurious small detections",
                "suggested_restoration_profile": "preview-denoise-bilateral",
            }
        )

    if illum > t["max_illumination_nonuniformity_warn"]:
        warnings.append(
            {
                "code": "UNEVEN_ILLUMINATION",
                "severity": "warn",
                "metric": "illumination_nonuniformity",
                "observed": illum,
                "threshold": t["max_illumination_nonuniformity_warn"],
                "message": f"Uneven illumination gradient across frame (std={illum})",
            }
        )
        recommendations.append(
            {
                "action": "Run illumination normalization preview",
                "reason": "Background gradient shifts Otsu threshold across field of view",
                "suggested_restoration_profile": "preview-illumination-normalize",
            }
        )

    verdict = "pass"
    if any(w["severity"] == "fail" for w in warnings):
        verdict = "fail"
    elif warnings:
        verdict = "warn"

    return verdict, warnings, recommendations


def assess_image_quality(
    file_path: str | Path,
    thresholds: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Assess image quality deterministically without mutating source file."""
    path = Path(file_path)
    if not path.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Image file not found: {path}",
        }

    mat = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if mat is None or mat.size == 0:
        return {
            "ok": False,
            "error_code": "CORRUPT_IMAGE_DATA",
            "error_message": "OpenCV failed to decode image for quality assessment",
        }

    h, w = int(mat.shape[0]), int(mat.shape[1])
    if (h * w) > MAX_IMAGE_PIXELS:
        return {
            "ok": False,
            "error_code": "IMAGE_DIMENSIONS_EXCEED_LIMIT",
            "error_message": f"Image pixels ({w}x{h}) exceed 25 MP memory cap",
        }

    metrics = compute_quality_metrics(mat)
    verdict, warnings, recommendations = _evaluate_thresholds(metrics, thresholds)
    return {
        "ok": True,
        "assessment_version": ASSESSMENT_VERSION,
        "verdict": verdict,
        "metrics": metrics,
        "warnings": warnings,
        "recommendations": recommendations,
    }


def evaluate_bgr_quality_gate(
    bgr: np.ndarray,
    thresholds: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Evaluate in-memory BGR image quality metrics & warnings against optional thresholds."""
    metrics = compute_quality_metrics(bgr)
    verdict, warnings, recommendations = _evaluate_thresholds(metrics, thresholds)
    return {
        "assessment_version": ASSESSMENT_VERSION,
        "verdict": verdict,
        "metrics": metrics,
        "warnings": warnings,
        "recommendations": recommendations,
    }


def _apply_single_op(
    bgr: np.ndarray, op: str, params: dict[str, Any]
) -> tuple[np.ndarray, list[str]]:
    caution: list[str] = []
    if op == "denoise_bilateral":
        d = max(3, min(15, int(params.get("bilateral_d", 7))))
        sigma_color = float(params.get("sigma_color", 50.0))
        sigma_space = float(params.get("sigma_space", 50.0))
        out = cv2.bilateralFilter(bgr, d, sigma_color, sigma_space)
        caution.append("spatial_smoothing_may_attenuate_subpixel_edges")
        return out, caution

    if op == "denoise_nlm":
        h_strength = float(params.get("nlm_h", 7.0))
        out = cv2.fastNlMeansDenoisingColored(bgr, None, h_strength, h_strength, 7, 21)
        caution.append("nonlocal_denoising_modifies_high_frequency_texture")
        return out, caution

    if op == "clahe_contrast":
        clip_limit = max(0.5, min(8.0, float(params.get("clip_limit", 2.0))))
        tile_grid = max(2, min(16, int(params.get("tile_grid_size", 8))))
        lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        clahe = cv2.createCLAHE(clipLimit=clip_limit, tileGridSize=(tile_grid, tile_grid))
        l_eq = clahe.apply(l_ch)
        out = cv2.cvtColor(cv2.merge([l_eq, a_ch, b_ch]), cv2.COLOR_LAB2BGR)
        caution.append("nonlinear_local_tone_mapping_alters_radiometric_intensity")
        return out, caution

    if op == "unsharp_mask":
        sigma = max(0.3, min(5.0, float(params.get("unsharp_sigma", 1.2))))
        amount = max(0.1, min(2.5, float(params.get("unsharp_amount", 1.0))))
        blurred = cv2.GaussianBlur(bgr, (0, 0), sigmaX=sigma)
        out = cv2.addWeighted(bgr, 1.0 + amount, blurred, -amount, 0.0)
        caution.append("edge_halo_overshoot_possible_near_high_contrast_boundaries")
        return out, caution

    if op == "illumination_normalize":
        ksize = max(15, min(151, int(params.get("background_kernel", 51))))
        if ksize % 2 == 0:
            ksize += 1
        lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
        l_ch, a_ch, b_ch = cv2.split(lab)
        bg = cv2.GaussianBlur(l_ch, (ksize, ksize), 0)
        l_float = l_ch.astype(np.float32)
        bg_float = np.maximum(bg.astype(np.float32), 1.0)
        target_mean = max(float(np.mean(l_float)), 96.0)
        norm = np.clip((l_float / bg_float) * target_mean, 0.0, 255.0).astype(np.uint8)
        out = cv2.cvtColor(cv2.merge([norm, a_ch, b_ch]), cv2.COLOR_LAB2BGR)
        caution.append("shading_correction_alters_absolute_luminance_scale")
        return out, caution

    if op == "white_balance_grayworld":
        f = bgr.astype(np.float32)
        means = np.maximum(np.mean(f, axis=(0, 1)), 1.0)
        gray_mean = float(np.mean(means))
        scaled = np.clip(f * (gray_mean / means), 0.0, 255.0).astype(np.uint8)
        caution.append("chromatic_channel_gain_rescaled")
        return scaled, caution

    raise ValueError(f"Unsupported restoration operation: {op}")


def apply_restoration(
    src_path: str | Path,
    dst_path: str | Path,
    *,
    operations: list[str],
    parameters: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute controlled classical restoration pipeline from src_path to dst_path."""
    source = Path(src_path)
    target = Path(dst_path)
    if not source.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Source image file not found: {source}",
        }

    if not operations:
        return {
            "ok": False,
            "error_code": "INVALID_RESTORATION_PROFILE",
            "error_message": "At least one allowlisted restoration operation is required",
        }

    for op in operations:
        if op not in ALLOWED_RESTORATION_OPS:
            return {
                "ok": False,
                "error_code": "UNSUPPORTED_RESTORATION_OP",
                "error_message": f"Restoration operation not allowlisted: {op}",
            }

    orig = cv2.imread(str(source), cv2.IMREAD_COLOR)
    if orig is None or orig.size == 0:
        return {
            "ok": False,
            "error_code": "CORRUPT_IMAGE_DATA",
            "error_message": "OpenCV failed to decode source image",
        }

    h, w = int(orig.shape[0]), int(orig.shape[1])
    if (h * w) > MAX_IMAGE_PIXELS:
        return {
            "ok": False,
            "error_code": "IMAGE_DIMENSIONS_EXCEED_LIMIT",
            "error_message": f"Image pixels ({w}x{h}) exceed 25 MP memory cap",
        }

    params = dict(parameters or {})
    working = orig.copy()
    caution_flags: list[str] = ["synthetic_enhanced_derivative_do_not_treat_as_original"]

    for op in operations:
        working, op_cautions = _apply_single_op(working, op, params)
        for flag in op_cautions:
            if flag not in caution_flags:
                caution_flags.append(flag)

    target.parent.mkdir(parents=True, exist_ok=True)
    ext = target.suffix.lower().lstrip(".") or "png"
    output_mime = "image/webp" if ext == "webp" else "image/png"
    encode_params = [cv2.IMWRITE_WEBP_QUALITY, 90] if ext == "webp" else []
    ok_write = cv2.imwrite(str(target), working, encode_params)
    if not ok_write or not target.is_file():
        return {
            "ok": False,
            "error_code": "RESTORATION_WRITE_FAILED",
            "error_message": f"Failed to encode restored derivative to {target}",
        }

    before_metrics = compute_quality_metrics(orig)
    after_metrics = compute_quality_metrics(working)
    diff = np.abs(working.astype(np.float64) - orig.astype(np.float64))
    mean_abs_diff = round(float(np.mean(diff)), 4)
    mse = float(np.mean(diff * diff))
    psnr_db = 99.0 if mse <= 1e-12 else round(float(10.0 * math.log10((255.0 * 255.0) / mse)), 3)

    sha256, byte_size = _sha256_file(target)
    return {
        "ok": True,
        "algorithm_version": ALGORITHM_VERSION,
        "mime_type": output_mime,
        "width": w,
        "height": h,
        "byte_size": byte_size,
        "sha256": sha256,
        "before_metrics": before_metrics,
        "after_metrics": after_metrics,
        "mean_abs_diff": mean_abs_diff,
        "psnr_vs_original_db": psnr_db,
        "caution_flags": caution_flags,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Camera Intelligence P16 quality & restoration")
    subparsers = parser.add_subparsers(dest="command", required=True)

    assess_p = subparsers.add_parser("assess", help="Assess image quality metrics & verdict")
    assess_p.add_argument("file_path")
    assess_p.add_argument("--thresholds", default="{}")

    restore_p = subparsers.add_parser("restore", help="Run controlled image restoration")
    restore_p.add_argument("src_path")
    restore_p.add_argument("dst_path")
    restore_p.add_argument("--ops", required=True)
    restore_p.add_argument("--params", default="{}")

    args = parser.parse_args(argv)
    if args.command == "assess":
        thresholds = json.loads(args.thresholds)
        result = assess_image_quality(
            args.file_path, thresholds if isinstance(thresholds, dict) else None
        )
    else:
        ops = json.loads(args.ops)
        params = json.loads(args.params)
        result = apply_restoration(
            args.src_path,
            args.dst_path,
            operations=ops if isinstance(ops, list) else [],
            parameters=params if isinstance(params, dict) else {},
        )

    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
