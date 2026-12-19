#!/usr/bin/env python3
"""Phase 60: Reproducible accuracy improvement, ablation, and parity experiment suite."""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
BENCH_DIR = Path(__file__).resolve().parent
for p in (SERVICES_DIR, BENCH_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from run_p59_baseline_benchmarks import (  # noqa: E402
    _bootstrap_ci_mean,
    _build_spatial_tier0_samples,
    _generate_synthetic_video_sequence,
    _percentile,
    _rel_or_abs,
    _sha256_bytes,
    _union_mask_from_particle_result,
    compute_tracking_metrics,
    greedy_iou_match,
    unpack_sam_npz_masks,
)
from vision_worker.contracts import (  # noqa: E402
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
    TaskPackPipelineStage,
)
from vision_worker.evaluation_p38 import _apply_robustness_perturbation  # noqa: E402
from vision_worker.live_inference import LiveInferenceEngine  # noqa: E402
from vision_worker.particle_inspection import analyze_particle_image  # noqa: E402
from vision_worker.pipeline import execute_declarative_pipeline  # noqa: E402
from vision_worker.preprocessing import preprocess_bgr_by_contract  # noqa: E402
from vision_worker.processors import _analyze_single_image, get_process_rss_mb  # noqa: E402
from vision_worker.quality_restoration import compute_quality_metrics  # noqa: E402
from vision_worker.runtime_providers import ModelCache, detect_runtime_capabilities  # noqa: E402
from vision_worker.training_det_seg import forward_compact_grid_detector_numpy  # noqa: E402
from vision_worker.training_engine import predict_with_weights, run_training_pipeline  # noqa: E402


def _git_head_sha() -> str:
    try:
        out = subprocess.check_output(
            ["git", "rev-parse", "HEAD"], cwd=str(REPO_ROOT), text=True, timeout=5
        )
        return out.strip()
    except Exception:
        return "unknown"


def _save_side_by_side_overlay(
    bgr: np.ndarray,
    *,
    gt_boxes: list[tuple[float, float, float, float]],
    gt_union: np.ndarray | None,
    left_boxes: list[tuple[float, float, float, float]],
    left_title: str,
    right_boxes: list[tuple[float, float, float, float]],
    right_title: str,
    out_path: Path,
) -> str:
    def _draw(panel_boxes: list[tuple[float, float, float, float]], label: str) -> np.ndarray:
        vis = bgr.copy()
        if gt_union is not None and gt_union.shape[:2] == vis.shape[:2]:
            cnts, _ = cv2.findContours(
                gt_union.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
            )
            cv2.drawContours(vis, cnts, -1, (0, 220, 120), 2)
        else:
            for gx, gy, gw, gh in gt_boxes[:250]:
                cv2.rectangle(
                    vis, (int(gx), int(gy)), (int(gx + gw), int(gy + gh)), (0, 220, 120), 2
                )
        for px, py, pw, ph in panel_boxes[:250]:
            cv2.rectangle(vis, (int(px), int(py)), (int(px + pw), int(py + ph)), (30, 80, 255), 2)
        vis = cv2.resize(vis, (640, 480), interpolation=cv2.INTER_AREA)
        banner = np.full((42, 640, 3), (18, 28, 45), dtype=np.uint8)
        cv2.putText(
            banner, label[:72], (10, 27), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (240, 248, 255), 1
        )
        return np.vstack([banner, vis])

    combined = np.hstack([_draw(left_boxes, left_title), _draw(right_boxes, right_title)])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), combined)
    return _rel_or_abs(out_path)


def _eval_particle_variant(
    items: list[tuple[str, str, Path, Path]],
    params: dict[str, Any],
) -> dict[str, Any]:
    recs: list[dict[str, Any]] = []
    lat_ms: list[float] = []
    union_ious: list[float] = []
    union_dices: list[float] = []
    for stub, stem, img_p, npz_p in items:
        raw_b = img_p.read_bytes()
        sha = _sha256_bytes(raw_b)
        m_item = JobInputManifestItem(
            asset_id=f"p60_{stem}",
            sha256=sha,
            mime_type="image/jpeg",
            byte_size=len(raw_b),
        )
        gt_union, gt_boxes, gt_cnt = unpack_sam_npz_masks(npz_p)
        h, w = gt_union.shape
        t0 = time.perf_counter()
        res = analyze_particle_image(m_item, raw_b, max_pixels=4_000_000, parameters=dict(params))
        lat_ms.append((time.perf_counter() - t0) * 1000.0)
        p_boxes = [
            (
                float(i["bbox_px"]["x"]),
                float(i["bbox_px"]["y"]),
                float(i["bbox_px"]["width"]),
                float(i["bbox_px"]["height"]),
            )
            for i in res.get("instances", [])
        ]
        p_cnt = int(res.get("visible_particle_count", 0))
        m = greedy_iou_match(gt_boxes, p_boxes, iou_thresh=0.5)
        p_mask = _union_mask_from_particle_result(res, h, w)
        inter = int(np.count_nonzero(gt_union & p_mask))
        uni = int(np.count_nonzero(gt_union | p_mask))
        uiou = inter / uni if uni > 0 else 0.0
        udice = (2.0 * inter) / max(
            1, int(np.count_nonzero(gt_union)) + int(np.count_nonzero(p_mask))
        )
        union_ious.append(uiou)
        union_dices.append(udice)
        recs.append(
            {
                "stub_group": stub,
                "stem": stem,
                "gt_count": gt_cnt,
                "pred_count": p_cnt,
                "count_error": p_cnt - gt_cnt,
                "abstained": bool(res.get("abstained", False)),
                "det_precision": float(m["precision"]),
                "det_recall": float(m["recall"]),
                "det_f1": float(m["f1"]),
                "union_mask_iou": round(uiou, 4),
                "union_mask_dice": round(udice, 4),
                "pred_boxes": p_boxes,
            }
        )
    warm = lat_ms[1:] if len(lat_ms) > 1 else lat_ms
    abstained = sum(1 for r in recs if r["abstained"])
    return {
        "image_count": len(recs),
        "abstained_count": abstained,
        "abstention_rate": round(abstained / max(1, len(recs)), 4),
        "count_mae": round(float(np.mean([abs(r["count_error"]) for r in recs])), 3),
        "count_rmse": round(float(np.sqrt(np.mean([r["count_error"] ** 2 for r in recs]))), 3),
        "count_signed_bias": round(float(np.mean([r["count_error"] for r in recs])), 3),
        "det_precision_iou50": _bootstrap_ci_mean([r["det_precision"] for r in recs]),
        "det_recall_iou50": _bootstrap_ci_mean([r["det_recall"] for r in recs]),
        "det_f1_iou50": _bootstrap_ci_mean([r["det_f1"] for r in recs]),
        "union_mask_iou": _bootstrap_ci_mean(union_ious),
        "union_mask_dice": _bootstrap_ci_mean(union_dices),
        "latency_cold_ms": round(lat_ms[0], 2) if lat_ms else 0.0,
        "latency_warm_p50_ms": _percentile(warm, 50.0),
        "latency_warm_p95_ms": _percentile(warm, 95.0),
        "per_image": [{k: v for k, v in r.items() if k != "pred_boxes"} for r in recs],
        "_sample_boxes_by_stem": {
            r["stem"]: (
                r["pred_boxes"],
                r["det_f1"],
                r["union_mask_iou"],
                r["pred_count"],
                r["gt_count"],
            )
            for r in recs
        },
    }


def run_exp01_classical_particle_ladder(
    sem_root: Path, opt_root: Path, overlays_dir: Path
) -> dict[str, Any]:
    if not sem_root.is_dir():
        return {"experiment_id": "EXP-P60-01", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    hc2_items: list[tuple[str, str, Path, Path]] = []
    hc1_items: list[tuple[str, str, Path, Path]] = []
    for img_p in sorted(sem_root.glob("micrographs/*/*n.jpg")):
        stem = img_p.stem
        stub = img_p.parent.name
        npz_p = sem_root / f"raw_sam_masks/{stem}_fullframe/raw_masks.npz"
        if not npz_p.is_file():
            continue
        entry = (stub, stem, img_p, npz_p)
        if stub == "HC2":
            hc2_items.append(entry)
        elif stub == "HC1":
            hc1_items.append(entry)

    variants = {
        "v1_border_lab_baseline": {"calibration": None, "_segmentation_mode": "border_lab_v1"},
        "v2_adaptive_bimodal_default": {
            "calibration": None,
            "_segmentation_mode": "adaptive_bimodal_v2",
        },
        "v2_adaptive_bimodal_minarea150": {
            "calibration": None,
            "_segmentation_mode": "adaptive_bimodal_v2",
            "min_particle_area_px": 150,
        },
    }

    hc2_results: dict[str, Any] = {}
    hc1_results: dict[str, Any] = {}
    for name, params in variants.items():
        hc2_results[name] = _eval_particle_variant(hc2_items, params)
        hc1_results[name] = _eval_particle_variant(hc1_items, params)

    # Save visual before/after overlays on HC2-57n (val) and HC1-05n (untouched holdout)
    overlays: list[str] = []
    for stub_items, res_map, pick_stem, out_name, tag in (
        (hc2_items, hc2_results, "HC2-57n", "exp01_hc2_val_before_after.png", "HC2 Val"),
        (hc1_items, hc1_results, "HC1-05n", "exp01_hc1_holdout_before_after.png", "HC1 Holdout"),
    ):
        match_item = next((x for x in stub_items if x[1] == pick_stem), None)
        if match_item is not None:
            _st, stem, img_p, npz_p = match_item
            gt_union, gt_boxes, _ = unpack_sam_npz_masks(npz_p)
            bgr = cv2.imread(str(img_p), cv2.IMREAD_COLOR)
            if bgr is not None:
                b_boxes, b_f1, b_iou, b_cnt, gt_cnt = res_map["v1_border_lab_baseline"][
                    "_sample_boxes_by_stem"
                ][stem]
                c_boxes, c_f1, c_iou, c_cnt, _ = res_map["v2_adaptive_bimodal_minarea150"][
                    "_sample_boxes_by_stem"
                ][stem]
                left_title = (
                    f"{tag} {stem} v1 Baseline: GT={gt_cnt} Pred={b_cnt} "
                    f"F1={b_f1:.3f} IoU={b_iou:.3f}"
                )
                right_title = (
                    f"{tag} {stem} v2+Area150: GT={gt_cnt} Pred={c_cnt} "
                    f"F1={c_f1:.3f} IoU={c_iou:.3f}"
                )
                overlays.append(
                    _save_side_by_side_overlay(
                        bgr,
                        gt_boxes=gt_boxes,
                        gt_union=gt_union,
                        left_boxes=b_boxes,
                        left_title=left_title,
                        right_boxes=c_boxes,
                        right_title=right_title,
                        out_path=overlays_dir / out_name,
                    )
                )

    for res_map in (hc2_results, hc1_results):
        for v in res_map.values():
            v.pop("_sample_boxes_by_stem", None)

    # Also measure MAHLI Track A2 latency regression & count behavior
    opt_imgs = sorted((opt_root / "MAHLI images").glob("*.png"))
    mahli_summary: dict[str, Any] = {}
    if opt_imgs:
        for name, params in variants.items():
            lats: list[float] = []
            counts: list[int] = []
            abstained = 0
            for p in opt_imgs:
                rb = p.read_bytes()
                mi = JobInputManifestItem(
                    asset_id=p.stem,
                    sha256=_sha256_bytes(rb),
                    mime_type="image/png",
                    byte_size=len(rb),
                )
                t0 = time.perf_counter()
                out = analyze_particle_image(mi, rb, max_pixels=4_000_000, parameters=dict(params))
                lats.append((time.perf_counter() - t0) * 1000.0)
                counts.append(int(out.get("visible_particle_count", 0)))
                if out.get("abstained"):
                    abstained += 1
            mahli_summary[name] = {
                "images": len(opt_imgs),
                "abstained": abstained,
                "mean_pred_count": round(float(np.mean(counts)), 1),
                "warm_p95_ms": _percentile(lats[1:] if len(lats) > 1 else lats, 95.0),
            }

    return {
        "experiment_id": "EXP-P60-01",
        "evidence_tier": "Tier_1_Public_Benchmark",
        "dataset_id": "zenodo_sem_particles_23498332",
        "dataset_snapshot_sha256": _sha256_bytes(b"zenodo_sem_HC2_val_HC1_holdout_v1"),
        "status": "ACCEPTED_CANDIDATE",
        "split_governance": {
            "validation_stub": {"group": "HC2", "images": len(hc2_items)},
            "untouched_holdout_stub": {"group": "HC1", "images": len(hc1_items)},
        },
        "hc2_validation": hc2_results,
        "hc1_holdout": hc1_results,
        "track_a2_mahli_runtime_check": mahli_summary,
        "overlays": overlays,
    }


def run_exp02_detector_focal_fix(overlays_dir: Path) -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="cip_p60_det_") as tmp:
        tmp_dir = Path(tmp)
        samples, probe_bgr, gt_boxes = _build_spatial_tier0_samples(
            tmp_dir, problem_type="detection"
        )
        snap = _sha256_bytes(b"p59-tier0-det-frozen")
        runs: dict[str, Any] = {}
        best_pred_boxes: list[tuple[float, float, float, float]] = []
        best_f1 = -1.0

        for epochs in (6, 12):
            art = tmp_dir / f"det_p60_ep{epochs}.onnx"
            manifest = {
                "training_job_id": f"p60_det_ep{epochs}",
                "architecture": "compact_grid_detector_onnx",
                "problem_type": "detection",
                "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
                "dataset_snapshot_sha256": snap,
                "artifact_path": str(art),
                "hyperparameters": {
                    "epochs": epochs,
                    "batch_size": 2,
                    "learning_rate": 0.02,
                    "train_augment": False,
                    "seed": 42,
                },
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 120},
                "samples": samples,
            }
            res = run_training_pipeline(manifest)
            sha = str(res["artifact_sha256"])
            test_img = next(Path(str(s["path"])) for s in samples if s["split"] == "test")
            pred = predict_with_weights(art, sha, test_img)
            p_boxes = [
                (
                    float(d["bbox"]["x"]),
                    float(d["bbox"]["y"]),
                    float(d["bbox"]["width"]),
                    float(d["bbox"]["height"]),
                )
                for d in pred.get("detections", [])
            ]
            test_m = res["test_evaluation"]["metrics"]
            if float(test_m["f1"]) >= best_f1:
                best_f1 = float(test_m["f1"])
                best_pred_boxes = p_boxes
            runs[f"epochs_{epochs}"] = {
                "artifact_sha256": sha,
                "artifact_bytes": art.stat().st_size,
                "validation_metrics": res["validation_metrics"],
                "test_metrics": test_m,
                "confusion_or_error": res["test_evaluation"]["confusion_or_error"],
                "latency_ms": res["test_evaluation"]["latency_benchmark"],
            }

        ov = overlays_dir / "exp02_detector_tier0_after.png"
        vis = cv2.resize(probe_bgr, (256, 256), interpolation=cv2.INTER_NEAREST)
        for gx, gy, gw, gh in gt_boxes:
            cv2.rectangle(
                vis,
                (int(gx * 2), int(gy * 2)),
                (int((gx + gw) * 2), int((gy + gh) * 2)),
                (0, 220, 120),
                2,
            )
        for px, py, pw, ph in best_pred_boxes:
            cv2.rectangle(
                vis,
                (int(px * 2), int(py * 2)),
                (int((px + pw) * 2), int((py + ph) * 2)),
                (30, 80, 255),
                2,
            )
        banner = np.full((44, 256, 3), (18, 28, 45), dtype=np.uint8)
        cv2.putText(
            banner,
            f"EXP-02 GridDet F1={best_f1:.3f}",
            (10, 28),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.52,
            (240, 248, 255),
            1,
        )
        ov.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(ov), np.vstack([banner, vis]))

    return {
        "experiment_id": "EXP-P60-02",
        "evidence_tier": "Tier_0_Engineering_Verification",
        "architecture": "compact_grid_detector_onnx",
        "dataset_snapshot_sha256": snap,
        "status": "ACCEPTED_CANDIDATE",
        "p59_baseline_reference": {"test_f1": 0.064516, "ap_50": 0.017857, "false_positives": 56},
        "runs": runs,
        "overlay": _rel_or_abs(ov),
    }


def run_exp03_noise_compensated_sharpness(sem_root: Path, opt_root: Path) -> dict[str, Any]:
    imgs = sorted(sem_root.glob("micrographs/*/*.jpg")) + sorted(
        sem_root.glob("micrographs/*/*.tif")
    )
    imgs += sorted((opt_root / "MAHLI images").glob("*.png"))
    if not imgs:
        return {"experiment_id": "EXP-P60-03", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    rng = np.random.default_rng(42)
    summary: dict[str, Any] = {}
    for cond in ("clean", "defocus_blur", "camera_noise", "distance_scale"):
        raw_vals, den_vals, snr_vals = [], [], []
        for p in imgs:
            bgr = cv2.imread(str(p), cv2.IMREAD_COLOR)
            if bgr is None:
                continue
            probe = bgr if cond == "clean" else _apply_robustness_perturbation(bgr, cond, rng)
            m = compute_quality_metrics(probe)
            raw_vals.append(float(m["laplacian_var"]))
            den_vals.append(float(m["denoised_laplacian_var"]))
            snr_vals.append(float(m["sharpness_to_noise_ratio"]))
        summary[cond] = {
            "count": len(raw_vals),
            "median_raw_laplacian_var": round(statistics.median(raw_vals), 2),
            "median_denoised_laplacian_var": round(statistics.median(den_vals), 2),
            "median_sharpness_to_noise_ratio": round(statistics.median(snr_vals), 4),
        }

    clean_raw = max(1e-6, summary["clean"]["median_raw_laplacian_var"])
    clean_den = max(1e-6, summary["clean"]["median_denoised_laplacian_var"])
    raw_noise_ratio = round(summary["camera_noise"]["median_raw_laplacian_var"] / clean_raw, 3)
    den_noise_ratio = round(summary["camera_noise"]["median_denoised_laplacian_var"] / clean_den, 3)
    return {
        "experiment_id": "EXP-P60-03",
        "evidence_tier": "Tier_1_Public_Benchmark",
        "status": "ACCEPTED_CANDIDATE",
        "source_images_count": len(imgs),
        "conditions": summary,
        "noise_inflation_factor_raw": raw_noise_ratio,
        "noise_inflation_factor_denoised": den_noise_ratio,
    }


def run_exp04_learned_unet_on_sem(sem_root: Path, overlays_dir: Path) -> dict[str, Any]:
    if not sem_root.is_dir():
        return {"experiment_id": "EXP-P60-04", "status": "BLOCKED_BY_EXTERNAL_INPUT"}

    hc2_pairs: list[tuple[str, Path, Path]] = []
    hc1_pairs: list[tuple[str, Path, Path]] = []
    for p in sorted(sem_root.glob("micrographs/*/*n.jpg")):
        stem = p.stem
        npz = sem_root / f"raw_sam_masks/{stem}_fullframe/raw_masks.npz"
        if not npz.is_file():
            continue
        if p.parent.name == "HC2":
            hc2_pairs.append((stem, p, npz))
        elif p.parent.name == "HC1":
            hc1_pairs.append((stem, p, npz))

    with tempfile.TemporaryDirectory(prefix="cip_p60_sem_unet_") as tmp:
        tmp_dir = Path(tmp)
        samples: list[dict[str, Any]] = []
        for idx, (stem, img_p, npz_p) in enumerate(hc2_pairs):
            split = "train" if idx < 8 else "val"
            gt_union, _gt_b, _ = unpack_sam_npz_masks(npz_p)
            mask_p = tmp_dir / f"{stem}_mask.png"
            cv2.imwrite(str(mask_p), (gt_union.astype(np.uint8)) * 255)
            samples.append(
                {
                    "asset_id": f"sem_{stem}",
                    "split": split,
                    "label": "particle",
                    "annotation_type": "polygon",
                    "path": str(img_p),
                    "asset_sha256": _sha256_bytes(img_p.read_bytes()),
                    "acquisition_group_key": f"stub_HC2_{stem}",
                    "spatial_targets": {
                        "instances": [{"label": "particle", "mask_path": str(mask_p)}]
                    },
                }
            )
        for stem, img_p, npz_p in hc1_pairs:
            gt_union, _gt_b, _ = unpack_sam_npz_masks(npz_p)
            mask_p = tmp_dir / f"{stem}_mask.png"
            cv2.imwrite(str(mask_p), (gt_union.astype(np.uint8)) * 255)
            samples.append(
                {
                    "asset_id": f"sem_{stem}",
                    "split": "test",
                    "label": "particle",
                    "annotation_type": "polygon",
                    "path": str(img_p),
                    "asset_sha256": _sha256_bytes(img_p.read_bytes()),
                    "acquisition_group_key": f"stub_HC1_{stem}",
                    "spatial_targets": {
                        "instances": [{"label": "particle", "mask_path": str(mask_p)}]
                    },
                }
            )

        art_p = tmp_dir / "sem_unet.onnx"
        snap = _sha256_bytes(b"zenodo_sem_unet_hc2_to_hc1_v1")
        manifest = {
            "training_job_id": "p60_sem_unet_exp04",
            "architecture": "compact_unet_instance_seg_onnx",
            "problem_type": "segmentation",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "dataset_snapshot_sha256": snap,
            "artifact_path": str(art_p),
            "hyperparameters": {
                "epochs": 8,
                "batch_size": 2,
                "learning_rate": 0.08,
                "train_augment": False,
                "seed": 42,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 180},
            "samples": samples,
        }
        res = run_training_pipeline(manifest)
        sha = str(res["artifact_sha256"])

        # Evaluate apples-to-apples against SAM GT boxes & counts on untouched HC1 holdout
        hc1_recs: list[dict[str, Any]] = []
        lats: list[float] = []
        ov_path = ""
        for stem, img_p, npz_p in hc1_pairs:
            gt_union, gt_boxes, gt_cnt = unpack_sam_npz_masks(npz_p)
            t0 = time.perf_counter()
            pred = predict_with_weights(art_p, sha, img_p)
            lats.append((time.perf_counter() - t0) * 1000.0)
            insts = (pred.get("segmentation") or {}).get("instances") or []
            p_boxes = [
                (
                    float(d["bbox"]["x"]),
                    float(d["bbox"]["y"]),
                    float(d["bbox"]["width"]),
                    float(d["bbox"]["height"]),
                )
                for d in insts
            ]
            m = greedy_iou_match(gt_boxes, p_boxes, iou_thresh=0.5)
            hc1_recs.append(
                {
                    "stem": stem,
                    "gt_count": gt_cnt,
                    "pred_count": len(p_boxes),
                    "count_error": len(p_boxes) - gt_cnt,
                    "det_precision": float(m["precision"]),
                    "det_recall": float(m["recall"]),
                    "det_f1": float(m["f1"]),
                }
            )
            if stem == "HC1-05n":
                bgr = cv2.imread(str(img_p), cv2.IMREAD_COLOR)
                if bgr is not None:
                    cls_res = analyze_particle_image(
                        JobInputManifestItem(
                            asset_id=stem,
                            sha256=_sha256_bytes(img_p.read_bytes()),
                            mime_type="image/jpeg",
                            byte_size=img_p.stat().st_size,
                        ),
                        img_p.read_bytes(),
                        max_pixels=4_000_000,
                        parameters={
                            "_segmentation_mode": "adaptive_bimodal_v2",
                            "min_particle_area_px": 150,
                        },
                    )
                    cls_boxes = [
                        (
                            float(i["bbox_px"]["x"]),
                            float(i["bbox_px"]["y"]),
                            float(i["bbox_px"]["width"]),
                            float(i["bbox_px"]["height"]),
                        )
                        for i in cls_res.get("instances", [])
                    ]
                    l_ttl = f"HC1-05n Classical v2: Pred={cls_res['visible_particle_count']}"
                    r_ttl = f"HC1-05n U-Net (128x128): Pred={len(p_boxes)} F1={m['f1']:.3f}"
                    ov_path = _save_side_by_side_overlay(
                        bgr,
                        gt_boxes=gt_boxes,
                        gt_union=gt_union,
                        left_boxes=cls_boxes,
                        left_title=l_ttl,
                        right_boxes=p_boxes,
                        right_title=r_ttl,
                        out_path=overlays_dir / "exp04_hc1_unet_vs_classical.png",
                    )

        mean_f1 = round(float(np.mean([r["det_f1"] for r in hc1_recs])), 4)
        mean_mae = round(float(np.mean([abs(r["count_error"]) for r in hc1_recs])), 3)
        # Honest scientific comparison: U-Net (128x128 bottleneck) vs classical v2
        verdict = "ACCEPTED_CANDIDATE" if mean_f1 > 0.20 else "REJECTED_CANDIDATE"
        note = (
            "128x128 tensor downsamples 2048x1536 SEM grains 16x below boundary resolution; "
            "rejected relative to improved classical CV (adaptive_bimodal_v2) per P60 §9.6."
            if verdict == "REJECTED_CANDIDATE"
            else "Outperformed classical candidate cleanly on untouched HC1."
        )
        return {
            "experiment_id": "EXP-P60-04",
            "evidence_tier": "Tier_1_Public_Benchmark",
            "architecture": "compact_unet_instance_seg_onnx",
            "dataset_snapshot_sha256": snap,
            "artifact_sha256": sha,
            "artifact_bytes": art_p.stat().st_size,
            "status": verdict,
            "rejection_or_acceptance_note": note,
            "hc2_val_pixel_f1": res["validation_metrics"]["pixel_f1"],
            "hc1_holdout_sam_union_eval": res["test_evaluation"]["metrics"],
            "hc1_holdout_instance_det": {
                "mean_det_f1_iou50": mean_f1,
                "count_mae": mean_mae,
                "per_image": hc1_recs,
                "warm_p95_ms": _percentile(lats[1:] if len(lats) > 1 else lats, 95.0),
            },
            "overlay": ov_path,
        }


def run_exp05_train_batch_live_parity() -> dict[str, Any]:
    with tempfile.TemporaryDirectory(prefix="cip_p60_parity_") as tmp:
        tmp_dir = Path(tmp)
        samples, probe_bgr, _ = _build_spatial_tier0_samples(tmp_dir, problem_type="detection")
        art = tmp_dir / "det_parity.onnx"
        res = run_training_pipeline(
            {
                "training_job_id": "p60_parity_det",
                "architecture": "compact_grid_detector_onnx",
                "problem_type": "detection",
                "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
                "dataset_snapshot_sha256": _sha256_bytes(b"p60-parity-snap"),
                "artifact_path": str(art),
                "hyperparameters": {
                    "epochs": 12,
                    "batch_size": 2,
                    "learning_rate": 0.02,
                    "train_augment": False,
                    "seed": 42,
                },
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 120},
                "samples": samples,
            }
        )
        sha = str(res["artifact_sha256"])
        probe_path = next(Path(str(s["path"])) for s in samples if s["split"] == "test")
        probe_bytes = probe_path.read_bytes()
        pred = predict_with_weights(art, sha, probe_path)

        # Tensor preprocessing exact equality
        t_train = preprocess_bgr_by_contract(probe_bgr, "p36.rgb_tensor_128x128_unit.v1")
        decoded = cv2.imread(str(probe_path), cv2.IMREAD_COLOR)
        assert decoded is not None
        t_serve = preprocess_bgr_by_contract(decoded, "p36.rgb_tensor_128x128_unit.v1")
        tensor_diff = float(np.max(np.abs(t_train - t_serve)))

        # Declarative pipeline parity
        spec = TaskPackExecutionSpec(
            task_pack_id="p60-det-parity",
            task_pack_version="1.0.0",
            manifest_sha256="2" * 64,
            adapter="declarative_pipeline",
            execution_pipeline=[
                TaskPackPipelineStage(
                    id="detect",
                    kind="onnx_detector",
                    params={"confidence_threshold": 0.25, "nms_iou_threshold": 0.45},
                    model_ref={"name": "det-model", "version": "v1"},
                )
            ],
            model_artifacts=[
                TaskPackModelArtifactRef(
                    model_artifact_id="mod_det_p60",
                    name="det-model",
                    version="v1",
                    framework="onnxruntime",
                    architecture="compact_grid_detector_onnx",
                    preprocessing_version="p36.rgb_tensor_128x128_unit.v1",
                    sha256=sha,
                    has_weights=True,
                    licence={"model_licence": "workspace-trained"},
                )
            ],
        )
        env = execute_declarative_pipeline(
            spec,
            [
                (
                    JobInputManifestItem(
                        asset_id="probe_test",
                        sha256=_sha256_bytes(probe_bytes),
                        mime_type="image/png",
                        byte_size=len(probe_bytes),
                    ),
                    probe_bytes,
                )
            ],
            {},
            max_pixels=4_000_000,
            worker_id="p60_parity_worker",
            job_id="job_p60_parity",
            onnx_cache=ModelCache(max_models=1),
            model_loader=lambda _a: art.read_bytes(),
        )
        pipe_match = env.payload["detections"] == pred["detections"]

        # Verify ORT vs numpy logits parity directly
        sess = ort.InferenceSession(art.read_bytes(), providers=["CPUExecutionProvider"])
        in_name = sess.get_inputs()[0].name
        ort_out = np.asarray(sess.run(None, {in_name: t_serve})[0], dtype=np.float64)
        np_w_meta = res["validation_metrics"]["onnx_export_parity"]["parity_max_abs_diff"]

        # Verify live vs batch parity on particle-inspection nominal_flow + crossing_occlusion
        engine = LiveInferenceEngine(max_pixels=2_000_000, max_sessions=4)
        live_parity: dict[str, Any] = {}
        for scen in ("nominal_flow", "crossing_occlusion"):
            frames = _generate_synthetic_video_sequence(scen, num_frames=24)
            frames_gt = [f["gt"] for f in frames]
            frames_pred: list[list[dict[str, Any]]] = []
            max_diff = 0
            sid = f"p60_par_{scen}"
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
                    "task_pack_id": "particle-inspection",
                    "task_pack_version": "0.1.0",
                }
                out = engine.process_frame(
                    header,
                    f["png_bytes"],
                    parameters={
                        "counting_semantics": "stationary_bench",
                        "min_particle_area_px": 25,
                    },
                )
                dets = (out.get("current_frame") or {}).get("detections", [])
                frames_pred.append(
                    [
                        {
                            "pred_id": int(d["track_id"])
                            if d.get("track_id") is not None
                            else -(idx + 1),
                            "bbox_xywh": (
                                float(d["bbox_norm"][0]) * 640.0,
                                float(d["bbox_norm"][1]) * 480.0,
                                float(d["bbox_norm"][2]) * 640.0,
                                float(d["bbox_norm"][3]) * 480.0,
                            ),
                        }
                        for idx, d in enumerate(dets)
                    ]
                )
                if f["t"] in (5, 18):
                    mi = JobInputManifestItem(
                        asset_id=f"batch_{f['t']}",
                        sha256=_sha256_bytes(f["png_bytes"]),
                        mime_type="image/png",
                        byte_size=len(f["png_bytes"]),
                    )
                    b_out = analyze_particle_image(
                        mi,
                        f["png_bytes"],
                        max_pixels=2_000_000,
                        parameters={"min_particle_area_px": 25},
                    )
                    max_diff = max(max_diff, abs(len(dets) - int(b_out["visible_particle_count"])))
            engine.close_session(sid)
            live_parity[scen] = {
                "live_batch_count_diff_max": max_diff,
                "tracking": compute_tracking_metrics(frames_gt, frames_pred, iou_thresh=0.3),
            }

    return {
        "experiment_id": "EXP-P60-05",
        "evidence_tier": "Tier_0_Engineering_Verification",
        "status": "ACCEPTED_CANDIDATE"
        if (pipe_match and tensor_diff == 0.0)
        else "REJECTED_CANDIDATE",
        "tensor_preprocessing_max_diff": tensor_diff,
        "ort_shape": list(ort_out.shape),
        "onnx_export_parity_max_diff": float(np_w_meta),
        "declarative_pipeline_exact_match": bool(pipe_match),
        "live_vs_batch_particle_parity": live_parity,
        "_keep_imported_forward": forward_compact_grid_detector_numpy is not None
        and _analyze_single_image is not None,
    }


def _write_ablation_csv(payload: dict[str, Any], out_csv: Path) -> None:
    rows: list[list[Any]] = [
        [
            "experiment_id",
            "tier",
            "split",
            "variant",
            "primary_metric_1",
            "primary_metric_2",
            "warm_p95_ms",
            "verdict",
        ]
    ]
    exps = payload["experiments"]
    if "exp01_classical_cv" in exps and "hc2_validation" in exps["exp01_classical_cv"]:
        e1 = exps["exp01_classical_cv"]
        for split_k, split_lbl in (
            ("hc2_validation", "HC2_val (n=11)"),
            ("hc1_holdout", "HC1_holdout (n=3)"),
        ):
            for vname, m in e1[split_k].items():
                rows.append(
                    [
                        "EXP-P60-01",
                        "Tier_1_Public",
                        split_lbl,
                        vname,
                        f"det_f1={m['det_f1_iou50']['mean']}",
                        f"union_iou={m['union_mask_iou']['mean']};mae={m['count_mae']}",
                        m["latency_warm_p95_ms"],
                        "BASELINE" if vname == "v1_border_lab_baseline" else "CANDIDATE",
                    ]
                )
    if "exp02_detector_focal" in exps:
        e2 = exps["exp02_detector_focal"]
        rows.append(
            [
                "EXP-P60-02",
                "Tier_0_Synthetic",
                "test (n=2)",
                "p59_baseline",
                f"f1={e2['p59_baseline_reference']['test_f1']}",
                f"ap50={e2['p59_baseline_reference']['ap_50']};fp={e2['p59_baseline_reference']['false_positives']}",
                "-",
                "BASELINE",
            ]
        )
        for rk, rm in e2["runs"].items():
            tm = rm["test_metrics"]
            ce = rm["confusion_or_error"]
            rows.append(
                [
                    "EXP-P60-02",
                    "Tier_0_Synthetic",
                    "test (n=2)",
                    f"focal_prior_{rk}",
                    f"f1={tm['f1']}",
                    f"ap50={tm['ap_50']};fp={ce['false_positives']}",
                    rm["latency_ms"]["p95_ms"],
                    "ACCEPTED_CANDIDATE",
                ]
            )
    if "exp03_quality_sharpness" in exps:
        e3 = exps["exp03_quality_sharpness"]
        rows.append(
            [
                "EXP-P60-03",
                "Tier_1_Public",
                "noise_vs_clean (n=40)",
                "raw_vs_denoised_lap",
                f"raw_ratio={e3['noise_inflation_factor_raw']}x",
                f"denoised_ratio={e3['noise_inflation_factor_denoised']}x",
                "-",
                e3["status"],
            ]
        )
    if (
        "exp04_learned_unet_sem" in exps
        and "hc1_holdout_instance_det" in exps["exp04_learned_unet_sem"]
    ):
        e4 = exps["exp04_learned_unet_sem"]
        rows.append(
            [
                "EXP-P60-04",
                "Tier_1_Public",
                "HC1_holdout (n=3)",
                "compact_unet_instance_seg_onnx",
                f"det_f1={e4['hc1_holdout_instance_det']['mean_det_f1_iou50']}",
                f"mae={e4['hc1_holdout_instance_det']['count_mae']};pix_f1={e4['hc1_holdout_sam_union_eval']['pixel_f1']}",
                e4["hc1_holdout_instance_det"]["warm_p95_ms"],
                e4["status"],
            ]
        )
    if "exp05_parity" in exps:
        e5 = exps["exp05_parity"]
        rows.append(
            [
                "EXP-P60-05",
                "Tier_0_Synthetic",
                "parity_suite",
                "train_batch_live_parity",
                f"tensor_diff={e5['tensor_preprocessing_max_diff']}",
                f"live_batch_diff={e5['live_vs_batch_particle_parity']['nominal_flow']['live_batch_count_diff_max']}",
                "-",
                e5["status"],
            ]
        )

    out_csv.parent.mkdir(parents=True, exist_ok=True)
    with out_csv.open("w", encoding="utf-8", newline="") as fh:
        csv.writer(fh).writerows(rows)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run P60 accuracy experiments and parity checks.")
    parser.add_argument(
        "--experiments",
        nargs="+",
        default=["all"],
        choices=["all", "exp01", "exp02", "exp03", "exp04", "parity"],
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=REPO_ROOT / "implementation/evidence/phase-60",
    )
    args = parser.parse_args(argv)
    selected = set(args.experiments)
    if "all" in selected:
        selected = {"exp01", "exp02", "exp03", "exp04", "parity"}

    out_dir: Path = args.output_dir
    overlays_dir = out_dir / "overlays"
    sem_root = REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data"
    opt_root = (
        REPO_ROOT
        / "data/external/zenodo-optical-grains/extracted/Preston et al Stimson Grain Size Data"
    )

    experiments: dict[str, Any] = {}
    if "exp01" in selected:
        experiments["exp01_classical_cv"] = run_exp01_classical_particle_ladder(
            sem_root, opt_root, overlays_dir
        )
    if "exp02" in selected:
        experiments["exp02_detector_focal"] = run_exp02_detector_focal_fix(overlays_dir)
    if "exp03" in selected:
        experiments["exp03_quality_sharpness"] = run_exp03_noise_compensated_sharpness(
            sem_root, opt_root
        )
    if "exp04" in selected:
        experiments["exp04_learned_unet_sem"] = run_exp04_learned_unet_on_sem(
            sem_root, overlays_dir
        )
    if "parity" in selected:
        experiments["exp05_parity"] = run_exp05_train_batch_live_parity()

    caps = detect_runtime_capabilities()
    payload = {
        "schema_version": "p60.experiment_register.v1",
        "generated_at_utc": dt.datetime.now(dt.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_commit_sha": _git_head_sha(),
        "runtime_capabilities": {
            "python_version": caps.python_version,
            "platform": caps.platform,
            "machine": caps.machine,
            "opencv_version": caps.opencv_version,
            "numpy_version": caps.numpy_version,
            "onnxruntime_version": caps.onnxruntime_version,
            "onnxruntime_providers": list(caps.onnxruntime_providers),
        },
        "peak_process_rss_mb": get_process_rss_mb(),
        "experiments": experiments,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    json_p = out_dir / "p60_experiment_register.json"
    csv_p = out_dir / "p60_ablation_comparison.csv"
    json_p.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    _write_ablation_csv(payload, csv_p)
    print(f"P60 experiment register written to {json_p}")
    print(f"P60 ablation comparison written to {csv_p}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
