#!/usr/bin/env python3
"""Phase 59: Reproducible existing AI/ML & classical CV baseline benchmark suite."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import statistics
import sys
import tempfile
import time
from collections import defaultdict
from dataclasses import asdict
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort
from scipy.optimize import linear_sum_assignment

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.evaluation_p38 import (  # noqa: E402
    _apply_robustness_perturbation,
    _wilson_ci_95,
)
from vision_worker.live_inference import LiveInferenceEngine  # noqa: E402
from vision_worker.particle_inspection import analyze_particle_image  # noqa: E402
from vision_worker.processors import (  # noqa: E402
    _analyze_single_image,
    get_process_rss_mb,
)
from vision_worker.runtime_providers import detect_runtime_capabilities  # noqa: E402
from vision_worker.training_engine import (  # noqa: E402
    ARCHITECTURE_SPECS,
    predict_with_weights,
    run_training_pipeline,
)
from vision_worker.training_p37 import classify_quality_vs_defect_separation  # noqa: E402


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _rel_or_abs(p: Path) -> str:
    return str(p.relative_to(REPO_ROOT)) if p.is_relative_to(REPO_ROOT) else str(p)


def _bootstrap_ci_mean(
    values: list[float], *, seed: int = 42, n_boot: int = 1000
) -> dict[str, float]:
    if not values:
        return {"mean": 0.0, "ci95_low": 0.0, "ci95_high": 0.0}
    arr = np.asarray(values, dtype=np.float64)
    mean_v = float(np.mean(arr))
    if len(values) == 1:
        return {
            "mean": round(mean_v, 4),
            "ci95_low": round(mean_v, 4),
            "ci95_high": round(mean_v, 4),
        }
    rng = np.random.default_rng(seed)
    idx = rng.integers(0, len(values), size=(n_boot, len(values)))
    means = np.mean(arr[idx], axis=1)
    lo, hi = np.percentile(means, [2.5, 97.5])
    return {
        "mean": round(mean_v, 4),
        "ci95_low": round(float(lo), 4),
        "ci95_high": round(float(hi), 4),
    }


def _percentile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    return round(float(np.percentile(np.asarray(values, dtype=np.float64), q)), 3)


def _bbox_iou_xywh(
    a: tuple[float, float, float, float], b: tuple[float, float, float, float]
) -> float:
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    if aw <= 0.0 or ah <= 0.0 or bw <= 0.0 or bh <= 0.0:
        return 0.0
    ax2, ay2 = ax1 + aw, ay1 + ah
    bx2, by2 = bx1 + bw, by1 + bh
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0.0 else 0.0


def greedy_iou_match(
    gt_boxes: list[tuple[float, float, float, float]],
    pred_boxes: list[tuple[float, float, float, float]],
    *,
    iou_thresh: float = 0.5,
) -> dict[str, Any]:
    """Match predicted xywh boxes to GT xywh boxes cleanly using linear assignment."""
    if not gt_boxes and not pred_boxes:
        return {
            "tp": 0,
            "fp": 0,
            "fn": 0,
            "precision": 1.0,
            "recall": 1.0,
            "f1": 1.0,
            "mean_iou": 1.0,
        }
    if not gt_boxes or not pred_boxes:
        return {
            "tp": 0,
            "fp": len(pred_boxes),
            "fn": len(gt_boxes),
            "precision": 0.0 if pred_boxes else 1.0,
            "recall": 0.0 if gt_boxes else 1.0,
            "f1": 0.0,
            "mean_iou": 0.0,
        }

    iou_mat = np.zeros((len(gt_boxes), len(pred_boxes)), dtype=np.float64)
    for i, gb in enumerate(gt_boxes):
        for j, pb in enumerate(pred_boxes):
            iou_mat[i, j] = _bbox_iou_xywh(gb, pb)

    r_ind, c_ind = linear_sum_assignment(1.0 - iou_mat)
    tp = 0
    matched_ious: list[float] = []
    for r_i, c_i in zip(r_ind.tolist(), c_ind.tolist(), strict=True):
        val = float(iou_mat[r_i, c_i])
        if val >= iou_thresh:
            tp += 1
            matched_ious.append(val)
    fp = len(pred_boxes) - tp
    fn = len(gt_boxes) - tp
    prec = tp / len(pred_boxes) if pred_boxes else 0.0
    rec = tp / len(gt_boxes) if gt_boxes else 0.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0.0 else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
        "mean_iou": round(float(np.mean(matched_ious)), 4) if matched_ious else 0.0,
    }


def unpack_sam_npz_masks(
    npz_path: Path,
) -> tuple[np.ndarray, list[tuple[float, float, float, float]], int]:
    """Unpack bit-packed SAM binary masks `(N, H, W)` into union mask and xywh boxes."""
    with np.load(npz_path, allow_pickle=False) as z:
        packed = z["p0_seg"]
        shape = [int(x) for x in z["p0_shape"].tolist()]
        bboxes = z["p0_bbox"]
    h, w = shape[1], shape[2]
    unpacked = np.unpackbits(packed, axis=-1)[:, :h, :w] > 0
    union_mask = np.any(unpacked, axis=0)
    boxes = [(float(b[0]), float(b[1]), float(b[2]), float(b[3])) for b in bboxes.tolist()]
    return union_mask, boxes, int(unpacked.shape[0])


def load_imagej_grain_csv(csv_path: Path) -> dict[str, Any]:
    """Parse ImageJ grain CSV and filter outer border ROI artifacts."""
    with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
        rows = list(csv.DictReader(fh))
    valid_rows: list[dict[str, float]] = []
    filtered_outer = 0
    for row in rows:
        width = float(row.get("Width", 0.0) or 0.0)
        circ = float(row.get("Circ.", 0.0) or 0.0)
        area = float(row.get("Area", 0.0) or 0.0)
        if width > 1000.0 or circ < 0.05 or area <= 0.0:
            filtered_outer += 1
            continue
        bx = float(row.get("BX", 0.0) or 0.0)
        by = float(row.get("BY", 0.0) or 0.0)
        height = float(row.get("Height", 0.0) or 0.0)
        ar = float(row.get("AR", 1.0) or 1.0)
        valid_rows.append(
            {
                "area": area,
                "bx": bx,
                "by": by,
                "width": width,
                "height": height,
                "ar": ar,
                "circ": circ,
            }
        )
    return {
        "rows": valid_rows,
        "total_csv_rows": len(rows),
        "filtered_outer_boundary_rows": filtered_outer,
    }


def _union_mask_from_particle_result(res: dict[str, Any], h: int, w: int) -> np.ndarray:
    mask = np.zeros((h, w), dtype=bool)
    for inst in res.get("instances", []):
        poly = inst.get("contour_polygon_px") or []
        if len(poly) >= 3:
            pts = np.asarray(poly, dtype=np.int32).reshape(-1, 1, 2)
            tmp = np.zeros((h, w), dtype=np.uint8)
            cv2.fillPoly(tmp, [pts], 1)
            mask |= tmp > 0
        else:
            b = inst.get("bbox_px") or {}
            x, y, bw, bh = (
                int(b.get("x", 0)),
                int(b.get("y", 0)),
                int(b.get("width", 0)),
                int(b.get("height", 0)),
            )
            mask[max(0, y) : min(h, y + bh), max(0, x) : min(w, x + bw)] = True
    return mask


def _union_mask_from_baseline_regions(regions: list[dict[str, Any]], h: int, w: int) -> np.ndarray:
    mask = np.zeros((h, w), dtype=bool)
    for reg in regions:
        b = reg.get("bbox_px") or {}
        x, y, bw, bh = (
            int(b.get("x", 0)),
            int(b.get("y", 0)),
            int(b.get("width", 0)),
            int(b.get("height", 0)),
        )
        mask[max(0, y) : min(h, y + bh), max(0, x) : min(w, x + bw)] = True
    return mask


def _save_particle_overlay(
    bgr: np.ndarray,
    *,
    gt_boxes: list[tuple[float, float, float, float]],
    pred_boxes: list[tuple[float, float, float, float]],
    title: str,
    subtitle: str,
    out_path: Path,
    gt_union_mask: np.ndarray | None = None,
) -> None:
    vis = bgr.copy()
    if gt_union_mask is not None and gt_union_mask.shape[:2] == vis.shape[:2]:
        contours, _ = cv2.findContours(
            gt_union_mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
        )
        cv2.drawContours(vis, contours, -1, (0, 220, 120), 2)
    else:
        for gx, gy, gw, gh in gt_boxes[:250]:
            cv2.rectangle(vis, (int(gx), int(gy)), (int(gx + gw), int(gy + gh)), (0, 220, 120), 1)
    for px, py, pw, ph in pred_boxes[:250]:
        cv2.rectangle(vis, (int(px), int(py)), (int(px + pw), int(py + ph)), (30, 80, 255), 2)

    banner = np.full((68, vis.shape[1], 3), (18, 28, 45), dtype=np.uint8)
    cv2.putText(banner, title[:95], (14, 26), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (240, 248, 255), 2)
    cv2.putText(
        banner, subtitle[:125], (14, 52), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (165, 225, 200), 1
    )
    combined = np.vstack([banner, vis])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), combined)


def _summarize_cv_track_records(
    records: list[dict[str, Any]], latencies: list[float]
) -> dict[str, Any]:
    abs_errs = [abs(float(r["count_error"])) for r in records]
    signed_errs = [float(r["count_error"]) for r in records]
    rel_errs = [float(r["rel_count_error"]) for r in records]
    f1s = [float(r["det_f1"]) for r in records]
    precs = [float(r["det_precision"]) for r in records]
    recs = [float(r["det_recall"]) for r in records]
    fps_per_img = [float(r["det_fp"]) for r in records]
    missed_per_img = [float(r["det_fn"]) for r in records]
    abstained = sum(1 for r in records if r["abstained"])
    cold_ms = latencies[0] if latencies else 0.0
    warm = latencies[1:] if len(latencies) > 1 else latencies
    return {
        "image_count": len(records),
        "abstained_count": abstained,
        "abstention_rate": round(abstained / len(records), 4) if records else 0.0,
        "count_mae": round(float(np.mean(abs_errs)), 3) if abs_errs else 0.0,
        "count_rmse": round(math.sqrt(float(np.mean(np.square(signed_errs)))), 3)
        if signed_errs
        else 0.0,
        "count_signed_bias": round(float(np.mean(signed_errs)), 3) if signed_errs else 0.0,
        "count_mean_relative_error": round(float(np.mean(rel_errs)), 4) if rel_errs else 0.0,
        "det_precision_iou50": _bootstrap_ci_mean(precs),
        "det_recall_iou50": _bootstrap_ci_95_or_boot(recs),
        "det_f1_iou50": _bootstrap_ci_mean(f1s),
        "mean_fp_per_image": round(float(np.mean(fps_per_img)), 2) if fps_per_img else 0.0,
        "mean_missed_per_image": round(float(np.mean(missed_per_img)), 2)
        if missed_per_img
        else 0.0,
        "latency_cold_ms": round(cold_ms, 2),
        "latency_warm_p50_ms": _percentile(warm, 50.0),
        "latency_warm_p95_ms": _percentile(warm, 95.0),
    }


def _bootstrap_ci_95_or_boot(values: list[float]) -> dict[str, float]:
    return _bootstrap_ci_mean(values)


def run_track_a1_sem_particles(sem_root: Path, overlays_dir: Path) -> dict[str, Any]:
    if not sem_root.is_dir():
        return {"track_id": "Track_A1_Zenodo_SEM", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    paired_stems: list[tuple[str, str, Path, Path, Path]] = []
    for img_path in sorted(sem_root.glob("micrographs/*/*n.jpg")):
        stem = img_path.stem
        stub_group = img_path.parent.name
        npz_path = sem_root / f"raw_sam_masks/{stem}_fullframe/raw_masks.npz"
        csv_path = sem_root / f"notebook_output/{stem}_fullframe_particle_features.csv"
        if npz_path.is_file() and csv_path.is_file():
            paired_stems.append((stub_group, stem, img_path, npz_path, csv_path))

    particle_records: list[dict[str, Any]] = []
    baseline_records: list[dict[str, Any]] = []
    particle_latencies: list[float] = []
    baseline_latencies: list[float] = []
    union_ious_p: list[float] = []
    union_dices_p: list[float] = []
    union_ious_b: list[float] = []
    gt_area_medians: list[float] = []
    pred_area_medians: list[float] = []
    gt_ar_medians: list[float] = []
    pred_ar_medians: list[float] = []
    gt_circ_medians: list[float] = []
    pred_circ_medians: list[float] = []

    best_entry: (
        tuple[
            float,
            Path,
            list[tuple[float, float, float, float]],
            list[tuple[float, float, float, float]],
            np.ndarray,
            str,
        ]
        | None
    ) = None
    worst_entry: (
        tuple[
            float,
            Path,
            list[tuple[float, float, float, float]],
            list[tuple[float, float, float, float]],
            np.ndarray,
            str,
        ]
        | None
    ) = None

    for stub_group, stem, img_path, npz_path, csv_path in paired_stems:
        raw_bytes = img_path.read_bytes()
        sha = _sha256_bytes(raw_bytes)
        manifest_item = JobInputManifestItem(
            asset_id=f"sem_{stem}",
            sha256=sha,
            mime_type="image/jpeg",
            byte_size=len(raw_bytes),
        )
        gt_union, gt_boxes, gt_count = unpack_sam_npz_masks(npz_path)
        h, w = gt_union.shape

        with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            csv_rows = list(csv.DictReader(fh))
        if csv_rows:
            gt_area_medians.append(statistics.median(float(r["Area_pixels"]) for r in csv_rows))
            gt_ar_medians.append(statistics.median(float(r["Aspect_Ratio"]) for r in csv_rows))
            gt_circ_medians.append(statistics.median(float(r["Circularity"]) for r in csv_rows))

        t0 = time.perf_counter()
        p_res = analyze_particle_image(
            manifest_item,
            raw_bytes,
            max_pixels=4_000_000,
            parameters={"calibration": None},
        )
        particle_latencies.append((time.perf_counter() - t0) * 1000.0)

        p_boxes = [
            (
                float(inst["bbox_px"]["x"]),
                float(inst["bbox_px"]["y"]),
                float(inst["bbox_px"]["width"]),
                float(inst["bbox_px"]["height"]),
            )
            for inst in p_res.get("instances", [])
        ]
        p_count = int(p_res.get("visible_particle_count", 0))
        p_match = greedy_iou_match(gt_boxes, p_boxes, iou_thresh=0.5)
        p_mask = _union_mask_from_particle_result(p_res, h, w)
        inter = int(np.count_nonzero(gt_union & p_mask))
        uni = int(np.count_nonzero(gt_union | p_mask))
        iou_u = inter / uni if uni > 0 else 0.0
        dice_u = (2.0 * inter) / max(
            1, int(np.count_nonzero(gt_union)) + int(np.count_nonzero(p_mask))
        )
        union_ious_p.append(iou_u)
        union_dices_p.append(dice_u)

        if p_res.get("instances"):
            pred_area_medians.append(
                statistics.median(float(i["area_px"]) for i in p_res["instances"])
            )
            pred_ar_medians.append(
                statistics.median(float(i["aspect_ratio"]) for i in p_res["instances"])
            )
            pred_circ_medians.append(
                statistics.median(float(i["circularity"]) for i in p_res["instances"])
            )

        particle_records.append(
            {
                "stem": stem,
                "stub_group": stub_group,
                "gt_count": gt_count,
                "pred_count": p_count,
                "count_error": p_count - gt_count,
                "rel_count_error": abs(p_count - gt_count) / max(1, gt_count),
                "abstained": bool(p_res.get("abstained", False)),
                "quality_flags": p_res.get("quality_flags", []),
                "union_mask_iou": round(iou_u, 4),
                "union_mask_dice": round(dice_u, 4),
                "det_precision": p_match["precision"],
                "det_recall": p_match["recall"],
                "det_f1": p_match["f1"],
                "det_fp": p_match["fp"],
                "det_fn": p_match["fn"],
            }
        )

        f1_val = float(p_match["f1"])
        note = (
            f"{stem} ({stub_group}): GT={gt_count}, Pred={p_count}, F1@0.5={f1_val:.3f}, "
            f"UnionIoU={iou_u:.3f}, Abstained={p_res.get('abstained')}"
        )
        if best_entry is None or f1_val > best_entry[0]:
            best_entry = (f1_val, img_path, gt_boxes, p_boxes, gt_union, note)
        if (
            worst_entry is None
            or (f1_val < worst_entry[0])
            or (bool(p_res.get("abstained")) and "Abstained=True" not in worst_entry[5])
        ):
            worst_entry = (f1_val, img_path, gt_boxes, p_boxes, gt_union, note)

        t1 = time.perf_counter()
        b_res = _analyze_single_image(
            manifest_item,
            raw_bytes,
            max_pixels=4_000_000,
            min_region_area_px=25,
            calibration=None,
        )
        baseline_latencies.append((time.perf_counter() - t1) * 1000.0)
        b_boxes = [
            (
                float(r["bbox_px"]["x"]),
                float(r["bbox_px"]["y"]),
                float(r["bbox_px"]["width"]),
                float(r["bbox_px"]["height"]),
            )
            for r in b_res.get("regions", [])
        ]
        b_count = int(b_res.get("detected_region_count", len(b_boxes)))
        b_match = greedy_iou_match(gt_boxes, b_boxes, iou_thresh=0.5)
        b_mask = _union_mask_from_baseline_regions(b_res.get("regions", []), h, w)
        b_inter = int(np.count_nonzero(gt_union & b_mask))
        b_uni = int(np.count_nonzero(gt_union | b_mask))
        union_ious_b.append(b_inter / b_uni if b_uni > 0 else 0.0)
        baseline_records.append(
            {
                "stem": stem,
                "stub_group": stub_group,
                "gt_count": gt_count,
                "pred_count": b_count,
                "count_error": b_count - gt_count,
                "rel_count_error": abs(b_count - gt_count) / max(1, gt_count),
                "abstained": False,
                "det_precision": b_match["precision"],
                "det_recall": b_match["recall"],
                "det_f1": b_match["f1"],
                "det_fp": b_match["fp"],
                "det_fn": b_match["fn"],
            }
        )

    overlay_paths: list[str] = []
    if best_entry is not None:
        im = cv2.imread(str(best_entry[1]), cv2.IMREAD_COLOR)
        if im is not None:
            out_best = overlays_dir / "track_a1_sem_best.png"
            _save_particle_overlay(
                im,
                gt_boxes=best_entry[2],
                pred_boxes=best_entry[3],
                title="Track A1 SEM Micrograph (Highest F1@0.5 Example)",
                subtitle=best_entry[5],
                out_path=out_best,
                gt_union_mask=best_entry[4],
            )
            overlay_paths.append(_rel_or_abs(out_best))
    if worst_entry is not None:
        im = cv2.imread(str(worst_entry[1]), cv2.IMREAD_COLOR)
        if im is not None:
            out_worst = overlays_dir / "track_a1_sem_failure.png"
            _save_particle_overlay(
                im,
                gt_boxes=worst_entry[2],
                pred_boxes=worst_entry[3],
                title="Track A1 SEM Micrograph (Failure / Dense Heap Example)",
                subtitle=worst_entry[5],
                out_path=out_worst,
                gt_union_mask=worst_entry[4],
            )
            overlay_paths.append(_rel_or_abs(out_worst))

    p_sum = _summarize_cv_track_records(particle_records, particle_latencies)
    p_sum["union_mask_iou"] = _bootstrap_ci_mean(union_ious_p)
    p_sum["union_mask_dice"] = _bootstrap_ci_mean(union_dices_p)
    b_sum = _summarize_cv_track_records(baseline_records, baseline_latencies)
    b_sum["union_mask_iou"] = _bootstrap_ci_mean(union_ious_b)

    return {
        "track_id": "Track_A1_Zenodo_SEM",
        "evidence_tier": "Tier_1_Public_Benchmark",
        "dataset_id": "zenodo_sem_particles_23498332",
        "status": "MEASURED",
        "independent_stub_groups": len({g for g, *_ in paired_stems}),
        "total_paired_images": len(paired_stems),
        "descriptor_comparison_pixels_note": (
            "GT CSV Area_pixels uses SAM binary pixel count; Circularity = 4*pi*Area/Perim^2; "
            "particle_inspection instances capped at 200 per item in returned list and use "
            "minAreaRect aspect_ratio."
        ),
        "morphology_medians_over_non_abstained_images": {
            "gt_area_px_median": round(statistics.median(gt_area_medians), 2)
            if gt_area_medians
            else 0.0,
            "pred_area_px_median": round(statistics.median(pred_area_medians), 2)
            if pred_area_medians
            else 0.0,
            "gt_aspect_ratio_median": round(statistics.median(gt_ar_medians), 3)
            if gt_ar_medians
            else 0.0,
            "pred_aspect_ratio_median": round(statistics.median(pred_ar_medians), 3)
            if pred_ar_medians
            else 0.0,
            "gt_circularity_median": round(statistics.median(gt_circ_medians), 3)
            if gt_circ_medians
            else 0.0,
            "pred_circularity_median": round(statistics.median(pred_circ_medians), 3)
            if pred_circ_medians
            else 0.0,
        },
        "models": {
            "particle-inspection@0.1.0": p_sum,
            "baseline-inspection@0.1.0": b_sum,
        },
        "per_image_particle": particle_records,
        "overlay_paths": overlay_paths,
    }


def _match_mahli_csv(img_path: Path, opt_root: Path) -> Path:
    parts = img_path.stem.split("_")
    target = parts[1] if len(parts) > 1 else parts[0]
    candidates = [
        opt_root / f"Grain size measurements/{target}Results.csv",
        opt_root / f"Grain size measurements/{target.replace('DRT', '')}Results.csv",
    ]
    for c in candidates:
        if c.is_file():
            return c
    raise FileNotFoundError(f"No matching CSV for {img_path.name}")


def run_track_a2_optical_grains(opt_root: Path, overlays_dir: Path) -> dict[str, Any]:
    if not opt_root.is_dir():
        return {"track_id": "Track_A2_Zenodo_Optical", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    img_paths = sorted((opt_root / "MAHLI images").glob("*.png"))
    particle_records: list[dict[str, Any]] = []
    baseline_records: list[dict[str, Any]] = []
    particle_latencies: list[float] = []
    baseline_latencies: list[float] = []
    total_outer_filtered = 0
    overlays: list[str] = []

    for idx, img_path in enumerate(img_paths):
        csv_path = _match_mahli_csv(img_path, opt_root)
        parsed = load_imagej_grain_csv(csv_path)
        total_outer_filtered += int(parsed["filtered_outer_boundary_rows"])
        gt_rows: list[dict[str, float]] = parsed["rows"]
        gt_boxes = [(r["bx"], r["by"], r["width"], r["height"]) for r in gt_rows]
        gt_count = len(gt_boxes)

        raw_bytes = img_path.read_bytes()
        sha = _sha256_bytes(raw_bytes)
        manifest_item = JobInputManifestItem(
            asset_id=f"mahli_{img_path.stem[:20]}",
            sha256=sha,
            mime_type="image/png",
            byte_size=len(raw_bytes),
        )

        t0 = time.perf_counter()
        p_res = analyze_particle_image(
            manifest_item, raw_bytes, max_pixels=4_000_000, parameters={"calibration": None}
        )
        particle_latencies.append((time.perf_counter() - t0) * 1000.0)
        p_boxes = [
            (
                float(i["bbox_px"]["x"]),
                float(i["bbox_px"]["y"]),
                float(i["bbox_px"]["width"]),
                float(i["bbox_px"]["height"]),
            )
            for i in p_res.get("instances", [])
        ]
        p_count = int(p_res.get("visible_particle_count", 0))
        p_match = greedy_iou_match(gt_boxes, p_boxes, iou_thresh=0.5)
        particle_records.append(
            {
                "image": img_path.name,
                "gt_count": gt_count,
                "pred_count": p_count,
                "count_error": p_count - gt_count,
                "rel_count_error": abs(p_count - gt_count) / max(1, gt_count),
                "abstained": bool(p_res.get("abstained", False)),
                "abstention_reasons": p_res.get("abstention_reasons", []),
                "quality_flags": p_res.get("quality_flags", []),
                "foreground_fraction": p_res.get("foreground_fraction"),
                "det_precision": p_match["precision"],
                "det_recall": p_match["recall"],
                "det_f1": p_match["f1"],
                "det_fp": p_match["fp"],
                "det_fn": p_match["fn"],
            }
        )

        if idx in (0, 2):
            im = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
            if im is not None:
                out_p = overlays_dir / f"track_a2_mahli_sample_{idx + 1}.png"
                _save_particle_overlay(
                    im,
                    gt_boxes=gt_boxes,
                    pred_boxes=p_boxes,
                    title=f"Track A2 MAHLI Outcrop ({img_path.name[:42]})",
                    subtitle=(
                        f"GT_ROIs={gt_count}, Pred={p_count}, F1@0.5={p_match['f1']:.3f}, "
                        f"FG={p_res.get('foreground_fraction')}, Abstained={p_res.get('abstained')}"
                    ),
                    out_path=out_p,
                )
                overlays.append(_rel_or_abs(out_p))

        t1 = time.perf_counter()
        b_res = _analyze_single_image(
            manifest_item,
            raw_bytes,
            max_pixels=4_000_000,
            min_region_area_px=25,
            calibration=None,
        )
        baseline_latencies.append((time.perf_counter() - t1) * 1000.0)
        b_boxes = [
            (
                float(r["bbox_px"]["x"]),
                float(r["bbox_px"]["y"]),
                float(r["bbox_px"]["width"]),
                float(r["bbox_px"]["height"]),
            )
            for r in b_res.get("regions", [])
        ]
        b_count = int(b_res.get("detected_region_count", len(b_boxes)))
        b_match = greedy_iou_match(gt_boxes, b_boxes, iou_thresh=0.5)
        baseline_records.append(
            {
                "image": img_path.name,
                "gt_count": gt_count,
                "pred_count": b_count,
                "count_error": b_count - gt_count,
                "rel_count_error": abs(b_count - gt_count) / max(1, gt_count),
                "abstained": False,
                "det_precision": b_match["precision"],
                "det_recall": b_match["recall"],
                "det_f1": b_match["f1"],
                "det_fp": b_match["fp"],
                "det_fn": b_match["fn"],
            }
        )

    return {
        "track_id": "Track_A2_Zenodo_Optical",
        "evidence_tier": "Tier_1_Public_Benchmark",
        "dataset_id": "zenodo_optical_grains_12572878",
        "status": "MEASURED",
        "independent_outcrop_groups": len(img_paths),
        "total_images": len(img_paths),
        "outer_imagej_boundary_rows_filtered": total_outer_filtered,
        "models": {
            "particle-inspection@0.1.0": _summarize_cv_track_records(
                particle_records, particle_latencies
            ),
            "baseline-inspection@0.1.0": _summarize_cv_track_records(
                baseline_records, baseline_latencies
            ),
        },
        "per_image_particle": particle_records,
        "overlay_paths": overlays,
    }


def run_track_b_quality_gate(sem_root: Path, opt_root: Path) -> dict[str, Any]:
    real_imgs = sorted(sem_root.glob("micrographs/*/*.jpg")) + sorted(
        sem_root.glob("micrographs/*/*.tif")
    )
    real_imgs += sorted((opt_root / "MAHLI images").glob("*.png"))
    if not real_imgs:
        return {"track_id": "Track_B_QualityGate", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    conditions = [
        "clean",
        "lighting_bright",
        "lighting_dark",
        "defocus_blur",
        "camera_noise",
        "jpeg_compression",
        "distance_scale",
        "perspective_tilt",
    ]
    rng = np.random.default_rng(42)
    per_condition: dict[str, dict[str, Any]] = {}
    for cond in conditions:
        verdicts: dict[str, int] = {"pass": 0, "warn": 0, "fail": 0}
        abstained_defect_sep = 0
        sharpness_vals: list[float] = []
        lat_ms: list[float] = []
        for p in real_imgs:
            bgr = cv2.imread(str(p), cv2.IMREAD_COLOR)
            if bgr is None:
                continue
            probe = bgr if cond == "clean" else _apply_robustness_perturbation(bgr, cond, rng)
            t0 = time.perf_counter()
            sep = classify_quality_vs_defect_separation(probe)
            lat_ms.append((time.perf_counter() - t0) * 1000.0)
            v = str(sep["capture_quality_verdict"])
            verdicts[v] = verdicts.get(v, 0) + 1
            if sep["is_capture_quality_failure"]:
                abstained_defect_sep += 1
            m = sep.get("metrics", {})
            if isinstance(m, dict) and "laplacian_var" in m:
                sharpness_vals.append(float(m["laplacian_var"]))
        n_total = sum(verdicts.values())
        ci_fail = _wilson_ci_95(abstained_defect_sep, n_total)
        per_condition[cond] = {
            "total_evaluated": n_total,
            "verdict_counts": verdicts,
            "abstention_rate": round(abstained_defect_sep / max(1, n_total), 4),
            "abstention_ci95": ci_fail,
            "median_sharpness_variance": round(statistics.median(sharpness_vals), 2)
            if sharpness_vals
            else 0.0,
            "p95_latency_ms": _percentile(lat_ms, 95.0),
        }

    return {
        "track_id": "Track_B_QualityGate",
        "evidence_tier": "Tier_1_Public_Benchmark",
        "status": "MEASURED",
        "source_images_count": len(real_imgs),
        "conditions": per_condition,
    }


def _save_tier0_anom_seg_overlay(
    seg_bgr: np.ndarray,
    gt_boxes: list[tuple[float, float, float, float]],
    pred_boxes: list[tuple[float, float, float, float]],
    anom_bgr: np.ndarray,
    anom_score: float,
    out_path: Path,
) -> None:
    s_vis = cv2.resize(seg_bgr, (256, 256), interpolation=cv2.INTER_NEAREST)
    for x, y, w, h in gt_boxes:
        cv2.rectangle(
            s_vis, (int(x * 2), int(y * 2)), (int((x + w) * 2), int((y + h) * 2)), (0, 220, 120), 2
        )
    for x, y, w, h in pred_boxes:
        cv2.rectangle(
            s_vis, (int(x * 2), int(y * 2)), (int((x + w) * 2), int((y + h) * 2)), (30, 80, 255), 2
        )
    a_vis = cv2.resize(anom_bgr, (256, 256), interpolation=cv2.INTER_NEAREST)
    panel = np.hstack([s_vis, a_vis])
    banner = np.full((52, panel.shape[1], 3), (18, 28, 45), dtype=np.uint8)
    cv2.putText(
        banner,
        f"Track C Tier-0 Eng Check: Left=U-Net Det/Seg | Right=Anomaly (score={anom_score:.3f})",
        (10, 32),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.44,
        (240, 248, 255),
        1,
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), np.vstack([banner, panel]))


def _benchmark_onnx_latency_and_providers(
    artifact_path: Path,
    artifact_sha256: str,
    architecture: str,
    sample_image_path: Path,
) -> tuple[dict[str, Any], dict[str, Any]]:
    spec = ARCHITECTURE_SPECS[architecture]
    lat_cpu: list[float] = []
    t0 = time.perf_counter()
    pred0 = predict_with_weights(artifact_path, artifact_sha256, sample_image_path)
    cold_ms = (time.perf_counter() - t0) * 1000.0
    for _ in range(15):
        t1 = time.perf_counter()
        _ = predict_with_weights(artifact_path, artifact_sha256, sample_image_path)
        lat_cpu.append((time.perf_counter() - t1) * 1000.0)

    providers_avail = ort.get_available_providers()
    coreml_probe: dict[str, Any] = {
        "available": "CoreMLExecutionProvider" in providers_avail,
        "is_onnx": bool(spec["is_onnx"]),
    }
    if bool(spec["is_onnx"]) and coreml_probe["available"]:
        try:
            sess = ort.InferenceSession(
                artifact_path.read_bytes(), providers=["CoreMLExecutionProvider"]
            )
            coreml_probe["session_providers"] = sess.get_providers()
        except Exception as exc:
            coreml_probe["error"] = str(exc)

    return {
        "cold_ms": round(cold_ms, 3),
        "warm_p50_ms": _percentile(lat_cpu, 50.0),
        "warm_p95_ms": _percentile(lat_cpu, 95.0),
        "input_shape": spec.get("input_shape") or [spec.get("feature_dim")],
        "sample_output_keys": sorted(pred0.keys()),
        "coreml_probe": coreml_probe,
    }, pred0


def _build_classification_tier0_samples(root: Path) -> tuple[list[dict[str, Any]], np.ndarray]:
    rng = np.random.default_rng(77)
    classes = [
        ("silica", (195, 195, 200)),
        ("basalt", (45, 50, 58)),
        ("ochre", (35, 125, 215)),
    ]
    splits = [("train", 12), ("val", 6), ("test", 6)]
    samples: list[dict[str, Any]] = []
    first_test_bgr: np.ndarray | None = None
    idx = 0
    for split, n_per_class in splits:
        for grp_i in range(n_per_class):
            for cls_name, color in classes:
                img = np.full((64, 64, 3), 24, dtype=np.uint8)
                cy = int(20 + (grp_i % 3) * 10)
                cx = int(20 + ((grp_i // 3) % 3) * 10)
                cv2.circle(img, (cx, cy), 14, color, -1)
                noise = rng.normal(0, 5, size=img.shape)
                img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
                p = root / f"cls_{idx}.png"
                cv2.imwrite(str(p), img)
                if split == "test" and first_test_bgr is None:
                    first_test_bgr = img.copy()
                samples.append(
                    {
                        "asset_id": f"cls_ast_{idx}",
                        "split": split,
                        "label": cls_name,
                        "annotation_type": "classification",
                        "path": str(p),
                        "asset_sha256": _sha256_bytes(p.read_bytes()),
                        "acquisition_group_key": f"grp_cls_{split}_{grp_i}_{cls_name}",
                    }
                )
                idx += 1
    assert first_test_bgr is not None
    return samples, first_test_bgr


def _build_spatial_tier0_samples(
    root: Path, *, problem_type: str
) -> tuple[list[dict[str, Any]], np.ndarray, list[tuple[float, float, float, float]]]:
    rng = np.random.default_rng(88)
    layout_specs = [
        (
            "train",
            0,
            [(14, 14, 30, 30, (30, 30, 235), "ore"), (74, 72, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "train",
            1,
            [(18, 72, 30, 30, (30, 30, 235), "ore"), (72, 16, 32, 32, (235, 60, 20), "void")],
        ),
        (
            "train",
            2,
            [(44, 16, 32, 32, (30, 30, 235), "ore"), (16, 46, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "train",
            3,
            [(74, 44, 32, 32, (30, 30, 235), "ore"), (20, 18, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "val",
            4,
            [(16, 20, 30, 30, (30, 30, 235), "ore"), (72, 70, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "val",
            5,
            [(72, 20, 30, 30, (30, 30, 235), "ore"), (16, 72, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "test",
            6,
            [(20, 68, 30, 30, (30, 30, 235), "ore"), (70, 20, 32, 32, (235, 60, 20), "void")],
        ),
        (
            "test",
            7,
            [(18, 18, 32, 32, (30, 30, 235), "ore"), (72, 70, 30, 30, (235, 60, 20), "void")],
        ),
    ]
    samples: list[dict[str, Any]] = []
    first_test_bgr: np.ndarray | None = None
    first_test_boxes: list[tuple[float, float, float, float]] = []
    for split, idx, box_defs in layout_specs:
        img = np.full((128, 128, 3), 24, dtype=np.uint8)
        boxes_out: list[dict[str, Any]] = []
        inst_out: list[dict[str, Any]] = []
        for x, y, w, h, color, lbl in box_defs:
            cv2.rectangle(img, (x, y), (x + w, y + h), color, -1)
            boxes_out.append({"x": x, "y": y, "width": w, "height": h, "label": lbl})
            inst_out.append(
                {
                    "label": lbl,
                    "polygons": [
                        [
                            [float(x), float(y)],
                            [float(x + w), float(y)],
                            [float(x + w), float(y + h)],
                            [float(x), float(y + h)],
                        ]
                    ],
                }
            )
        noise = rng.normal(0, 3, size=img.shape)
        img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
        p = root / f"sp_{problem_type}_{idx}.png"
        cv2.imwrite(str(p), img)
        if split == "test" and first_test_bgr is None:
            first_test_bgr = img.copy()
            first_test_boxes = [
                (float(b["x"]), float(b["y"]), float(b["width"]), float(b["height"]))
                for b in boxes_out
            ]
        samples.append(
            {
                "asset_id": f"sp_{problem_type}_{idx}",
                "split": split,
                "label": box_defs[0][5],
                "annotation_type": "bbox" if problem_type == "detection" else "polygon",
                "path": str(p),
                "asset_sha256": _sha256_bytes(p.read_bytes()),
                "acquisition_group_key": f"grp_{problem_type}_{idx}",
                "spatial_targets": {"boxes": boxes_out}
                if problem_type == "detection"
                else {"boxes": boxes_out, "instances": inst_out},
            }
        )
    assert first_test_bgr is not None
    return samples, first_test_bgr, first_test_boxes


def run_track_c_ml_baselines(overlays_dir: Path) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="cip_p59_ml_") as tmp:
        tmp_dir = Path(tmp)
        cls_samples, cls_bgr = _build_classification_tier0_samples(tmp_dir)
        det_samples, _det_bgr, _det_boxes = _build_spatial_tier0_samples(
            tmp_dir, problem_type="detection"
        )
        seg_samples, seg_bgr, seg_gt_boxes = _build_spatial_tier0_samples(
            tmp_dir, problem_type="segmentation"
        )

        # Anomaly dataset
        anom_samples: list[dict[str, Any]] = []
        anom_test_bgr: np.ndarray | None = None
        rng = np.random.default_rng(99)
        for split, count_n, count_a in [("train", 6, 0), ("val", 3, 3), ("test", 3, 3)]:
            for i in range(count_n):
                yy, xx = np.mgrid[0:128, 0:128]
                grid = (((xx // 8) + (yy // 8)) % 2).astype(np.float32) * 50.0 + 110.0
                noise = rng.normal(0.0, 5.0, size=(128, 128)).astype(np.float32)
                img = cv2.merge(
                    [
                        np.clip(grid + noise, 0, 255).astype(np.uint8),
                        np.clip(grid + 15.0 + noise, 0, 255).astype(np.uint8),
                        np.clip(grid + 5.0 + noise, 0, 255).astype(np.uint8),
                    ]
                )
                p = tmp_dir / f"anom_{split}_n_{i}.png"
                cv2.imwrite(str(p), img)
                anom_samples.append(
                    {
                        "asset_id": f"anom_{split}_n_{i}",
                        "split": split,
                        "label": "normal",
                        "annotation_type": "anomaly_label",
                        "path": str(p),
                        "asset_sha256": _sha256_bytes(p.read_bytes()),
                        "acquisition_group_key": f"grp_anom_{split}_n_{i}",
                    }
                )
            for i in range(count_a):
                yy, xx = np.mgrid[0:128, 0:128]
                grid = (((xx // 8) + (yy // 8)) % 2).astype(np.float32) * 50.0 + 110.0
                noise = rng.normal(0.0, 5.0, size=(128, 128)).astype(np.float32)
                img = cv2.merge(
                    [
                        np.clip(grid + noise, 0, 255).astype(np.uint8),
                        np.clip(grid + 15.0 + noise, 0, 255).astype(np.uint8),
                        np.clip(grid + 5.0 + noise, 0, 255).astype(np.uint8),
                    ]
                )
                cv2.rectangle(img, (48, 48), (96, 96), (25, 35, 245), -1)
                p = tmp_dir / f"anom_{split}_a_{i}.png"
                cv2.imwrite(str(p), img)
                if split == "test" and anom_test_bgr is None:
                    anom_test_bgr = img.copy()
                anom_samples.append(
                    {
                        "asset_id": f"anom_{split}_a_{i}",
                        "split": split,
                        "label": "anomalous",
                        "annotation_type": "anomaly_label",
                        "path": str(p),
                        "asset_sha256": _sha256_bytes(p.read_bytes()),
                        "acquisition_group_key": f"grp_anom_{split}_a_{i}",
                    }
                )

        # Regression dataset
        reg_samples: list[dict[str, Any]] = []
        reg_bgr: np.ndarray | None = None
        for split, vals in [
            ("train", [10, 20, 30, 40, 50, 60, 70, 80]),
            ("val", [15, 35, 55, 75]),
            ("test", [25, 45, 65]),
        ]:
            for i, tv in enumerate(vals):
                yy, xx = np.mgrid[0:128, 0:128]
                checker = (((xx // 6) + (yy // 6)) % 2).astype(np.float32) * 35.0
                base = 40.0 + float(tv) * 1.6
                noise = rng.normal(0.0, 2.5, size=(128, 128)).astype(np.float32)
                img = cv2.merge(
                    [
                        np.clip(45.0 + checker + noise, 0, 255).astype(np.uint8),
                        np.clip(base + checker * 0.5 + noise, 0, 255).astype(np.uint8),
                        np.clip(base + checker * 0.8 + noise, 0, 255).astype(np.uint8),
                    ]
                )
                p = tmp_dir / f"reg_{split}_{i}.png"
                cv2.imwrite(str(p), img)
                if split == "test" and reg_bgr is None:
                    reg_bgr = img.copy()
                reg_samples.append(
                    {
                        "asset_id": f"reg_{split}_{i}",
                        "split": split,
                        "label": "intensity_pct",
                        "annotation_type": "regression_target",
                        "numeric_target": float(tv),
                        "target_variable": "intensity_pct",
                        "target_unit": "%",
                        "path": str(p),
                        "asset_sha256": _sha256_bytes(p.read_bytes()),
                        "acquisition_group_key": f"grp_reg_{split}_{i}",
                    }
                )

        assert anom_test_bgr is not None and reg_bgr is not None
        snap_cls = _sha256_bytes(b"p59-tier0-cls")
        runs_cfg: list[tuple[str, str, list[dict[str, Any]], dict[str, Any], np.ndarray]] = [
            (
                "classical_logreg_features",
                "classification",
                cls_samples,
                {"epochs": 25, "seed": 42},
                cls_bgr,
            ),
            (
                "classical_mlp_features",
                "classification",
                cls_samples,
                {"epochs": 30, "seed": 42},
                cls_bgr,
            ),
            (
                "classical_logreg_onnx",
                "classification",
                cls_samples,
                {"epochs": 25, "seed": 42},
                cls_bgr,
            ),
            (
                "classical_multiscale_mlp_onnx",
                "classification",
                cls_samples,
                {"epochs": 30, "seed": 42},
                cls_bgr,
            ),
            (
                "compact_conv_image_onnx",
                "classification",
                cls_samples,
                {"epochs": 10, "batch_size": 8, "learning_rate": 0.08, "seed": 42},
                cls_bgr,
            ),
            (
                "compact_grid_detector_onnx",
                "detection",
                det_samples,
                {
                    "epochs": 6,
                    "batch_size": 2,
                    "learning_rate": 0.08,
                    "train_augment": False,
                    "seed": 42,
                },
                seg_bgr,
            ),
            (
                "compact_unet_instance_seg_onnx",
                "segmentation",
                seg_samples,
                {
                    "epochs": 6,
                    "batch_size": 2,
                    "learning_rate": 0.08,
                    "train_augment": False,
                    "seed": 42,
                },
                seg_bgr,
            ),
            (
                "normal_patch_memory_anomaly_onnx",
                "anomaly",
                anom_samples,
                {"anomaly_quantile": 0.95, "anomaly_abstain_margin": 0.05},
                anom_test_bgr,
            ),
            (
                "compact_visual_regressor_onnx",
                "regression",
                reg_samples,
                {"epochs": 25, "learning_rate": 0.08, "conv_channels": 6, "seed": 42},
                reg_bgr,
            ),
        ]

        results: dict[str, Any] = {}
        seg_pred_boxes: list[tuple[float, float, float, float]] = []
        anom_pred_score = 0.0
        for arch, ptype, smp, hp, _probe_bgr in runs_cfg:
            spec = ARCHITECTURE_SPECS[arch]
            ext = ".onnx" if spec["is_onnx"] else ".json"
            art_path = tmp_dir / f"{arch}{ext}"
            manifest = {
                "training_job_id": f"p59_{arch}",
                "architecture": arch,
                "problem_type": ptype,
                "preprocessing_version": spec["feature_extractor"],
                "dataset_snapshot_sha256": snap_cls,
                "artifact_path": str(art_path),
                "hyperparameters": hp,
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 120},
                "samples": smp,
            }
            res = run_training_pipeline(manifest)
            art_bytes = art_path.read_bytes()
            art_sha = _sha256_bytes(art_bytes)
            probe_img_path = next(Path(str(s["path"])) for s in smp if s["split"] == "test")
            lat_info, pred0 = _benchmark_onnx_latency_and_providers(
                art_path, art_sha, arch, probe_img_path
            )

            if arch == "compact_unet_instance_seg_onnx":
                seg_instances = (pred0.get("segmentation") or {}).get("instances") or []
                seg_pred_boxes = [
                    (
                        float(d["bbox"]["x"]),
                        float(d["bbox"]["y"]),
                        float(d["bbox"]["width"]),
                        float(d["bbox"]["height"]),
                    )
                    for d in seg_instances
                ]
            elif arch == "normal_patch_memory_anomaly_onnx":
                anom_pred_score = float(((pred0.get("anomaly") or {}).get("anomaly_score")) or 0.0)

            results[arch] = {
                "architecture": arch,
                "task_type": ptype,
                "family": spec["family"],
                "preprocessing_contract": spec["feature_extractor"],
                "artifact_sha256": art_sha,
                "artifact_bytes": len(art_bytes),
                "backend_used": res.get("backend_used"),
                "validation_metrics": res.get("validation_metrics"),
                "test_evaluation": res.get("test_evaluation"),
                "latency_and_providers": lat_info,
                "peak_rss_mb": res.get("resource_usage", {}).get(
                    "peak_rss_mb", get_process_rss_mb()
                ),
            }

        overlay_p = overlays_dir / "track_c_tier0_anomaly_seg.png"
        _save_tier0_anom_seg_overlay(
            seg_bgr,
            seg_gt_boxes,
            seg_pred_boxes,
            anom_test_bgr,
            anom_pred_score,
            overlay_p,
        )

    return {
        "track_id": "Track_C_Tier0_ML_Baselines",
        "evidence_tier": "Tier_0_Engineering_Verification",
        "status": "MEASURED",
        "pretrained_mobilenet_status": "NOT_TESTED_NO_LOCAL_IMAGENET_WEIGHTS",
        "architectures": results,
        "overlay_paths": [_rel_or_abs(overlay_p)],
    }


def _generate_synthetic_video_sequence(
    scenario: str, *, num_frames: int = 30, w: int = 640, h: int = 480
) -> list[dict[str, Any]]:
    """Generate deterministic frames + exact per-object GT boxes for Track D."""
    frames: list[dict[str, Any]] = []
    # Three objects with distinct sizes & trajectories
    objs = [
        {
            "gt_id": 1,
            "x0": 80.0,
            "y0": 140.0,
            "vx": 9.0,
            "vy": 1.0,
            "bw": 56.0,
            "bh": 56.0,
            "color": (40, 40, 210),
        },
        {
            "gt_id": 2,
            "x0": 480.0,
            "y0": 160.0,
            "vx": -9.0,
            "vy": -0.5,
            "bw": 54.0,
            "bh": 54.0,
            "color": (210, 60, 40),
        },
        {
            "gt_id": 3,
            "x0": 260.0,
            "y0": 320.0,
            "vx": 3.0,
            "vy": -2.0,
            "bw": 60.0,
            "bh": 52.0,
            "color": (50, 170, 55),
        },
    ]
    if scenario == "nominal_flow":
        objs[1]["y0"] = 300.0
        objs[1]["vx"] = -7.0
        objs[2]["y0"] = 220.0
        objs[2]["vy"] = 0.0

    for t in range(num_frames):
        bg = np.full((h, w, 3), 225, dtype=np.uint8)
        gt_boxes: list[dict[str, Any]] = []
        for o in objs:
            cx = o["x0"] + o["vx"] * t
            cy = o["y0"] + o["vy"] * t
            x1 = int(round(max(20, min(w - o["bw"] - 20, cx))))
            y1 = int(round(max(20, min(h - o["bh"] - 20, cy))))
            bw_i = int(o["bw"])
            bh_i = int(o["bh"])
            cv2.ellipse(
                bg,
                (x1 + bw_i // 2, y1 + bh_i // 2),
                (bw_i // 2, bh_i // 2),
                0,
                0,
                360,
                o["color"],
                -1,
            )
            gt_boxes.append(
                {"gt_id": o["gt_id"], "bbox_xywh": (float(x1), float(y1), float(bw_i), float(bh_i))}
            )

        if scenario == "fast_pan_and_blur_burst" and 12 <= t <= 16:
            bg = cv2.GaussianBlur(bg, (31, 31), 11.0)

        ok, enc = cv2.imencode(".png", bg)
        assert ok
        frames.append(
            {
                "t": t,
                "ts_ms": 1765810000000.0 + t * 100.0,
                "png_bytes": enc.tobytes(),
                "bgr": bg,
                "gt": gt_boxes,
            }
        )
    return frames


def compute_tracking_metrics(
    frames_gt: list[list[dict[str, Any]]],
    frames_pred: list[list[dict[str, Any]]],
    *,
    iou_thresh: float = 0.3,
) -> dict[str, Any]:
    """Compute MOTA, IDF1, ID switches, and fragmentation across sequences."""
    total_gt = 0
    total_fp = 0
    total_fn = 0
    id_switches = 0
    gt_last_pred: dict[int, int] = {}
    gt_matched_count: dict[int, int] = defaultdict(int)
    pred_matched_count: dict[int, int] = defaultdict(int)
    pair_counts: dict[tuple[int, int], int] = defaultdict(int)
    gt_id_frames: dict[int, int] = defaultdict(int)
    pred_id_frames: dict[int, int] = defaultdict(int)

    for g_list, p_list in zip(frames_gt, frames_pred, strict=True):
        total_gt += len(g_list)
        for g in g_list:
            gt_id_frames[int(g["gt_id"])] += 1
        for p in p_list:
            pred_id_frames[int(p["pred_id"])] += 1

        if not g_list and not p_list:
            continue
        if not g_list:
            total_fp += len(p_list)
            continue
        if not p_list:
            total_fn += len(g_list)
            continue

        iou_m = np.zeros((len(g_list), len(p_list)), dtype=np.float64)
        for i, g in enumerate(g_list):
            for j, p in enumerate(p_list):
                iou_m[i, j] = _bbox_iou_xywh(g["bbox_xywh"], p["bbox_xywh"])
        r_i, c_i = linear_sum_assignment(1.0 - iou_m)
        matched_g: set[int] = set()
        matched_p: set[int] = set()
        for r_val, c_val in zip(r_i.tolist(), c_i.tolist(), strict=True):
            if float(iou_m[r_val, c_val]) >= iou_thresh:
                gid = int(g_list[r_val]["gt_id"])
                pid = int(p_list[c_val]["pred_id"])
                matched_g.add(r_val)
                matched_p.add(c_val)
                if gid in gt_last_pred and gt_last_pred[gid] != pid:
                    id_switches += 1
                gt_last_pred[gid] = pid
                gt_matched_count[gid] += 1
                pred_matched_count[pid] += 1
                pair_counts[(gid, pid)] += 1
        total_fp += len(p_list) - len(matched_p)
        total_fn += len(g_list) - len(matched_g)

    mota = 1.0 - ((total_fp + total_fn + id_switches) / max(1, total_gt))
    # Optimal ID bijection for IDF1
    gids = sorted(gt_id_frames.keys())
    pids = sorted(pred_id_frames.keys())
    idtp = 0
    if gids and pids:
        profit = np.zeros((len(gids), len(pids)), dtype=np.float64)
        for i, gid in enumerate(gids):
            for j, pid in enumerate(pids):
                profit[i, j] = float(pair_counts.get((gid, pid), 0))
        ri, ci = linear_sum_assignment(-profit)
        idtp = sum(int(profit[r_v, c_v]) for r_v, c_v in zip(ri.tolist(), ci.tolist(), strict=True))
    denom = sum(gt_id_frames.values()) + sum(pred_id_frames.values())
    idf1 = (2.0 * idtp / denom) if denom > 0 else 0.0
    tp_total = total_gt - total_fn
    return {
        "idf1": round(idf1, 4),
        "mota": round(mota, 4),
        "det_precision": round(tp_total / max(1, tp_total + total_fp), 4),
        "det_recall": round(tp_total / max(1, total_gt), 4),
        "id_switches": id_switches,
        "unique_gt_objects": len(gids),
        "unique_pred_track_ids": len(pids),
        "unique_count_error": len(pids) - len(gids),
    }


def run_track_d_live_tracking(overlays_dir: Path) -> dict[str, Any]:
    engine = LiveInferenceEngine(max_pixels=2_000_000, max_sessions=8)
    scenarios = ["nominal_flow", "crossing_occlusion", "fast_pan_and_blur_burst"]
    packs = ["particle-inspection", "baseline-inspection"]

    results: dict[str, Any] = {}
    saved_overlay = False
    overlay_rel: str | None = None

    for pack_id in packs:
        scen_results: dict[str, Any] = {}
        for scen in scenarios:
            frames = _generate_synthetic_video_sequence(scen, num_frames=30)
            frames_gt = [f["gt"] for f in frames]
            frames_pred: list[list[dict[str, Any]]] = []
            latencies_ms: list[float] = []
            abstained_frames = 0
            parity_count_diffs: list[int] = []
            last_session_agg: dict[str, Any] = {}

            sid = f"p59_{pack_id}_{scen}"
            for f in frames:
                header = {
                    "schema_version": "live.frame.v1",
                    "session_id": sid,
                    "stream_id": f"str_{sid}",
                    "seq": f["t"] + 1,
                    "capture_ts_ms": f["ts_ms"],
                    "monotonic_ms": float((f["t"] + 1) * 100),
                    "width": 640,
                    "height": 480,
                    "rotation_deg": 0,
                    "mime_type": "image/png",
                    "task_pack_id": pack_id,
                    "task_pack_version": "0.1.0",
                }
                t0 = time.perf_counter()
                out = engine.process_frame(
                    header,
                    f["png_bytes"],
                    parameters={
                        "counting_semantics": "stationary_bench",
                        "min_particle_area_px": 25,
                    },
                )
                latencies_ms.append((time.perf_counter() - t0) * 1000.0)
                if bool(out.get("abstained", False)):
                    abstained_frames += 1
                last_session_agg = dict(out.get("session_aggregate") or {})
                curr_dets = (out.get("current_frame") or {}).get("detections", [])

                preds_this: list[dict[str, Any]] = []
                for idx_d, det in enumerate(curr_dets):
                    bn = det.get("bbox_norm") or [0.0, 0.0, 0.0, 0.0]
                    tid = det.get("track_id")
                    pid = int(tid) if tid is not None else -(idx_d + 1)
                    preds_this.append(
                        {
                            "pred_id": pid,
                            "bbox_xywh": (
                                float(bn[0]) * 640.0,
                                float(bn[1]) * 480.0,
                                float(bn[2]) * 640.0,
                                float(bn[3]) * 480.0,
                            ),
                        }
                    )
                frames_pred.append(preds_this)

                # Batch vs live parity check on frame 5 & 20
                if f["t"] in (5, 20):
                    raw_b = f["png_bytes"]
                    m_item = JobInputManifestItem(
                        asset_id=f"parity_{f['t']}",
                        sha256=_sha256_bytes(raw_b),
                        mime_type="image/png",
                        byte_size=len(raw_b),
                    )
                    if pack_id == "particle-inspection":
                        b_out = analyze_particle_image(
                            m_item,
                            raw_b,
                            max_pixels=2_000_000,
                            parameters={"min_particle_area_px": 25},
                        )
                        b_cnt = int(b_out.get("visible_particle_count", 0))
                    else:
                        b_out = _analyze_single_image(
                            m_item, raw_b, max_pixels=2_000_000, min_region_area_px=25
                        )
                        b_cnt = int(
                            b_out.get("detected_region_count", len(b_out.get("regions", [])))
                        )
                    parity_count_diffs.append(abs(len(curr_dets) - b_cnt))

            summary = engine.get_session_summary(sid) or {}
            engine.close_session(sid)
            t_metrics = compute_tracking_metrics(frames_gt, frames_pred, iou_thresh=0.3)
            warm_lat = latencies_ms[1:] if len(latencies_ms) > 1 else latencies_ms
            mean_ms = float(np.mean(warm_lat)) if warm_lat else 0.0
            scen_results[scen] = {
                "frames": len(frames),
                "tracking": t_metrics,
                "abstained_frames": abstained_frames,
                "live_batch_count_diff_max": max(parity_count_diffs) if parity_count_diffs else 0,
                "cold_ms": round(latencies_ms[0], 3) if latencies_ms else 0.0,
                "warm_p50_ms": _percentile(warm_lat, 50.0),
                "warm_p95_ms": _percentile(warm_lat, 95.0),
                "inference_fps": round(1000.0 / mean_ms, 2) if mean_ms > 0.0 else 0.0,
                "session_unique_count": summary.get(
                    "unique_session_count", last_session_agg.get("unique_session_count")
                ),
            }

            if (
                not saved_overlay
                and scen == "crossing_occlusion"
                and pack_id == "particle-inspection"
            ):
                f_mid = frames[18]
                vis = f_mid["bgr"].copy()
                for g in frames_gt[18]:
                    gx, gy, gw, gh = g["bbox_xywh"]
                    cv2.rectangle(
                        vis, (int(gx), int(gy)), (int(gx + gw), int(gy + gh)), (0, 220, 120), 2
                    )
                for p in frames_pred[18]:
                    px, py, pw, ph = p["bbox_xywh"]
                    cv2.rectangle(
                        vis, (int(px), int(py)), (int(px + pw), int(py + ph)), (30, 80, 255), 2
                    )
                    cv2.putText(
                        vis,
                        f"ID:{p['pred_id']}",
                        (int(px), max(14, int(py) - 4)),
                        cv2.FONT_HERSHEY_SIMPLEX,
                        0.5,
                        (30, 80, 255),
                        2,
                    )
                out_trk = overlays_dir / "track_d_tracking_overlay.png"
                banner = np.full((52, vis.shape[1], 3), (18, 28, 45), dtype=np.uint8)
                banner_txt = (
                    f"Track D Synth Crossing (Frame 18): IDF1={t_metrics['idf1']} "
                    f"MOTA={t_metrics['mota']} IDSW={t_metrics['id_switches']}"
                )
                cv2.putText(
                    banner,
                    banner_txt,
                    (12, 32),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.5,
                    (240, 248, 255),
                    1,
                )
                out_trk.parent.mkdir(parents=True, exist_ok=True)
                cv2.imwrite(str(out_trk), np.vstack([banner, vis]))
                saved_overlay = True
                overlay_rel = _rel_or_abs(out_trk)

        results[pack_id] = scen_results

    return {
        "track_id": "Track_D_Live_Video_Tracking",
        "evidence_tier": "Tier_0_Engineering_Verification",
        "status": "MEASURED",
        "packs": results,
        "overlay_paths": [overlay_rel] if overlay_rel else [],
    }


def _build_flat_summary_rows(report: dict[str, Any]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    tracks = report.get("tracks", {})

    for key in ("track_a1_sem", "track_a2_optical"):
        tr = tracks.get(key) or {}
        if tr.get("status") != "MEASURED":
            continue
        for model_id, m in tr.get("models", {}).items():
            rows.append(
                {
                    "track": tr["track_id"],
                    "evidence_tier": tr["evidence_tier"],
                    "model_or_pack": model_id,
                    "dataset": tr["dataset_id"],
                    "primary_metric_1": f"count_mae={m['count_mae']}",
                    "primary_metric_2": f"det_f1_iou50={m['det_f1_iou50']['mean']}",
                    "abstention_rate": m["abstention_rate"],
                    "warm_p95_ms": m["latency_warm_p95_ms"],
                }
            )

    tc = tracks.get("track_c_ml") or {}
    if tc.get("status") == "MEASURED":
        for arch, a_res in tc.get("architectures", {}).items():
            ev = (a_res.get("test_evaluation") or {}).get("metrics") or {}
            lat = a_res.get("latency_and_providers") or {}
            m1 = f"f1={ev.get('macro_f1', ev.get('f1', ev.get('auroc', ev.get('mae', 'n/a'))))}"
            m2_val = ev.get(
                "accuracy",
                ev.get("map_50_95", ev.get("mean_mask_iou", ev.get("r2", "n/a"))),
            )
            m2 = f"acc={m2_val}"
            rows.append(
                {
                    "track": tc["track_id"],
                    "evidence_tier": tc["evidence_tier"],
                    "model_or_pack": arch,
                    "dataset": f"tier0_{a_res['task_type']}",
                    "primary_metric_1": m1,
                    "primary_metric_2": m2,
                    "abstention_rate": ev.get("abstention_rate", 0.0),
                    "warm_p95_ms": lat.get("warm_p95_ms", 0.0),
                }
            )

    td = tracks.get("track_d_live") or {}
    if td.get("status") == "MEASURED":
        for pack_id, scens in td.get("packs", {}).items():
            for scen, sr in scens.items():
                tm = sr["tracking"]
                rows.append(
                    {
                        "track": td["track_id"],
                        "evidence_tier": td["evidence_tier"],
                        "model_or_pack": f"{pack_id}:{scen}",
                        "dataset": f"synth_{scen}",
                        "primary_metric_1": f"idf1={tm['idf1']}",
                        "primary_metric_2": f"mota={tm['mota']};idsw={tm['id_switches']}",
                        "abstention_rate": round(sr["abstained_frames"] / max(1, sr["frames"]), 4),
                        "warm_p95_ms": sr["warm_p95_ms"],
                    }
                )
    return rows


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run Phase 59 existing AI/ML baseline benchmarks")
    parser.add_argument(
        "--tracks", default="all", help="Comma-separated subset: a1,a2,b,c,d or all"
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=REPO_ROOT / "implementation/evidence/phase-59",
    )
    parser.add_argument(
        "--sem-dir",
        type=Path,
        default=REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data",
    )
    parser.add_argument(
        "--optical-dir",
        type=Path,
        default=REPO_ROOT
        / "data/external/zenodo-optical-grains/extracted/Preston et al Stimson Grain Size Data",
    )
    parser.add_argument("--grain-dir", type=Path, default=None)
    parser.add_argument("--strathclyde-dir", type=Path, default=None)
    parser.add_argument("--visa-dir", type=Path, default=None)
    parser.add_argument("--barchan-dir", type=Path, default=None)
    args = parser.parse_args(argv)

    selected = (
        {"a1", "a2", "b", "c", "d"}
        if args.tracks == "all"
        else {t.strip().lower() for t in args.tracks.split(",") if t.strip()}
    )
    out_dir: Path = args.output_dir
    overlays_dir = out_dir / "overlays"
    out_dir.mkdir(parents=True, exist_ok=True)
    overlays_dir.mkdir(parents=True, exist_ok=True)

    tracks_out: dict[str, Any] = {}
    if "a1" in selected:
        tracks_out["track_a1_sem"] = run_track_a1_sem_particles(args.sem_dir, overlays_dir)
    if "a2" in selected:
        tracks_out["track_a2_optical"] = run_track_a2_optical_grains(args.optical_dir, overlays_dir)
    if "b" in selected:
        tracks_out["track_b_quality_gate"] = run_track_b_quality_gate(
            args.sem_dir, args.optical_dir
        )
    if "c" in selected:
        tracks_out["track_c_ml"] = run_track_c_ml_baselines(overlays_dir)
    if "d" in selected:
        tracks_out["track_d_live"] = run_track_d_live_tracking(overlays_dir)

    tracks_out["external_blocked_hooks"] = {
        "track_a_grain": (
            {"status": "LOCAL_DIR_PROVIDED", "path": str(args.grain_dir)}
            if args.grain_dir and args.grain_dir.is_dir()
            else {
                "status": "BLOCKED_BY_EXTERNAL_INPUT",
                "reason": (
                    "Mendeley Cloudflare cf-mitigated challenge; supply --grain-local-zip first."
                ),
            }
        ),
        "track_b_strathclyde_pvm": (
            {"status": "LOCAL_DIR_PROVIDED", "path": str(args.strathclyde_dir)}
            if args.strathclyde_dir and args.strathclyde_dir.is_dir()
            else {
                "status": "BLOCKED_BY_EXTERNAL_INPUT",
                "reason": (
                    "Strathclyde PurePortal Cloudflare cf-mitigated challenge; "
                    "supply --strathclyde-local-zip first."
                ),
            }
        ),
        "track_c_amazon_visa": (
            {"status": "LOCAL_DIR_PROVIDED", "path": str(args.visa_dir)}
            if args.visa_dir and args.visa_dir.is_dir()
            else {
                "status": "BLOCKED_BY_EXTERNAL_INPUT",
                "reason": (
                    "VisA tarball currently PARTIAL_RESUMABLE_CACHED (24.8%); "
                    "resume download before running VisA track."
                ),
            }
        ),
        "track_d_barchan_videos": (
            {"status": "LOCAL_DIR_PROVIDED", "path": str(args.barchan_dir)}
            if args.barchan_dir and args.barchan_dir.is_dir()
            else {
                "status": "BLOCKED_BY_EXTERNAL_INPUT",
                "reason": (
                    "Mendeley Cloudflare cf-mitigated challenge; supply --barchan*-local-zip first."
                ),
            }
        ),
    }

    report: dict[str, Any] = {
        "schema_version": "p59.baseline_benchmark_metrics.v1",
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "runtime_capabilities": asdict(detect_runtime_capabilities()),
        "peak_process_rss_mb": get_process_rss_mb(),
        "tracks": tracks_out,
    }

    metrics_path = out_dir / "p59_baseline_metrics.json"
    metrics_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    rows = _build_flat_summary_rows(report)
    csv_path = out_dir / "p59_baseline_summary.csv"
    fieldnames = [
        "track",
        "evidence_tier",
        "model_or_pack",
        "dataset",
        "primary_metric_1",
        "primary_metric_2",
        "abstention_rate",
        "warm_p95_ms",
    ]
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    print(f"P59 metrics written to {metrics_path}")
    print(f"P59 summary written to {csv_path}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
