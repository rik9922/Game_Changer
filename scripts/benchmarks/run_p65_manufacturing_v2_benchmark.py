"""Reproducible P65 VisA Benchmark: v0.1.0 vs v0.2.0 Glare-Suppressed Coreset.

Evaluates on the EXACT same `seed=42` disjoint VisA (`CC BY 4.0`) `capsules` & `candle`
splits and strict `(mask_gray > 0)` binarization as P62:
- Baseline A (`v0.1.0`): Classical local Lab+Laplacian (`manufacturing_inspection.py`)
- Candidate B (`v0.2.0` zero-ref): Glare-suppressed Lab+Laplacian + fg chromaticity
- Candidate C (`v0.2.0` coreset): Translation-invariant `16x16` Normal Patch Coreset (`K=256`)
- Candidate D (`v0.2.0` hybrid): Val-normal z-normalized Coreset + Glare-suppressed fusion

Also verifies:
- Blur/dark capture-quality abstention (`CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT`, `10/10`)
- Live (`task_pack_version="0.2.0"`) vs Batch (`execute_trusted_task_pack`) parity (`0` mismatches)
- Saves 4 before-vs-after PNG comparison overlays under `implementation/evidence/phase-65/overlays/`
"""

from __future__ import annotations

import csv
import hashlib
import json
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from vision_worker.adapters import execute_trusted_task_pack  # noqa: E402
from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.live_inference import LiveInferenceEngine  # noqa: E402
from vision_worker.manufacturing_inspection import (  # noqa: E402
    _compute_local_anomaly_map,
    analyze_surface_image,
)
from vision_worker.manufacturing_inspection_v2 import (  # noqa: E402
    analyze_surface_image_v2,
    compute_glare_suppressed_anomaly_map,
    compute_specular_glare_mask,
    fit_patch_coreset_bank,
    score_with_patch_coreset,
)

VISA_ROOT = REPO_ROOT / "data" / "external" / "visa" / "extracted_subset"
OUT_DIR = REPO_ROOT / "implementation" / "evidence" / "phase-65"
OVERLAY_DIR = OUT_DIR / "overlays"


def _compute_binary_auc_pr(y_true: np.ndarray, y_score: np.ndarray) -> tuple[float, float]:
    yt = (np.asarray(y_true) > 0).astype(np.int64).reshape(-1)
    ys = np.asarray(y_score, dtype=np.float64).reshape(-1)
    pos = int(np.sum(yt == 1))
    neg = int(np.sum(yt == 0))
    if pos == 0 or neg == 0:
        return 0.5, float(pos) / max(1, yt.size)
    order = np.argsort(-ys, kind="mergesort")
    yt_ord = yt[order]
    tps = np.cumsum(yt_ord == 1, dtype=np.float64)
    fps = np.cumsum(yt_ord == 0, dtype=np.float64)
    tpr = np.concatenate([[0.0], tps / float(pos)])
    fpr = np.concatenate([[0.0], fps / float(neg)])
    auroc = float(np.trapezoid(tpr, fpr))

    prec = tps / np.maximum(1.0, tps + fps)
    rec_prev = np.concatenate([[0.0], tps[:-1] / float(pos)])
    rec_curr = tps / float(pos)
    auprc = float(np.sum((rec_curr - rec_prev) * prec))
    return round(auroc, 4), round(auprc, 4)


def _fpr_at_tpr95(y_true: np.ndarray, y_score: np.ndarray) -> float:
    yt = (np.asarray(y_true) > 0).astype(np.int64).reshape(-1)
    ys = np.asarray(y_score, dtype=np.float64).reshape(-1)
    pos = int(np.sum(yt == 1))
    neg = int(np.sum(yt == 0))
    if pos == 0 or neg == 0:
        return 1.0
    order = np.argsort(-ys, kind="mergesort")
    yt_ord = yt[order]
    tps = np.cumsum(yt_ord == 1, dtype=np.float64) / float(pos)
    fps = np.cumsum(yt_ord == 0, dtype=np.float64) / float(neg)
    idx = np.where(tps >= 0.95)[0]
    if idx.size == 0:
        return 1.0
    return round(float(fps[int(idx[0])]), 4)


def _classification_metrics(
    y_true: np.ndarray, y_score: np.ndarray, threshold: float
) -> dict[str, Any]:
    yt = (np.asarray(y_true) > 0).astype(np.int64)
    yp = (np.asarray(y_score, dtype=np.float64) >= threshold).astype(np.int64)
    tp = int(np.sum((yt == 1) & (yp == 1)))
    fp = int(np.sum((yt == 0) & (yp == 1)))
    fn = int(np.sum((yt == 1) & (yp == 0)))
    tn = int(np.sum((yt == 0) & (yp == 0)))
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2.0 * prec * rec) / max(1e-9, prec + rec)
    fpr = fp / max(1, fp + tn)
    return {
        "threshold": round(float(threshold), 4),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "tn": tn,
        "precision": round(float(prec), 4),
        "recall": round(float(rec), 4),
        "f1": round(float(f1), 4),
        "fpr": round(float(fpr), 4),
    }


def _tune_best_f1_threshold(y_true: np.ndarray, y_score: np.ndarray) -> float:
    qs = np.unique(np.quantile(y_score, np.linspace(0.05, 0.99, 95)))
    best_thr = float(qs[0])
    best_f1 = -1.0
    for thr in qs:
        m = _classification_metrics(y_true, y_score, float(thr))
        if float(m["f1"]) > best_f1:
            best_f1 = float(m["f1"])
            best_thr = float(thr)
    return best_thr


def _compute_pixel_metrics(
    gt_masks: list[np.ndarray],
    pred_maps: list[np.ndarray],
    val_masks: list[np.ndarray],
    val_maps: list[np.ndarray],
) -> dict[str, float]:
    target_hw = (128, 128)
    val_y = np.concatenate(
        [
            (cv2.resize(m, target_hw, interpolation=cv2.INTER_NEAREST) > 0)
            .astype(np.uint8)
            .reshape(-1)
            for m in val_masks
        ]
    )
    val_s = np.concatenate(
        [
            cv2.resize(p.astype(np.float32), target_hw, interpolation=cv2.INTER_LINEAR).reshape(-1)
            for p in val_maps
        ]
    )
    qs = np.unique(np.quantile(val_s, np.linspace(0.50, 0.995, 45)))
    best_thr = float(qs[0]) if qs.size else 0.5
    best_dice = -1.0
    for thr in qs:
        yp = (val_s >= thr).astype(np.uint8)
        inter = int(np.sum((yp == 1) & (val_y == 1)))
        denom = int(np.sum(yp) + np.sum(val_y))
        dice = (2.0 * inter) / max(1, denom)
        if dice > best_dice:
            best_dice = dice
            best_thr = float(thr)

    test_y = np.concatenate(
        [
            (cv2.resize(m, target_hw, interpolation=cv2.INTER_NEAREST) > 0)
            .astype(np.uint8)
            .reshape(-1)
            for m in gt_masks
        ]
    )
    test_s = np.concatenate(
        [
            cv2.resize(p.astype(np.float32), target_hw, interpolation=cv2.INTER_LINEAR).reshape(-1)
            for p in pred_maps
        ]
    )
    px_auroc, px_auprc = _compute_binary_auc_pr(test_y, test_s)
    yp_t = (test_s >= best_thr).astype(np.uint8)
    inter = int(np.sum((yp_t == 1) & (test_y == 1)))
    union = int(np.sum((yp_t == 1) | (test_y == 1)))
    dice = (2.0 * inter) / max(1, int(np.sum(yp_t) + np.sum(test_y)))
    iou = inter / max(1, union)
    return {
        "pixel_auroc": px_auroc,
        "pixel_auprc": px_auprc,
        "pixel_dice": round(float(dice), 4),
        "pixel_iou": round(float(iou), 4),
        "tuned_pixel_threshold": round(float(best_thr), 4),
    }


def _load_visa_category_records(category: str) -> dict[str, list[dict[str, Any]]]:
    anno_csv = VISA_ROOT / category / "image_anno.csv"
    normals: list[dict[str, Any]] = []
    anomalies: list[dict[str, Any]] = []
    with anno_csv.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            rel_img = str(row["image"]).strip()
            rel_mask = str(row.get("mask", "")).strip()
            label_str = str(row.get("label", "normal")).strip()
            rec = {
                "category": category,
                "rel_img": rel_img,
                "img_path": VISA_ROOT / rel_img,
                "label_str": label_str,
                "is_anomalous": label_str.lower() != "normal",
                "mask_path": (VISA_ROOT / rel_mask) if rel_mask else None,
            }
            if rec["is_anomalous"]:
                anomalies.append(rec)
            else:
                normals.append(rec)

    normals.sort(key=lambda r: r["rel_img"])
    anomalies.sort(key=lambda r: r["rel_img"])
    rng = np.random.default_rng(42)
    normals_shuf = [normals[i] for i in rng.permutation(len(normals))]
    anomalies_shuf = [anomalies[i] for i in rng.permutation(len(anomalies))]

    n_train = int(round(len(normals_shuf) * 0.6))
    n_val = int(round(len(normals_shuf) * 0.2))
    a_train = int(round(len(anomalies_shuf) * 0.6))
    a_val = int(round(len(anomalies_shuf) * 0.2))

    return {
        "train_normal": normals_shuf[:n_train],
        "val_normal": normals_shuf[n_train : n_train + n_val],
        "test_normal": normals_shuf[n_train + n_val :],
        "train_anomaly": anomalies_shuf[:a_train],
        "val_anomaly": anomalies_shuf[a_train : a_train + a_val],
        "test_anomaly": anomalies_shuf[a_train + a_val :],
    }


def _draw_heatmap_panel(
    bgr: np.ndarray, amap: np.ndarray, max_val: float, title: str
) -> np.ndarray:
    h, w = 256, 256
    vis = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA)
    up = cv2.resize(amap.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    norm = np.clip((up / max(1e-3, max_val)) * 255.0, 0, 255).astype(np.uint8)
    heat = cv2.applyColorMap(norm, cv2.COLORMAP_INFERNO)
    out = cv2.addWeighted(vis, 0.56, heat, 0.44, 0)
    cv2.rectangle(out, (0, 0), (w, 26), (18, 28, 36), -1)
    cv2.putText(
        out, title[:34], (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (240, 248, 245), 1, cv2.LINE_AA
    )
    return out


def _save_v1_v2_overlay(
    out_path: Path,
    bgr: np.ndarray,
    gt_mask: np.ndarray | None,
    v1_map: np.ndarray,
    v2_map: np.ndarray,
    header_text: str,
    v2_label: str,
) -> None:
    w, h = 256, 256
    p_orig = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA)
    cv2.rectangle(p_orig, (0, 0), (w, 26), (18, 28, 36), -1)
    cv2.putText(
        p_orig,
        header_text[:34],
        (6, 18),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.44,
        (240, 248, 245),
        1,
        cv2.LINE_AA,
    )

    p_gt = p_orig.copy()
    if gt_mask is not None:
        m_res = (cv2.resize(gt_mask, (w, h), interpolation=cv2.INTER_NEAREST) > 0).astype(np.uint8)
        overlay = p_gt.copy()
        overlay[m_res > 0] = (40, 70, 245)
        p_gt = cv2.addWeighted(p_gt, 0.5, overlay, 0.5, 0)
        lbl = f"GT (mask>0, px={int(np.sum(gt_mask > 0))})"
    else:
        lbl = "GT: Normal (0 defect px)"
    cv2.rectangle(p_gt, (0, 0), (w, 26), (18, 28, 36), -1)
    cv2.putText(p_gt, lbl, (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (240, 248, 245), 1, cv2.LINE_AA)

    p_v1 = _draw_heatmap_panel(
        bgr, v1_map, max(6.0, float(np.quantile(v1_map, 0.99))), "v0.1.0 Classical"
    )
    p_v2 = _draw_heatmap_panel(bgr, v2_map, max(4.0, float(np.max(v2_map))), v2_label)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), np.hstack([p_orig, p_gt, p_v1, p_v2]))


def _eval_category(category: str) -> dict[str, Any]:
    splits = _load_visa_category_records(category)

    def _load_bgr(rec: dict[str, Any]) -> np.ndarray:
        img = cv2.imread(str(rec["img_path"]), cv2.IMREAD_COLOR)
        if img is None:
            raise RuntimeError(f"Failed to decode {rec['img_path']}")
        return np.asarray(img, dtype=np.uint8)

    def _load_gt(rec: dict[str, Any], shape_hw: tuple[int, int]) -> np.ndarray:
        mp = rec["mask_path"]
        if mp is None:
            return np.zeros(shape_hw, dtype=np.uint8)
        raw_m = cv2.imread(str(mp), cv2.IMREAD_GRAYSCALE)
        if raw_m is None:
            raise RuntimeError(f"Failed to decode mask {mp}")
        binary = (raw_m > 0).astype(np.uint8)
        if int(np.sum(binary)) <= 0:
            raise RuntimeError(f"Empty GT mask: {mp}")
        return binary

    train_norm_bgr = [_load_bgr(r) for r in splits["train_normal"]]
    val_records = splits["val_normal"] + splits["val_anomaly"]
    test_records = splits["test_normal"] + splits["test_anomaly"]

    val_bgr = [_load_bgr(r) for r in val_records]
    val_y = np.array([1 if r["is_anomalous"] else 0 for r in val_records], dtype=np.int64)
    val_gt_masks = [
        _load_gt(r, (b.shape[0], b.shape[1])) for r, b in zip(val_records, val_bgr, strict=True)
    ]

    test_bgr = [_load_bgr(r) for r in test_records]
    test_y = np.array([1 if r["is_anomalous"] else 0 for r in test_records], dtype=np.int64)
    test_gt_masks = [
        _load_gt(r, (b.shape[0], b.shape[1])) for r, b in zip(test_records, test_bgr, strict=True)
    ]

    # Fit translation-invariant normal coreset strictly on train_normal
    t_fit0 = time.perf_counter()
    bank = fit_patch_coreset_bank(
        train_norm_bgr, max_coreset_size=256, grid_hw=(16, 16), glare_suppression=True, seed=42
    )
    fit_ms = round((time.perf_counter() - t_fit0) * 1000.0, 2)

    # Evaluate A: v0.1.0 Classical
    t_a = time.perf_counter()
    a_val_sc: list[float] = []
    a_val_mp: list[np.ndarray] = []
    for r, b in zip(val_records, val_bgr, strict=True):
        raw_b = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_b).hexdigest(),
            byte_size=len(raw_b),
        )
        res = analyze_surface_image(
            man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        a_val_sc.append(float(res["anomaly_score"]))
        a_val_mp.append(_compute_local_anomaly_map(b))

    a_test_sc: list[float] = []
    a_test_mp: list[np.ndarray] = []
    for r, b in zip(test_records, test_bgr, strict=True):
        raw_b = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_b).hexdigest(),
            byte_size=len(raw_b),
        )
        res = analyze_surface_image(
            man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        a_test_sc.append(float(res["anomaly_score"]))
        a_test_mp.append(_compute_local_anomaly_map(b))
    a_ms = (time.perf_counter() - t_a) * 1000.0 / max(1, len(val_records) + len(test_records))

    # Evaluate B: v0.2.0 Zero-Ref Glare-Suppressed + Chromaticity
    t_b = time.perf_counter()
    b_val_sc: list[float] = []
    b_val_mp: list[np.ndarray] = []
    for r, b in zip(val_records, val_bgr, strict=True):
        raw_b = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_b).hexdigest(),
            byte_size=len(raw_b),
        )
        res = analyze_surface_image_v2(
            man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        b_val_sc.append(float(res["anomaly_score"]))
        mp, _ = compute_glare_suppressed_anomaly_map(b, glare_suppression=True)
        b_val_mp.append(mp)

    b_test_sc: list[float] = []
    b_test_mp: list[np.ndarray] = []
    for r, b in zip(test_records, test_bgr, strict=True):
        raw_b = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_b).hexdigest(),
            byte_size=len(raw_b),
        )
        res = analyze_surface_image_v2(
            man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        b_test_sc.append(float(res["anomaly_score"]))
        mp, _ = compute_glare_suppressed_anomaly_map(b, glare_suppression=True)
        b_test_mp.append(mp)
    b_ms = (time.perf_counter() - t_b) * 1000.0 / max(1, len(val_records) + len(test_records))

    # Evaluate C: v0.2.0 Translation-Invariant Normal Patch Coreset
    t_c = time.perf_counter()
    c_val_sc: list[float] = []
    c_val_mp: list[np.ndarray] = []
    for b in val_bgr:
        sc, mp = score_with_patch_coreset(b, bank)
        c_val_sc.append(sc)
        c_val_mp.append(mp)
    c_test_sc: list[float] = []
    c_test_mp: list[np.ndarray] = []
    for b in test_bgr:
        sc, mp = score_with_patch_coreset(b, bank)
        c_test_sc.append(sc)
        c_test_mp.append(mp)
    c_ms = (time.perf_counter() - t_c) * 1000.0 / max(1, len(val_records) + len(test_records))

    # Evaluate D: Hybrid Z-Normalized (Coreset + Glare-Suppressed Chromaticity)
    b_val_norm_arr = np.asarray(b_val_sc, dtype=np.float64)[val_y == 0]
    c_val_norm_arr = np.asarray(c_val_sc, dtype=np.float64)[val_y == 0]
    b_mu, b_sd = float(np.mean(b_val_norm_arr)), max(0.5, float(np.std(b_val_norm_arr)))
    c_mu, c_sd = float(np.mean(c_val_norm_arr)), max(0.25, float(np.std(c_val_norm_arr)))

    d_val_sc = [
        round(0.65 * ((cs - c_mu) / c_sd) + 0.35 * ((bs - b_mu) / b_sd), 4)
        for cs, bs in zip(c_val_sc, b_val_sc, strict=True)
    ]
    d_test_sc = [
        round(0.65 * ((cs - c_mu) / c_sd) + 0.35 * ((bs - b_mu) / b_sd), 4)
        for cs, bs in zip(c_test_sc, b_test_sc, strict=True)
    ]
    d_val_mp = [
        0.65
        * (
            cv2.resize(cm.astype(np.float32), (128, 128), interpolation=cv2.INTER_LINEAR)
            / max(1.0, float(np.max(cm)))
        )
        + 0.35
        * (
            cv2.resize(bm.astype(np.float32), (128, 128), interpolation=cv2.INTER_LINEAR)
            / max(1.0, float(np.max(bm)))
        )
        for cm, bm in zip(c_val_mp, b_val_mp, strict=True)
    ]
    d_test_mp = [
        0.65
        * (
            cv2.resize(cm.astype(np.float32), (128, 128), interpolation=cv2.INTER_LINEAR)
            / max(1.0, float(np.max(cm)))
        )
        + 0.35
        * (
            cv2.resize(bm.astype(np.float32), (128, 128), interpolation=cv2.INTER_LINEAR)
            / max(1.0, float(np.max(bm)))
        )
        for cm, bm in zip(c_test_mp, b_test_mp, strict=True)
    ]

    def _summarize(
        name: str,
        v_sc: list[float],
        t_sc: list[float],
        v_mp: list[np.ndarray],
        t_mp: list[np.ndarray],
        ms: float,
    ) -> dict[str, Any]:
        vs = np.asarray(v_sc, dtype=np.float64)
        ts = np.asarray(t_sc, dtype=np.float64)
        val_norm_s = vs[val_y == 0]
        thr_f1 = _tune_best_f1_threshold(val_y, vs)
        thr_q95 = float(np.quantile(val_norm_s, 0.95))
        thr_q99 = float(np.quantile(val_norm_s, 0.99))
        auroc, auprc = _compute_binary_auc_pr(test_y, ts)
        anom_val_idx = [i for i, y in enumerate(val_y) if y == 1]
        anom_test_idx = [i for i, y in enumerate(test_y) if y == 1]
        px = _compute_pixel_metrics(
            [test_gt_masks[i] for i in anom_test_idx],
            [t_mp[i] for i in anom_test_idx],
            [val_gt_masks[i] for i in anom_val_idx],
            [v_mp[i] for i in anom_val_idx],
        )
        return {
            "method": name,
            "image_auroc": auroc,
            "image_auprc": auprc,
            "fpr_at_tpr95": _fpr_at_tpr95(test_y, ts),
            "at_val_f1_threshold": _classification_metrics(test_y, ts, thr_f1),
            "at_val_normal_q95": _classification_metrics(test_y, ts, thr_q95),
            "at_val_normal_q99": _classification_metrics(test_y, ts, thr_q99),
            "pixel_localization": px,
            "ms_per_image": round(float(ms), 2),
        }

    methods = [
        _summarize("v0_1_0_classical_surface_cv", a_val_sc, a_test_sc, a_val_mp, a_test_mp, a_ms),
        _summarize(
            "v0_2_0_glare_suppressed_chroma_cv", b_val_sc, b_test_sc, b_val_mp, b_test_mp, b_ms
        ),
        _summarize("v0_2_0_patch_coreset_ti", c_val_sc, c_test_sc, c_val_mp, c_test_mp, c_ms),
        _summarize(
            "v0_2_0_hybrid_coreset_chroma", d_val_sc, d_test_sc, d_val_mp, d_test_mp, b_ms + c_ms
        ),
    ]

    anom_test_pos = [i for i, y in enumerate(test_y) if y == 1]
    norm_test_pos = [i for i, y in enumerate(test_y) if y == 0]
    first_anom = anom_test_pos[0]
    hard_norm = max(norm_test_pos, key=lambda idx: a_test_sc[idx])

    _save_v1_v2_overlay(
        OVERLAY_DIR / f"{category}_v1_vs_v2_anomaly.png",
        test_bgr[first_anom],
        test_gt_masks[first_anom],
        a_test_mp[first_anom],
        c_test_mp[first_anom],
        f"{category} anomaly ({test_records[first_anom]['label_str']})",
        f"v0.2.0 Coreset ({c_test_sc[first_anom]:.2f})",
    )
    if category == "capsules":
        _save_v1_v2_overlay(
            OVERLAY_DIR / "capsules_v1_vs_v2_hard_normal.png",
            test_bgr[hard_norm],
            None,
            a_test_mp[hard_norm],
            c_test_mp[hard_norm],
            f"Hard Normal (v1={a_test_sc[hard_norm]:.2f})",
            f"v0.2.0 Coreset ({c_test_sc[hard_norm]:.2f})",
        )
        # Glare mask overlay visualization
        g_mask = compute_specular_glare_mask(cv2.resize(test_bgr[hard_norm], (256, 256)))
        p_raw = cv2.resize(test_bgr[hard_norm], (256, 256))
        p_glare = p_raw.copy()
        p_glare[g_mask] = (255, 210, 40)
        cv2.rectangle(p_glare, (0, 0), (256, 26), (18, 28, 36), -1)
        cv2.putText(
            p_glare,
            "Specular Mask (cyan)",
            (6, 18),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.44,
            (240, 248, 245),
            1,
            cv2.LINE_AA,
        )
        p_v1h = _draw_heatmap_panel(
            p_raw,
            a_test_mp[hard_norm],
            max(6.0, float(np.quantile(a_test_mp[hard_norm], 0.99))),
            "v0.1.0 No Glare Suppr",
        )
        p_v2h = _draw_heatmap_panel(
            p_raw,
            b_test_mp[hard_norm],
            max(4.0, float(np.quantile(b_test_mp[hard_norm], 0.99))),
            "v0.2.0 Glare Suppressed",
        )
        cv2.imwrite(
            str(OVERLAY_DIR / "glare_suppression_comparison.png"),
            np.hstack([p_raw, p_glare, p_v1h, p_v2h]),
        )

    # Quality-failure separation check & Live/Batch v0.2.0 parity
    q_tested = q_abstained = 0
    for idx_q in norm_test_pos[:5]:
        src = test_bgr[idx_q]
        for variant in (
            cv2.GaussianBlur(src, (45, 45), 18.0),
            np.clip(src.astype(np.float32) * 0.06, 0, 255).astype(np.uint8),
        ):
            ok, buf = cv2.imencode(".jpg", variant)
            assert ok
            raw_b = buf.tobytes()
            man = JobInputManifestItem(
                asset_id=f"qual:{category}:{idx_q}",
                mime_type="image/jpeg",
                sha256=hashlib.sha256(raw_b).hexdigest(),
                byte_size=len(raw_b),
            )
            q_res = analyze_surface_image_v2(
                man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
            )
            q_tested += 1
            if q_res["abstained"] and any(
                r.startswith("CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT")
                for r in q_res["abstention_reasons"]
            ):
                q_abstained += 1

    live_engine = LiveInferenceEngine(max_pixels=16_000_000)
    parity_samples = norm_test_pos[:5] + anom_test_pos[:5]
    parity_mismatches = 0
    for idx_p in parity_samples:
        rec = test_records[idx_p]
        raw_b = Path(rec["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=rec["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_b).hexdigest(),
            byte_size=len(raw_b),
        )
        batch_env = execute_trusted_task_pack(
            "manufacturing-surface-inspection",
            "0.2.0",
            [(man, raw_b)],
            {"surface_category": category},
            max_pixels=16_000_000,
            worker_id="bench_p65",
        )
        batch_item = batch_env.payload["items"][0]
        live_out = live_engine.process_frame(
            {
                "session_id": f"lsn_p65_{category}",
                "seq": idx_p + 1,
                "task_pack_id": "manufacturing-surface-inspection",
                "task_pack_version": "0.2.0",
                "mime_type": "image/jpeg",
                "parameters": {"surface_category": category, "live_tracking": {"enabled": False}},
            },
            raw_b,
        )
        cf = live_out["current_frame"]
        if (
            abs(float(batch_item["anomaly_score"]) - float(cf["anomaly_score"])) > 1e-4
            or int(batch_item["defect_candidate_count"]) != int(cf["defect_candidate_count"])
            or str(batch_item["capture_quality_verdict"]) != str(cf["capture_quality_verdict"])
        ):
            parity_mismatches += 1

    return {
        "category": category,
        "split_counts": {k: len(v) for k, v in splits.items()},
        "coreset_fit_ms": fit_ms,
        "coreset_size": int(bank["coreset_size"]),
        "methods": methods,
        "quality_separation": {
            "cases_tested": q_tested,
            "abstained": q_abstained,
            "pass_rate": round(q_abstained / max(1, q_tested), 4),
        },
        "live_vs_batch_v2_parity": {
            "samples_tested": len(parity_samples),
            "mismatches": parity_mismatches,
        },
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OVERLAY_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.perf_counter()
    report = {
        "schema_version": "p65.visa_v2_comparison.v1",
        "dataset": {
            "name": "Amazon Visual Anomaly (VisA)",
            "licence": "CC BY 4.0",
            "categories": ["capsules", "candle"],
            "seed": 42,
            "gt_mask_binarization": "mask_gray > 0",
        },
        "categories": [_eval_category("capsules"), _eval_category("candle")],
        "elapsed_sec": round(time.perf_counter() - t0, 2),
    }
    (OUT_DIR / "p65_visa_v2_comparison.json").write_text(
        json.dumps(report, indent=2), encoding="utf-8"
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
