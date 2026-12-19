#!/usr/bin/env python3
"""Phase 66: Microscopy & Materials Lab Morphology Benchmark & Integrity Verification.

Evaluates `microscopy-materials-morphology@0.1.0` (`opencv-microscopy-morphology-0.1`) on:
1. Zenodo SEM Particles (10.5281/zenodo.23498332, CC BY 4.0) — HC2 (n=11) & HC1 Holdout (n=3)
2. Zenodo Optical MAHLI Mineral Grains (10.5281/zenodo.12572878, CC BY 4.0) — 8 images
3. Synthetic brightfield `dark_on_bright` micrograph + strict `stage_micrometer_verified` gating
4. Negative quality gates (Gaussian blur & dark frames -> 100% abstention)
5. Live vs Batch parity via `LiveInferenceEngine.process_frame`

Saves structured JSON evidence and 3 inspected visual overlays under
`implementation/evidence/phase-66/`.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import statistics
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
BENCH_DIR = Path(__file__).resolve().parent
for p in (SERVICES_DIR, BENCH_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from run_p59_baseline_benchmarks import (  # noqa: E402
    _bootstrap_ci_mean,
    _match_mahli_csv,
    _percentile,
    _save_particle_overlay,
    _summarize_cv_track_records,
    load_imagej_grain_csv,
)
from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.live_inference import LiveInferenceEngine  # noqa: E402
from vision_worker.microscopy_morphology import (  # noqa: E402
    ALGORITHM_VERSION,
    DATASET_ATTRIBUTION,
    analyze_microscopy_image,
)
from vision_worker.processors import get_process_rss_mb  # noqa: E402


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _rel_or_abs(p: Path) -> str:
    return str(p.relative_to(REPO_ROOT)) if p.is_relative_to(REPO_ROOT) else str(p)


def _unpack_sam_masks(npz_path: Path) -> tuple[np.ndarray, list[tuple[float, float, float, float]]]:
    with np.load(npz_path, allow_pickle=False) as z:
        packed = z["p0_seg"]
        shape = [int(x) for x in z["p0_shape"].tolist()]
        bboxes = z["p0_bbox"]
    h, w = shape[1], shape[2]
    unpacked = np.unpackbits(packed, axis=-1)[:, :h, :w] > 0
    union_mask = np.any(unpacked, axis=0)
    boxes = [(float(b[0]), float(b[1]), float(b[2]), float(b[3])) for b in bboxes.tolist()]
    return union_mask, boxes


def _iou_xywh(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax1, ay1, aw, ah = a
    bx1, by1, bw, bh = b
    if aw <= 0.0 or ah <= 0.0 or bw <= 0.0 or bh <= 0.0:
        return 0.0
    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax1 + aw, bx1 + bw), min(ay1 + ah, by1 + bh)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0.0 else 0.0


def _greedy_match(
    gt_boxes: list[tuple[float, float, float, float]],
    pred_boxes: list[tuple[float, float, float, float]],
    *,
    iou_thresh: float = 0.5,
) -> dict[str, Any]:
    if not gt_boxes and not pred_boxes:
        return {"tp": 0, "fp": 0, "fn": 0, "precision": 1.0, "recall": 1.0, "f1": 1.0}
    if not gt_boxes:
        return {
            "tp": 0,
            "fp": len(pred_boxes),
            "fn": 0,
            "precision": 0.0,
            "recall": 1.0,
            "f1": 0.0,
        }
    if not pred_boxes:
        return {
            "tp": 0,
            "fp": 0,
            "fn": len(gt_boxes),
            "precision": 1.0,
            "recall": 0.0,
            "f1": 0.0,
        }
    pairs: list[tuple[float, int, int]] = []
    for gi, gb in enumerate(gt_boxes):
        for pi, pb in enumerate(pred_boxes):
            iou = _iou_xywh(gb, pb)
            if iou >= iou_thresh:
                pairs.append((iou, gi, pi))
    pairs.sort(reverse=True, key=lambda x: x[0])
    used_g: set[int] = set()
    used_p: set[int] = set()
    for _, gi, pi in pairs:
        if gi not in used_g and pi not in used_p:
            used_g.add(gi)
            used_p.add(pi)
    tp = len(used_g)
    fp = len(pred_boxes) - tp
    fn = len(gt_boxes) - tp
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0.0 else 0.0
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
    }


def _union_mask_from_features(res: dict[str, Any], h: int, w: int) -> np.ndarray:
    mask = np.zeros((h, w), dtype=bool)
    for feat in res.get("features", []):
        poly = feat.get("contour_polygon_px") or []
        if len(poly) >= 3:
            pts = np.asarray(poly, dtype=np.int32).reshape(-1, 1, 2)
            tmp = np.zeros((h, w), dtype=np.uint8)
            cv2.fillPoly(tmp, [pts], 1)
            mask |= tmp > 0
        else:
            b = feat.get("bbox_px") or {}
            x, y = int(b.get("x", 0)), int(b.get("y", 0))
            bw, bh = int(b.get("width", 0)), int(b.get("height", 0))
            mask[max(0, y) : min(h, y + bh), max(0, x) : min(w, x + bw)] = True
    return mask


def _evaluate_sem_split(
    sem_root: Path,
    overlays_dir: Path,
) -> dict[str, Any]:
    if not sem_root.is_dir():
        return {"status": "BLOCKED_BY_EXTERNAL_INPUT", "dataset_path": str(sem_root)}

    paired: list[tuple[str, str, Path, Path, Path]] = []
    for img_path in sorted(sem_root.glob("micrographs/*/*n.jpg")):
        stem = img_path.stem
        stub_group = img_path.parent.name
        npz_path = sem_root / f"raw_sam_masks/{stem}_fullframe/raw_masks.npz"
        csv_path = sem_root / f"notebook_output/{stem}_fullframe_particle_features.csv"
        if npz_path.is_file() and csv_path.is_file():
            paired.append((stub_group, stem, img_path, npz_path, csv_path))

    by_split: dict[str, list[dict[str, Any]]] = {"HC2": [], "HC1_holdout": []}
    lat_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    iou_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    dice_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    best_hc1_overlay: dict[str, Any] | None = None

    for stub_group, stem, img_path, npz_path, csv_path in paired:
        split_key = "HC1_holdout" if stub_group == "HC1" else "HC2"
        raw_bytes = img_path.read_bytes()
        manifest = JobInputManifestItem(
            asset_id=f"sem_{stem}",
            sha256=_sha256_bytes(raw_bytes),
            mime_type="image/jpeg",
            byte_size=len(raw_bytes),
        )
        gt_union, gt_boxes = _unpack_sam_masks(npz_path)
        h, w = gt_union.shape

        with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            csv_rows = list(csv.DictReader(fh))
        gt_diams = [
            2.0 * math.sqrt(float(r["Area_pixels"]) / math.pi)
            for r in csv_rows
            if float(r.get("Area_pixels", 0.0) or 0.0) > 0.0
        ]
        gt_d50_px = round(statistics.median(gt_diams), 2) if gt_diams else 0.0
        gt_circ_med = (
            round(statistics.median(float(r["Circularity"]) for r in csv_rows), 3)
            if csv_rows
            else 0.0
        )

        t0 = time.perf_counter()
        res = analyze_microscopy_image(
            manifest,
            raw_bytes,
            parameters={"background_polarity": "auto"},
            max_pixels=4_000_000,
        )
        lat_ms = (time.perf_counter() - t0) * 1000.0
        lat_by_split[split_key].append(lat_ms)

        pred_boxes = [
            (
                float(f["bbox_px"]["x"]),
                float(f["bbox_px"]["y"]),
                float(f["bbox_px"]["width"]),
                float(f["bbox_px"]["height"]),
            )
            for f in res.get("features", [])
        ]
        pred_count = int(res.get("feature_count", 0))
        gt_count = len(gt_boxes)
        match = _greedy_match(gt_boxes, pred_boxes, iou_thresh=0.5)

        pred_mask = _union_mask_from_features(res, h, w)
        inter = int(np.count_nonzero(gt_union & pred_mask))
        uni = int(np.count_nonzero(gt_union | pred_mask))
        fg_iou = inter / max(1, uni)
        fg_dice = (2.0 * inter) / max(
            1, int(np.count_nonzero(gt_union)) + int(np.count_nonzero(pred_mask))
        )
        iou_by_split[split_key].append(fg_iou)
        dice_by_split[split_key].append(fg_dice)

        ms = res.get("morphology_summary", {})
        rec = {
            "stub_group": stub_group,
            "stem": stem,
            "polarity_used": res.get("polarity_used"),
            "gt_count": gt_count,
            "pred_count": pred_count,
            "count_error": pred_count - gt_count,
            "rel_count_error": abs(pred_count - gt_count) / max(1, gt_count),
            "abstained": bool(res.get("abstained", False)),
            "det_precision": match["precision"],
            "det_recall": match["recall"],
            "det_f1": match["f1"],
            "det_fp": match["fp"],
            "det_fn": match["fn"],
            "fg_union_iou": round(fg_iou, 4),
            "fg_union_dice": round(fg_dice, 4),
            "gt_d50_px": gt_d50_px,
            "pred_d50_px": float(ms.get("d50_px", 0.0)),
            "gt_circ_median": gt_circ_med,
            "pred_mean_circularity": float(ms.get("mean_circularity", 0.0)),
            "pred_mean_solidity": float(ms.get("mean_solidity", 0.0)),
        }
        by_split[split_key].append(rec)

        if split_key == "HC1_holdout" and (
            best_hc1_overlay is None or rec["det_f1"] > best_hc1_overlay["det_f1"]
        ):
            best_hc1_overlay = {
                "det_f1": rec["det_f1"],
                "img_path": img_path,
                "gt_boxes": gt_boxes,
                "pred_boxes": pred_boxes,
                "gt_union": gt_union,
                "stem": stem,
                "pred_count": pred_count,
                "gt_count": gt_count,
                "d50_px": float(ms.get("d50_px", 0.0)),
                "fg_iou": fg_iou,
            }

    overlay_rel: str | None = None
    if best_hc1_overlay is not None:
        bgr = cv2.imread(str(best_hc1_overlay["img_path"]), cv2.IMREAD_COLOR)
        if bgr is not None:
            out_path = overlays_dir / "sem_hc1_holdout_morphology.png"
            _save_particle_overlay(
                bgr,
                gt_boxes=best_hc1_overlay["gt_boxes"],
                pred_boxes=best_hc1_overlay["pred_boxes"],
                gt_union_mask=best_hc1_overlay["gt_union"],
                title=(
                    f"Zenodo SEM HC1 Holdout: {best_hc1_overlay['stem']} "
                    "(Microscopy Morphology v0.1)"
                ),
                subtitle=(
                    f"GT={best_hc1_overlay['gt_count']} | "
                    f"Pred={best_hc1_overlay['pred_count']} | "
                    f"F1@0.5={best_hc1_overlay['det_f1']:.3f} | "
                    f"UnionIoU={best_hc1_overlay['fg_iou']:.3f} | "
                    f"D50={best_hc1_overlay['d50_px']:.1f}px"
                ),
                out_path=out_path,
            )
            overlay_rel = _rel_or_abs(out_path)

    split_summaries: dict[str, Any] = {}
    for split_key, recs in by_split.items():
        summary = _summarize_cv_track_records(recs, lat_by_split[split_key])
        summary["foreground_union_iou"] = _bootstrap_ci_mean(iou_by_split[split_key])
        summary["foreground_union_dice"] = _bootstrap_ci_mean(dice_by_split[split_key])
        summary["median_pred_d50_px"] = (
            round(statistics.median(r["pred_d50_px"] for r in recs), 2) if recs else 0.0
        )
        summary["median_gt_d50_px"] = (
            round(statistics.median(r["gt_d50_px"] for r in recs), 2) if recs else 0.0
        )
        summary["mean_circularity"] = (
            round(float(np.mean([r["pred_mean_circularity"] for r in recs])), 3) if recs else 0.0
        )
        summary["mean_solidity"] = (
            round(float(np.mean([r["pred_mean_solidity"] for r in recs])), 3) if recs else 0.0
        )
        summary["polarity_counts"] = {
            "bright_on_dark": sum(1 for r in recs if r["polarity_used"] == "bright_on_dark"),
            "dark_on_bright": sum(1 for r in recs if r["polarity_used"] == "dark_on_bright"),
        }
        split_summaries[split_key] = {"summary": summary, "per_image": recs}

    return {
        "status": "COMPLETED",
        "dataset": "Zenodo SEM Particles (10.5281/zenodo.23498332, CC BY 4.0)",
        "total_images": len(paired),
        "splits": split_summaries,
        "overlay_path": overlay_rel,
    }


def _evaluate_optical_mahli(opt_root: Path, overlays_dir: Path) -> dict[str, Any]:
    if not opt_root.is_dir():
        return {"status": "BLOCKED_BY_EXTERNAL_INPUT", "dataset_path": str(opt_root)}

    img_paths = sorted((opt_root / "MAHLI images").glob("*.png"))
    records: list[dict[str, Any]] = []
    latencies: list[float] = []
    best_overlay: dict[str, Any] | None = None
    total_outer_filtered = 0

    for img_path in img_paths:
        csv_path = _match_mahli_csv(img_path, opt_root)
        parsed = load_imagej_grain_csv(csv_path)
        total_outer_filtered += int(parsed["filtered_outer_boundary_rows"])
        gt_rows: list[dict[str, float]] = parsed["rows"]
        gt_boxes = [(r["bx"], r["by"], r["width"], r["height"]) for r in gt_rows]
        gt_count = len(gt_boxes)

        raw_bytes = img_path.read_bytes()
        manifest = JobInputManifestItem(
            asset_id=f"mahli_{img_path.stem[:20]}",
            sha256=_sha256_bytes(raw_bytes),
            mime_type="image/png",
            byte_size=len(raw_bytes),
        )
        t0 = time.perf_counter()
        res = analyze_microscopy_image(
            manifest,
            raw_bytes,
            parameters={"background_polarity": "auto"},
            max_pixels=4_000_000,
        )
        latencies.append((time.perf_counter() - t0) * 1000.0)

        pred_boxes = [
            (
                float(f["bbox_px"]["x"]),
                float(f["bbox_px"]["y"]),
                float(f["bbox_px"]["width"]),
                float(f["bbox_px"]["height"]),
            )
            for f in res.get("features", [])
        ]
        pred_count = int(res.get("feature_count", 0))
        match = _greedy_match(gt_boxes, pred_boxes, iou_thresh=0.5)
        ms = res.get("morphology_summary", {})
        rec = {
            "image": img_path.name,
            "polarity_used": res.get("polarity_used"),
            "gt_count": gt_count,
            "pred_count": pred_count,
            "count_error": pred_count - gt_count,
            "rel_count_error": abs(pred_count - gt_count) / max(1, gt_count),
            "abstained": bool(res.get("abstained", False)),
            "det_precision": match["precision"],
            "det_recall": match["recall"],
            "det_f1": match["f1"],
            "det_fp": match["fp"],
            "det_fn": match["fn"],
            "d50_px": float(ms.get("d50_px", 0.0)),
            "mean_circularity": float(ms.get("mean_circularity", 0.0)),
            "mean_solidity": float(ms.get("mean_solidity", 0.0)),
        }
        records.append(rec)

        if best_overlay is None or rec["det_f1"] > best_overlay["det_f1"]:
            best_overlay = {
                "det_f1": rec["det_f1"],
                "img_path": img_path,
                "gt_boxes": gt_boxes,
                "pred_boxes": pred_boxes,
                "pred_count": pred_count,
                "gt_count": gt_count,
                "d50_px": float(ms.get("d50_px", 0.0)),
            }

    overlay_rel: str | None = None
    if best_overlay is not None:
        bgr = cv2.imread(str(best_overlay["img_path"]), cv2.IMREAD_COLOR)
        if bgr is not None:
            out_path = overlays_dir / "optical_mahli_grains_morphology.png"
            _save_particle_overlay(
                bgr,
                gt_boxes=best_overlay["gt_boxes"],
                pred_boxes=best_overlay["pred_boxes"],
                title=f"Zenodo Optical MAHLI: {best_overlay['img_path'].name[:55]}",
                subtitle=(
                    f"GT_ROIs={best_overlay['gt_count']} | Pred={best_overlay['pred_count']} | "
                    f"F1@0.5={best_overlay['det_f1']:.3f} | D50={best_overlay['d50_px']:.1f}px"
                ),
                out_path=out_path,
            )
            overlay_rel = _rel_or_abs(out_path)

    summary = _summarize_cv_track_records(records, latencies)
    summary["filtered_outer_boundary_roi_rows"] = total_outer_filtered
    summary["median_d50_px"] = (
        round(statistics.median(r["d50_px"] for r in records), 2) if records else 0.0
    )
    summary["mean_circularity"] = (
        round(float(np.mean([r["mean_circularity"] for r in records])), 3) if records else 0.0
    )
    summary["mean_solidity"] = (
        round(float(np.mean([r["mean_solidity"] for r in records])), 3) if records else 0.0
    )
    summary["limitation_note"] = (
        "MAHLI mineral micrographs feature dense overlapping rock-matrix texture rather "
        "than uniform brightfield/SEM backgrounds, so unsupervised Otsu separation "
        "under-segments weak low-contrast grain boundaries against manually traced ROIs."
    )
    opt_label = "Zenodo Optical MAHLI Rock & Mineral Grains (10.5281/zenodo.12572878, CC BY 4.0)"
    return {
        "status": "COMPLETED",
        "dataset": opt_label,
        "summary": summary,
        "per_image": records,
        "overlay_path": overlay_rel,
    }


def _build_brightfield_synthetic_image() -> tuple[
    bytes, np.ndarray, list[tuple[float, float, float, float]]
]:
    canvas = np.full((384, 512, 3), 236, dtype=np.uint8)
    # Subtle illumination gradient & mild background grain so image is realistic brightfield
    rng = np.random.default_rng(66)
    noise = rng.normal(0.0, 2.0, size=(384, 512, 1))
    canvas = np.clip(canvas.astype(np.float32) + noise, 0, 255).astype(np.uint8)

    centers_radii = [
        (85, 95, 20),
        (170, 90, 26),
        (265, 105, 18),
        (360, 95, 24),
        (120, 225, 28),
        (235, 230, 22),
        (350, 240, 19),
        (435, 210, 21),
    ]
    gt_boxes: list[tuple[float, float, float, float]] = []
    for cx, cy, r in centers_radii:
        cv2.circle(canvas, (cx, cy), r, (55, 68, 72), -1)
        cv2.circle(canvas, (cx, cy), max(4, r - 4), (42, 54, 58), -1)
        gt_boxes.append((float(cx - r), float(cy - r), float(2 * r), float(2 * r)))

    ok, enc = cv2.imencode(".png", canvas)
    if not ok:
        raise RuntimeError("Failed to encode brightfield verification PNG")
    return bytes(enc), canvas, gt_boxes


def _evaluate_synthetic_and_gates(
    sem_sample_bytes: bytes | None,
    overlays_dir: Path,
) -> dict[str, Any]:
    bf_bytes, bf_bgr, gt_boxes = _build_brightfield_synthetic_image()
    bf_manifest = JobInputManifestItem(
        asset_id="syn_brightfield_01",
        sha256=_sha256_bytes(bf_bytes),
        mime_type="image/png",
        byte_size=len(bf_bytes),
    )

    # 1. Auto polarity brightfield + pixel fallback
    res_pixel = analyze_microscopy_image(
        bf_manifest,
        bf_bytes,
        parameters={"background_polarity": "auto"},
    )
    # 2. Verified micrometer calibration
    res_cal = analyze_microscopy_image(
        bf_manifest,
        bf_bytes,
        parameters={
            "background_polarity": "auto",
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 2.5,
        },
    )
    # 3. Unverified micrometer MUST refuse
    res_unverified = analyze_microscopy_image(
        bf_manifest,
        bf_bytes,
        parameters={
            "background_polarity": "auto",
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": False,
        },
    )

    pred_boxes = [
        (
            float(f["bbox_px"]["x"]),
            float(f["bbox_px"]["y"]),
            float(f["bbox_px"]["width"]),
            float(f["bbox_px"]["height"]),
        )
        for f in res_cal.get("features", [])
    ]
    bf_match = _greedy_match(gt_boxes, pred_boxes, iou_thresh=0.5)
    out_overlay = overlays_dir / "brightfield_dark_on_light_synthetic.png"
    _save_particle_overlay(
        bf_bgr,
        gt_boxes=gt_boxes,
        pred_boxes=pred_boxes,
        title="Synthetic Brightfield (dark_on_bright · 0.5 um/px)",
        subtitle=(
            f"GT=8 | Pred={res_cal['feature_count']} | {res_cal['polarity_used']} | "
            f"{res_cal['coordinate_space']} | "
            f"D50={res_cal['morphology_summary'].get('d50_um', 0):.1f}um"
        ),
        out_path=out_overlay,
    )

    # 4. Negative abstention frames: Gaussian blur sigma=15 & near-black frame
    blur_img = cv2.GaussianBlur(bf_bgr, (0, 0), sigmaX=15.0)
    dark_img = np.full((384, 512, 3), 3, dtype=np.uint8)
    _, blur_enc = cv2.imencode(".png", blur_img)
    _, dark_enc = cv2.imencode(".png", dark_img)
    blur_res = analyze_microscopy_image(
        JobInputManifestItem(
            asset_id="neg_blur",
            sha256=_sha256_bytes(bytes(blur_enc)),
            mime_type="image/png",
            byte_size=len(blur_enc),
        ),
        bytes(blur_enc),
        parameters={},
    )
    dark_res = analyze_microscopy_image(
        JobInputManifestItem(
            asset_id="neg_dark",
            sha256=_sha256_bytes(bytes(dark_enc)),
            mime_type="image/png",
            byte_size=len(dark_enc),
        ),
        bytes(dark_enc),
        parameters={},
    )
    neg_abstained = bool(blur_res["abstained"]) and bool(dark_res["abstained"])

    # 5. Live vs Batch parity (brightfield + optional SEM)
    parity_checks: list[dict[str, Any]] = []
    mismatches = 0
    engine = LiveInferenceEngine(max_pixels=4_000_000)
    samples: list[tuple[str, bytes, str, dict[str, Any]]] = [
        (
            "synthetic_brightfield",
            bf_bytes,
            "image/png",
            {
                "background_polarity": "auto",
                "stage_micrometer_um_per_px": 0.5,
                "stage_micrometer_verified": True,
            },
        )
    ]
    if sem_sample_bytes is not None:
        samples.append(
            ("sem_hc1_holdout", sem_sample_bytes, "image/jpeg", {"background_polarity": "auto"})
        )

    for idx, (label, sbytes, mime, params) in enumerate(samples, start=1):
        batch_res = analyze_microscopy_image(
            JobInputManifestItem(
                asset_id=f"parity_{label}",
                sha256=_sha256_bytes(sbytes),
                mime_type=mime,
                byte_size=len(sbytes),
            ),
            sbytes,
            parameters=params,
            max_pixels=4_000_000,
        )
        header = {
            "schema_version": "live.frame.v1",
            "session_id": f"lsn_p66_parity_{idx}",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.1.0",
            "mime_type": mime,
        }
        live_env = engine.process_frame(header, sbytes, parameters=params)
        cf = live_env["current_frame"]
        lsum = cf.get("morphology_summary", {})
        bsum = batch_res["morphology_summary"]
        same = (
            int(cf.get("feature_count", -1)) == int(batch_res["feature_count"])
            and str(live_env.get("coordinate_space")) == str(batch_res["coordinate_space"])
            and bool(live_env.get("abstained")) == bool(batch_res["abstained"])
            and round(float(lsum.get("d50_px", -1.0)), 3)
            == round(float(bsum.get("d50_px", -2.0)), 3)
        )
        if not same:
            mismatches += 1
        parity_checks.append(
            {
                "sample": label,
                "batch_feature_count": int(batch_res["feature_count"]),
                "live_feature_count": int(cf.get("feature_count", -1)),
                "batch_coordinate_space": batch_res["coordinate_space"],
                "live_coordinate_space": live_env.get("coordinate_space"),
                "batch_d50_px": bsum.get("d50_px"),
                "live_d50_px": lsum.get("d50_px"),
                "matched": same,
            }
        )

    first_feat_unc = (
        res_cal["features"][0].get("uncertainty_um") if res_cal.get("features") else None
    )
    first_feat_diam = (
        res_cal["features"][0].get("equivalent_diameter_um") if res_cal.get("features") else None
    )
    return {
        "brightfield_verification": {
            "polarity_used": res_pixel["polarity_used"],
            "gt_count": len(gt_boxes),
            "pred_count": res_pixel["feature_count"],
            "det_match": bf_match,
            "d50_px": res_pixel["morphology_summary"]["d50_px"],
            "mean_circularity": res_pixel["morphology_summary"]["mean_circularity"],
            "mean_solidity": res_pixel["morphology_summary"]["mean_solidity"],
            "overlay_path": _rel_or_abs(out_overlay),
        },
        "micrometer_calibration_gating": {
            "verified_coordinate_space": res_cal["coordinate_space"],
            "verified_d50_um": res_cal["morphology_summary"].get("d50_um"),
            "verified_uncertainty_pct": res_cal["morphology_summary"].get("uncertainty_pct"),
            "sample_feature_diam_um": first_feat_diam,
            "sample_feature_unc_um": first_feat_unc,
            "unverified_coordinate_space": res_unverified["coordinate_space"],
            "unverified_quality_flags": res_unverified["quality_flags"],
            "unverified_refused": (
                res_unverified["coordinate_space"] == "pixel"
                and "calibration_refused:unverified_stage_micrometer"
                in res_unverified["quality_flags"]
            ),
        },
        "negative_quality_gates": {
            "blur_abstained": bool(blur_res["abstained"]),
            "blur_reasons": blur_res["abstention_reasons"],
            "dark_abstained": bool(dark_res["abstained"]),
            "dark_reasons": dark_res["abstention_reasons"],
            "abstention_rate": 1.0 if neg_abstained else 0.0,
        },
        "live_batch_parity": {
            "mismatch_count": mismatches,
            "checks": parity_checks,
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Phase 66 Microscopy Morphology Benchmark")
    parser.add_argument(
        "--sem-root",
        type=Path,
        default=REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data",
    )
    parser.add_argument(
        "--opt-root",
        type=Path,
        default=REPO_ROOT
        / "data/external/zenodo-optical-grains/extracted/Preston et al Stimson Grain Size Data",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=REPO_ROOT / "implementation/evidence/phase-66",
    )
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    overlays_dir = out_dir / "overlays"
    overlays_dir.mkdir(parents=True, exist_ok=True)

    sem_result = _evaluate_sem_split(args.sem_root, overlays_dir)
    opt_result = _evaluate_optical_mahli(args.opt_root, overlays_dir)

    sem_holdout_paths = sorted(args.sem_root.glob("micrographs/HC1/*n.jpg"))
    sem_sample_bytes = sem_holdout_paths[0].read_bytes() if sem_holdout_paths else None
    gates_result = _evaluate_synthetic_and_gates(sem_sample_bytes, overlays_dir)

    report: dict[str, Any] = {
        "phase": "P66",
        "task_pack": "microscopy-materials-morphology@0.1.0",
        "algorithm_version": ALGORITHM_VERSION,
        "dataset_attribution": DATASET_ATTRIBUTION,
        "evidence_tier": (
            "Tier 0 Synthetic Engineering Verification + "
            "Tier 1 Public Zenodo Benchmark (NOT Tier 2 Lab Qualified)"
        ),
        "sem_benchmark": sem_result,
        "optical_mahli_benchmark": opt_result,
        "verification_gates": gates_result,
        "peak_rss_mb": get_process_rss_mb(),
        "latency_all_sem_p50_ms": (
            sem_result.get("splits", {})
            .get("HC2", {})
            .get("summary", {})
            .get("latency_warm_p50_ms")
            if isinstance(sem_result, dict)
            else None
        ),
        "mahli_latency_p50_ms": (
            _percentile([0.0], 50.0)
            if not opt_result.get("summary")
            else opt_result["summary"]["latency_warm_p50_ms"]
        ),
    }

    out_json = out_dir / "p66_microscopy_benchmark.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved P66 benchmark JSON to {out_json}")
    if sem_result.get("status") == "COMPLETED":
        print(
            "SEM HC2 summary:",
            json.dumps(sem_result["splits"]["HC2"]["summary"], indent=2),
        )
        print(
            "SEM HC1 Holdout summary:",
            json.dumps(sem_result["splits"]["HC1_holdout"]["summary"], indent=2),
        )
    if opt_result.get("status") == "COMPLETED":
        print("Optical MAHLI summary:", json.dumps(opt_result["summary"], indent=2))
    print("Verification gates:", json.dumps(gates_result, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
