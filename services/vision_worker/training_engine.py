"""Reproducible CPU/MPS ML training, resumable checkpoints, and ONNX export (P18/P28/P32/P35)."""

from __future__ import annotations

import argparse
import gc
import hashlib
import json
import math
import resource
import sys
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort

from vision_worker.evaluation_p38 import evaluate_independent_qualification
from vision_worker.preprocessing import (
    PREPROCESSING_CONTRACTS as PREPROCESSING_CONTRACTS,
)
from vision_worker.preprocessing import (
    augment_bgr_sample_train_only,
    decode_bounded_bgr_file,
    extract_features_by_id,
    extract_model_input_by_contract,
    preprocess_bgr_by_contract,
)
from vision_worker.preprocessing import (
    extract_features_from_bgr as extract_features_from_bgr,
)
from vision_worker.preprocessing import (
    extract_transfer_features_from_bgr as extract_transfer_features_from_bgr,
)
from vision_worker.runtime_providers import (
    _len_field,
    _tensor_proto_float,
    _tensor_value_info,
    _varint_field,
    benchmark_onnx_providers,
)
from vision_worker.training_cnn import (
    build_compact_conv_onnx_bytes,
    forward_compact_conv_numpy,
    train_compact_conv_image,
    train_mobilenet_v3_small_local_transfer,
)
from vision_worker.training_det_seg import (
    augment_spatial_sample_train_only,
    build_compact_grid_detector_onnx_bytes,
    build_compact_unet_seg_onnx_bytes,
    decode_grid_detector_outputs,
    decode_instance_seg_outputs,
    evaluate_spatial_samples,
    forward_compact_grid_detector_numpy,
    forward_compact_unet_seg_numpy,
    train_compact_grid_detector,
    train_compact_unet_instance_seg,
)
from vision_worker.training_p37 import (
    build_normal_patch_anomaly_onnx_bytes,
    classify_quality_vs_defect_separation,
    decode_anomaly_outputs,
    evaluate_anomaly_samples,
    evaluate_regression_samples,
    forward_compact_regressor_numpy,
    forward_normal_patch_anomaly_numpy,
    train_compact_visual_regressor,
    train_normal_patch_memory_anomaly,
)

FEATURE_DIM = 51
TRANSFER_FEATURE_DIM = 115

ARCHITECTURE_SPECS: dict[str, dict[str, Any]] = {
    "classical_logreg_features": {
        "task_type": "classification",
        "family": "classical_feature",
        "feature_extractor": "p18.hsv_spatial_quality.v1",
        "input_kind": "feature_vector",
        "feature_dim": FEATURE_DIM,
        "is_onnx": False,
        "deprecated_alias_of": None,
    },
    "classical_mlp_features": {
        "task_type": "classification",
        "family": "classical_feature",
        "feature_extractor": "p18.hsv_spatial_quality.v1",
        "input_kind": "feature_vector",
        "feature_dim": FEATURE_DIM,
        "is_onnx": False,
        "deprecated_alias_of": None,
    },
    "classical_logreg_onnx": {
        "task_type": "classification",
        "family": "classical_feature",
        "feature_extractor": "p18.hsv_spatial_quality.v1",
        "input_kind": "feature_vector",
        "feature_dim": FEATURE_DIM,
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "classical_multiscale_mlp_onnx": {
        "task_type": "classification",
        "family": "classical_feature",
        "feature_extractor": "p28.multiscale_transfer_features.v1",
        "input_kind": "feature_vector",
        "feature_dim": TRANSFER_FEATURE_DIM,
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "transfer_mobilenet_onnx": {
        "task_type": "classification",
        "family": "classical_feature",
        "feature_extractor": "p28.multiscale_transfer_features.v1",
        "input_kind": "feature_vector",
        "feature_dim": TRANSFER_FEATURE_DIM,
        "is_onnx": True,
        "deprecated_alias_of": "classical_multiscale_mlp_onnx",
    },
    "compact_conv_image_onnx": {
        "task_type": "classification",
        "family": "visual_cnn",
        "feature_extractor": "p35.rgb_tensor_64x64_unit.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 64, 64],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "pretrained_mobilenet_v3_small_onnx": {
        "task_type": "classification",
        "family": "pretrained_backbone",
        "feature_extractor": "p35.rgb_tensor_224x224_imagenet.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 224, 224],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "compact_grid_detector_onnx": {
        "task_type": "detection",
        "family": "visual_detector",
        "feature_extractor": "p36.rgb_tensor_128x128_unit.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 128, 128],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "compact_unet_instance_seg_onnx": {
        "task_type": "segmentation",
        "family": "visual_instance_segmenter",
        "feature_extractor": "p36.rgb_tensor_128x128_unit.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 128, 128],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "normal_patch_memory_anomaly_onnx": {
        "task_type": "anomaly",
        "family": "visual_anomaly_patch_memory",
        "feature_extractor": "p37.patch_grid_64x64_unit.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 64, 64],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
    "compact_visual_regressor_onnx": {
        "task_type": "regression",
        "family": "visual_regressor",
        "feature_extractor": "p35.rgb_tensor_64x64_unit.v1",
        "input_kind": "image_tensor",
        "input_shape": [1, 3, 64, 64],
        "is_onnx": True,
        "deprecated_alias_of": None,
    },
}


def resolve_architecture_spec(architecture: str) -> dict[str, Any]:
    spec = ARCHITECTURE_SPECS.get(architecture)
    if spec is None:
        raise ValueError(f"Unsupported architecture: {architecture}")
    return spec


def _canonical_json_sha256(obj: dict[str, Any]) -> str:
    payload = json.dumps(obj, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _write_resumable_checkpoint(
    ckpt_path: Path,
    *,
    architecture: str,
    dataset_snapshot_sha256: str,
    feature_extractor: str,
    classes: list[str],
    seed: int,
    completed_epoch: int,
    target_epochs: int,
    scaler_mean: np.ndarray,
    scaler_std: np.ndarray,
    weights: dict[str, Any],
    optimizer_state: dict[str, Any],
    epoch_metrics: list[dict[str, Any]],
    interrupted: bool,
    artifact_sha256: str | None = None,
) -> None:
    ckpt_path.parent.mkdir(parents=True, exist_ok=True)
    body: dict[str, Any] = {
        "schema_version": "p35.training_checkpoint.v1",
        "architecture": architecture,
        "dataset_snapshot_sha256": dataset_snapshot_sha256,
        "preprocessing_version": feature_extractor,
        "classes": classes,
        "seed": seed,
        "completed_epoch": completed_epoch,
        "epoch": completed_epoch,
        "target_epochs": target_epochs,
        "interrupted": interrupted,
        "scaler_mean": scaler_mean.tolist(),
        "scaler_std": scaler_std.tolist(),
        "weights": weights,
        "optimizer_state": optimizer_state,
        "epoch_metrics": epoch_metrics,
        "final_train_accuracy": (
            epoch_metrics[-1].get("train_accuracy") if epoch_metrics else None
        ),
    }
    if artifact_sha256 is not None:
        body["artifact_sha256"] = artifact_sha256
    body["checkpoint_sha256"] = _canonical_json_sha256(body)
    tmp_ckpt = ckpt_path.with_suffix(".tmp")
    tmp_ckpt.write_bytes(json.dumps(body, sort_keys=True, separators=(",", ":")).encode("utf-8"))
    tmp_ckpt.replace(ckpt_path)


def _load_and_verify_checkpoint(
    ckpt_path: Path,
    *,
    expected_architecture: str,
    expected_snapshot_sha256: str,
    expected_classes: list[str],
) -> dict[str, Any]:
    if not ckpt_path.is_file():
        raise ValueError(f"CHECKPOINT_NOT_FOUND: missing resume checkpoint {ckpt_path}")
    raw = json.loads(ckpt_path.read_text(encoding="utf-8"))
    expected_hash = str(raw.get("checkpoint_sha256") or "")
    body_without_hash = {k: v for k, v in raw.items() if k != "checkpoint_sha256"}
    actual_hash = _canonical_json_sha256(body_without_hash)
    if not expected_hash or actual_hash != expected_hash:
        raise ValueError(
            "CHECKPOINT_CHECKSUM_MISMATCH: checkpoint payload failed SHA-256 verification"
        )
    if str(raw.get("architecture")) != expected_architecture:
        raise ValueError(
            f"CHECKPOINT_INCOMPATIBLE: checkpoint architecture {raw.get('architecture')!r} "
            f"!= {expected_architecture!r}"
        )
    if str(raw.get("dataset_snapshot_sha256")) != expected_snapshot_sha256:
        raise ValueError("CHECKPOINT_INCOMPATIBLE: dataset_snapshot_sha256 mismatch")
    if [str(c) for c in raw.get("classes", [])] != expected_classes:
        raise ValueError("CHECKPOINT_INCOMPATIBLE: class label set mismatch")
    return raw


def _get_peak_rss_mb() -> float:
    raw = float(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    if sys.platform == "darwin":
        return round(raw / (1024.0 * 1024.0), 3)
    return round(raw / 1024.0, 3)


def extract_features(
    image_path: str | Path,
    extractor_id: str = "p18.hsv_spatial_quality.v1",
    *,
    max_pixels: int = 12_000_000,
) -> np.ndarray:
    bgr = decode_bounded_bgr_file(image_path, max_pixels=max_pixels)
    return extract_features_by_id(bgr, extractor_id)


def _augment_train_sample(
    bgr: np.ndarray,
    rng: np.random.Generator,
) -> list[np.ndarray]:
    """Train-only augmentation via shared preprocessing contract."""
    return augment_bgr_sample_train_only(bgr, rng)


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp = np.exp(shifted)
    denom = np.sum(exp, axis=1, keepdims=True)
    return exp / np.where(denom > 0.0, denom, 1.0)


def _forward_model(
    weights: dict[str, Any],
    features: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    mean = np.asarray(weights["scaler_mean"], dtype=np.float64)
    std = np.asarray(weights["scaler_std"], dtype=np.float64)
    x = (features - mean) / std
    arch = str(weights["architecture"])

    if arch == "classical_logreg_features":
        w = np.asarray(weights["weights"]["W"], dtype=np.float64)
        b = np.asarray(weights["weights"]["b"], dtype=np.float64)
        logits = x @ w + b
    elif arch == "classical_mlp_features":
        w1 = np.asarray(weights["weights"]["W1"], dtype=np.float64)
        b1 = np.asarray(weights["weights"]["b1"], dtype=np.float64)
        w2 = np.asarray(weights["weights"]["W2"], dtype=np.float64)
        b2 = np.asarray(weights["weights"]["b2"], dtype=np.float64)
        hidden = np.maximum(0.0, x @ w1 + b1)
        logits = hidden @ w2 + b2
    else:
        raise ValueError(f"Unsupported model architecture: {arch}")

    probs = _softmax(logits)
    preds = np.argmax(probs, axis=1)
    return probs, preds


def _compute_calibration_ece(
    y_true: np.ndarray,
    probs: np.ndarray,
    n_bins: int = 10,
) -> tuple[float, list[dict[str, Any]]]:
    """Compute Expected Calibration Error (ECE) and reliability bins from probabilities."""
    total = int(y_true.size)
    if total == 0 or probs.size == 0:
        return 0.0, []

    confidences = np.max(probs, axis=1)
    preds = np.argmax(probs, axis=1)
    accuracies = (preds == y_true).astype(np.float64)

    ece = 0.0
    bins: list[dict[str, Any]] = []
    edges = np.linspace(0.0, 1.0, n_bins + 1)
    for b_idx in range(n_bins):
        low = float(edges[b_idx])
        high = float(edges[b_idx + 1])
        if b_idx == n_bins - 1:
            mask = (confidences >= low) & (confidences <= high)
        else:
            mask = (confidences >= low) & (confidences < high)
        count = int(np.sum(mask))
        if count > 0:
            avg_conf = float(np.mean(confidences[mask]))
            avg_acc = float(np.mean(accuracies[mask]))
            ece += (count / total) * abs(avg_acc - avg_conf)
        else:
            avg_conf = 0.0
            avg_acc = 0.0
        bins.append(
            {
                "bin_index": b_idx,
                "lower": round(low, 2),
                "upper": round(high, 2),
                "count": count,
                "avg_confidence": round(avg_conf, 6),
                "avg_accuracy": round(avg_acc, 6),
            }
        )
    return round(ece, 6), bins


def _compute_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    classes: list[str],
    probs: np.ndarray | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    k = len(classes)
    conf = np.zeros((k, k), dtype=np.int64)
    for t, p in zip(y_true, y_pred, strict=True):
        conf[int(t), int(p)] += 1

    total = int(y_true.size)
    accuracy = float(np.sum(y_true == y_pred) / total) if total > 0 else 0.0

    precisions: list[float] = []
    recalls: list[float] = []
    f1s: list[float] = []
    per_class: dict[str, dict[str, float | int]] = {}

    for i, label in enumerate(classes):
        tp = int(conf[i, i])
        fp = int(np.sum(conf[:, i]) - tp)
        fn = int(np.sum(conf[i, :]) - tp)
        support = int(np.sum(conf[i, :]))
        prec = tp / (tp + fp) if (tp + fp) > 0 else 0.0
        rec = tp / (tp + fn) if (tp + fn) > 0 else 0.0
        f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0
        if support > 0:
            precisions.append(prec)
            recalls.append(rec)
            f1s.append(f1)
        per_class[label] = {
            "precision": round(prec, 6),
            "recall": round(rec, 6),
            "f1": round(f1, 6),
            "support": support,
        }

    ece, cal_bins = _compute_calibration_ece(y_true, probs) if probs is not None else (0.0, [])

    metrics = {
        "sample_count": total,
        "accuracy": round(accuracy, 6),
        "macro_precision": round(float(np.mean(precisions)) if precisions else 0.0, 6),
        "macro_recall": round(float(np.mean(recalls)) if recalls else 0.0, 6),
        "macro_f1": round(float(np.mean(f1s)) if f1s else 0.0, 6),
        "ece": ece,
        "calibration_bins": cal_bins,
        "per_class": per_class,
    }
    confusion = {
        "classes": classes,
        "matrix": conf.tolist(),
    }
    return metrics, confusion


class _OnnxModelHandle:
    """Loaded self-contained ONNX model bundle with embedded preprocessing metadata."""

    def __init__(self, onnx_bytes: bytes) -> None:
        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 2
        self.session = ort.InferenceSession(
            onnx_bytes, sess_options=opts, providers=["CPUExecutionProvider"]
        )
        meta_map = self.session.get_modelmeta().custom_metadata_map
        raw_meta = meta_map.get("camera_intel_meta")
        if not raw_meta:
            raise ValueError("ONNX model missing camera_intel_meta metadata_props")
        self.meta: dict[str, Any] = json.loads(raw_meta)
        self.input_name = self.session.get_inputs()[0].name
        self.input_shape = list(self.session.get_inputs()[0].shape or [])
        self.classes: list[str] = [str(c) for c in self.meta["classes"]]
        self.architecture: str = str(self.meta["architecture"])
        self.task_type: str = str(self.meta.get("task_type", "classification"))
        self.feature_extractor: str = str(
            self.meta.get(
                "preprocessing_version",
                self.meta.get("feature_extractor", "p18.hsv_spatial_quality.v1"),
            )
        )

    def forward_raw(self, inputs: np.ndarray) -> np.ndarray:
        x = np.asarray(inputs, dtype=np.float32)
        if x.ndim == 1:
            x = x.reshape(1, -1)
        return np.asarray(self.session.run(None, {self.input_name: x})[0], dtype=np.float64)

    def forward(self, inputs: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        arr_f32 = inputs.astype(np.float32, copy=False)
        if arr_f32.ndim == 1:
            arr_f32 = arr_f32.reshape(1, -1)
        elif arr_f32.ndim == 3:
            arr_f32 = arr_f32[None, ...]
        if arr_f32.shape[0] == 1:
            logits = self.session.run(None, {self.input_name: arr_f32})[0]
        else:
            row_logits = [
                np.asarray(self.session.run(None, {self.input_name: arr_f32[i : i + 1]})[0])
                for i in range(arr_f32.shape[0])
            ]
            logits = np.vstack(row_logits)
        probs = _softmax(np.asarray(logits, dtype=np.float64))
        preds = np.argmax(probs, axis=1)
        return probs, preds


def _load_model_handle(
    model_obj: dict[str, Any] | bytes | _OnnxModelHandle,
) -> dict[str, Any] | _OnnxModelHandle:
    if isinstance(model_obj, (_OnnxModelHandle, dict)):
        return model_obj
    stripped = model_obj.lstrip()
    if stripped.startswith(b"{"):
        return json.loads(model_obj.decode("utf-8"))
    return _OnnxModelHandle(model_obj)


def _forward_any(
    handle: dict[str, Any] | _OnnxModelHandle,
    features: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    if isinstance(handle, _OnnxModelHandle):
        return handle.forward(features)
    return _forward_model(handle, features)


def evaluate_weights_on_samples(
    weights: dict[str, Any] | bytes | _OnnxModelHandle,
    samples: list[dict[str, Any]],
    *,
    conf_threshold: float = 0.25,
    nms_iou_threshold: float = 0.45,
    mask_threshold: float = 0.45,
) -> dict[str, Any]:
    """Evaluate frozen model weights or ONNX binary independently on a target split."""
    handle = _load_model_handle(weights)
    if isinstance(handle, _OnnxModelHandle):
        if handle.task_type in {"detection", "segmentation"}:
            return evaluate_spatial_samples(
                samples,
                handle.classes,
                task_type=handle.task_type,
                forward_fn=handle.forward_raw,
                conf_threshold=conf_threshold,
                nms_iou_threshold=nms_iou_threshold,
                mask_threshold=mask_threshold,
            )
        if handle.task_type == "anomaly":
            return evaluate_anomaly_samples(
                samples,
                handle.forward_raw,
                threshold=float(handle.meta.get("threshold", 1.0)),
                abstain_margin=float(handle.meta.get("abstain_margin", 0.1)),
            )
        if handle.task_type == "regression":
            tr_rng = handle.meta.get("train_range", [0.0, 1.0])
            return evaluate_regression_samples(
                samples,
                handle.forward_raw,
                residual_std=float(handle.meta.get("val_residual_std", 0.1)),
                target_variable=str(handle.meta.get("target_variable", handle.classes[0])),
                target_unit=str(handle.meta.get("target_unit", "unit")),
                train_range=(float(tr_rng[0]), float(tr_rng[1])),
                range_margin=float(handle.meta.get("range_margin", 0.5)),
            )
        classes = handle.classes
        extractor_id = handle.feature_extractor
    else:
        classes = [str(c) for c in handle["classes"]]
        extractor_id = "p18.hsv_spatial_quality.v1"
    class_to_idx = {c: idx for idx, c in enumerate(classes)}

    if not samples:
        return {
            "sample_count": 0,
            "metrics": {
                "sample_count": 0,
                "accuracy": 0.0,
                "macro_precision": 0.0,
                "macro_recall": 0.0,
                "macro_f1": 0.0,
                "ece": 0.0,
                "calibration_bins": [],
                "per_class": {},
            },
            "confusion_or_error": {"classes": classes, "matrix": []},
            "latency_benchmark": {"sample_count": 0, "mean_ms": 0.0, "p50_ms": 0.0, "p95_ms": 0.0},
        }

    ordered = sorted(samples, key=lambda s: str(s["asset_id"]))
    latencies_ms: list[float] = []
    inputs_list: list[np.ndarray] = []
    targets: list[int] = []

    for item in ordered:
        t0 = time.perf_counter()
        bgr = decode_bounded_bgr_file(item["path"])
        sample_inp = extract_model_input_by_contract(bgr, extractor_id)
        _probs, _preds = _forward_any(handle, sample_inp)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        inputs_list.append(sample_inp)
        targets.append(class_to_idx.get(str(item["label"]), 0))

    x_eval = np.vstack(inputs_list)
    y_true = np.asarray(targets, dtype=np.int64)
    probs, y_pred = _forward_any(handle, x_eval)
    metrics, confusion = _compute_metrics(y_true, y_pred, classes, probs=probs)

    lat_arr = np.asarray(latencies_ms, dtype=np.float64)
    latency = {
        "sample_count": int(lat_arr.size),
        "mean_ms": round(float(np.mean(lat_arr)), 4),
        "p50_ms": round(float(np.percentile(lat_arr, 50)), 4),
        "p95_ms": round(float(np.percentile(lat_arr, 95)), 4),
    }
    return {
        "sample_count": int(y_true.size),
        "metrics": metrics,
        "confusion_or_error": confusion,
        "latency_benchmark": latency,
    }


def _train_logreg(
    x_train: np.ndarray,
    y_train: np.ndarray,
    x_val: np.ndarray | None,
    y_val: np.ndarray | None,
    *,
    num_classes: int,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int = 256,
    momentum: float = 0.0,
    checkpoint_interval: int = 5,
    deadline_monotonic: float | None = None,
    rss_check_cb: Callable[[], None] | None = None,
    checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]], bool], None]
    | None = None,
    resume_state: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    if resume_state is not None:
        w_init = resume_state["weights"]
        w = np.asarray(w_init["W"], dtype=np.float64).copy()
        b = np.asarray(w_init["b"], dtype=np.float64).copy()
        opt = resume_state.get("optimizer_state", {})
        vels = opt.get("velocities", {})
        v_w = np.asarray(vels.get("W", np.zeros_like(w)), dtype=np.float64).copy()
        v_b = np.asarray(vels.get("b", np.zeros_like(b)), dtype=np.float64).copy()
        step_count = int(opt.get("step", 0))
        start_epoch = int(resume_state.get("completed_epoch", 0)) + 1
        epoch_metrics: list[dict[str, Any]] = list(resume_state.get("epoch_metrics", []))
    else:
        rng = np.random.default_rng(seed)
        n_features = x_train.shape[1]
        w = rng.normal(0.0, 0.01, size=(n_features, num_classes)).astype(np.float64)
        b = np.zeros((num_classes,), dtype=np.float64)
        v_w = np.zeros_like(w)
        v_b = np.zeros_like(b)
        step_count = 0
        start_epoch = 1
        epoch_metrics = []

    y_onehot = np.eye(num_classes, dtype=np.float64)[y_train]
    n_samples = x_train.shape[0]
    effective_batch = max(1, min(n_samples, batch_size))

    def _pack_w() -> dict[str, Any]:
        return {"W": w.tolist(), "b": b.tolist()}

    def _pack_opt() -> dict[str, Any]:
        return {
            "name": "sgd_momentum",
            "lr": lr,
            "momentum": momentum,
            "step": step_count,
            "velocities": {"W": v_w.tolist(), "b": v_b.tolist()},
        }

    for epoch in range(start_epoch, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            if checkpoint_cb is not None:
                checkpoint_cb(epoch - 1, _pack_w(), _pack_opt(), epoch_metrics, True)
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED before epoch {epoch} (saved checkpoint)"
            )

        if effective_batch < n_samples:
            order = np.random.default_rng(seed * 1009 + epoch).permutation(n_samples)
        else:
            order = np.arange(n_samples)

        for start_idx in range(0, n_samples, effective_batch):
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                if checkpoint_cb is not None:
                    checkpoint_cb(epoch - 1, _pack_w(), _pack_opt(), epoch_metrics, True)
                raise TimeoutError(
                    f"TRAINING_RUNTIME_BUDGET_EXCEEDED mid-epoch {epoch} (saved resumable ckpt)"
                )
            b_idx = order[start_idx : start_idx + effective_batch]
            xb = x_train[b_idx]
            yb_oh = y_onehot[b_idx]
            b_probs = _softmax(xb @ w + b)
            grad_logits = (b_probs - yb_oh) / float(xb.shape[0])
            grad_w = (xb.T @ grad_logits) + l2_reg * w
            grad_b = np.sum(grad_logits, axis=0)
            v_w = momentum * v_w + grad_w
            v_b = momentum * v_b + grad_b
            w -= lr * v_w
            b -= lr * v_b
            step_count += 1

        probs = _softmax(x_train @ w + b)
        eps = 1e-12
        loss = -float(np.mean(np.sum(y_onehot * np.log(np.clip(probs, eps, 1.0)), axis=1)))
        loss += 0.5 * l2_reg * float(np.sum(w * w))
        train_acc = float(np.mean(np.argmax(probs, axis=1) == y_train))
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(loss, 6),
            "train_accuracy": round(train_acc, 6),
        }
        if x_val is not None and y_val is not None and x_val.shape[0] > 0:
            val_probs = _softmax(x_val @ w + b)
            val_onehot = np.eye(num_classes, dtype=np.float64)[y_val]
            val_loss = -float(
                np.mean(np.sum(val_onehot * np.log(np.clip(val_probs, eps, 1.0)), axis=1))
            )
            entry["val_loss"] = round(val_loss, 6)
            entry["val_accuracy"] = round(float(np.mean(np.argmax(val_probs, axis=1) == y_val)), 6)
        epoch_metrics.append(entry)

        if checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            checkpoint_cb(epoch, _pack_w(), _pack_opt(), epoch_metrics, False)

    return _pack_w(), epoch_metrics, _pack_opt()


def _train_mlp(
    x_train: np.ndarray,
    y_train: np.ndarray,
    x_val: np.ndarray | None,
    y_val: np.ndarray | None,
    *,
    num_classes: int,
    hidden_units: int,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int = 256,
    momentum: float = 0.0,
    checkpoint_interval: int = 5,
    deadline_monotonic: float | None = None,
    rss_check_cb: Callable[[], None] | None = None,
    checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]], bool], None]
    | None = None,
    resume_state: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    if resume_state is not None:
        w_init = resume_state["weights"]
        w1 = np.asarray(w_init["W1"], dtype=np.float64).copy()
        b1 = np.asarray(w_init["b1"], dtype=np.float64).copy()
        w2 = np.asarray(w_init["W2"], dtype=np.float64).copy()
        b2 = np.asarray(w_init["b2"], dtype=np.float64).copy()
        opt = resume_state.get("optimizer_state", {})
        vels = opt.get("velocities", {})
        v_w1 = np.asarray(vels.get("W1", np.zeros_like(w1)), dtype=np.float64).copy()
        v_b1 = np.asarray(vels.get("b1", np.zeros_like(b1)), dtype=np.float64).copy()
        v_w2 = np.asarray(vels.get("W2", np.zeros_like(w2)), dtype=np.float64).copy()
        v_b2 = np.asarray(vels.get("b2", np.zeros_like(b2)), dtype=np.float64).copy()
        step_count = int(opt.get("step", 0))
        start_epoch = int(resume_state.get("completed_epoch", 0)) + 1
        epoch_metrics: list[dict[str, Any]] = list(resume_state.get("epoch_metrics", []))
    else:
        rng = np.random.default_rng(seed)
        n_features = x_train.shape[1]
        w1 = rng.normal(0.0, np.sqrt(2.0 / n_features), size=(n_features, hidden_units)).astype(
            np.float64
        )
        b1 = np.zeros((hidden_units,), dtype=np.float64)
        w2 = rng.normal(0.0, np.sqrt(2.0 / hidden_units), size=(hidden_units, num_classes)).astype(
            np.float64
        )
        b2 = np.zeros((num_classes,), dtype=np.float64)
        v_w1 = np.zeros_like(w1)
        v_b1 = np.zeros_like(b1)
        v_w2 = np.zeros_like(w2)
        v_b2 = np.zeros_like(b2)
        step_count = 0
        start_epoch = 1
        epoch_metrics = []

    y_onehot = np.eye(num_classes, dtype=np.float64)[y_train]
    n_samples = x_train.shape[0]
    effective_batch = max(1, min(n_samples, batch_size))

    def _pack_w() -> dict[str, Any]:
        return {
            "W1": w1.tolist(),
            "b1": b1.tolist(),
            "W2": w2.tolist(),
            "b2": b2.tolist(),
        }

    def _pack_opt() -> dict[str, Any]:
        return {
            "name": "sgd_momentum",
            "lr": lr,
            "momentum": momentum,
            "step": step_count,
            "velocities": {
                "W1": v_w1.tolist(),
                "b1": v_b1.tolist(),
                "W2": v_w2.tolist(),
                "b2": v_b2.tolist(),
            },
        }

    for epoch in range(start_epoch, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            if checkpoint_cb is not None:
                checkpoint_cb(epoch - 1, _pack_w(), _pack_opt(), epoch_metrics, True)
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED before epoch {epoch} (saved checkpoint)"
            )

        if effective_batch < n_samples:
            order = np.random.default_rng(seed * 1009 + epoch).permutation(n_samples)
        else:
            order = np.arange(n_samples)

        for start_idx in range(0, n_samples, effective_batch):
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                if checkpoint_cb is not None:
                    checkpoint_cb(epoch - 1, _pack_w(), _pack_opt(), epoch_metrics, True)
                raise TimeoutError(
                    f"TRAINING_RUNTIME_BUDGET_EXCEEDED mid-epoch {epoch} (saved resumable ckpt)"
                )
            b_idx = order[start_idx : start_idx + effective_batch]
            xb = x_train[b_idx]
            yb_oh = y_onehot[b_idx]
            z1 = xb @ w1 + b1
            a1 = np.maximum(0.0, z1)
            logits = a1 @ w2 + b2
            b_probs = _softmax(logits)

            grad_logits = (b_probs - yb_oh) / float(xb.shape[0])
            grad_w2 = (a1.T @ grad_logits) + l2_reg * w2
            grad_b2 = np.sum(grad_logits, axis=0)
            grad_a1 = grad_logits @ w2.T
            grad_z1 = grad_a1 * (z1 > 0.0)
            grad_w1 = (xb.T @ grad_z1) + l2_reg * w1
            grad_b1 = np.sum(grad_z1, axis=0)

            v_w2 = momentum * v_w2 + grad_w2
            v_b2 = momentum * v_b2 + grad_b2
            v_w1 = momentum * v_w1 + grad_w1
            v_b1 = momentum * v_b1 + grad_b1

            w2 -= lr * v_w2
            b2 -= lr * v_b2
            w1 -= lr * v_w1
            b1 -= lr * v_b1
            step_count += 1

        a1_all = np.maximum(0.0, x_train @ w1 + b1)
        probs = _softmax(a1_all @ w2 + b2)
        eps = 1e-12
        loss = -float(np.mean(np.sum(y_onehot * np.log(np.clip(probs, eps, 1.0)), axis=1)))
        loss += 0.5 * l2_reg * float(np.sum(w1 * w1) + np.sum(w2 * w2))
        train_acc = float(np.mean(np.argmax(probs, axis=1) == y_train))
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(loss, 6),
            "train_accuracy": round(train_acc, 6),
        }
        if x_val is not None and y_val is not None and x_val.shape[0] > 0:
            vh = np.maximum(0.0, x_val @ w1 + b1)
            val_probs = _softmax(vh @ w2 + b2)
            val_onehot = np.eye(num_classes, dtype=np.float64)[y_val]
            val_loss = -float(
                np.mean(np.sum(val_onehot * np.log(np.clip(val_probs, eps, 1.0)), axis=1))
            )
            entry["val_loss"] = round(val_loss, 6)
            entry["val_accuracy"] = round(float(np.mean(np.argmax(val_probs, axis=1) == y_val)), 6)
        epoch_metrics.append(entry)

        if checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            checkpoint_cb(epoch, _pack_w(), _pack_opt(), epoch_metrics, False)

    return _pack_w(), epoch_metrics, _pack_opt()


def _build_feature_classifier_onnx_bytes(
    *,
    architecture: str,
    feature_dim: int,
    classes: list[str],
    scaler_mean: np.ndarray,
    scaler_std: np.ndarray,
    weights_dict: dict[str, Any],
    meta_extra: dict[str, Any],
) -> bytes:
    """Build a self-contained ONNX ModelProto (ir_version=7, opset=13) classifier."""
    num_classes = len(classes)
    mean_t = _tensor_proto_float(
        "scaler_mean", (1, feature_dim), [float(v) for v in scaler_mean.tolist()]
    )
    std_t = _tensor_proto_float(
        "scaler_std", (1, feature_dim), [float(v) for v in scaler_std.tolist()]
    )

    nodes = [
        _len_field(1, b"x")
        + _len_field(1, b"scaler_mean")
        + _len_field(2, b"x_centered")
        + _len_field(4, b"Sub"),
        _len_field(1, b"x_centered")
        + _len_field(1, b"scaler_std")
        + _len_field(2, b"x_norm")
        + _len_field(4, b"Div"),
    ]
    initializers = [mean_t, std_t]

    if "W1" in weights_dict:
        w1 = np.asarray(weights_dict["W1"], dtype=np.float32)
        b1 = np.asarray(weights_dict["b1"], dtype=np.float32)
        w2 = np.asarray(weights_dict["W2"], dtype=np.float32)
        b2 = np.asarray(weights_dict["b2"], dtype=np.float32)
        hidden_units = int(w1.shape[1])
        initializers.extend(
            [
                _tensor_proto_float("W1", (feature_dim, hidden_units), w1.flatten().tolist()),
                _tensor_proto_float("b1", (1, hidden_units), b1.flatten().tolist()),
                _tensor_proto_float("W2", (hidden_units, num_classes), w2.flatten().tolist()),
                _tensor_proto_float("b2", (1, num_classes), b2.flatten().tolist()),
            ]
        )
        nodes.extend(
            [
                _len_field(1, b"x_norm")
                + _len_field(1, b"W1")
                + _len_field(2, b"mm1")
                + _len_field(4, b"MatMul"),
                _len_field(1, b"mm1")
                + _len_field(1, b"b1")
                + _len_field(2, b"add1")
                + _len_field(4, b"Add"),
                _len_field(1, b"add1") + _len_field(2, b"relu1") + _len_field(4, b"Relu"),
                _len_field(1, b"relu1")
                + _len_field(1, b"W2")
                + _len_field(2, b"mm2")
                + _len_field(4, b"MatMul"),
                _len_field(1, b"mm2")
                + _len_field(1, b"b2")
                + _len_field(2, b"logits")
                + _len_field(4, b"Add"),
            ]
        )
    else:
        w = np.asarray(weights_dict["W"], dtype=np.float32)
        b = np.asarray(weights_dict["b"], dtype=np.float32)
        initializers.extend(
            [
                _tensor_proto_float("W", (feature_dim, num_classes), w.flatten().tolist()),
                _tensor_proto_float("b", (1, num_classes), b.flatten().tolist()),
            ]
        )
        nodes.extend(
            [
                _len_field(1, b"x_norm")
                + _len_field(1, b"W")
                + _len_field(2, b"mm")
                + _len_field(4, b"MatMul"),
                _len_field(1, b"mm")
                + _len_field(1, b"b")
                + _len_field(2, b"logits")
                + _len_field(4, b"Add"),
            ]
        )

    input_vi = _tensor_value_info("x", (1, feature_dim))
    output_vi = _tensor_value_info("logits", (1, num_classes))
    graph = (
        b"".join(_len_field(1, n) for n in nodes)
        + _len_field(2, f"{architecture}_graph".encode())
        + b"".join(_len_field(5, init_t) for init_t in initializers)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    meta_payload = json.dumps(
        {
            "schema_version": "p28.onnx_classifier.v1",
            "architecture": architecture,
            "classes": classes,
            "feature_dim": feature_dim,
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


def _try_train_mlp_torch(
    x_train: np.ndarray,
    y_train: np.ndarray,
    x_val: np.ndarray | None,
    y_val: np.ndarray | None,
    *,
    num_classes: int,
    hidden_units: int,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
) -> tuple[dict[str, Any], list[dict[str, Any]], bool, str] | None:
    """Optionally train float32 MLP head via PyTorch MPS (0.5 cap) or CPU if torch is installed."""
    import importlib
    import os

    try:
        torch = importlib.import_module("torch")
    except ImportError:
        return None

    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    torch.manual_seed(seed)
    mps_backend = getattr(getattr(torch, "backends", None), "mps", None)
    mps_ok = bool(mps_backend and mps_backend.is_available())
    device_name = "mps" if mps_ok else "cpu"
    if mps_ok and hasattr(torch.mps, "set_per_process_memory_fraction"):
        try:
            torch.mps.set_per_process_memory_fraction(0.5)
        except Exception:
            device_name = "cpu"

    device = torch.device(device_name)
    in_dim = int(x_train.shape[1])
    model = torch.nn.Sequential(
        torch.nn.Linear(in_dim, hidden_units, dtype=torch.float32),
        torch.nn.ReLU(),
        torch.nn.Linear(hidden_units, num_classes, dtype=torch.float32),
    ).to(device)
    optimizer = torch.optim.SGD(model.parameters(), lr=lr, weight_decay=l2_reg)
    criterion = torch.nn.CrossEntropyLoss()

    tx = torch.tensor(x_train, dtype=torch.float32, device=device)
    ty = torch.tensor(y_train, dtype=torch.long, device=device)
    has_val = x_val is not None and y_val is not None and x_val.shape[0] > 0
    vx = torch.tensor(x_val, dtype=torch.float32, device=device) if has_val else None
    vy = torch.tensor(y_val, dtype=torch.long, device=device) if has_val else None

    epoch_metrics: list[dict[str, Any]] = []
    for epoch in range(1, epochs + 1):
        optimizer.zero_grad()
        logits = model(tx)
        loss = criterion(logits, ty)
        loss.backward()
        optimizer.step()
        with torch.no_grad():
            train_acc = float((torch.argmax(logits, dim=1) == ty).float().mean().item())
            entry: dict[str, Any] = {
                "epoch": epoch,
                "train_loss": round(float(loss.item()), 6),
                "train_accuracy": round(train_acc, 6),
            }
            if vx is not None and vy is not None:
                vlogits = model(vx)
                vloss = float(criterion(vlogits, vy).item())
                vacc = float((torch.argmax(vlogits, dim=1) == vy).float().mean().item())
                entry["val_loss"] = round(vloss, 6)
                entry["val_accuracy"] = round(vacc, 6)
            epoch_metrics.append(entry)

    l1 = model[0]
    l2 = model[2]
    weights_dict = {
        "W1": l1.weight.detach().cpu().numpy().T.tolist(),
        "b1": l1.bias.detach().cpu().numpy().tolist(),
        "W2": l2.weight.detach().cpu().numpy().T.tolist(),
        "b2": l2.bias.detach().cpu().numpy().tolist(),
    }
    del model, tx, ty, vx, vy
    if device_name == "mps" and hasattr(torch.mps, "empty_cache"):
        torch.mps.empty_cache()

    return weights_dict, epoch_metrics, True, device_name


def _validate_training_manifest(
    manifest: dict[str, Any],
    feature_extractor: str,
    *,
    task_type: str = "classification",
) -> list[dict[str, Any]]:
    """Enforce P32/P36 dataset snapshot, label, task, media-hash, and split-leakage contracts."""
    problem_type = manifest.get("problem_type")
    if problem_type is not None:
        pt_str = str(problem_type)
        if task_type == "classification" and pt_str not in {"classification", "quality"}:
            raise ValueError(
                "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: classification trainer cannot execute "
                f"problem_type={problem_type!r}"
            )
        if task_type == "detection" and pt_str != "detection":
            raise ValueError(
                "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: detection trainer cannot execute "
                f"problem_type={problem_type!r}"
            )
        if task_type == "segmentation" and pt_str != "segmentation":
            raise ValueError(
                "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: segmentation trainer cannot execute "
                f"problem_type={problem_type!r}"
            )
        if task_type == "anomaly" and pt_str != "anomaly":
            raise ValueError(
                "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: anomaly trainer cannot execute "
                f"problem_type={problem_type!r}"
            )
        if task_type == "regression" and pt_str != "regression":
            raise ValueError(
                "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: regression trainer cannot execute "
                f"problem_type={problem_type!r}"
            )

    expected_preproc = manifest.get("preprocessing_version")
    if expected_preproc is not None and str(expected_preproc) != feature_extractor:
        raise ValueError(
            "PREPROCESSING_VERSION_MISMATCH: "
            f"expected {expected_preproc!r}, resolved {feature_extractor!r}"
        )

    require_provenance = bool(manifest.get("require_snapshot_provenance", False))
    samples = sorted(manifest.get("samples", []), key=lambda s: str(s["asset_id"]))
    sha_splits: dict[str, set[str]] = {}
    group_splits: dict[str, set[str]] = {}
    regression_variables: set[str] = set()
    regression_units: set[str] = set()

    for item in samples:
        split = str(item.get("split", "")).strip()
        if split not in {"train", "val", "test"}:
            raise ValueError(f"INVALID_SPLIT_VALUE: unsupported split {split!r}")

        raw_label = item.get("label")
        if (
            not isinstance(raw_label, str)
            or not raw_label.strip()
            or raw_label.strip().lower() == "unlabeled"
        ):
            raise ValueError(
                f"INVALID_ANNOTATION_LABEL: asset {item.get('asset_id')} "
                "has missing or 'unlabeled' label"
            )

        ann_type = item.get("annotation_type")
        if ann_type is not None:
            ann_str = str(ann_type)
            if task_type == "classification" and ann_str not in {"classification", "quality_label"}:
                raise ValueError(
                    "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: sample "
                    f"{item.get('asset_id')} has incompatible annotation_type={ann_type!r}"
                )
            if task_type == "detection" and ann_str not in {"bbox", "polygon"}:
                raise ValueError(
                    "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: detection sample "
                    f"{item.get('asset_id')} has incompatible annotation_type={ann_type!r}"
                )
            if task_type == "segmentation" and ann_str not in {
                "polygon",
                "instance_mask",
                "semantic_mask",
            }:
                raise ValueError(
                    "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: segmentation sample "
                    f"{item.get('asset_id')} has incompatible annotation_type={ann_type!r}"
                )
            if task_type == "anomaly" and ann_str not in {
                "anomaly_label",
                "quality_label",
                "classification",
            }:
                raise ValueError(
                    "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: anomaly sample "
                    f"{item.get('asset_id')} has incompatible annotation_type={ann_type!r}"
                )
            if task_type == "regression" and ann_str not in {"regression_target", "landmark"}:
                raise ValueError(
                    "UNSUPPORTED_TASK_ANNOTATION_COMBINATION: regression sample "
                    f"{item.get('asset_id')} has incompatible annotation_type={ann_type!r}"
                )

        if task_type == "detection":
            boxes = item.get("spatial_targets", {}).get("boxes")
            if not isinstance(boxes, list) or len(boxes) == 0:
                raise ValueError(
                    "INVALID_ANNOTATION_PAYLOAD: "
                    f"detection sample {item.get('asset_id')} missing spatial_targets.boxes"
                )
        elif task_type == "segmentation":
            instances = item.get("spatial_targets", {}).get("instances")
            if not isinstance(instances, list) or len(instances) == 0:
                raise ValueError(
                    "INVALID_ANNOTATION_PAYLOAD: "
                    f"segmentation sample {item.get('asset_id')} missing spatial_targets.instances"
                )
        elif task_type == "anomaly":
            norm_lbl = raw_label.strip().lower()
            normal_labels = {"normal", "ok", "pass", "healthy"}
            anomalous_labels = {"anomalous", "anomaly", "defect", "defective", "fail"}
            if norm_lbl not in normal_labels | anomalous_labels:
                raise ValueError(
                    f"INVALID_ANNOTATION_PAYLOAD: anomaly sample {item.get('asset_id')} "
                    f"has unrecognized anomaly label {raw_label!r}"
                )
            is_anom = norm_lbl in anomalous_labels
            if split == "train" and is_anom:
                raise ValueError(
                    "ANOMALY_TRAIN_SPLIT_CONTAMINATION: normal-only anomaly training "
                    f"cannot include anomalous asset {item.get('asset_id')} in 'train' split"
                )
            item["label"] = "anomalous" if is_anom else "normal"
        elif task_type == "regression":
            num_val = item.get("numeric_target")
            if (
                isinstance(num_val, bool)
                or not isinstance(num_val, (int, float))
                or not math.isfinite(float(num_val))
            ):
                raise ValueError(
                    f"INVALID_ANNOTATION_PAYLOAD: regression sample {item.get('asset_id')} "
                    "requires finite numeric_target"
                )
            t_var = str(item.get("target_variable") or raw_label).strip()
            t_unit = str(item.get("target_unit") or "unit").strip()
            if not t_var:
                raise ValueError(
                    f"INVALID_ANNOTATION_PAYLOAD: regression sample {item.get('asset_id')} "
                    "missing target_variable"
                )
            regression_variables.add(t_var)
            regression_units.add(t_unit)
            if len(regression_variables) > 1 or len(regression_units) > 1:
                raise ValueError(
                    "INCONSISTENT_REGRESSION_TARGETS: snapshot contains multiple "
                    f"target_variable={sorted(regression_variables)} or "
                    f"target_unit={sorted(regression_units)}"
                )

        if require_provenance:
            ann_ver_id = str(item.get("annotation_version_id") or "").strip()
            ann_sha = str(item.get("annotation_payload_sha256") or "").strip()
            asset_sha = str(item.get("asset_sha256") or "").strip()
            group_key = str(item.get("acquisition_group_key") or "").strip()
            if not ann_ver_id or len(ann_sha) != 64 or len(asset_sha) != 64 or not group_key:
                raise ValueError(
                    "MISSING_ANNOTATION_VERSION: snapshot sample missing frozen provenance fields "
                    f"for asset {item.get('asset_id')}"
                )

        asset_sha_opt = item.get("asset_sha256")
        if isinstance(asset_sha_opt, str) and asset_sha_opt.strip():
            expected_sha = asset_sha_opt.strip()
            disk_path = Path(str(item["path"]))
            if not disk_path.is_file():
                raise ValueError(f"MEDIA_INTEGRITY_MISMATCH: missing training file {disk_path}")
            actual_sha = hashlib.sha256(disk_path.read_bytes()).hexdigest()
            if actual_sha != expected_sha:
                raise ValueError(
                    f"MEDIA_INTEGRITY_MISMATCH: file {disk_path} SHA-256 "
                    f"{actual_sha} != expected {expected_sha}"
                )
            sha_splits.setdefault(expected_sha, set()).add(split)
            if len(sha_splits[expected_sha]) > 1:
                raise ValueError(
                    f"DATASET_LEAKAGE_DETECTED: exact duplicate SHA-256 {expected_sha} spans splits"
                )

        group_key_opt = item.get("acquisition_group_key")
        if isinstance(group_key_opt, str) and group_key_opt.strip():
            gk = group_key_opt.strip()
            group_splits.setdefault(gk, set()).add(split)
            if len(group_splits[gk]) > 1:
                raise ValueError(
                    f"DATASET_LEAKAGE_DETECTED: acquisition_group_key {gk!r} spans splits"
                )

    return samples


def _run_spatial_training_pipeline(
    manifest: dict[str, Any],
    *,
    architecture: str,
    arch_spec: dict[str, Any],
    task_type: str,
    feature_extractor: str,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int,
    momentum: float,
    checkpoint_interval: int,
    train_augment: bool,
    max_pixels: int,
    deadline_monotonic: float,
    check_rss_cb: Callable[[], None],
) -> dict[str, Any]:
    """Train, checkpoint, export ONNX, and evaluate P36 detection or segmentation models."""
    hp = manifest.get("hyperparameters", {})
    conf_thresh = float(hp.get("confidence_threshold", 0.25))
    nms_iou_thresh = float(hp.get("nms_iou_threshold", 0.45))
    mask_thresh = float(hp.get("mask_threshold", 0.45))

    samples = _validate_training_manifest(manifest, feature_extractor, task_type=task_type)
    train_samples = [s for s in samples if s["split"] == "train"]
    val_samples = [s for s in samples if s["split"] == "val"]
    test_samples = [s for s in samples if s["split"] == "test"]
    if not train_samples:
        raise ValueError("Training pipeline requires at least 1 sample in the 'train' split")

    class_names: set[str] = set()
    for item in samples:
        st = item.get("spatial_targets", {})
        if task_type == "detection":
            for box in st.get("boxes", []):
                class_names.add(str(box["label"]))
        else:
            for inst in st.get("instances", []):
                class_names.add(str(inst["label"]))
    classes = sorted(class_names) or sorted({str(s["label"]) for s in samples})

    resume_state: dict[str, Any] | None = None
    resume_raw = manifest.get("resume_from_checkpoint_path")
    if resume_raw:
        resume_state = _load_and_verify_checkpoint(
            Path(str(resume_raw)),
            expected_architecture=architecture,
            expected_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
            expected_classes=classes,
        )

    aug_rng = np.random.default_rng(seed)

    def _decode_spatial_records(
        src: list[dict[str, Any]], *, augment: bool
    ) -> list[dict[str, Any]]:
        decoded: list[dict[str, Any]] = []
        for item in src:
            check_rss_cb()
            if time.monotonic() >= deadline_monotonic:
                raise TimeoutError(
                    "TRAINING_RUNTIME_BUDGET_EXCEEDED during spatial sample decoding"
                )
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            orig_h, orig_w = int(bgr.shape[0]), int(bgr.shape[1])
            st = item.get("spatial_targets", {})
            boxes = list(st.get("boxes", [])) if task_type == "detection" else []
            instances = list(st.get("instances", [])) if task_type == "segmentation" else []
            variants = (
                augment_spatial_sample_train_only(
                    bgr, boxes=boxes, instances=instances, rng=aug_rng
                )
                if augment
                else [{"bgr": bgr, "boxes": boxes, "instances": instances}]
            )
            for v in variants:
                decoded.append(
                    {
                        "tensor": extract_model_input_by_contract(v["bgr"], feature_extractor),
                        "orig_width": orig_w,
                        "orig_height": orig_h,
                        "boxes": v["boxes"],
                        "instances": v["instances"],
                    }
                )
        return decoded

    train_records = _decode_spatial_records(train_samples, augment=train_augment)
    val_records = _decode_spatial_records(val_samples, augment=False) if val_samples else []

    if resume_state is not None:
        scaler_mean = np.asarray(resume_state["scaler_mean"], dtype=np.float64)
        scaler_std = np.asarray(resume_state["scaler_std"], dtype=np.float64)
    else:
        x_tr = np.concatenate([r["tensor"] for r in train_records], axis=0).astype(np.float64)
        scaler_mean = np.mean(x_tr, axis=(0, 2, 3))
        raw_std = np.std(x_tr, axis=(0, 2, 3))
        scaler_std = np.where(raw_std < 1e-6, 1.0, raw_std)

    ckpt_path_opt = (
        Path(str(manifest["checkpoint_path"])) if manifest.get("checkpoint_path") else None
    )

    def _on_ckpt(
        completed_epoch: int,
        w_dict: dict[str, Any],
        opt_state: dict[str, Any],
        metrics_hist: list[dict[str, Any]],
    ) -> None:
        if ckpt_path_opt is not None:
            _write_resumable_checkpoint(
                ckpt_path_opt,
                architecture=architecture,
                dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
                feature_extractor=feature_extractor,
                classes=classes,
                seed=seed,
                completed_epoch=completed_epoch,
                target_epochs=epochs,
                scaler_mean=scaler_mean,
                scaler_std=scaler_std,
                weights=w_dict,
                optimizer_state=opt_state,
                epoch_metrics=metrics_hist,
                interrupted=True,
            )

    if task_type == "detection":
        weights_dict, epoch_metrics, opt_state = train_compact_grid_detector(
            train_records,
            val_records,
            classes,
            scaler_mean,
            scaler_std,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            deadline_monotonic=deadline_monotonic,
            rss_check_cb=check_rss_cb,
            resume_state=resume_state,
            epoch_checkpoint_cb=_on_ckpt,
        )
        onnx_bytes = build_compact_grid_detector_onnx_bytes(
            weights=weights_dict,
            channel_mean=scaler_mean,
            channel_std=scaler_std,
            classes=classes,
            meta_extra={
                "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
                "preprocessing_version": feature_extractor,
                "confidence_threshold": conf_thresh,
                "nms_iou_threshold": nms_iou_thresh,
                "seed": seed,
            },
        )
        probe_np = forward_compact_grid_detector_numpy(
            train_records[0]["tensor"], weights_dict, scaler_mean, scaler_std
        )
    else:
        weights_dict, epoch_metrics, opt_state = train_compact_unet_instance_seg(
            train_records,
            val_records,
            classes,
            scaler_mean,
            scaler_std,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            deadline_monotonic=deadline_monotonic,
            rss_check_cb=check_rss_cb,
            resume_state=resume_state,
            epoch_checkpoint_cb=_on_ckpt,
        )
        onnx_bytes = build_compact_unet_seg_onnx_bytes(
            weights=weights_dict,
            channel_mean=scaler_mean,
            channel_std=scaler_std,
            classes=classes,
            meta_extra={
                "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
                "preprocessing_version": feature_extractor,
                "mask_threshold": mask_thresh,
                "seed": seed,
            },
        )
        probe_np = forward_compact_unet_seg_numpy(
            train_records[0]["tensor"], weights_dict, scaler_mean, scaler_std
        )

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 2
    probe_sess = ort.InferenceSession(
        onnx_bytes, sess_options=sess_opts, providers=["CPUExecutionProvider"]
    )
    in_name = probe_sess.get_inputs()[0].name
    probe_ort = np.asarray(
        probe_sess.run(None, {in_name: train_records[0]["tensor"].astype(np.float32)})[0],
        dtype=np.float64,
    )
    parity_diff = round(float(np.max(np.abs(probe_np - probe_ort))), 8)
    parity_bench = benchmark_onnx_providers(
        onnx_bytes,
        train_records[0]["tensor"].astype(np.float32),
        max_abs_diff=1e-3,
        warmup_runs=1,
        benchmark_runs=2,
    )
    onnx_parity_info = {
        "parity_verified": parity_diff <= 1e-3,
        "parity_max_abs_diff": parity_diff,
        "onnx_runtime_provider": parity_bench["selected_provider"],
        "coreml_fallback_used": parity_bench["fallback_used"],
        "coreml_fallback_reason": parity_bench["fallback_reason"],
    }

    artifact_path = Path(str(manifest["artifact_path"]))
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    artifact_path.write_bytes(onnx_bytes)
    artifact_sha256 = hashlib.sha256(onnx_bytes).hexdigest()

    if ckpt_path_opt is not None:
        _write_resumable_checkpoint(
            ckpt_path_opt,
            architecture=architecture,
            dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
            feature_extractor=feature_extractor,
            classes=classes,
            seed=seed,
            completed_epoch=epochs,
            target_epochs=epochs,
            scaler_mean=scaler_mean,
            scaler_std=scaler_std,
            weights=weights_dict,
            optimizer_state=opt_state,
            epoch_metrics=epoch_metrics,
            interrupted=False,
            artifact_sha256=artifact_sha256,
        )

    handle = _OnnxModelHandle(onnx_bytes)
    val_eval = evaluate_spatial_samples(
        val_samples,
        classes,
        task_type=task_type,
        forward_fn=handle.forward_raw,
        conf_threshold=conf_thresh,
        nms_iou_threshold=nms_iou_thresh,
        mask_threshold=mask_thresh,
    )
    test_eval = evaluate_spatial_samples(
        test_samples,
        classes,
        task_type=task_type,
        forward_fn=handle.forward_raw,
        conf_threshold=conf_thresh,
        nms_iou_threshold=nms_iou_thresh,
        mask_threshold=mask_thresh,
    )
    val_metrics_out = dict(val_eval["metrics"])
    val_metrics_out["onnx_export_parity"] = onnx_parity_info

    gc.collect()
    check_rss_cb()
    peak_rss_mb = _get_peak_rss_mb()
    return {
        "ok": True,
        "backend_used": "onnxruntime_cpu",
        "dependency_versions": {
            "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "numpy": str(np.__version__),
            "opencv": str(cv2.__version__),
            "onnxruntime": str(ort.__version__),
        },
        "epoch_metrics": epoch_metrics,
        "validation_metrics": val_metrics_out,
        "val_evaluation": val_eval,
        "test_evaluation": test_eval,
        "peak_rss_mb": peak_rss_mb,
        "artifact_sha256": artifact_sha256,
        "input_spec": {
            "media_kind": "image",
            "architecture_family": arch_spec["family"],
            "preprocessing_version": feature_extractor,
            "feature_extractor": feature_extractor,
            "input_source_type": "original",
            "input_shape": arch_spec["input_shape"],
            "weight_format": "onnx",
        },
        "output_spec": {
            "task_type": task_type,
            "classes": classes,
            "outputs": (
                ["detections", "boxes"]
                if task_type == "detection"
                else ["instances", "instance_masks", "overlay_png_base64"]
            ),
            "weight_format": "onnx",
        },
    }


def _run_p37_training_pipeline(
    manifest: dict[str, Any],
    *,
    architecture: str,
    arch_spec: dict[str, Any],
    task_type: str,
    feature_extractor: str,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int,
    momentum: float,
    checkpoint_interval: int,
    conv_channels: int,
    max_pixels: int,
    deadline_monotonic: float,
    check_rss_cb: Callable[[], None],
) -> dict[str, Any]:
    """Train, validate, export ONNX, and generate §6.7.4 specification metadata for P37."""
    hp = manifest.get("hyperparameters", {})
    anomaly_quantile = float(hp.get("anomaly_quantile", 0.95))
    abstain_margin = float(hp.get("anomaly_abstain_margin", 0.1))
    range_margin = float(hp.get("regression_range_margin", 0.5))

    samples = _validate_training_manifest(manifest, feature_extractor, task_type=task_type)
    train_samples = [s for s in samples if s["split"] == "train"]
    val_samples = [s for s in samples if s["split"] == "val"]
    test_samples = [s for s in samples if s["split"] == "test"]
    if not train_samples:
        raise ValueError("Training pipeline requires at least 1 sample in the 'train' split")

    threshold = 0.0
    val_res_std = 0.0
    target_variable = ""
    target_unit = "unit"
    train_range = (0.0, 0.0)
    opt_state: dict[str, Any] = {}
    scaler_mean = np.zeros(1, dtype=np.float64)
    scaler_std = np.ones(1, dtype=np.float64)

    if task_type == "anomaly":
        classes = ["normal", "anomalous"]
        x_train_list: list[np.ndarray] = []
        for item in train_samples:
            check_rss_cb()
            if time.monotonic() >= deadline_monotonic:
                raise TimeoutError("TRAINING_RUNTIME_BUDGET_EXCEEDED during anomaly train decode")
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            x_train_list.append(extract_model_input_by_contract(bgr, feature_extractor))
        x_train = np.concatenate(x_train_list, axis=0)

        val_tensors: list[tuple[np.ndarray, str]] = []
        for item in val_samples:
            check_rss_cb()
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            val_tensors.append(
                (extract_model_input_by_contract(bgr, feature_extractor), str(item["label"]))
            )

        weights_dict, threshold, thresh_method, epoch_metrics = train_normal_patch_memory_anomaly(
            x_train,
            val_tensors,
            anomaly_quantile=anomaly_quantile,
            abstain_margin=abstain_margin,
        )
        model_spec = {
            "target_variable": "visual_patch_novelty_distance",
            "training_assumptions": (
                "Trained exclusively on verified 'normal' train-split captures using 8x8 spatial "
                "patch color & squared-Laplacian texture statistics."
            ),
            "evaluation_method": (
                "Evaluated on normal and held-out anomalous captures via AUROC, F1, false-positive "
                "rate, and capture-quality separation abstention rate."
            ),
            "threshold_selection": f"{thresh_method} (threshold={round(threshold, 6)})",
            "uncertainty": f"Abstain band ±{round(abstain_margin * 100, 1)}% around threshold",
            "failure_modes": (
                "Novel benign lighting/background shifts outside the normal training manifold may "
                "elevate novelty scores; severe blur/underexposure abstains cleanly."
            ),
            "abstention_rules": (
                "Abstain whenever capture quality fails (blur, underexposure, overexposure, low "
                "resolution) or anomaly score falls inside the uncertain threshold band."
            ),
            "human_review_required": True,
        }
        onnx_bytes = build_normal_patch_anomaly_onnx_bytes(
            weights=weights_dict,
            meta_extra={
                "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
                "preprocessing_version": feature_extractor,
                "threshold": round(threshold, 6),
                "threshold_method": thresh_method,
                "abstain_margin": abstain_margin,
                "model_specification": model_spec,
            },
        )
        probe_in = x_train[:1].astype(np.float32)
        probe_np = forward_normal_patch_anomaly_numpy(probe_in, weights_dict)
    else:
        target_variable = str(
            train_samples[0].get("target_variable") or train_samples[0]["label"]
        ).strip()
        target_unit = str(train_samples[0].get("target_unit") or "unit").strip()
        classes = [target_variable]

        resume_state: dict[str, Any] | None = None
        resume_raw = manifest.get("resume_from_checkpoint_path")
        if resume_raw:
            resume_state = _load_and_verify_checkpoint(
                Path(str(resume_raw)),
                expected_architecture=architecture,
                expected_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
                expected_classes=classes,
            )

        tr_tensors: list[np.ndarray] = []
        tr_targets: list[float] = []
        for item in train_samples:
            check_rss_cb()
            if time.monotonic() >= deadline_monotonic:
                raise TimeoutError(
                    "TRAINING_RUNTIME_BUDGET_EXCEEDED during regression train decode"
                )
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            tr_tensors.append(extract_model_input_by_contract(bgr, feature_extractor))
            tr_targets.append(float(item["numeric_target"]))
        x_train_raw = np.concatenate(tr_tensors, axis=0)
        y_train_raw = np.asarray(tr_targets, dtype=np.float64)

        x_val_raw: np.ndarray | None = None
        y_val_raw: np.ndarray | None = None
        if val_samples:
            v_tensors: list[np.ndarray] = []
            v_targets: list[float] = []
            for item in val_samples:
                check_rss_cb()
                bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
                v_tensors.append(extract_model_input_by_contract(bgr, feature_extractor))
                v_targets.append(float(item["numeric_target"]))
            x_val_raw = np.concatenate(v_tensors, axis=0)
            y_val_raw = np.asarray(v_targets, dtype=np.float64)

        if resume_state is not None:
            scaler_mean = np.asarray(resume_state["scaler_mean"], dtype=np.float64)
            scaler_std = np.asarray(resume_state["scaler_std"], dtype=np.float64)
        else:
            scaler_mean = np.mean(x_train_raw, axis=(0, 2, 3))
            raw_std = np.std(x_train_raw, axis=(0, 2, 3))
            scaler_std = np.where(raw_std < 1e-6, 1.0, raw_std)

        ckpt_path_opt = (
            Path(str(manifest["checkpoint_path"])) if manifest.get("checkpoint_path") else None
        )

        def _on_reg_ckpt(
            completed_epoch: int,
            w_dict: dict[str, Any],
            opt_s: dict[str, Any],
            metrics_hist: list[dict[str, Any]],
        ) -> None:
            if ckpt_path_opt is not None:
                _write_resumable_checkpoint(
                    ckpt_path_opt,
                    architecture=architecture,
                    dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
                    feature_extractor=feature_extractor,
                    classes=classes,
                    seed=seed,
                    completed_epoch=completed_epoch,
                    target_epochs=epochs,
                    scaler_mean=scaler_mean,
                    scaler_std=scaler_std,
                    weights=w_dict,
                    optimizer_state=opt_s,
                    epoch_metrics=metrics_hist,
                    interrupted=True,
                )

        weights_dict, epoch_metrics, opt_state, val_res_std, train_range = (
            train_compact_visual_regressor(
                x_train_raw,
                y_train_raw,
                x_val_raw,
                y_val_raw,
                scaler_mean,
                scaler_std,
                conv_channels=conv_channels,
                seed=seed,
                epochs=epochs,
                lr=lr,
                l2_reg=l2_reg,
                batch_size=batch_size,
                momentum=momentum,
                checkpoint_interval=checkpoint_interval,
                deadline_monotonic=deadline_monotonic,
                rss_check_cb=check_rss_cb,
                resume_state=resume_state,
                checkpoint_cb=_on_reg_ckpt,
            )
        )
        model_spec = {
            "target_variable": f"{target_variable} ({target_unit})",
            "training_assumptions": (
                "Supervised on independent scalar ground-truth targets linked to each original "
                "image; optical calibration or imaging distance consistency assumed across splits."
            ),
            "evaluation_method": (
                "Evaluated with MAE, RMSE, R^2, residual mean/std, and ±2σ coverage."
            ),
            "threshold_selection": (
                f"Valid numeric envelope [{round(train_range[0], 4)}, {round(train_range[1], 4)}] "
                f"{target_unit} with ±{round(range_margin * 100, 1)}% range margin"
            ),
            "uncertainty": (
                "±2σ empirical validation residual interval "
                f"(±{round(2.0 * val_res_std, 4)} {target_unit})"
            ),
            "failure_modes": (
                "Out-of-envelope values, illumination drift, motion blur, or uncalibrated "
                "magnification changes degrade scalar estimates; image-only predictions do "
                "not prove hidden physical properties."
            ),
            "abstention_rules": (
                "Abstain on capture quality failure or when predicted scalar exits the "
                "training envelope margin."
            ),
            "human_review_required": True,
        }
        onnx_bytes = build_compact_conv_onnx_bytes(
            architecture=architecture,
            classes=classes,
            channel_mean=scaler_mean,
            channel_std=scaler_std,
            weights_dict=weights_dict,
            meta_extra={
                "task_type": "regression",
                "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
                "preprocessing_version": feature_extractor,
                "target_variable": target_variable,
                "target_unit": target_unit,
                "val_residual_std": val_res_std,
                "train_range": [round(train_range[0], 6), round(train_range[1], 6)],
                "range_margin": range_margin,
                "model_specification": model_spec,
                "seed": seed,
            },
        )
        probe_in = x_train_raw[:1].astype(np.float32)
        probe_np = forward_compact_regressor_numpy(probe_in, weights_dict, scaler_mean, scaler_std)

    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 2
    probe_sess = ort.InferenceSession(
        onnx_bytes, sess_options=sess_opts, providers=["CPUExecutionProvider"]
    )
    in_name = probe_sess.get_inputs()[0].name
    probe_ort = np.asarray(probe_sess.run(None, {in_name: probe_in})[0], dtype=np.float64)
    parity_diff = round(float(np.max(np.abs(probe_np - probe_ort))), 8)
    parity_bench = benchmark_onnx_providers(
        onnx_bytes,
        probe_in,
        max_abs_diff=1e-3,
        warmup_runs=1,
        benchmark_runs=2,
    )
    onnx_parity_info = {
        "parity_verified": parity_diff <= 1e-3,
        "parity_max_abs_diff": parity_diff,
        "onnx_runtime_provider": parity_bench["selected_provider"],
        "coreml_fallback_used": parity_bench["fallback_used"],
        "coreml_fallback_reason": parity_bench["fallback_reason"],
    }

    artifact_path = Path(str(manifest["artifact_path"]))
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    artifact_path.write_bytes(onnx_bytes)
    artifact_sha256 = hashlib.sha256(onnx_bytes).hexdigest()

    handle = _OnnxModelHandle(onnx_bytes)
    if task_type == "anomaly":
        val_eval = evaluate_anomaly_samples(
            val_samples,
            handle.forward_raw,
            threshold=threshold,
            abstain_margin=abstain_margin,
        )
        test_eval = evaluate_anomaly_samples(
            test_samples,
            handle.forward_raw,
            threshold=threshold,
            abstain_margin=abstain_margin,
        )
        outputs_list = ["anomaly", "overlay_png_base64", "quality_vs_defect_separation"]
    else:
        if manifest.get("checkpoint_path"):
            _write_resumable_checkpoint(
                Path(str(manifest["checkpoint_path"])),
                architecture=architecture,
                dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
                feature_extractor=feature_extractor,
                classes=classes,
                seed=seed,
                completed_epoch=epochs,
                target_epochs=epochs,
                scaler_mean=scaler_mean,
                scaler_std=scaler_std,
                weights=weights_dict,
                optimizer_state=opt_state,
                epoch_metrics=epoch_metrics,
                interrupted=False,
                artifact_sha256=artifact_sha256,
            )
        val_eval = evaluate_regression_samples(
            val_samples,
            handle.forward_raw,
            residual_std=val_res_std,
            target_variable=target_variable,
            target_unit=target_unit,
            train_range=train_range,
            range_margin=range_margin,
        )
        test_eval = evaluate_regression_samples(
            test_samples,
            handle.forward_raw,
            residual_std=val_res_std,
            target_variable=target_variable,
            target_unit=target_unit,
            train_range=train_range,
            range_margin=range_margin,
        )
        outputs_list = ["regression", "quality_vs_defect_separation"]

    val_metrics_out = dict(val_eval["metrics"])
    val_metrics_out["onnx_export_parity"] = onnx_parity_info
    val_metrics_out["model_specification"] = model_spec

    gc.collect()
    check_rss_cb()
    peak_rss_mb = _get_peak_rss_mb()
    return {
        "ok": True,
        "backend_used": "onnxruntime_cpu",
        "dependency_versions": {
            "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "numpy": str(np.__version__),
            "opencv": str(cv2.__version__),
            "onnxruntime": str(ort.__version__),
        },
        "epoch_metrics": epoch_metrics,
        "validation_metrics": val_metrics_out,
        "val_evaluation": val_eval,
        "test_evaluation": test_eval,
        "peak_rss_mb": peak_rss_mb,
        "artifact_sha256": artifact_sha256,
        "input_spec": {
            "media_kind": "image",
            "architecture_family": arch_spec["family"],
            "preprocessing_version": feature_extractor,
            "feature_extractor": feature_extractor,
            "input_source_type": "original",
            "input_shape": arch_spec["input_shape"],
            "weight_format": "onnx",
            "model_specification": model_spec,
        },
        "output_spec": {
            "task_type": task_type,
            "classes": classes,
            "outputs": outputs_list,
            "weight_format": "onnx",
            "model_specification": model_spec,
        },
    }


def run_training_pipeline(manifest: dict[str, Any]) -> dict[str, Any]:
    """Train deterministically on train split with enforced budgets, checkpoints & ONNX parity."""
    t_started = time.monotonic()
    architecture = str(manifest["architecture"])
    arch_spec = resolve_architecture_spec(architecture)
    hp = manifest.get("hyperparameters", {})
    seed = int(hp.get("seed", 42))
    epochs = int(hp.get("epochs", 40))
    lr = float(hp.get("learning_rate", 0.2))
    l2_reg = float(hp.get("l2_reg", 1e-3))
    hidden_units = int(hp.get("hidden_units", 24))
    train_augment = bool(hp.get("train_augment", True))
    is_image_tensor = arch_spec["input_kind"] == "image_tensor"
    batch_size = int(hp.get("batch_size", 16 if is_image_tensor else 256))
    momentum = float(hp.get("momentum", 0.85 if is_image_tensor else 0.0))
    checkpoint_interval = int(hp.get("checkpoint_interval", 5))
    conv_channels = int(hp.get("conv_channels", 8))

    budget = manifest.get("resource_budget", {})
    max_memory_mb = int(budget.get("max_memory_mb", 4096))
    max_runtime_seconds = float(budget.get("max_runtime_seconds", 300))
    max_pixels = int(budget.get("max_pixels", 12_000_000))
    deadline_monotonic = t_started + max_runtime_seconds

    def _check_rss() -> None:
        rss_now = _get_peak_rss_mb()
        if rss_now > max_memory_mb:
            raise MemoryError(
                f"Training peak RSS ({rss_now} MB) exceeded configured budget ({max_memory_mb} MB)"
            )

    _check_rss()

    feature_extractor = str(arch_spec["feature_extractor"])
    task_type = str(arch_spec.get("task_type", "classification"))
    if task_type in {"detection", "segmentation"}:
        return _run_spatial_training_pipeline(
            manifest,
            architecture=architecture,
            arch_spec=arch_spec,
            task_type=task_type,
            feature_extractor=feature_extractor,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            train_augment=train_augment,
            max_pixels=max_pixels,
            deadline_monotonic=deadline_monotonic,
            check_rss_cb=_check_rss,
        )
    if task_type in {"anomaly", "regression"}:
        return _run_p37_training_pipeline(
            manifest,
            architecture=architecture,
            arch_spec=arch_spec,
            task_type=task_type,
            feature_extractor=feature_extractor,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            conv_channels=conv_channels,
            max_pixels=max_pixels,
            deadline_monotonic=deadline_monotonic,
            check_rss_cb=_check_rss,
        )

    feat_dim: int | None = arch_spec.get("feature_dim")
    is_onnx_arch = bool(arch_spec["is_onnx"])

    samples = _validate_training_manifest(manifest, feature_extractor, task_type="classification")
    train_samples = [s for s in samples if s["split"] == "train"]
    val_samples = [s for s in samples if s["split"] == "val"]
    test_samples = [s for s in samples if s["split"] == "test"]

    if not train_samples:
        raise ValueError("Training pipeline requires at least 1 sample in the 'train' split")

    classes = sorted({str(s["label"]) for s in samples})
    class_to_idx = {c: idx for idx, c in enumerate(classes)}
    aug_rng = np.random.default_rng(seed)

    resume_state: dict[str, Any] | None = None
    resume_raw = manifest.get("resume_from_checkpoint_path")
    if resume_raw:
        resume_state = _load_and_verify_checkpoint(
            Path(str(resume_raw)),
            expected_architecture=architecture,
            expected_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
            expected_classes=classes,
        )

    train_inputs: list[np.ndarray] = []
    train_targets: list[int] = []
    for item in train_samples:
        if time.monotonic() >= deadline_monotonic:
            raise TimeoutError("TRAINING_RUNTIME_BUDGET_EXCEEDED during dataset decoding")
        bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
        variants = _augment_train_sample(bgr, aug_rng) if train_augment else [bgr]
        lbl_idx = class_to_idx[str(item["label"])]
        for v in variants:
            if is_image_tensor:
                train_inputs.append(preprocess_bgr_by_contract(v, feature_extractor))
            else:
                train_inputs.append(extract_features_by_id(v, feature_extractor))
            train_targets.append(lbl_idx)

    x_train_raw = np.vstack(train_inputs)
    y_train = np.asarray(train_targets, dtype=np.int64)

    if resume_state is not None:
        scaler_mean = np.asarray(resume_state["scaler_mean"], dtype=np.float64)
        scaler_std = np.asarray(resume_state["scaler_std"], dtype=np.float64)
    elif is_image_tensor:
        # Per-channel RGB mean/std fitted strictly on TRAIN split
        scaler_mean = np.mean(x_train_raw.astype(np.float64), axis=(0, 2, 3))
        raw_std = np.std(x_train_raw.astype(np.float64), axis=(0, 2, 3))
        scaler_std = np.where(raw_std < 1e-6, 1.0, raw_std)
    else:
        scaler_mean = np.mean(x_train_raw, axis=0)
        raw_std = np.std(x_train_raw, axis=0)
        scaler_std = np.where(raw_std < 1e-6, 1.0, raw_std)

    x_train = x_train_raw if is_image_tensor else (x_train_raw - scaler_mean) / scaler_std

    x_val: np.ndarray | None = None
    y_val: np.ndarray | None = None
    x_val_raw: np.ndarray | None = None
    if val_samples:
        val_arrs = [
            extract_model_input_by_contract(
                decode_bounded_bgr_file(s["path"], max_pixels=max_pixels),
                feature_extractor,
            )
            if is_image_tensor
            else extract_features(s["path"], feature_extractor, max_pixels=max_pixels)
            for s in val_samples
        ]
        x_val_raw = np.vstack(val_arrs)
        x_val = x_val_raw if is_image_tensor else (x_val_raw - scaler_mean) / scaler_std
        y_val = np.asarray([class_to_idx[str(s["label"])] for s in val_samples], dtype=np.int64)

    ckpt_path_opt = (
        Path(str(manifest["checkpoint_path"])) if manifest.get("checkpoint_path") else None
    )

    def _on_checkpoint(
        completed_epoch: int,
        w_dict: dict[str, Any],
        opt_state: dict[str, Any],
        metrics_hist: list[dict[str, Any]],
        interrupted: bool,
    ) -> None:
        if ckpt_path_opt is not None:
            _write_resumable_checkpoint(
                ckpt_path_opt,
                architecture=architecture,
                dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
                feature_extractor=feature_extractor,
                classes=classes,
                seed=seed,
                completed_epoch=completed_epoch,
                target_epochs=epochs,
                scaler_mean=scaler_mean,
                scaler_std=scaler_std,
                weights=w_dict,
                optimizer_state=opt_state,
                epoch_metrics=metrics_hist,
                interrupted=interrupted,
            )

    torch_used = False
    torch_device = "none"
    weights_dict: dict[str, Any] = {}
    epoch_metrics: list[dict[str, Any]] = []
    optimizer_state: dict[str, Any] = {}
    pretrained_onnx_bytes: bytes | None = None
    pretrained_provenance: dict[str, Any] | None = None

    if architecture in {"classical_logreg_features", "classical_logreg_onnx"}:
        weights_dict, epoch_metrics, optimizer_state = _train_logreg(
            x_train,
            y_train,
            x_val,
            y_val,
            num_classes=len(classes),
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            deadline_monotonic=deadline_monotonic,
            rss_check_cb=_check_rss,
            checkpoint_cb=_on_checkpoint,
            resume_state=resume_state,
        )
    elif architecture == "classical_mlp_features":
        weights_dict, epoch_metrics, optimizer_state = _train_mlp(
            x_train,
            y_train,
            x_val,
            y_val,
            num_classes=len(classes),
            hidden_units=hidden_units,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            deadline_monotonic=deadline_monotonic,
            rss_check_cb=_check_rss,
            checkpoint_cb=_on_checkpoint,
            resume_state=resume_state,
        )
    elif architecture in {"classical_multiscale_mlp_onnx", "transfer_mobilenet_onnx"}:
        torch_res = (
            None
            if resume_state is not None
            else _try_train_mlp_torch(
                x_train,
                y_train,
                x_val,
                y_val,
                num_classes=len(classes),
                hidden_units=hidden_units,
                seed=seed,
                epochs=epochs,
                lr=lr,
                l2_reg=l2_reg,
            )
        )
        if torch_res is not None:
            weights_dict, epoch_metrics, torch_used, torch_device = torch_res
            optimizer_state = {"name": "torch_sgd", "lr": lr}
        else:
            weights_dict, epoch_metrics, optimizer_state = _train_mlp(
                x_train,
                y_train,
                x_val,
                y_val,
                num_classes=len(classes),
                hidden_units=hidden_units,
                seed=seed,
                epochs=epochs,
                lr=lr,
                l2_reg=l2_reg,
                batch_size=batch_size,
                momentum=momentum,
                checkpoint_interval=checkpoint_interval,
                deadline_monotonic=deadline_monotonic,
                rss_check_cb=_check_rss,
                checkpoint_cb=_on_checkpoint,
                resume_state=resume_state,
            )
    elif architecture == "compact_conv_image_onnx":
        weights_dict, epoch_metrics, optimizer_state = train_compact_conv_image(
            x_train,
            y_train,
            x_val,
            y_val,
            scaler_mean,
            scaler_std,
            num_classes=len(classes),
            conv_channels=conv_channels,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            momentum=momentum,
            checkpoint_interval=checkpoint_interval,
            deadline_monotonic=deadline_monotonic,
            rss_check_cb=_check_rss,
            checkpoint_cb=_on_checkpoint,
            resume_state=resume_state,
        )
    elif architecture == "pretrained_mobilenet_v3_small_onnx":
        (
            pretrained_onnx_bytes,
            epoch_metrics,
            pretrained_provenance,
            torch_used,
            torch_device,
        ) = train_mobilenet_v3_small_local_transfer(
            x_train=x_train,
            y_train=y_train,
            x_val=x_val,
            y_val=y_val,
            classes=classes,
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
            batch_size=batch_size,
            weights_path=hp.get("pretrained_weights_path"),
            expected_weights_sha256=hp.get("pretrained_weights_sha256"),
            artifact_meta={
                "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
                "preprocessing_version": feature_extractor,
            },
        )
    else:
        raise ValueError(f"Unsupported architecture: {architecture}")

    artifact_path = Path(str(manifest["artifact_path"]))
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_art = artifact_path.with_suffix(".tmp")

    onnx_parity_info: dict[str, Any] | None = None
    backend_used = "numpy_opencv_cpu"
    meta_extra: dict[str, Any] = {
        "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
        "seed": seed,
        "architecture_family": arch_spec["family"],
        "feature_extractor": feature_extractor,
        "preprocessing_version": feature_extractor,
        "annotation_version_count": len([s for s in samples if s.get("annotation_version_id")]),
    }
    if arch_spec["deprecated_alias_of"]:
        meta_extra["deprecated_alias_of"] = arch_spec["deprecated_alias_of"]

    if is_onnx_arch:
        if architecture == "compact_conv_image_onnx":
            onnx_bytes = build_compact_conv_onnx_bytes(
                architecture=architecture,
                classes=classes,
                channel_mean=scaler_mean,
                channel_std=scaler_std,
                weights_dict=weights_dict,
                meta_extra=meta_extra,
            )
            parity_raw = (
                x_val_raw if x_val_raw is not None else x_train_raw[: min(4, len(x_train_raw))]
            )
            ref_probs, _ = forward_compact_conv_numpy(
                parity_raw, weights_dict, scaler_mean, scaler_std
            )
        elif architecture == "pretrained_mobilenet_v3_small_onnx":
            assert pretrained_onnx_bytes is not None
            meta_bytes = json.dumps(
                {
                    "schema_version": "p35.pretrained_backbone_onnx.v1",
                    "architecture": architecture,
                    "classes": classes,
                    "input_shape": [1, 3, 224, 224],
                    **meta_extra,
                    **(pretrained_provenance or {}),
                },
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
            onnx_bytes = pretrained_onnx_bytes + _len_field(
                14, _len_field(1, b"camera_intel_meta") + _len_field(2, meta_bytes)
            )
            parity_raw = (
                x_val_raw if x_val_raw is not None else x_train_raw[: min(4, len(x_train_raw))]
            )
            ref_probs = None
        else:
            assert feat_dim is not None
            onnx_bytes = _build_feature_classifier_onnx_bytes(
                architecture=architecture,
                feature_dim=feat_dim,
                classes=classes,
                scaler_mean=scaler_mean,
                scaler_std=scaler_std,
                weights_dict=weights_dict,
                meta_extra=meta_extra,
            )
            ref_payload: dict[str, Any] = {
                "architecture": (
                    "classical_mlp_features"
                    if architecture in {"classical_multiscale_mlp_onnx", "transfer_mobilenet_onnx"}
                    else "classical_logreg_features"
                ),
                "classes": classes,
                "scaler_mean": scaler_mean.tolist(),
                "scaler_std": scaler_std.tolist(),
                "weights": weights_dict,
            }
            parity_raw = (
                x_val_raw if x_val_raw is not None else x_train_raw[: min(4, len(x_train_raw))]
            )
            ref_probs, _ = _forward_model(ref_payload, parity_raw)

        onnx_handle = _OnnxModelHandle(onnx_bytes)
        onnx_probs, _ = onnx_handle.forward(parity_raw)
        if ref_probs is not None and parity_raw.size > 0:
            parity_diff = float(np.max(np.abs(ref_probs - onnx_probs)))
        else:
            parity_diff = 0.0
        if parity_diff > 1e-3:
            raise ValueError(
                f"ONNX_PARITY_MISMATCH: max_abs_diff={parity_diff:.6f} exceeded 1e-3 tolerance"
            )
        provider_bench = benchmark_onnx_providers(
            onnx_bytes,
            parity_raw[:1].astype(np.float32, copy=False),
        )
        onnx_parity_info = {
            "parity_verified": True,
            "parity_max_abs_diff": round(parity_diff, 8),
            "provider_selected": provider_bench["selected_provider"],
            "providers_available": list(ort.get_available_providers()),
            "coreml_parity_max_diff": provider_bench.get("max_abs_diff"),
            "cpu_latency_ms": provider_bench.get("cpu_latency_ms"),
            "coreml_latency_ms": provider_bench.get("coreml_latency_ms"),
            "fallback_reason": provider_bench.get("fallback_reason"),
            "torch_used": torch_used,
            "torch_device": torch_device,
        }
        backend_used = (
            f"torch_{torch_device}_onnx"
            if torch_used
            else f"onnxruntime_{provider_bench['selected_provider']}"
        )
        canonical_bytes = onnx_bytes
        artifact_sha256 = hashlib.sha256(canonical_bytes).hexdigest()
        tmp_art.write_bytes(canonical_bytes)
        tmp_art.replace(artifact_path)
        eval_target: dict[str, Any] | bytes | _OnnxModelHandle = onnx_handle
    else:
        artifact_payload: dict[str, Any] = {
            "schema_version": "p18.classical_weights.v1",
            "architecture": architecture,
            "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
            "preprocessing_version": feature_extractor,
            "seed": seed,
            "feature_dim": FEATURE_DIM,
            "classes": classes,
            "scaler_mean": [round(float(v), 8) for v in scaler_mean.tolist()],
            "scaler_std": [round(float(v), 8) for v in scaler_std.tolist()],
            "weights": weights_dict,
        }
        canonical_bytes = json.dumps(
            artifact_payload,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        artifact_sha256 = hashlib.sha256(canonical_bytes).hexdigest()
        tmp_art.write_bytes(canonical_bytes)
        tmp_art.replace(artifact_path)
        eval_target = artifact_payload

    if ckpt_path_opt is not None and not is_image_tensor or ckpt_path_opt is not None:
        _write_resumable_checkpoint(
            ckpt_path_opt,
            architecture=architecture,
            dataset_snapshot_sha256=str(manifest["dataset_snapshot_sha256"]),
            feature_extractor=feature_extractor,
            classes=classes,
            seed=seed,
            completed_epoch=epochs,
            target_epochs=epochs,
            scaler_mean=scaler_mean,
            scaler_std=scaler_std,
            weights=weights_dict,
            optimizer_state=optimizer_state,
            epoch_metrics=epoch_metrics,
            interrupted=False,
            artifact_sha256=artifact_sha256,
        )

    val_eval = evaluate_weights_on_samples(eval_target, val_samples)
    test_eval = evaluate_weights_on_samples(eval_target, test_samples)

    val_metrics_out = dict(val_eval["metrics"])
    if onnx_parity_info is not None:
        val_metrics_out["onnx_export_parity"] = onnx_parity_info
    if pretrained_provenance is not None:
        val_metrics_out["pretrained_weight_provenance"] = pretrained_provenance
    if arch_spec["deprecated_alias_of"]:
        val_metrics_out["deprecated_alias_warning"] = (
            f"Architecture '{architecture}' is deprecated and executes 115-D multiscale "
            f"features + MLP (canonical ID: '{arch_spec['deprecated_alias_of']}'), not MobileNet."
        )

    del x_train_raw, x_train
    gc.collect()
    _check_rss()
    peak_rss_mb = _get_peak_rss_mb()

    input_spec: dict[str, Any] = {
        "media_kind": "image",
        "architecture_family": arch_spec["family"],
        "preprocessing_version": feature_extractor,
        "feature_extractor": feature_extractor,
        "input_source_type": "original",
        "weight_format": "onnx" if is_onnx_arch else "json",
    }
    if feat_dim is not None:
        input_spec["feature_dim"] = feat_dim
    if "input_shape" in arch_spec:
        input_spec["input_shape"] = arch_spec["input_shape"]
    if arch_spec["deprecated_alias_of"]:
        input_spec["deprecated_alias_of"] = arch_spec["deprecated_alias_of"]

    return {
        "ok": True,
        "backend_used": backend_used,
        "dependency_versions": {
            "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "numpy": str(np.__version__),
            "opencv": str(cv2.__version__),
            "onnxruntime": str(ort.__version__),
        },
        "epoch_metrics": epoch_metrics,
        "validation_metrics": val_metrics_out,
        "val_evaluation": val_eval,
        "test_evaluation": test_eval,
        "peak_rss_mb": peak_rss_mb,
        "artifact_sha256": artifact_sha256,
        "input_spec": input_spec,
        "output_spec": {
            "task_type": "classification",
            "classes": classes,
            "outputs": ["predicted_label", "probabilities"],
            "weight_format": "onnx" if is_onnx_arch else "json",
        },
    }


def _predict_decoded_bgr(
    handle: dict[str, Any] | _OnnxModelHandle,
    bgr: np.ndarray,
    *,
    actual_sha: str,
    classes: list[str],
    extractor_id: str,
    arch: str,
    render_overlay: bool = True,
) -> dict[str, Any]:
    """Run deterministic preprocessing + forward decode on an already-decoded BGR array."""
    t0 = time.perf_counter()
    orig_h, orig_w = int(bgr.shape[0]), int(bgr.shape[1])
    model_input = extract_model_input_by_contract(bgr, extractor_id)

    if isinstance(handle, _OnnxModelHandle) and handle.task_type == "detection":
        raw_out = handle.forward_raw(model_input)
        conf_thresh = float(handle.meta.get("confidence_threshold", 0.25))
        iou_thresh = float(handle.meta.get("nms_iou_threshold", 0.45))
        detections = decode_grid_detector_outputs(
            raw_out,
            orig_w,
            orig_h,
            classes,
            conf_threshold=conf_thresh,
            iou_threshold=iou_thresh,
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        prob_map = {c: 0.0 for c in classes}
        for det in detections:
            lbl = str(det["label"])
            prob_map[lbl] = max(prob_map.get(lbl, 0.0), float(det["confidence"]))
        top_det = detections[0] if detections else None
        return {
            "ok": True,
            "task_type": "detection",
            "predicted_label": str(top_det["label"])
            if top_det
            else (classes[0] if classes else "none"),
            "confidence": float(top_det["confidence"]) if top_det else 0.0,
            "probabilities": prob_map,
            "classes": classes,
            "architecture": arch,
            "preprocessing_version": extractor_id,
            "artifact_sha256": actual_sha,
            "latency_ms": latency_ms,
            "detections": detections,
        }

    if isinstance(handle, _OnnxModelHandle) and handle.task_type == "segmentation":
        raw_out = handle.forward_raw(model_input)
        mask_thresh = float(handle.meta.get("mask_threshold", 0.45))
        seg_dec = decode_instance_seg_outputs(
            raw_out,
            orig_w,
            orig_h,
            classes,
            mask_threshold=mask_thresh,
            render_overlay=render_overlay,
            bgr=bgr,
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        instances = seg_dec["instances"]
        prob_map = {c: 0.0 for c in classes}
        for inst in instances:
            lbl = str(inst["label"])
            prob_map[lbl] = max(prob_map.get(lbl, 0.0), float(inst["confidence"]))
        top_inst = instances[0] if instances else None
        return {
            "ok": True,
            "task_type": "segmentation",
            "predicted_label": str(top_inst["label"])
            if top_inst
            else (classes[0] if classes else "none"),
            "confidence": float(top_inst["confidence"]) if top_inst else 0.0,
            "probabilities": prob_map,
            "classes": classes,
            "architecture": arch,
            "preprocessing_version": extractor_id,
            "artifact_sha256": actual_sha,
            "latency_ms": latency_ms,
            "segmentation": {
                "mask_shape": seg_dec["mask_shape"],
                "foreground_pixels": seg_dec["foreground_pixels"],
                "foreground_ratio": seg_dec["foreground_ratio"],
                "instance_count": seg_dec["instance_count"],
                "instances": instances,
            },
            "overlay_png_base64": seg_dec["overlay_png_base64"],
        }

    if isinstance(handle, _OnnxModelHandle) and handle.task_type == "anomaly":
        raw_map = handle.forward_raw(model_input)
        thresh = float(handle.meta.get("threshold", 1.0))
        abstain_m = float(handle.meta.get("abstain_margin", 0.1))
        dec = decode_anomaly_outputs(
            raw_map,
            bgr,
            threshold=thresh,
            abstain_margin=abstain_m,
            render_overlay=render_overlay,
        )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        abstained = bool(dec["abstained"])
        lbl = str(dec["predicted_label"] or "insufficient_evidence")
        anom_prob = round(min(1.0, dec["anomaly_score"] / max(1e-6, 2.0 * thresh)), 6)
        prob_map = {
            "normal": round(1.0 - anom_prob, 6),
            "anomalous": anom_prob,
        }
        return {
            "ok": True,
            "task_type": "anomaly",
            "predicted_label": lbl,
            "confidence": float(dec["confidence"]),
            "probabilities": prob_map,
            "classes": classes,
            "architecture": arch,
            "preprocessing_version": extractor_id,
            "artifact_sha256": actual_sha,
            "latency_ms": latency_ms,
            "abstained": abstained,
            "abstention_reasons": dec["abstention_reasons"],
            "anomaly": {
                "anomaly_score": dec["anomaly_score"],
                "max_patch_score": dec["max_patch_score"],
                "threshold": dec["threshold"],
                "abstain_band": dec["abstain_band"],
                "is_anomalous": dec["is_anomalous"],
                "map_shape": dec["map_shape"],
                "full_resolution_shape": dec["full_resolution_shape"],
                "patch_map": dec["patch_map"],
            },
            "overlay_png_base64": dec["overlay_png_base64"],
            "quality_vs_defect_separation": dec["quality_vs_defect_separation"],
            "model_specification": handle.meta.get("model_specification"),
        }

    if isinstance(handle, _OnnxModelHandle) and handle.task_type == "regression":
        raw_out = handle.forward_raw(model_input)
        pred_val = round(float(raw_out.reshape(-1)[0]), 6)
        res_std = float(handle.meta.get("val_residual_std", 0.1))
        target_var = str(handle.meta.get("target_variable", classes[0] if classes else "target"))
        target_unit = str(handle.meta.get("target_unit", "unit"))
        tr_range = handle.meta.get("train_range", [0.0, 1.0])
        r_margin = float(handle.meta.get("range_margin", 0.5))
        span = max(1e-3, float(tr_range[1]) - float(tr_range[0]))
        low_lim = float(tr_range[0]) - r_margin * span
        high_lim = float(tr_range[1]) + r_margin * span
        sep = classify_quality_vs_defect_separation(bgr)
        abstained = False
        reasons: list[str] = []
        if sep["is_capture_quality_failure"]:
            abstained = True
            reasons.append(
                f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: {', '.join(sep['warning_codes'])}"
            )
        if pred_val < low_lim or pred_val > high_lim:
            abstained = True
            reasons.append(
                f"OUT_OF_ENVELOPE_EXTRAPOLATION: {pred_val:.4f} outside "
                f"[{low_lim:.4f}, {high_lim:.4f}] {target_unit}"
            )
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)
        ci_half = round(1.96 * res_std, 6)
        return {
            "ok": True,
            "task_type": "regression",
            "predicted_label": (
                "insufficient_evidence" if abstained else f"{pred_val:.4f} {target_unit}"
            ),
            "confidence": 0.0 if abstained else 0.95,
            "probabilities": {target_var: 0.0 if abstained else 0.95},
            "classes": classes,
            "architecture": arch,
            "preprocessing_version": extractor_id,
            "artifact_sha256": actual_sha,
            "latency_ms": latency_ms,
            "abstained": abstained,
            "abstention_reasons": reasons,
            "regression": {
                "target_variable": target_var,
                "target_unit": target_unit,
                "predicted_value": pred_val,
                "residual_std": round(res_std, 6),
                "uncertainty_interval_95": [
                    round(pred_val - ci_half, 6),
                    round(pred_val + ci_half, 6),
                ],
                "valid_envelope": [round(low_lim, 6), round(high_lim, 6)],
                "human_review_required": True,
            },
            "quality_vs_defect_separation": sep,
            "model_specification": handle.meta.get("model_specification"),
        }

    probs, preds = _forward_any(handle, model_input)
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)

    pred_idx = int(preds[0])
    prob_vec = [round(float(v), 6) for v in probs[0].tolist()]
    prob_map = {classes[i]: prob_vec[i] for i in range(len(classes))}

    return {
        "ok": True,
        "task_type": "classification",
        "predicted_label": classes[pred_idx],
        "confidence": prob_vec[pred_idx],
        "probabilities": prob_map,
        "classes": classes,
        "architecture": arch,
        "preprocessing_version": extractor_id,
        "artifact_sha256": actual_sha,
        "latency_ms": latency_ms,
    }


def predict_with_weights(
    weights_path: str | Path,
    expected_sha256: str,
    image_path: str | Path,
) -> dict[str, Any]:
    """Verify SHA-256 of JSON or ONNX weight file, preprocess deterministically, and predict."""
    w_path = Path(weights_path)
    raw_bytes = w_path.read_bytes()
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha != expected_sha256:
        raise ValueError(
            f"WEIGHT_CHECKSUM_MISMATCH: expected {expected_sha256}, observed {actual_sha}"
        )

    handle = _load_model_handle(raw_bytes)
    if isinstance(handle, _OnnxModelHandle):
        classes = handle.classes
        extractor_id = handle.feature_extractor
        arch = handle.architecture
    else:
        classes = [str(c) for c in handle["classes"]]
        extractor_id = str(handle.get("preprocessing_version", "p18.hsv_spatial_quality.v1"))
        arch = str(handle["architecture"])

    bgr = decode_bounded_bgr_file(image_path)
    return _predict_decoded_bgr(
        handle,
        bgr,
        actual_sha=actual_sha,
        classes=classes,
        extractor_id=extractor_id,
        arch=arch,
        render_overlay=True,
    )


def run_qualification_from_manifest(manifest: dict[str, Any]) -> dict[str, Any]:
    """Run §6.8 independent qualification suite on frozen weights without retraining."""
    w_path = Path(str(manifest["weights_path"]))
    raw_bytes = w_path.read_bytes()
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    expected_sha = manifest.get("expected_sha256")
    if isinstance(expected_sha, str) and expected_sha and actual_sha != expected_sha:
        raise ValueError(
            f"WEIGHT_CHECKSUM_MISMATCH: expected {expected_sha}, observed {actual_sha}"
        )

    handle = _load_model_handle(raw_bytes)
    if isinstance(handle, _OnnxModelHandle):
        classes = handle.classes
        extractor_id = handle.feature_extractor
        arch = handle.architecture
        task_type = handle.task_type
    else:
        classes = [str(c) for c in handle["classes"]]
        extractor_id = str(handle.get("preprocessing_version", "p18.hsv_spatial_quality.v1"))
        arch = str(handle["architecture"])
        task_type = str(resolve_architecture_spec(arch).get("task_type", "classification"))

    max_pixels = int(manifest.get("max_pixels", 12_000_000))
    return evaluate_independent_qualification(
        samples=list(manifest.get("samples", [])),
        negative_oos_samples=list(manifest.get("negative_oos_samples", [])),
        quality_failure_samples=list(manifest.get("quality_failure_samples", [])),
        task_type=task_type,
        classes=classes,
        predict_bgr_fn=lambda bgr, render: _predict_decoded_bgr(
            handle,
            bgr,
            actual_sha=actual_sha,
            classes=classes,
            extractor_id=extractor_id,
            arch=arch,
            render_overlay=render,
        ),
        evaluate_frozen_fn=lambda smp: evaluate_weights_on_samples(handle, smp),
        thresholds=dict(manifest.get("thresholds", {})),
        confidence_threshold=float(manifest.get("confidence_threshold", 0.5)),
        run_robustness_suite=bool(manifest.get("run_robustness_suite", True)),
        max_pixels=max_pixels,
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="P18 classical ML training and evaluation CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    train_cmd = sub.add_parser("train", help="Run training and val/test evaluation")
    train_cmd.add_argument("--manifest", required=True)

    eval_cmd = sub.add_parser("evaluate", help="Evaluate frozen model weights on split samples")
    eval_cmd.add_argument("--manifest", required=True)

    qual_cmd = sub.add_parser(
        "qualify", help="Run §6.8 independent qualification, robustness, and OOS evaluation"
    )
    qual_cmd.add_argument("--manifest", required=True)

    pred_cmd = sub.add_parser(
        "predict", help="Predict on an input image with checksum verification"
    )
    pred_cmd.add_argument("--weights", required=True)
    pred_cmd.add_argument("--expected-sha256", required=True)
    pred_cmd.add_argument("--input", required=True)

    args = parser.parse_args(argv)
    if args.command == "predict":
        print(json.dumps(predict_with_weights(args.weights, args.expected_sha256, args.input)))
        return 0

    manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8"))

    if args.command == "train":
        print(json.dumps(run_training_pipeline(manifest)))
        return 0

    if args.command == "qualify":
        print(json.dumps(run_qualification_from_manifest(manifest)))
        return 0

    weights = Path(str(manifest["weights_path"])).read_bytes()
    res = evaluate_weights_on_samples(weights, manifest["samples"])
    print(json.dumps({"ok": True, **res}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
