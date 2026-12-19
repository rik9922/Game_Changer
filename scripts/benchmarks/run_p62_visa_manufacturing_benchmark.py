"""Reproducible P62 Manufacturing Surface Inspection Benchmark on Amazon VisA (CC BY 4.0).

Evaluates four progressive methods on the verified extracted VisA categories
(`capsules` and `candle` from `data/external/visa/extracted_subset`):
- M1: Classical Lab+Laplacian surface anomaly baseline (`manufacturing_inspection.py`)
- M2: Normal Patch Memory Anomaly ONNX (`training_p37`, `64x64 -> 8x8`, ORT verified)
- M3: Multiscale Patch Memory Anomaly (`128x128 -> 16x16` Lab+Sobel+Laplacian, normal-only fit)
- M4: Compact U-Net Supervised Anomaly Segmenter ONNX (`training_det_seg`, disjoint train split)

Also measures:
- Normal-only FPR threshold sweep (`val_f1_optimal`, `val_normal_q95`, `val_normal_q99`, `FPR@95%TPR`)
- Pixel localization AUROC / AUPRC / Dice / IoU using strictly `(gt_mask > 0)` binarization
- Capture-quality separation (`CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT` on blur & dark captures)
- Live (`LiveInferenceEngine`) vs Batch (`OpenCvSurfaceAnomalyAdapter`) parity
- Annotated visual overlays saved under `implementation/evidence/phase-62/overlays/`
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
import onnxruntime as ort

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
from vision_worker.preprocessing import preprocess_bgr_by_contract  # noqa: E402
from vision_worker.training_det_seg import (  # noqa: E402
    DET_SEG_CONTRACT_ID,
    build_compact_unet_seg_onnx_bytes,
    forward_compact_unet_seg_numpy,
    train_compact_unet_instance_seg,
)
from vision_worker.training_p37 import (  # noqa: E402
    ANOMALY_CONTRACT_ID,
    build_normal_patch_anomaly_onnx_bytes,
    forward_normal_patch_anomaly_numpy,
    train_normal_patch_memory_anomaly,
)

VISA_ROOT = REPO_ROOT / "data" / "external" / "visa" / "extracted_subset"
OUT_DIR = REPO_ROOT / "implementation" / "evidence" / "phase-62"
OVERLAY_DIR = OUT_DIR / "overlays"


def _compute_binary_auc_pr(y_true: np.ndarray, y_score: np.ndarray) -> tuple[float, float]:
    """Compute exact ROC-AUC and Average Precision (AUPRC) via trapezoidal/step rank sort."""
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
    rec_prev = np.concatenate([[0.0], (tps[:-1]) / float(pos)])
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
) -> dict[str, float]:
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
        if m["f1"] > best_f1:
            best_f1 = m["f1"]
            best_thr = float(thr)
    return best_thr


def _compute_pixel_metrics(
    gt_masks: list[np.ndarray],
    pred_maps: list[np.ndarray],
    val_masks: list[np.ndarray],
    val_maps: list[np.ndarray],
) -> dict[str, float]:
    """Compute test pixel AUROC/AUPRC + val-tuned Dice/IoU over normalized (128x128) grids."""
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
    """Load category image/mask records deterministically (`seed=42`, strictly `(mask > 0)`)."""
    anno_csv = VISA_ROOT / category / "image_anno.csv"
    normals: list[dict[str, Any]] = []
    anomalies: list[dict[str, Any]] = []
    with anno_csv.open("r", encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            rel_img = str(row["image"]).strip()
            rel_mask = str(row.get("mask", "")).strip()
            label_str = str(row.get("label", "normal")).strip()
            img_path = VISA_ROOT / rel_img
            rec = {
                "category": category,
                "rel_img": rel_img,
                "img_path": img_path,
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
    n_idx = rng.permutation(len(normals))
    a_idx = rng.permutation(len(anomalies))
    normals_shuf = [normals[i] for i in n_idx]
    anomalies_shuf = [anomalies[i] for i in a_idx]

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


def _extract_multiscale_patch_features(bgr: np.ndarray) -> np.ndarray:
    """Compute `(16, 16, 6)` normalized Lab + Sobel + Laplacian patch features on `128x128`."""
    resized = cv2.resize(bgr, (128, 128), interpolation=cv2.INTER_AREA)
    lab = cv2.cvtColor(resized, cv2.COLOR_BGR2Lab).astype(np.float32)
    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    sobel = np.sqrt(gx * gx + gy * gy)
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F, ksize=3))
    channels = np.concatenate([lab, sobel[..., None], lap[..., None]], axis=2)  # (128,128,5)
    grid = channels.reshape(16, 8, 16, 8, 5).mean(axis=(1, 3))
    # Also include 8x8 local contrast residual of L channel per patch
    l_diff = np.abs(lab[:, :, 0] - cv2.GaussianBlur(lab[:, :, 0], (15, 15), 4.0))
    l_grid = l_diff.reshape(16, 8, 16, 8).mean(axis=(1, 3))[..., None]
    return np.concatenate([grid, l_grid], axis=2).astype(np.float64)


def _fit_and_eval_multiscale(
    train_normals: list[np.ndarray], eval_bgrs: list[np.ndarray]
) -> tuple[list[float], list[np.ndarray]]:
    feats_tr = np.stack([_extract_multiscale_patch_features(b) for b in train_normals], axis=0)
    mean = np.mean(feats_tr, axis=0)
    std = np.maximum(np.std(feats_tr, axis=0), 2.0)
    scores: list[float] = []
    maps: list[np.ndarray] = []
    for bgr in eval_bgrs:
        f = _extract_multiscale_patch_features(bgr)
        z2 = ((f - mean) / std) ** 2
        amap = np.sum(z2, axis=2)
        flat = np.sort(amap.reshape(-1))
        top_k = flat[-min(6, flat.size) :]
        scores.append(round(float(np.mean(top_k)), 4))
        maps.append(amap)
    return scores, maps


def _draw_heatmap_panel(
    bgr: np.ndarray,
    amap: np.ndarray,
    max_val: float,
    title: str,
    boxes: list[dict[str, Any]] | None = None,
) -> np.ndarray:
    h, w = 256, 256
    vis = cv2.resize(bgr, (w, h), interpolation=cv2.INTER_AREA)
    up = cv2.resize(amap.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
    norm = np.clip((up / max(1e-3, max_val)) * 255.0, 0, 255).astype(np.uint8)
    heat = cv2.applyColorMap(norm, cv2.COLORMAP_INFERNO)
    out = cv2.addWeighted(vis, 0.58, heat, 0.42, 0)
    if boxes:
        sx = w / max(1, bgr.shape[1])
        sy = h / max(1, bgr.shape[0])
        for c in boxes[:5]:
            bb = c["bbox_px"]
            x1, y1 = int(round(bb["x"] * sx)), int(round(bb["y"] * sy))
            x2, y2 = (
                int(round((bb["x"] + bb["width"]) * sx)),
                int(round((bb["y"] + bb["height"]) * sy)),
            )
            cv2.rectangle(out, (x1, y1), (x2, y2), (56, 232, 160), 2)
    cv2.rectangle(out, (0, 0), (w, 26), (18, 28, 36), -1)
    cv2.putText(
        out, title, (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.46, (240, 248, 245), 1, cv2.LINE_AA
    )
    return out


def _save_comparison_overlay(
    out_path: Path,
    bgr: np.ndarray,
    gt_mask: np.ndarray | None,
    m1_map: np.ndarray,
    m1_boxes: list[dict[str, Any]],
    m3_map: np.ndarray,
    header_text: str,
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
        lbl = f"GT Mask (mask>0, px={int(np.sum(gt_mask > 0))})"
    else:
        lbl = "GT Mask: Normal (0 defect px)"
    cv2.rectangle(p_gt, (0, 0), (w, 26), (18, 28, 36), -1)
    cv2.putText(p_gt, lbl, (6, 18), cv2.FONT_HERSHEY_SIMPLEX, 0.44, (240, 248, 245), 1, cv2.LINE_AA)

    p_m1 = _draw_heatmap_panel(
        bgr, m1_map, max(6.0, float(np.max(m1_map))), "M1 Classical Lab+Tex", m1_boxes
    )
    p_m3 = _draw_heatmap_panel(bgr, m3_map, max(12.0, float(np.max(m3_map))), "M3 Multiscale Patch")
    row = np.hstack([p_orig, p_gt, p_m1, p_m3])
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), row)


def _eval_category(category: str) -> dict[str, Any]:
    splits = _load_visa_category_records(category)

    def _load_bgr(rec: dict[str, Any]) -> np.ndarray:
        img = cv2.imread(str(rec["img_path"]), cv2.IMREAD_COLOR)
        assert img is not None, f"Failed to decode {rec['img_path']}"
        return img

    def _load_gt(rec: dict[str, Any], shape_hw: tuple[int, int]) -> np.ndarray:
        mp = rec["mask_path"]
        if mp is None:
            return np.zeros(shape_hw, dtype=np.uint8)
        raw_m = cv2.imread(str(mp), cv2.IMREAD_GRAYSCALE)
        assert raw_m is not None, f"Failed to decode mask {mp}"
        binary = (raw_m > 0).astype(np.uint8)
        assert int(np.sum(binary)) > 0, f"Empty GT mask after (mask>0) check: {mp}"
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

    # --- M1: Classical Local Surface Anomaly (`manufacturing_inspection.py`) ---
    t0 = time.perf_counter()
    m1_val_scores: list[float] = []
    m1_val_maps: list[np.ndarray] = []
    for r, b in zip(val_records, val_bgr, strict=True):
        raw_bytes = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_bytes).hexdigest(),
            byte_size=len(raw_bytes),
        )
        res = analyze_surface_image(
            man, raw_bytes, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        m1_val_scores.append(float(res["anomaly_score"]))
        m1_val_maps.append(_compute_local_anomaly_map(b))

    m1_test_scores: list[float] = []
    m1_test_maps: list[np.ndarray] = []
    m1_test_results: list[dict[str, Any]] = []
    for r, b in zip(test_records, test_bgr, strict=True):
        raw_bytes = Path(r["img_path"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=r["rel_img"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_bytes).hexdigest(),
            byte_size=len(raw_bytes),
        )
        res = analyze_surface_image(
            man, raw_bytes, max_pixels=16_000_000, parameters={"surface_category": category}
        )
        m1_test_results.append(res)
        m1_test_scores.append(float(res["anomaly_score"]))
        m1_test_maps.append(_compute_local_anomaly_map(b))
    m1_ms = (time.perf_counter() - t0) * 1000.0 / max(1, len(val_records) + len(test_records))

    # --- M2: Existing P37 Normal Patch Memory Anomaly ONNX (64x64 -> 8x8) ---
    x_tr_64 = np.concatenate(
        [preprocess_bgr_by_contract(b, ANOMALY_CONTRACT_ID) for b in train_norm_bgr], axis=0
    )
    x_val_64 = np.concatenate(
        [preprocess_bgr_by_contract(b, ANOMALY_CONTRACT_ID) for b in val_bgr], axis=0
    )
    x_test_64 = np.concatenate(
        [preprocess_bgr_by_contract(b, ANOMALY_CONTRACT_ID) for b in test_bgr], axis=0
    )
    val_tensors_64 = [
        (x_val_64[i : i + 1], "anomalous" if val_y[i] == 1 else "normal")
        for i in range(len(val_records))
    ]
    m2_weights, m2_thresh, m2_thresh_method, m2_epoch_metrics = train_normal_patch_memory_anomaly(
        x_tr_64, val_tensors_64, anomaly_quantile=0.95, abstain_margin=0.08
    )
    m2_onnx = build_normal_patch_anomaly_onnx_bytes(
        weights=m2_weights, meta_extra={"dataset": f"visa_{category}"}
    )
    sess_m2 = ort.InferenceSession(m2_onnx, providers=["CPUExecutionProvider"])
    in_name_m2 = sess_m2.get_inputs()[0].name

    def _m2_scores(x_arr: np.ndarray) -> tuple[list[float], list[np.ndarray]]:
        sc: list[float] = []
        mp: list[np.ndarray] = []
        max_rel_diff = 0.0
        for i in range(x_arr.shape[0]):
            xi = x_arr[i : i + 1]
            amap_np = forward_normal_patch_anomaly_numpy(xi, m2_weights)
            amap_ort = sess_m2.run(None, {in_name_m2: xi.astype(np.float32)})[0]
            rel_d = float(np.max(np.abs(amap_np - amap_ort) / np.maximum(1.0, np.abs(amap_np))))
            max_rel_diff = max(max_rel_diff, rel_d)
            flat = np.sort(amap_ort.reshape(-1))
            sc.append(float(np.mean(flat[-min(4, flat.size) :])))
            mp.append(np.asarray(amap_ort[0, 0], dtype=np.float64))
        assert max_rel_diff < 1e-4, f"M2 ORT parity mismatch (rel): {max_rel_diff}"
        return sc, mp

    t2 = time.perf_counter()
    m2_val_scores, m2_val_maps = _m2_scores(x_val_64)
    m2_test_scores, m2_test_maps = _m2_scores(x_test_64)
    m2_ms = (time.perf_counter() - t2) * 1000.0 / max(1, len(val_records) + len(test_records))

    # --- M3: Multiscale Patch Memory Anomaly (128x128 -> 16x16 Lab+Sobel+Laplacian) ---
    t3 = time.perf_counter()
    m3_val_scores, m3_val_maps = _fit_and_eval_multiscale(train_norm_bgr, val_bgr)
    m3_test_scores, m3_test_maps = _fit_and_eval_multiscale(train_norm_bgr, test_bgr)
    m3_ms = (time.perf_counter() - t3) * 1000.0 / max(1, len(val_records) + len(test_records))

    # --- M4: Compact U-Net Supervised Anomaly Segmenter ONNX (disjoint train split) ---
    # Sample balanced supervised train set from train_normal[:90] + train_anomaly (60).
    sup_train_recs = splits["train_normal"][:90] + splits["train_anomaly"]
    sup_val_recs = splits["val_normal"][:30] + splits["val_anomaly"]

    def _to_seg_samples(recs: list[dict[str, Any]]) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for r in recs:
            b = _load_bgr(r)
            oh, ow = int(b.shape[0]), int(b.shape[1])
            tens = preprocess_bgr_by_contract(b, DET_SEG_CONTRACT_ID)
            insts = (
                [{"label": "defect", "mask_path": str(r["mask_path"])}] if r["is_anomalous"] else []
            )
            out.append({"tensor": tens, "orig_width": ow, "orig_height": oh, "instances": insts})
        return out

    seg_tr = _to_seg_samples(sup_train_recs)
    seg_va = _to_seg_samples(sup_val_recs)
    x_seg_stack = np.concatenate([s["tensor"] for s in seg_tr], axis=0)
    ch_mean = np.mean(x_seg_stack, axis=(0, 2, 3))
    ch_std = np.maximum(np.std(x_seg_stack, axis=(0, 2, 3)), 1e-3)
    m4_weights, _, _ = train_compact_unet_instance_seg(
        seg_tr,
        seg_va,
        ["defect"],
        ch_mean,
        ch_std,
        seed=42,
        epochs=12,
        lr=0.05,
        l2_reg=1e-4,
        batch_size=16,
    )
    m4_onnx = build_compact_unet_seg_onnx_bytes(
        weights=m4_weights,
        channel_mean=ch_mean,
        channel_std=ch_std,
        classes=["defect"],
        meta_extra={"dataset": f"visa_{category}"},
    )
    sess_m4 = ort.InferenceSession(m4_onnx, providers=["CPUExecutionProvider"])
    in_name_m4 = sess_m4.get_inputs()[0].name

    def _m4_scores(bgr_list: list[np.ndarray]) -> tuple[list[float], list[np.ndarray]]:
        sc: list[float] = []
        mp: list[np.ndarray] = []
        for idx_b, b in enumerate(bgr_list):
            xi = preprocess_bgr_by_contract(b, DET_SEG_CONTRACT_ID)
            logits_np = forward_compact_unet_seg_numpy(xi, m4_weights, ch_mean, ch_std)
            if idx_b < 5:
                logits_ort = sess_m4.run(None, {in_name_m4: xi.astype(np.float32)})[0]
                assert float(np.max(np.abs(logits_np - logits_ort))) < 1e-3
            fg_prob = 1.0 / (1.0 + np.exp(-np.clip(logits_np[0, 0], -30.0, 30.0)))
            flat = np.sort(fg_prob.reshape(-1))
            sc.append(round(float(np.mean(flat[-min(16, flat.size) :])), 4))
            mp.append(fg_prob)
        return sc, mp

    t4 = time.perf_counter()
    m4_val_scores, m4_val_maps = _m4_scores(val_bgr)
    m4_test_scores, m4_test_maps = _m4_scores(test_bgr)
    m4_ms = (time.perf_counter() - t4) * 1000.0 / max(1, len(val_records) + len(test_records))

    def _summarize_method(
        name: str,
        val_sc: list[float],
        test_sc: list[float],
        val_mp: list[np.ndarray],
        test_mp: list[np.ndarray],
        ms_per_img: float,
    ) -> dict[str, Any]:
        vs = np.asarray(val_sc, dtype=np.float64)
        ts = np.asarray(test_sc, dtype=np.float64)
        val_norm_scores = vs[val_y == 0]
        thr_f1 = _tune_best_f1_threshold(val_y, vs)
        thr_q95 = float(np.quantile(val_norm_scores, 0.95))
        thr_q99 = float(np.quantile(val_norm_scores, 0.99))

        test_auroc, test_auprc = _compute_binary_auc_pr(test_y, ts)
        anom_idx_val = [i for i, y in enumerate(val_y) if y == 1]
        anom_idx_test = [i for i, y in enumerate(test_y) if y == 1]
        px_metrics = _compute_pixel_metrics(
            [test_gt_masks[i] for i in anom_idx_test],
            [test_mp[i] for i in anom_idx_test],
            [val_gt_masks[i] for i in anom_idx_val],
            [val_mp[i] for i in anom_idx_val],
        )
        return {
            "method": name,
            "image_auroc": test_auroc,
            "image_auprc": test_auprc,
            "fpr_at_tpr95": _fpr_at_tpr95(test_y, ts),
            "at_val_f1_threshold": _classification_metrics(test_y, ts, thr_f1),
            "at_val_normal_q95": _classification_metrics(test_y, ts, thr_q95),
            "at_val_normal_q99": _classification_metrics(test_y, ts, thr_q99),
            "pixel_localization": px_metrics,
            "ms_per_image": round(float(ms_per_img), 2),
        }

    methods_summary = [
        _summarize_method(
            "M1_classical_surface_anomaly_cv",
            m1_val_scores,
            m1_test_scores,
            m1_val_maps,
            m1_test_maps,
            m1_ms,
        ),
        _summarize_method(
            "M2_normal_patch_memory_anomaly_onnx",
            m2_val_scores,
            m2_test_scores,
            m2_val_maps,
            m2_test_maps,
            m2_ms,
        ),
        _summarize_method(
            "M3_multiscale_patch_memory_anomaly",
            m3_val_scores,
            m3_test_scores,
            m3_val_maps,
            m3_test_maps,
            m3_ms,
        ),
        _summarize_method(
            "M4_compact_unet_instance_seg_onnx",
            m4_val_scores,
            m4_test_scores,
            m4_val_maps,
            m4_test_maps,
            m4_ms,
        ),
    ]

    # Save visual overlay comparisons for 1st test anomaly + highest-scoring test normal
    anom_test_positions = [i for i, y in enumerate(test_y) if y == 1]
    norm_test_positions = [i for i, y in enumerate(test_y) if y == 0]
    first_anom = anom_test_positions[0]
    worst_norm = max(norm_test_positions, key=lambda idx: m1_test_scores[idx])

    _save_comparison_overlay(
        OVERLAY_DIR / f"{category}_anomaly_comparison.png",
        test_bgr[first_anom],
        test_gt_masks[first_anom],
        m1_test_maps[first_anom],
        m1_test_results[first_anom]["defect_candidates"],
        m3_test_maps[first_anom],
        f"{category} anomaly ({test_records[first_anom]['label_str']})",
    )
    if category == "capsules":
        _save_comparison_overlay(
            OVERLAY_DIR / "normal_false_positive_case.png",
            test_bgr[worst_norm],
            None,
            m1_test_maps[worst_norm],
            m1_test_results[worst_norm]["defect_candidates"],
            m3_test_maps[worst_norm],
            f"Hard Normal (M1={m1_test_scores[worst_norm]:.2f})",
        )

    # Capture quality separation check (blurred & severely dark derived from VisA normal)
    q_cases_tested = 0
    q_cases_abstained = 0
    for idx_q in norm_test_positions[:5]:
        src = test_bgr[idx_q]
        blurred = cv2.GaussianBlur(src, (45, 45), 18.0)
        dark = np.clip(src.astype(np.float32) * 0.06, 0, 255).astype(np.uint8)
        for variant, tag in ((blurred, "blur"), (dark, "dark")):
            ok, buf = cv2.imencode(".jpg", variant)
            assert ok
            raw_b = buf.tobytes()
            man = JobInputManifestItem(
                asset_id=f"qual:{category}:{idx_q}:{tag}",
                mime_type="image/jpeg",
                sha256=hashlib.sha256(raw_b).hexdigest(),
                byte_size=len(raw_b),
            )
            q_res = analyze_surface_image(
                man, raw_b, max_pixels=16_000_000, parameters={"surface_category": category}
            )
            q_cases_tested += 1
            if q_res["abstained"] and any(
                r.startswith("CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT")
                for r in q_res["abstention_reasons"]
            ):
                q_cases_abstained += 1
            if category == "capsules" and idx_q == norm_test_positions[0] and tag == "blur":
                cv2.rectangle(blurred, (0, 0), (blurred.shape[1], 44), (18, 28, 36), -1)
                cv2.putText(
                    blurred,
                    f"ABSTAINED: {q_res['capture_quality_verdict']} (NOT defect)",
                    (12, 30),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.8,
                    (120, 220, 255),
                    2,
                    cv2.LINE_AA,
                )
                cv2.imwrite(str(OVERLAY_DIR / "quality_failure_abstention_case.png"), blurred)

    # Live vs Batch Parity on 5 normal + 5 anomaly test images
    parity_samples = norm_test_positions[:5] + anom_test_positions[:5]
    live_engine = LiveInferenceEngine(max_pixels=16_000_000)
    parity_mismatches = 0
    for idx_p in parity_samples:
        rec = test_records[idx_p]
        raw_b = Path(rec["img_path"]).read_bytes()
        sha_hex = hashlib.sha256(raw_b).hexdigest()
        man = JobInputManifestItem(
            asset_id=rec["rel_img"],
            mime_type="image/jpeg",
            sha256=sha_hex,
            byte_size=len(raw_b),
        )
        batch_env = execute_trusted_task_pack(
            "manufacturing-surface-inspection",
            "0.1.0",
            [(man, raw_b)],
            {"surface_category": category},
            max_pixels=16_000_000,
            worker_id="bench_p62",
        )
        batch_item = batch_env.payload["items"][0]
        live_out = live_engine.process_frame(
            {
                "session_id": f"lsn_p62_{category}",
                "seq": idx_p + 1,
                "task_pack_id": "manufacturing-surface-inspection",
                "task_pack_version": "0.1.0",
                "mime_type": "image/jpeg",
                "parameters": {"surface_category": category, "live_tracking": {"enabled": False}},
            },
            raw_b,
        )
        live_summary = live_out["current_frame"]
        if (
            abs(float(batch_item["anomaly_score"]) - float(live_summary["anomaly_score"])) > 1e-4
            or int(batch_item["defect_candidate_count"])
            != int(live_summary["defect_candidate_count"])
            or str(batch_item["capture_quality_verdict"])
            != str(live_summary["capture_quality_verdict"])
        ):
            parity_mismatches += 1

    return {
        "category": category,
        "split_counts": {k: len(v) for k, v in splits.items()},
        "methods": methods_summary,
        "m2_p37_val_eval": {
            "threshold": round(float(m2_thresh), 6),
            "thresh_method": m2_thresh_method,
            "epoch_metrics": m2_epoch_metrics,
        },
        "quality_separation": {
            "cases_tested": q_cases_tested,
            "abstained_as_quality_fail": q_cases_abstained,
            "pass_rate": round(q_cases_abstained / max(1, q_cases_tested), 4),
        },
        "live_vs_batch_parity": {
            "samples_tested": len(parity_samples),
            "mismatches": parity_mismatches,
        },
    }


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    OVERLAY_DIR.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    report = {
        "schema_version": "p62.visa_benchmark.v1",
        "dataset": {
            "name": "Amazon Visual Anomaly (VisA)",
            "licence": "CC BY 4.0",
            "extracted_categories": ["capsules", "candle"],
            "seed": 42,
            "gt_mask_binarization": "mask_gray > 0",
        },
        "categories": [_eval_category("capsules"), _eval_category("candle")],
        "elapsed_sec": round(time.perf_counter() - started, 2),
    }
    out_json = OUT_DIR / "p62_visa_benchmark_results.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
