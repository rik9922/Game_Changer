"""Capture Suitability & Task-Pack Version Advisor + A/B Comparison Engine (P69).

Computes objective, physics-based image statistics (luminance, Laplacian sharpness,
dynamic range, radial vignetting, specular glare fraction, estimated foreground
density, and Hasler-Susstrunk colorfulness) to give operators transparent,
heuristic pre-flight advisories and side-by-side immutable version comparisons.

Scientific Integrity Rules:
- Always tagged `evidence_type = "heuristic_capture_advisory"`.
- Never silently overrides an operator's pinned Task Pack version.
- Never modifies persisted results or official reviews; comparisons are read-only.
- Uses zero paid APIs or external model weights (pure local OpenCV/NumPy).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import sys
import time
from typing import Any

import cv2
import numpy as np

from vision_worker.adapters import execute_trusted_task_pack
from vision_worker.contracts import JobInputManifestItem
from vision_worker.processors import ProcessingError

ADVISOR_VERSION = "frame-advisor-0.1.0"
DEFAULT_MAX_PIXELS = 12_000_000


def _decode_image_bounded(raw_bytes: bytes, max_pixels: int) -> tuple[np.ndarray, int, int, bool]:
    if not raw_bytes:
        raise ProcessingError("EMPTY_IMAGE_BYTES", "Image bytes are empty", retryable=False)
    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if decoded is None or decoded.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE_DECODE",
            "Input bytes could not be decoded as a valid image",
            retryable=False,
        )
    orig_h, orig_w = int(decoded.shape[0]), int(decoded.shape[1])
    working = np.asarray(decoded, dtype=np.uint8)
    downscaled = False
    if orig_w * orig_h > max_pixels:
        scale = math.sqrt(max_pixels / float(orig_w * orig_h))
        new_w = max(1, int(round(orig_w * scale)))
        new_h = max(1, int(round(orig_h * scale)))
        working = np.asarray(
            cv2.resize(decoded, (new_w, new_h), interpolation=cv2.INTER_AREA),
            dtype=np.uint8,
        )
        downscaled = True
    return working, orig_w, orig_h, downscaled


def _compute_colorfulness(bgr: np.ndarray) -> float:
    """Hasler & Susstrunk (2003) colorfulness metric on RGB channels."""
    b_ch = bgr[:, :, 0].astype(np.float32)
    g_ch = bgr[:, :, 1].astype(np.float32)
    r_ch = bgr[:, :, 2].astype(np.float32)
    rg = r_ch - g_ch
    yb = 0.5 * (r_ch + g_ch) - b_ch
    std_root = math.sqrt(float(np.var(rg)) + float(np.var(yb)))
    mean_root = math.sqrt(float(np.mean(rg)) ** 2 + float(np.mean(yb)) ** 2)
    return round(std_root + 0.3 * mean_root, 3)


def _compute_vignette_delta(gray: np.ndarray) -> float:
    """Difference between center patch mean and corner patches mean (positive = dark corners)."""
    h, w = int(gray.shape[0]), int(gray.shape[1])
    cy0, cy1 = h // 4, max(h // 4 + 1, (3 * h) // 4)
    cx0, cx1 = w // 4, max(w // 4 + 1, (3 * w) // 4)
    center_mean = float(np.mean(gray[cy0:cy1, cx0:cx1]))
    ch = max(1, h // 8)
    cw = max(1, w // 8)
    corners = np.concatenate(
        [
            gray[:ch, :cw].ravel(),
            gray[:ch, w - cw :].ravel(),
            gray[h - ch :, :cw].ravel(),
            gray[h - ch :, w - cw :].ravel(),
        ]
    )
    corner_mean = float(np.mean(corners))
    return round(center_mean - corner_mean, 3)


def _estimate_foreground_stats(gray: np.ndarray) -> tuple[float, float, str]:
    """Estimate foreground fraction, dark-border fraction, and inferred polarity."""
    h, w = int(gray.shape[0]), int(gray.shape[1])
    max_side = max(h, w)
    if max_side > 512:
        scale = 512.0 / float(max_side)
        small = np.asarray(
            cv2.resize(
                gray,
                (max(16, int(round(w * scale))), max(16, int(round(h * scale)))),
                interpolation=cv2.INTER_AREA,
            ),
            dtype=np.uint8,
        )
    else:
        small = gray

    sh, sw = int(small.shape[0]), int(small.shape[1])
    bw = max(2, min(16, min(sh, sw) // 10))
    border = np.concatenate(
        [
            small[:bw, :].ravel(),
            small[sh - bw :, :].ravel(),
            small[:, :bw].ravel(),
            small[:, sw - bw :].ravel(),
        ]
    )
    border_median = float(np.median(border))
    inferred_polarity = "dark_on_bright" if border_median >= 127.0 else "bright_on_dark"

    blur = cv2.GaussianBlur(small, (5, 5), 0)
    _, otsu = cv2.threshold(blur, 0, 255, cv2.THRESH_BINARY | cv2.THRESH_OTSU)
    bright_frac = float(np.count_nonzero(otsu > 0)) / float(max(1, otsu.size))
    fg_frac = (1.0 - bright_frac) if inferred_polarity == "dark_on_bright" else bright_frac
    dark_bg_border_frac = float(np.count_nonzero(border < 60)) / float(max(1, border.size))
    return round(fg_frac, 4), round(dark_bg_border_frac, 4), inferred_polarity


def compute_frame_suitability(
    raw_bytes: bytes,
    *,
    task_pack_id: str | None = None,
    max_pixels: int = DEFAULT_MAX_PIXELS,
) -> dict[str, Any]:
    """Compute objective capture-suitability metrics and heuristic version advisories."""
    working, orig_w, orig_h, downscaled = _decode_image_bounded(raw_bytes, max_pixels)
    gray = np.asarray(cv2.cvtColor(working, cv2.COLOR_BGR2GRAY), dtype=np.uint8)
    hsv = cv2.cvtColor(working, cv2.COLOR_BGR2HSV)

    mean_luminance = round(float(np.mean(gray)), 3)
    sharpness = round(float(np.var(cv2.Laplacian(gray, cv2.CV_64F))), 3)
    p5, p95 = np.percentile(gray, [5, 95])
    dynamic_range = round(float(p95 - p5), 3)
    vignette_delta = _compute_vignette_delta(gray)
    glare_mask = (hsv[:, :, 2] >= 245) & (hsv[:, :, 1] <= 35)
    glare_fraction = round(float(np.count_nonzero(glare_mask)) / float(max(1, gray.size)), 4)
    fg_fraction, dark_border_frac, inferred_polarity = _estimate_foreground_stats(gray)
    colorfulness = _compute_colorfulness(working)

    quality_flags: list[str] = []
    if downscaled:
        quality_flags.append("downscaled_for_memory_budget")

    verdict = "pass"
    if mean_luminance < 8.0:
        quality_flags.append("underexposed_dark_frame")
        verdict = "fail"
    elif mean_luminance >= 248.0 and sharpness < 12.0:
        quality_flags.append("overexposed_whiteout_frame")
        verdict = "fail"

    if sharpness < 8.0:
        quality_flags.append("severe_blur_will_abstain")
        verdict = "fail"
    elif sharpness < 25.0:
        quality_flags.append("soft_focus_warning")
        if verdict == "pass":
            verdict = "warning"

    if glare_fraction >= 0.05:
        quality_flags.append("high_specular_glare")
        if verdict == "pass":
            verdict = "warning"

    if abs(vignette_delta) >= 25.0:
        quality_flags.append("strong_illumination_vignetting")
        if verdict == "pass":
            verdict = "warning"

    if fg_fraction >= 0.62 and dark_border_frac < 0.25:
        quality_flags.append("ultra_dense_foreground_packing")

    if colorfulness >= 18.0:
        quality_flags.append("high_chromatic_complexity")

    recommendations: list[dict[str, Any]] = []

    # 1. Microscopy & Materials Lab Morphology
    if verdict == "fail":
        micro_ver = "0.2.0"
        micro_conf = "low"
        micro_reason = (
            "Capture quality fails threshold; both v0.1.0 and v0.2.0 will abstain until "
            "exposure or focus is corrected."
        )
    elif colorfulness >= 18.0 and fg_fraction >= 0.45:
        micro_ver = "0.2.0"
        micro_conf = "low"
        micro_reason = (
            "High colorfulness and dense packing indicate potential out-of-envelope optical "
            "grain imagery; v0.2.0 reduces false positives vs v0.1.0, but dedicated color "
            "segmentation is recommended."
        )
    elif inferred_polarity == "bright_on_dark" and (
        fg_fraction >= 0.62
        or (fg_fraction >= 0.30 and dark_border_frac < 0.55 and abs(vignette_delta) < 25.0)
    ):
        micro_ver = "0.1.0"
        micro_conf = "medium"
        micro_reason = (
            "High-density bright-on-dark foreground with limited dark background detected; "
            "v0.1.0 rollback avoids over-subtraction from morphological background opening "
            "used in v0.2.0."
        )
    else:
        micro_ver = "0.2.0"
        micro_conf = "high" if abs(vignette_delta) >= 20.0 else "medium"
        if abs(vignette_delta) >= 20.0:
            micro_reason = (
                f"Illumination vignetting detected (delta={vignette_delta:.1f}); "
                "v0.2.0 shading-resistant flattening suppresses corner artifacts."
            )
        else:
            micro_reason = (
                "Moderate foreground density with separable background; v0.2.0 hole-filling "
                "and dynamic-range CLAHE gating reduce textured grain fragmentation."
            )
    recommendations.append(
        {
            "task_pack_id": "microscopy-materials-morphology",
            "recommended_version": micro_ver,
            "advisory_confidence": micro_conf,
            "rationale": micro_reason,
            "rollback_version": "0.1.0" if micro_ver == "0.2.0" else "0.2.0",
        }
    )

    # 2. Manufacturing Surface Inspection
    if glare_fraction >= 0.015 or colorfulness >= 12.0:
        mfg_ver = "0.2.0"
        mfg_conf = "medium"
        mfg_reason = (
            "Specular glare or multi-tone surface texture detected; v0.2.0 applies surgical "
            "glare attenuation and 16x16 patch-coreset scoring."
        )
    else:
        mfg_ver = "0.1.0"
        mfg_conf = "medium"
        mfg_reason = (
            "Low glare and low colorfulness suggest aligned monochrome surface inspection; "
            "start with v0.1.0 baseline and compare v0.2.0 side-by-side if defects are unaligned."
        )
    recommendations.append(
        {
            "task_pack_id": "manufacturing-surface-inspection",
            "recommended_version": mfg_ver,
            "advisory_confidence": mfg_conf,
            "rationale": mfg_reason,
            "rollback_version": "0.1.0" if mfg_ver == "0.2.0" else "0.2.0",
        }
    )

    # 3. Particle & Material Inspection
    particle_conf = "medium"
    if verdict == "fail":
        particle_conf = "low"
        particle_reason = (
            "Capture quality fails threshold; refocus or re-expose tray before running "
            "particle-inspection@0.1.0."
        )
    elif fg_fraction >= 0.62:
        particle_conf = "low"
        particle_reason = (
            "High foreground coverage suggests packed/overlapping grains where particle-"
            "inspection@0.1.0 may abstain or under-count."
        )
    else:
        particle_reason = (
            "Frame meets basic contrast and coverage bounds for particle-inspection@0.1.0 "
            "(adaptive_bimodal_v2 default)."
        )
    recommendations.append(
        {
            "task_pack_id": "particle-inspection",
            "recommended_version": "0.1.0",
            "advisory_confidence": particle_conf,
            "rationale": particle_reason,
            "rollback_version": None,
        }
    )

    filtered_recs = (
        [r for r in recommendations if r["task_pack_id"] == task_pack_id]
        if task_pack_id
        else recommendations
    )
    if task_pack_id and not filtered_recs:
        filtered_recs = recommendations

    return {
        "schema_version": "p69.frame_suitability_advisory.v1",
        "advisor_version": ADVISOR_VERSION,
        "evidence_type": "heuristic_capture_advisory",
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "capture_quality_verdict": verdict,
        "quality_flags": sorted(set(quality_flags)),
        "metrics": {
            "width": orig_w,
            "height": orig_h,
            "mean_luminance": mean_luminance,
            "sharpness_laplacian_var": sharpness,
            "dynamic_range_p95_p5": dynamic_range,
            "radial_vignette_delta": vignette_delta,
            "specular_glare_fraction": glare_fraction,
            "estimated_foreground_fraction": fg_fraction,
            "dark_border_fraction": dark_border_frac,
            "inferred_polarity": inferred_polarity,
            "colorfulness_index": colorfulness,
        },
        "recommendations": filtered_recs,
        "limitations": [
            "Heuristic image-physics advisory only; NOT a learned classifier or accuracy proof.",
            "Never overrides the operator's pinned Task Pack version automatically.",
            "Compare versions side-by-side on representative samples before changing defaults.",
        ],
    }


def _extract_compact_summary(
    task_pack_id: str, version: str, item: dict[str, Any], ms: float
) -> dict[str, Any]:
    primary_label = "detected_regions"
    primary_count = 0
    if task_pack_id == "microscopy-materials-morphology":
        primary_label = "features"
        primary_count = int(item.get("feature_count", 0))
    elif task_pack_id == "manufacturing-surface-inspection":
        primary_label = "defect_candidates"
        primary_count = int(item.get("defect_candidate_count", 0))
    elif task_pack_id == "particle-inspection":
        primary_label = "visible_particles"
        primary_count = int(item.get("visible_particle_count", 0))
    else:
        primary_count = int(item.get("detected_region_count", 0))

    morph = item.get("morphology_summary")
    morph_rec = morph if isinstance(morph, dict) else {}
    return {
        "task_pack_version": version,
        "elapsed_ms": round(ms, 2),
        "abstained": bool(item.get("abstained", False)),
        "abstention_reasons": [str(r) for r in item.get("abstention_reasons", [])],
        "coordinate_space": str(item.get("coordinate_space", "pixel")),
        "capture_quality_verdict": (
            str(item["capture_quality_verdict"])
            if item.get("capture_quality_verdict") is not None
            else None
        ),
        "primary_metric_label": primary_label,
        "primary_count": primary_count,
        "anomaly_score": (
            round(float(item["anomaly_score"]), 4)
            if isinstance(item.get("anomaly_score"), (int, float))
            else None
        ),
        "glare_suppressed_fraction": (
            round(float(item["glare_suppressed_fraction"]), 4)
            if isinstance(item.get("glare_suppressed_fraction"), (int, float))
            else None
        ),
        "scoring_mode": (
            str(item["scoring_mode"]) if item.get("scoring_mode") is not None else None
        ),
        "segmentation_mode": (
            str(item["segmentation_mode"]) if item.get("segmentation_mode") is not None else None
        ),
        "d50_px": (
            round(float(morph_rec["d50_px"]), 3)
            if isinstance(morph_rec.get("d50_px"), (int, float))
            else None
        ),
        "d50_um": (
            round(float(morph_rec["d50_um"]), 3)
            if isinstance(morph_rec.get("d50_um"), (int, float))
            else None
        ),
        "mean_circularity": (
            round(float(morph_rec["mean_circularity"]), 3)
            if isinstance(morph_rec.get("mean_circularity"), (int, float))
            else None
        ),
        "quality_flags": [str(f) for f in item.get("quality_flags", [])],
    }


def compare_pack_versions(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    task_pack_id: str,
    version_a: str,
    version_b: str,
    parameters: dict[str, Any] | None = None,
    *,
    max_pixels: int = DEFAULT_MAX_PIXELS,
) -> dict[str, Any]:
    """Run two immutable Task Pack versions on identical bytes and return side-by-side deltas."""
    params = dict(parameters or {})

    t0 = time.perf_counter()
    env_a = execute_trusted_task_pack(
        task_pack_id,
        version_a,
        [(manifest, raw_bytes)],
        params,
        max_pixels=max_pixels,
        worker_id="p69-version-compare",
    )
    ms_a = (time.perf_counter() - t0) * 1000.0
    item_a = env_a.payload["items"][0] if env_a.payload.get("items") else {}
    sum_a = _extract_compact_summary(task_pack_id, version_a, item_a, ms_a)

    t1 = time.perf_counter()
    env_b = execute_trusted_task_pack(
        task_pack_id,
        version_b,
        [(manifest, raw_bytes)],
        params,
        max_pixels=max_pixels,
        worker_id="p69-version-compare",
    )
    ms_b = (time.perf_counter() - t1) * 1000.0
    item_b = env_b.payload["items"][0] if env_b.payload.get("items") else {}
    sum_b = _extract_compact_summary(task_pack_id, version_b, item_b, ms_b)

    return {
        "schema_version": "p69.task_pack_version_comparison.v1",
        "evidence_type": "read_only_side_by_side_comparison",
        "asset_id": manifest.asset_id,
        "sha256": hashlib.sha256(raw_bytes).hexdigest(),
        "task_pack_id": task_pack_id,
        "version_a": sum_a,
        "version_b": sum_b,
        "delta": {
            "elapsed_ms_b_minus_a": round(sum_b["elapsed_ms"] - sum_a["elapsed_ms"], 2),
            "primary_count_b_minus_a": int(sum_b["primary_count"]) - int(sum_a["primary_count"]),
            "abstention_changed": bool(sum_a["abstained"]) != bool(sum_b["abstained"]),
            "coordinate_space_changed": sum_a["coordinate_space"] != sum_b["coordinate_space"],
        },
        "limitations": [
            "Read-only preview comparison; does not overwrite persisted results or reviews.",
            "Single-image differences do not establish general accuracy without ground truth.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="CIP P69 Frame Suitability & Version Comparison")
    parser.add_argument("--mode", choices=("advise", "compare"), required=True)
    args = parser.parse_args()

    try:
        raw_stdin = sys.stdin.read()
        req = json.loads(raw_stdin) if raw_stdin.strip() else {}
        image_b64 = str(req.get("image_base64", ""))
        raw_bytes = base64.b64decode(image_b64) if image_b64 else b""
        if args.mode == "advise":
            out = compute_frame_suitability(
                raw_bytes,
                task_pack_id=req.get("task_pack_id") or None,
                max_pixels=int(req.get("max_pixels", DEFAULT_MAX_PIXELS)),
            )
        else:
            manifest = JobInputManifestItem(
                asset_id=str(req.get("asset_id", "compare_asset")),
                mime_type=str(req.get("mime_type", "image/png")),
                sha256=hashlib.sha256(raw_bytes).hexdigest(),
                byte_size=len(raw_bytes),
            )
            out = compare_pack_versions(
                manifest,
                raw_bytes,
                str(req["task_pack_id"]),
                str(req["version_a"]),
                str(req["version_b"]),
                parameters=req.get("parameters") or {},
                max_pixels=int(req.get("max_pixels", DEFAULT_MAX_PIXELS)),
            )
        sys.stdout.write(json.dumps(out))
        sys.stdout.flush()
        return 0
    except Exception as exc:
        err_code = getattr(exc, "code", "ADVISOR_FAILED")
        sys.stderr.write(json.dumps({"code": err_code, "message": str(exc)}))
        sys.stderr.flush()
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
