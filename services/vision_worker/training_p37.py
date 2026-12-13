"""Anomaly detection, capture-quality vs defect separation & continuous regression (P37)."""

from __future__ import annotations

import base64
import json
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

from vision_worker.preprocessing import PREPROCESSING_CONTRACTS, preprocess_bgr_by_contract
from vision_worker.quality_restoration import evaluate_bgr_quality_gate
from vision_worker.runtime_providers import (
    _len_field,
    _tensor_proto_float,
    _tensor_value_info,
    _varint_field,
)
from vision_worker.training_cnn import (
    _attr_int,
    _attr_ints,
    _im2col_3x3_stride2_pad1,
)

ANOMALY_CONTRACT_ID = "p37.patch_grid_64x64_unit.v1"
REGRESSOR_CONTRACT_ID = "p35.rgb_tensor_64x64_unit.v1"


def _tensor_proto_int64(name: str, dims: tuple[int, ...], vals: list[int]) -> bytes:
    dims_fields = b"".join(_varint_field(1, int(d)) for d in dims)
    raw_bytes = b"".join(int(v).to_bytes(8, "little", signed=True) for v in vals)
    return (
        dims_fields
        + _varint_field(2, 7)  # INT64 = 7
        + _len_field(8, name.encode("utf-8"))
        + _len_field(9, raw_bytes)
    )


def classify_quality_vs_defect_separation(bgr: np.ndarray) -> dict[str, Any]:
    """
    Separate capture-quality failures (blur, exposure, resolution) from product defects
    and surface anomalies (`§6.7.2`).
    """
    qa = evaluate_bgr_quality_gate(bgr)
    verdict = str(qa.get("verdict", "pass"))
    warnings = list(qa.get("warnings", []))
    warning_codes = [str(w.get("code", "QUALITY_WARNING")) for w in warnings]
    is_quality_failure = verdict == "fail"
    if is_quality_failure:
        category = "capture_quality_failure_not_product_defect"
        action_note = (
            "Capture quality failed (blur, exposure, or resolution); retake image rather than "
            "treating optical degradation as a product defect or surface anomaly."
        )
    elif verdict == "warn":
        category = "capture_quality_caution"
        action_note = (
            "Capture quality warning present; predictions require heightened human review."
        )
    else:
        category = "capture_quality_ok"
        action_note = "Capture sharpness and exposure within operational envelope."

    return {
        "capture_quality_verdict": verdict,
        "category": category,
        "is_capture_quality_failure": is_quality_failure,
        "is_defect_or_anomaly_eligible": not is_quality_failure,
        "warning_codes": warning_codes,
        "action_note": action_note,
        "metrics": qa.get("metrics", {}),
    }


def _fixed_laplacian_3ch_kernel() -> np.ndarray:
    """Depthwise-equivalent 3-to-3 Laplacian kernel `(3, 3, 3, 3)` for texture energy."""
    k = np.zeros((3, 3, 3, 3), dtype=np.float32)
    lap = np.array([[0.0, 1.0, 0.0], [1.0, -4.0, 1.0], [0.0, 1.0, 0.0]], dtype=np.float32)
    for c in range(3):
        k[c, c] = lap
    return k


def _extract_patch_features_numpy(x_nchw: np.ndarray) -> np.ndarray:
    """Compute `(N, 6, 8, 8)` RGB + squared-Laplacian texture patch descriptors."""
    arr = x_nchw.astype(np.float32)
    n = arr.shape[0]
    # 1. AvgPool 8x8 -> (N, 3, 8, 8)
    patch_rgb = arr.reshape(n, 3, 8, 8, 8, 8).mean(axis=(3, 5))

    # 2. 3x3 Laplacian high-pass (pad=1, constant=0) -> square -> AvgPool 8x8 -> (N, 3, 8, 8)
    padded = np.pad(arr, ((0, 0), (0, 0), (1, 1), (1, 1)), mode="constant")
    hp = (
        padded[:, :, 0:64, 1:65]
        + padded[:, :, 2:66, 1:65]
        + padded[:, :, 1:65, 0:64]
        + padded[:, :, 1:65, 2:66]
        - np.float32(4.0) * padded[:, :, 1:65, 1:65]
    )
    hp_sq = (hp * hp).astype(np.float32)
    patch_tex = hp_sq.reshape(n, 3, 8, 8, 8, 8).mean(axis=(3, 5))
    return np.concatenate([patch_rgb, patch_tex], axis=1).astype(np.float32)


def forward_normal_patch_anomaly_numpy(
    x_nchw: np.ndarray,
    weights: dict[str, Any],
) -> np.ndarray:
    """Compute `(N, 1, 8, 8)` standardized L2 patch anomaly distance map."""
    feats = _extract_patch_features_numpy(x_nchw)
    mean_p = np.asarray(weights["patch_mean"], dtype=np.float32).reshape(1, 6, 8, 8)
    inv_std_p = np.asarray(weights["patch_inv_std"], dtype=np.float32).reshape(1, 6, 8, 8)
    scaled = (feats - mean_p) * inv_std_p
    sq = scaled * scaled
    return np.sum(sq, axis=1, keepdims=True).astype(np.float64)


def build_normal_patch_anomaly_onnx_bytes(
    *,
    weights: dict[str, Any],
    meta_extra: dict[str, Any],
) -> bytes:
    """Build pure opset-13 ONNX model `(1, 3, 64, 64) -> (1, 1, 8, 8)` patch anomaly map."""
    lap_w = _fixed_laplacian_3ch_kernel()
    lap_b = np.zeros((3,), dtype=np.float32)
    mean_p = np.asarray(weights["patch_mean"], dtype=np.float32).reshape(1, 6, 8, 8)
    inv_std_p = np.asarray(weights["patch_inv_std"], dtype=np.float32).reshape(1, 6, 8, 8)

    initializers = [
        _tensor_proto_float("lap_w", lap_w.shape, lap_w.flatten().tolist()),
        _tensor_proto_float("lap_b", lap_b.shape, lap_b.flatten().tolist()),
        _tensor_proto_float("patch_mean", mean_p.shape, mean_p.flatten().tolist()),
        _tensor_proto_float("patch_inv_std", inv_std_p.shape, inv_std_p.flatten().tolist()),
        _tensor_proto_int64("sum_axes", (1,), [1]),
    ]
    pool_attrs = _len_field(5, _attr_ints("kernel_shape", [8, 8])) + _len_field(
        5, _attr_ints("strides", [8, 8])
    )
    lap_attrs = (
        _len_field(5, _attr_ints("kernel_shape", [3, 3]))
        + _len_field(5, _attr_ints("strides", [1, 1]))
        + _len_field(5, _attr_ints("pads", [1, 1, 1, 1]))
    )
    concat_attrs = _len_field(5, _attr_int("axis", 1))
    keepdims_attr = _len_field(5, _attr_int("keepdims", 1))

    nodes = [
        _len_field(1, b"x")
        + _len_field(2, b"patch_rgb")
        + _len_field(4, b"AveragePool")
        + pool_attrs,
        _len_field(1, b"x")
        + _len_field(1, b"lap_w")
        + _len_field(1, b"lap_b")
        + _len_field(2, b"hp")
        + _len_field(4, b"Conv")
        + lap_attrs,
        _len_field(1, b"hp")
        + _len_field(1, b"hp")
        + _len_field(2, b"hp_sq")
        + _len_field(4, b"Mul"),
        _len_field(1, b"hp_sq")
        + _len_field(2, b"patch_tex")
        + _len_field(4, b"AveragePool")
        + pool_attrs,
        _len_field(1, b"patch_rgb")
        + _len_field(1, b"patch_tex")
        + _len_field(2, b"feats")
        + _len_field(4, b"Concat")
        + concat_attrs,
        _len_field(1, b"feats")
        + _len_field(1, b"patch_mean")
        + _len_field(2, b"diff")
        + _len_field(4, b"Sub"),
        _len_field(1, b"diff")
        + _len_field(1, b"patch_inv_std")
        + _len_field(2, b"norm")
        + _len_field(4, b"Mul"),
        _len_field(1, b"norm")
        + _len_field(1, b"norm")
        + _len_field(2, b"sq")
        + _len_field(4, b"Mul"),
        _len_field(1, b"sq")
        + _len_field(1, b"sum_axes")
        + _len_field(2, b"anomaly_map")
        + _len_field(4, b"ReduceSum")
        + keepdims_attr,
    ]
    input_vi = _tensor_value_info("x", (1, 3, 64, 64))
    output_vi = _tensor_value_info("anomaly_map", (1, 1, 8, 8))
    graph = (
        b"".join(_len_field(1, n) for n in nodes)
        + _len_field(2, b"normal_patch_memory_anomaly_graph")
        + b"".join(_len_field(5, t) for t in initializers)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    meta_payload = json.dumps(
        {
            "schema_version": "p37.anomaly_onnx.v1",
            "task_type": "anomaly",
            "architecture": "normal_patch_memory_anomaly_onnx",
            "classes": ["normal", "anomalous"],
            "input_shape": [1, 3, 64, 64],
            "map_shape": [8, 8],
            **meta_extra,
        },
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    meta_entry = _len_field(1, b"camera_intel_meta") + _len_field(2, meta_payload)
    opset = _varint_field(2, 13)
    return (
        _varint_field(1, 7)
        + _len_field(7, graph)
        + _len_field(8, opset)
        + _len_field(14, meta_entry)
    )


def _score_from_anomaly_map(amap: np.ndarray) -> float:
    """Aggregate `(1, 1, 8, 8)` map into bounded image-level score (mean top-4 patches)."""
    flat = np.sort(np.asarray(amap, dtype=np.float64).reshape(-1))
    top_k = flat[-min(4, flat.size) :]
    return round(float(np.mean(top_k)), 6)


def _render_anomaly_heatmap_b64(bgr: np.ndarray, amap: np.ndarray, threshold: float) -> str:
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    low = np.asarray(amap, dtype=np.float32).reshape(8, 8)
    full_map = cv2.resize(low, (w, h), interpolation=cv2.INTER_LINEAR)
    denom = max(1e-3, threshold * 2.0)
    norm_u8 = np.clip((full_map / denom) * 255.0, 0, 255).astype(np.uint8)
    heat = cv2.applyColorMap(norm_u8, cv2.COLORMAP_JET)
    blended = cv2.addWeighted(bgr, 0.6, heat, 0.4, 0)
    ok, enc = cv2.imencode(".png", blended)
    if not ok:
        return ""
    return base64.b64encode(enc.tobytes()).decode("ascii")


def decode_anomaly_outputs(
    anomaly_map: np.ndarray,
    bgr: np.ndarray,
    *,
    threshold: float,
    abstain_margin: float = 0.1,
    render_overlay: bool = True,
) -> dict[str, Any]:
    """Decode `(1, 1, 8, 8)` anomaly map with capture-quality vs defect separation (`§6.7.2`)."""
    sep = classify_quality_vs_defect_separation(bgr)
    score = _score_from_anomaly_map(anomaly_map)
    max_patch = round(float(np.max(anomaly_map)), 6)
    band_low = threshold * max(0.0, 1.0 - abstain_margin)
    band_high = threshold * (1.0 + abstain_margin)

    in_abstain_band = abstain_margin > 0.0 and (band_low <= score <= band_high)
    abstained = bool(sep["is_capture_quality_failure"] or in_abstain_band)
    reasons: list[str] = []
    if sep["is_capture_quality_failure"]:
        reasons.append(
            f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: {', '.join(sep['warning_codes'])}"
        )
    elif in_abstain_band:
        reasons.append(
            f"UNCERTAIN_ANOMALY_BAND: score={score:.4f} within "
            f"[{band_low:.4f}, {band_high:.4f}] around threshold={threshold:.4f}"
        )

    is_anomalous = (not abstained) and (score >= threshold)
    ratio = score / max(1e-6, threshold)
    confidence = round(float(1.0 / (1.0 + np.exp(-2.0 * abs(ratio - 1.0)))), 6)
    overlay = _render_anomaly_heatmap_b64(bgr, anomaly_map, threshold) if render_overlay else None
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    return {
        "anomaly_score": score,
        "max_patch_score": max_patch,
        "threshold": round(threshold, 6),
        "abstain_band": [round(band_low, 6), round(band_high, 6)],
        "is_anomalous": is_anomalous,
        "predicted_label": None if abstained else ("anomalous" if is_anomalous else "normal"),
        "confidence": confidence,
        "abstained": abstained,
        "abstention_reasons": reasons,
        "map_shape": [8, 8],
        "full_resolution_shape": [h, w],
        "patch_map": np.round(np.asarray(anomaly_map, dtype=np.float64).reshape(8, 8), 4).tolist(),
        "overlay_png_base64": overlay,
        "quality_vs_defect_separation": sep,
    }


def train_normal_patch_memory_anomaly(
    x_train_normals: np.ndarray,
    val_tensors: list[tuple[np.ndarray, str]],
    *,
    anomaly_quantile: float = 0.95,
    abstain_margin: float = 0.1,
) -> tuple[dict[str, Any], float, str, list[dict[str, Any]]]:
    """
    Fit normal-only patch prototype memory on `train`, and calibrate threshold strictly on `val`.
    """
    if x_train_normals.shape[0] < 1:
        raise ValueError("Normal-only anomaly trainer requires at least 1 normal train sample")

    feats_train = _extract_patch_features_numpy(x_train_normals).astype(np.float64)
    patch_mean = np.mean(feats_train, axis=0, keepdims=True)
    # Pool global channel floor + per-patch variance for small normal sample stability
    patch_var = np.var(feats_train, axis=0, keepdims=True)
    ch_var = np.mean(patch_var, axis=(2, 3), keepdims=True)
    eff_std = np.sqrt(0.5 * patch_var + 0.5 * ch_var + 1e-4)
    patch_inv_std = 1.0 / eff_std

    weights = {
        "patch_mean": patch_mean.reshape(6, 8, 8).tolist(),
        "patch_inv_std": patch_inv_std.reshape(6, 8, 8).tolist(),
    }

    val_normal_scores: list[float] = []
    val_anom_scores: list[float] = []
    for vt, v_label in val_tensors:
        vmap = forward_normal_patch_anomaly_numpy(vt, weights)
        sc = _score_from_anomaly_map(vmap)
        if v_label == "anomalous":
            val_anom_scores.append(sc)
        else:
            val_normal_scores.append(sc)

    if val_normal_scores and val_anom_scores:
        all_cands = sorted(set(val_normal_scores + val_anom_scores))
        mids = [0.5 * (all_cands[i] + all_cands[i + 1]) for i in range(len(all_cands) - 1)] or [
            all_cands[0]
        ]
        best_thresh = mids[0]
        best_f1 = -1.0
        for t in mids:
            tp = sum(1 for s in val_anom_scores if s >= t)
            fp = sum(1 for s in val_normal_scores if s >= t)
            fn = sum(1 for s in val_anom_scores if s < t)
            prec = tp / max(1, tp + fp)
            rec = tp / max(1, tp + fn)
            f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
            if f1 > best_f1:
                best_f1 = f1
                best_thresh = t
        threshold = float(best_thresh)
        thresh_method = "val_balanced_f1_sweep"
    elif val_normal_scores:
        q_val = float(
            np.quantile(np.asarray(val_normal_scores, dtype=np.float64), anomaly_quantile)
        )
        threshold = max(0.5, q_val * 1.25)
        thresh_method = f"val_normal_quantile_{anomaly_quantile}"
    else:
        tr_maps = forward_normal_patch_anomaly_numpy(x_train_normals, weights)
        tr_scores = [_score_from_anomaly_map(tr_maps[i : i + 1]) for i in range(tr_maps.shape[0])]
        threshold = max(0.5, float(np.max(tr_scores)) * 1.35)
        thresh_method = "train_normal_margin_fallback"

    epoch_metrics = [
        {
            "epoch": 1,
            "train_loss": round(
                float(np.mean(forward_normal_patch_anomaly_numpy(x_train_normals, weights))), 6
            ),
            "train_accuracy": 1.0,
            "val_threshold": round(threshold, 6),
            "abstain_margin": abstain_margin,
        }
    ]
    return weights, threshold, thresh_method, epoch_metrics


def _compute_auroc(labels_binary: list[int], scores: list[float]) -> float | None:
    pos = [s for y, s in zip(labels_binary, scores, strict=True) if y == 1]
    neg = [s for y, s in zip(labels_binary, scores, strict=True) if y == 0]
    if not pos or not neg:
        return None
    wins = 0.0
    total = float(len(pos) * len(neg))
    for sp in pos:
        for sn in neg:
            if sp > sn:
                wins += 1.0
            elif sp == sn:
                wins += 0.5
    return round(wins / total, 6)


def evaluate_anomaly_samples(
    samples: list[dict[str, Any]],
    forward_fn: Callable[[np.ndarray], np.ndarray],
    *,
    threshold: float,
    abstain_margin: float = 0.1,
) -> dict[str, Any]:
    """Evaluate normal vs anomalous detection with explicit abstention & quality separation."""
    classes = ["normal", "anomalous"]
    if not samples:
        return {
            "sample_count": 0,
            "metrics": {
                "sample_count": 0,
                "precision": 0.0,
                "recall": 0.0,
                "f1": 0.0,
                "accuracy": 0.0,
                "macro_f1": 0.0,
                "auroc": None,
                "false_positive_rate": 0.0,
                "abstention_rate": 0.0,
                "threshold": threshold,
            },
            "confusion_or_error": {"classes": classes, "matrix": [[0, 0], [0, 0]]},
            "latency_benchmark": {"sample_count": 0, "mean_ms": 0.0, "p50_ms": 0.0, "p95_ms": 0.0},
        }

    assert PREPROCESSING_CONTRACTS[ANOMALY_CONTRACT_ID]["input_kind"] == "image_tensor"
    tp = fp = tn = fn = abstained_cnt = 0
    latencies: list[float] = []
    bin_y: list[int] = []
    raw_scores: list[float] = []
    norm_scores: list[float] = []
    anom_scores: list[float] = []

    for item in samples:
        bgr = cv2.imread(str(item["path"]), cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError(f"Unable to read anomaly image: {item['path']}")
        gt_is_anom = str(item["label"]).strip().lower() == "anomalous"
        t0 = time.perf_counter()
        tensor = preprocess_bgr_by_contract(bgr, ANOMALY_CONTRACT_ID)
        amap = forward_fn(tensor)
        dec = decode_anomaly_outputs(
            amap, bgr, threshold=threshold, abstain_margin=abstain_margin, render_overlay=False
        )
        latencies.append((time.perf_counter() - t0) * 1000.0)
        sc = float(dec["anomaly_score"])
        raw_scores.append(sc)
        bin_y.append(1 if gt_is_anom else 0)
        if gt_is_anom:
            anom_scores.append(sc)
        else:
            norm_scores.append(sc)

        if dec["abstained"]:
            abstained_cnt += 1
        elif dec["is_anomalous"] and gt_is_anom:
            tp += 1
        elif dec["is_anomalous"] and not gt_is_anom:
            fp += 1
        elif (not dec["is_anomalous"]) and gt_is_anom:
            fn += 1
        else:
            tn += 1

    evaluated = tp + fp + tn + fn
    prec = tp / float(tp + fp) if (tp + fp) > 0 else 0.0
    rec = tp / float(tp + fn) if (tp + fn) > 0 else 0.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
    acc = (tp + tn) / float(evaluated) if evaluated > 0 else 0.0
    fpr = fp / float(fp + tn) if (fp + tn) > 0 else 0.0
    lat_arr = np.asarray(latencies, dtype=np.float64)

    return {
        "sample_count": len(samples),
        "metrics": {
            "sample_count": len(samples),
            "precision": round(prec, 6),
            "recall": round(rec, 6),
            "f1": round(f1, 6),
            "accuracy": round(acc, 6),
            "macro_f1": round(f1 if anom_scores else acc, 6),
            "auroc": _compute_auroc(bin_y, raw_scores),
            "false_positive_rate": round(fpr, 6),
            "abstention_rate": round(abstained_cnt / float(len(samples)), 6),
            "threshold": round(threshold, 6),
            "mean_normal_score": round(float(np.mean(norm_scores)), 6) if norm_scores else None,
            "mean_anomalous_score": round(float(np.mean(anom_scores)), 6) if anom_scores else None,
        },
        "confusion_or_error": {
            "classes": classes,
            "matrix": [[tn, fp], [fn, tp]],
            "abstained_count": abstained_cnt,
        },
        "latency_benchmark": {
            "sample_count": len(samples),
            "mean_ms": round(float(np.mean(lat_arr)), 4),
            "p50_ms": round(float(np.percentile(lat_arr, 50)), 4),
            "p95_ms": round(float(np.percentile(lat_arr, 95)), 4),
        },
    }


def forward_compact_regressor_numpy(
    x_nchw: np.ndarray,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
) -> np.ndarray:
    """Forward pass `(N, 3, 64, 64) -> (N, 1)` scalar regression output (float32 parity)."""
    mean_b = channel_mean.astype(np.float32).reshape(1, 3, 1, 1)
    std_b = channel_std.astype(np.float32).reshape(1, 3, 1, 1)
    x_norm = ((x_nchw.astype(np.float32) - mean_b) / std_b).astype(np.float32)
    conv_w = np.asarray(weights["conv_w"], dtype=np.float32)
    conv_b = np.asarray(weights["conv_b"], dtype=np.float32)
    head_w = np.asarray(weights["head_w"], dtype=np.float32)
    head_b = np.asarray(weights["head_b"], dtype=np.float32)
    c_out = conv_w.shape[0]
    cols = _im2col_3x3_stride2_pad1(x_norm)
    w_flat = conv_w.reshape(c_out, -1).T
    conv_pre = cols @ w_flat + conv_b.reshape(1, 1, c_out)
    relu_out = np.maximum(np.float32(0.0), conv_pre)
    pooled = np.mean(relu_out, axis=1)
    return (pooled @ head_w + head_b).astype(np.float64)


def train_compact_visual_regressor(
    x_train_raw: np.ndarray,
    y_train_raw: np.ndarray,
    x_val_raw: np.ndarray | None,
    y_val_raw: np.ndarray | None,
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    *,
    conv_channels: int,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int = 16,
    momentum: float = 0.85,
    checkpoint_interval: int = 5,
    deadline_monotonic: float | None = None,
    rss_check_cb: Callable[[], None] | None = None,
    resume_state: dict[str, Any] | None = None,
    checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]]], None]
    | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any], float, tuple[float, float]]:
    """Train `(1, 3, 64, 64) -> scalar` Conv2D-GAP continuous regressor.

    Residual uncertainty is estimated from the validation split.
    """
    rng = np.random.default_rng(seed)
    mean_b = channel_mean.reshape(1, 3, 1, 1).astype(np.float64)
    std_b = channel_std.reshape(1, 3, 1, 1).astype(np.float64)
    x_train = (x_train_raw.astype(np.float64) - mean_b) / std_b
    y_mean = float(np.mean(y_train_raw))
    y_std = max(1e-6, float(np.std(y_train_raw)))
    y_train = ((y_train_raw.astype(np.float64) - y_mean) / y_std).reshape(-1, 1)

    x_val = ((x_val_raw.astype(np.float64) - mean_b) / std_b) if x_val_raw is not None else None
    y_val = (
        ((y_val_raw.astype(np.float64) - y_mean) / y_std).reshape(-1, 1)
        if y_val_raw is not None
        else None
    )

    if resume_state is not None:
        rw = resume_state["weights"]
        conv_w = np.asarray(rw["conv_w"], dtype=np.float64).copy()
        conv_b = np.asarray(rw["conv_b"], dtype=np.float64).copy()
        # Note: unscaled vs scaled head weights stored cleanly in checkpoint raw_head_w/raw_head_b
        head_w = np.asarray(rw.get("raw_head_w", rw["head_w"]), dtype=np.float64).copy()
        head_b = np.asarray(rw.get("raw_head_b", rw["head_b"]), dtype=np.float64).copy()
        rv = resume_state.get("optimizer_state", {}).get("velocities", {})
        v_cw = np.asarray(rv.get("conv_w", np.zeros_like(conv_w)), dtype=np.float64).copy()
        v_cb = np.asarray(rv.get("conv_b", np.zeros_like(conv_b)), dtype=np.float64).copy()
        v_hw = np.asarray(rv.get("head_w", np.zeros_like(head_w)), dtype=np.float64).copy()
        v_hb = np.asarray(rv.get("head_b", np.zeros_like(head_b)), dtype=np.float64).copy()
        start_epoch = int(resume_state.get("completed_epoch", 0))
        step = int(resume_state.get("optimizer_state", {}).get("step", 0))
        epoch_metrics = list(resume_state.get("epoch_metrics", []))
        if start_epoch > 0:
            rng.random(start_epoch * 100)
    else:
        conv_w = rng.normal(0.0, np.sqrt(2.0 / 27.0), size=(conv_channels, 3, 3, 3))
        conv_b = np.zeros((conv_channels,), dtype=np.float64)
        head_w = rng.normal(0.0, 0.05, size=(conv_channels, 1))
        head_b = np.zeros((1,), dtype=np.float64)
        v_cw = np.zeros_like(conv_w)
        v_cb = np.zeros_like(conv_b)
        v_hw = np.zeros_like(head_w)
        v_hb = np.zeros_like(head_b)
        start_epoch = 0
        step = 0
        epoch_metrics = []

    n_train = max(1, x_train.shape[0])
    bs = max(1, min(batch_size, n_train))
    c_out = conv_w.shape[0]

    def _packed_denorm() -> dict[str, Any]:
        return {
            "conv_w": conv_w.tolist(),
            "conv_b": conv_b.tolist(),
            "head_w": (head_w * y_std).tolist(),
            "head_b": (head_b * y_std + y_mean).tolist(),
            "raw_head_w": head_w.tolist(),
            "raw_head_b": head_b.tolist(),
        }

    def _forward_and_mse(
        xb: np.ndarray, yb: np.ndarray
    ) -> tuple[float, float, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
        cols = _im2col_3x3_stride2_pad1(xb)
        pre = cols @ conv_w.reshape(c_out, -1).T + conv_b.reshape(1, 1, c_out)
        relu_out = np.maximum(0.0, pre)
        pooled = np.mean(relu_out, axis=1)
        preds = pooled @ head_w + head_b
        err = preds - yb
        mse = float(np.mean(err * err))
        mae = float(np.mean(np.abs(err)) * y_std)
        return mse, mae, cols, pre, pooled, err

    for epoch in range(start_epoch + 1, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() > deadline_monotonic:
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED: regressor cutoff at epoch {epoch}"
            )

        perm = rng.permutation(n_train)
        for start in range(0, n_train, bs):
            b_idx = perm[start : start + bs]
            xb, yb = x_train[b_idx], y_train[b_idx]
            bn = float(xb.shape[0])
            _mse, _mae, cols, pre, pooled, err = _forward_and_mse(xb, yb)
            d_preds = (2.0 * err) / bn
            g_hw = pooled.T @ d_preds + l2_reg * head_w
            g_hb = np.sum(d_preds, axis=0)
            d_pooled = d_preds @ head_w.T
            l_len = pre.shape[1]
            d_relu = np.broadcast_to(d_pooled[:, None, :], pre.shape) / float(l_len)
            d_pre = d_relu * (pre > 0.0)
            g_cb = np.sum(d_pre, axis=(0, 1))
            g_cw = np.einsum("nlk,nld->kd", d_pre, cols).reshape(conv_w.shape) + l2_reg * conv_w
            g_norm = float(
                np.sqrt(np.sum(g_hw**2) + np.sum(g_hb**2) + np.sum(g_cb**2) + np.sum(g_cw**2))
            )
            scale = min(1.0, 5.0 / max(1e-9, g_norm))
            step += 1
            v_hw = momentum * v_hw - lr * (g_hw * scale)
            v_hb = momentum * v_hb - lr * (g_hb * scale)
            v_cw = momentum * v_cw - lr * (g_cw * scale)
            v_cb = momentum * v_cb - lr * (g_cb * scale)
            head_w += v_hw
            head_b += v_hb
            conv_w += v_cw
            conv_b += v_cb

        tr_mse, tr_mae, *_ = _forward_and_mse(x_train, y_train)
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(tr_mse, 6),
            "train_mae": round(tr_mae, 6),
        }
        if x_val is not None and y_val is not None:
            v_mse, v_mae, *_ = _forward_and_mse(x_val, y_val)
            entry["val_loss"] = round(v_mse, 6)
            entry["val_mae"] = round(v_mae, 6)
        epoch_metrics.append(entry)

        if checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            opt_ckpt = {
                "algorithm": "sgd_momentum",
                "step": step,
                "velocities": {
                    "conv_w": v_cw.tolist(),
                    "conv_b": v_cb.tolist(),
                    "head_w": v_hw.tolist(),
                    "head_b": v_hb.tolist(),
                },
            }
            checkpoint_cb(epoch, _packed_denorm(), opt_ckpt, epoch_metrics)

    # Calibrate residual standard deviation strictly on val split
    weights_final = _packed_denorm()
    if x_val_raw is not None and y_val_raw is not None and x_val_raw.shape[0] > 0:
        v_preds = forward_compact_regressor_numpy(
            x_val_raw, weights_final, channel_mean, channel_std
        ).reshape(-1)
        val_res_std = max(1e-4, float(np.std(v_preds - y_val_raw.reshape(-1))))
    else:
        t_preds = forward_compact_regressor_numpy(
            x_train_raw, weights_final, channel_mean, channel_std
        ).reshape(-1)
        val_res_std = max(1e-4, float(np.std(t_preds - y_train_raw.reshape(-1))))

    target_range = (float(np.min(y_train_raw)), float(np.max(y_train_raw)))
    opt_state = {
        "algorithm": "sgd_momentum",
        "step": step,
        "velocities": {
            "conv_w": v_cw.tolist(),
            "conv_b": v_cb.tolist(),
            "head_w": v_hw.tolist(),
            "head_b": v_hb.tolist(),
        },
    }
    return weights_final, epoch_metrics, opt_state, round(val_res_std, 6), target_range


def evaluate_regression_samples(
    samples: list[dict[str, Any]],
    forward_fn: Callable[[np.ndarray], np.ndarray],
    *,
    residual_std: float,
    target_variable: str,
    target_unit: str,
    train_range: tuple[float, float],
    range_margin: float = 0.5,
) -> dict[str, Any]:
    """Evaluate continuous regression predictions with MAE, RMSE, R^2, CI coverage & abstention."""
    if not samples:
        return {
            "sample_count": 0,
            "metrics": {
                "sample_count": 0,
                "target_variable": target_variable,
                "target_unit": target_unit,
                "mae": 0.0,
                "rmse": 0.0,
                "r2": 0.0,
                "max_abs_error": 0.0,
                "within_2sigma_rate": 0.0,
                "abstention_rate": 0.0,
            },
            "confusion_or_error": {"target_variable": target_variable, "residuals": []},
            "latency_benchmark": {"sample_count": 0, "mean_ms": 0.0, "p50_ms": 0.0, "p95_ms": 0.0},
        }

    preds: list[float] = []
    targets: list[float] = []
    latencies: list[float] = []
    abstained = 0
    span = max(1e-3, train_range[1] - train_range[0])
    low_lim = train_range[0] - range_margin * span
    high_lim = train_range[1] + range_margin * span

    for item in samples:
        bgr = cv2.imread(str(item["path"]), cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError(f"Unable to read regression image: {item['path']}")
        gt = float(item["numeric_target"])
        t0 = time.perf_counter()
        tensor = preprocess_bgr_by_contract(bgr, REGRESSOR_CONTRACT_ID)
        pred_val = float(forward_fn(tensor).reshape(-1)[0])
        latencies.append((time.perf_counter() - t0) * 1000.0)
        sep = classify_quality_vs_defect_separation(bgr)
        if sep["is_capture_quality_failure"] or pred_val < low_lim or pred_val > high_lim:
            abstained += 1
        preds.append(pred_val)
        targets.append(gt)

    p_arr = np.asarray(preds, dtype=np.float64)
    y_arr = np.asarray(targets, dtype=np.float64)
    errs = p_arr - y_arr
    abs_errs = np.abs(errs)
    mae = float(np.mean(abs_errs))
    rmse = float(np.sqrt(np.mean(errs * errs)))
    ss_res = float(np.sum(errs * errs))
    ss_tot = float(np.sum((y_arr - np.mean(y_arr)) ** 2))
    r2 = 1.0 - (ss_res / ss_tot) if ss_tot > 1e-12 else 0.0
    within_2s = float(np.mean(abs_errs <= 2.0 * max(1e-6, residual_std)))
    lat_arr = np.asarray(latencies, dtype=np.float64)

    return {
        "sample_count": len(samples),
        "metrics": {
            "sample_count": len(samples),
            "target_variable": target_variable,
            "target_unit": target_unit,
            "mae": round(mae, 6),
            "rmse": round(rmse, 6),
            "r2": round(r2, 6),
            "max_abs_error": round(float(np.max(abs_errs)), 6),
            "within_2sigma_rate": round(within_2s, 6),
            "val_residual_std": round(residual_std, 6),
            "abstention_rate": round(abstained / float(len(samples)), 6),
            # Summary proxy keys cleanly avoid NaN in generic UI comparison widgets
            "accuracy": round(max(0.0, r2), 6),
            "macro_f1": round(within_2s, 6),
        },
        "confusion_or_error": {
            "target_variable": target_variable,
            "target_unit": target_unit,
            "residual_mean": round(float(np.mean(errs)), 6),
            "residual_std": round(float(np.std(errs)), 6),
            "residuals": [round(float(e), 4) for e in errs[:50]],
        },
        "latency_benchmark": {
            "sample_count": len(samples),
            "mean_ms": round(float(np.mean(lat_arr)), 4),
            "p50_ms": round(float(np.percentile(lat_arr, 50)), 4),
            "p95_ms": round(float(np.percentile(lat_arr, 95)), 4),
        },
    }
