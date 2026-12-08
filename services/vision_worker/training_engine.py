"""Reproducible CPU-native classical ML training and independent split evaluation for P18."""

from __future__ import annotations

import argparse
import hashlib
import json
import resource
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

FEATURE_DIM = 51


def _get_peak_rss_mb() -> float:
    raw = float(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
    if sys.platform == "darwin":
        return round(raw / (1024.0 * 1024.0), 3)
    return round(raw / 1024.0, 3)


def extract_features_from_bgr(bgr: np.ndarray) -> np.ndarray:
    """Extract 51 deterministic visual features from a BGR raster."""
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    h_hist = cv2.calcHist([hsv], [0], None, [16], [0, 180]).flatten().astype(np.float64)
    s_hist = cv2.calcHist([hsv], [1], None, [8], [0, 256]).flatten().astype(np.float64)
    v_hist = cv2.calcHist([hsv], [2], None, [8], [0, 256]).flatten().astype(np.float64)
    hsv_vec = np.concatenate([h_hist, s_hist, v_hist])
    hsv_norm = float(np.linalg.norm(hsv_vec))
    if hsv_norm > 0.0:
        hsv_vec = hsv_vec / hsv_norm

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    spatial = cv2.resize(gray, (4, 4), interpolation=cv2.INTER_AREA).flatten().astype(np.float64)
    spatial = spatial / 255.0

    mean_lum = float(np.mean(gray)) / 255.0
    rms_contrast = float(np.std(gray)) / 128.0
    lap = cv2.Laplacian(gray, cv2.CV_64F)
    lap_var = min(1.0, float(np.var(lap)) / 1000.0)

    return np.concatenate([hsv_vec, spatial, np.array([mean_lum, rms_contrast, lap_var])])


def extract_features(image_path: str | Path) -> np.ndarray:
    path = Path(image_path)
    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        raise ValueError(f"Unable to decode image: {path}")
    return extract_features_from_bgr(bgr)


def _augment_train_sample(
    bgr: np.ndarray,
    rng: np.random.Generator,
) -> list[np.ndarray]:
    """Train-only augmentation: deterministic flip + mild brightness perturbation."""
    flipped = cv2.flip(bgr, 1)
    delta = int(rng.integers(-12, 13))
    bright = np.clip(bgr.astype(np.int16) + delta, 0, 255).astype(np.uint8)
    return [bgr, flipped, bright]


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


def _compute_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
    classes: list[str],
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

    metrics = {
        "sample_count": total,
        "accuracy": round(accuracy, 6),
        "macro_precision": round(float(np.mean(precisions)) if precisions else 0.0, 6),
        "macro_recall": round(float(np.mean(recalls)) if recalls else 0.0, 6),
        "macro_f1": round(float(np.mean(f1s)) if f1s else 0.0, 6),
        "per_class": per_class,
    }
    confusion = {
        "classes": classes,
        "matrix": conf.tolist(),
    }
    return metrics, confusion


def evaluate_weights_on_samples(
    weights: dict[str, Any],
    samples: list[dict[str, str]],
) -> dict[str, Any]:
    """Evaluate frozen model weights independently on a target split without updating state."""
    classes = [str(c) for c in weights["classes"]]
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
                "per_class": {},
            },
            "confusion_or_error": {"classes": classes, "matrix": []},
            "latency_benchmark": {"sample_count": 0, "mean_ms": 0.0, "p50_ms": 0.0, "p95_ms": 0.0},
        }

    ordered = sorted(samples, key=lambda s: str(s["asset_id"]))
    latencies_ms: list[float] = []
    feats: list[np.ndarray] = []
    targets: list[int] = []

    for item in ordered:
        t0 = time.perf_counter()
        vec = extract_features(item["path"])
        _probs, _preds = _forward_model(weights, vec.reshape(1, -1))
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)
        feats.append(vec)
        targets.append(class_to_idx.get(str(item["label"]), 0))

    x_eval = np.vstack(feats)
    y_true = np.asarray(targets, dtype=np.int64)
    _, y_pred = _forward_model(weights, x_eval)
    metrics, confusion = _compute_metrics(y_true, y_pred, classes)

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
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    rng = np.random.default_rng(seed)
    n_features = x_train.shape[1]
    w = rng.normal(0.0, 0.01, size=(n_features, num_classes)).astype(np.float64)
    b = np.zeros((num_classes,), dtype=np.float64)

    y_onehot = np.eye(num_classes, dtype=np.float64)[y_train]
    epoch_metrics: list[dict[str, Any]] = []

    for epoch in range(1, epochs + 1):
        logits = x_train @ w + b
        probs = _softmax(logits)
        eps = 1e-12
        loss = -float(np.mean(np.sum(y_onehot * np.log(np.clip(probs, eps, 1.0)), axis=1)))
        loss += 0.5 * l2_reg * float(np.sum(w * w))

        grad_logits = (probs - y_onehot) / float(x_train.shape[0])
        grad_w = (x_train.T @ grad_logits) + l2_reg * w
        grad_b = np.sum(grad_logits, axis=0)
        w -= lr * grad_w
        b -= lr * grad_b

        train_acc = float(np.mean(np.argmax(probs, axis=1) == y_train))
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(loss, 6),
            "train_accuracy": round(train_acc, 6),
        }
        if x_val is not None and y_val is not None and x_val.shape[0] > 0:
            val_probs = _softmax(x_val @ w + b)
            entry["val_accuracy"] = round(float(np.mean(np.argmax(val_probs, axis=1) == y_val)), 6)
        epoch_metrics.append(entry)

    return {
        "W": [[round(float(v), 8) for v in row] for row in w.tolist()],
        "b": [round(float(v), 8) for v in b.tolist()],
    }, epoch_metrics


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
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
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

    y_onehot = np.eye(num_classes, dtype=np.float64)[y_train]
    epoch_metrics: list[dict[str, Any]] = []

    for epoch in range(1, epochs + 1):
        z1 = x_train @ w1 + b1
        a1 = np.maximum(0.0, z1)
        logits = a1 @ w2 + b2
        probs = _softmax(logits)
        eps = 1e-12
        loss = -float(np.mean(np.sum(y_onehot * np.log(np.clip(probs, eps, 1.0)), axis=1)))
        loss += 0.5 * l2_reg * float(np.sum(w1 * w1) + np.sum(w2 * w2))

        grad_logits = (probs - y_onehot) / float(x_train.shape[0])
        grad_w2 = (a1.T @ grad_logits) + l2_reg * w2
        grad_b2 = np.sum(grad_logits, axis=0)
        grad_a1 = grad_logits @ w2.T
        grad_z1 = grad_a1 * (z1 > 0.0)
        grad_w1 = (x_train.T @ grad_z1) + l2_reg * w1
        grad_b1 = np.sum(grad_z1, axis=0)

        w2 -= lr * grad_w2
        b2 -= lr * grad_b2
        w1 -= lr * grad_w1
        b1 -= lr * grad_b1

        train_acc = float(np.mean(np.argmax(probs, axis=1) == y_train))
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(loss, 6),
            "train_accuracy": round(train_acc, 6),
        }
        if x_val is not None and y_val is not None and x_val.shape[0] > 0:
            vh = np.maximum(0.0, x_val @ w1 + b1)
            val_probs = _softmax(vh @ w2 + b2)
            entry["val_accuracy"] = round(float(np.mean(np.argmax(val_probs, axis=1) == y_val)), 6)
        epoch_metrics.append(entry)

    return {
        "W1": [[round(float(v), 8) for v in row] for row in w1.tolist()],
        "b1": [round(float(v), 8) for v in b1.tolist()],
        "W2": [[round(float(v), 8) for v in row] for row in w2.tolist()],
        "b2": [round(float(v), 8) for v in b2.tolist()],
    }, epoch_metrics


def run_training_pipeline(manifest: dict[str, Any]) -> dict[str, Any]:
    """Train deterministically on train split, evaluate val/test independently, save weights."""
    architecture = str(manifest["architecture"])
    hp = manifest.get("hyperparameters", {})
    seed = int(hp.get("seed", 42))
    epochs = int(hp.get("epochs", 40))
    lr = float(hp.get("learning_rate", 0.2))
    l2_reg = float(hp.get("l2_reg", 1e-3))
    hidden_units = int(hp.get("hidden_units", 24))
    train_augment = bool(hp.get("train_augment", True))

    budget = manifest.get("resource_budget", {})
    max_memory_mb = int(budget.get("max_memory_mb", 4096))

    samples = sorted(manifest["samples"], key=lambda s: str(s["asset_id"]))
    train_samples = [s for s in samples if s["split"] == "train"]
    val_samples = [s for s in samples if s["split"] == "val"]
    test_samples = [s for s in samples if s["split"] == "test"]

    if not train_samples:
        raise ValueError("Training pipeline requires at least 1 sample in the 'train' split")

    classes = sorted({str(s["label"]) for s in samples})
    class_to_idx = {c: idx for idx, c in enumerate(classes)}
    aug_rng = np.random.default_rng(seed)

    train_feats: list[np.ndarray] = []
    train_targets: list[int] = []
    for item in train_samples:
        bgr = cv2.imread(str(item["path"]), cv2.IMREAD_COLOR)
        if bgr is None or bgr.size == 0:
            raise ValueError(f"Unable to decode training sample: {item['path']}")
        variants = _augment_train_sample(bgr, aug_rng) if train_augment else [bgr]
        lbl_idx = class_to_idx[str(item["label"])]
        for v in variants:
            train_feats.append(extract_features_from_bgr(v))
            train_targets.append(lbl_idx)

    x_train_raw = np.vstack(train_feats)
    y_train = np.asarray(train_targets, dtype=np.int64)

    # Fit scaler strictly on TRAIN split ONLY (zero val/test leakage)
    scaler_mean = np.mean(x_train_raw, axis=0)
    scaler_std = np.where(np.std(x_train_raw, axis=0) < 1e-6, 1.0, np.std(x_train_raw, axis=0))
    x_train = (x_train_raw - scaler_mean) / scaler_std

    x_val: np.ndarray | None = None
    y_val: np.ndarray | None = None
    if val_samples:
        x_val_raw = np.vstack([extract_features(s["path"]) for s in val_samples])
        x_val = (x_val_raw - scaler_mean) / scaler_std
        y_val = np.asarray([class_to_idx[str(s["label"])] for s in val_samples], dtype=np.int64)

    if architecture == "classical_logreg_features":
        weights_dict, epoch_metrics = _train_logreg(
            x_train,
            y_train,
            x_val,
            y_val,
            num_classes=len(classes),
            seed=seed,
            epochs=epochs,
            lr=lr,
            l2_reg=l2_reg,
        )
    elif architecture == "classical_mlp_features":
        weights_dict, epoch_metrics = _train_mlp(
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
    else:
        raise ValueError(f"Unsupported architecture: {architecture}")

    artifact_payload: dict[str, Any] = {
        "schema_version": "p18.classical_weights.v1",
        "architecture": architecture,
        "dataset_snapshot_sha256": str(manifest["dataset_snapshot_sha256"]),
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

    artifact_path = Path(str(manifest["artifact_path"]))
    artifact_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_art = artifact_path.with_suffix(".tmp")
    tmp_art.write_bytes(canonical_bytes)
    tmp_art.replace(artifact_path)

    ckpt_path_raw = manifest.get("checkpoint_path")
    if ckpt_path_raw:
        ckpt_path = Path(str(ckpt_path_raw))
        ckpt_path.parent.mkdir(parents=True, exist_ok=True)
        ckpt_bytes = json.dumps(
            {
                "epoch": epochs,
                "artifact_sha256": artifact_sha256,
                "seed": seed,
                "final_train_accuracy": epoch_metrics[-1]["train_accuracy"],
            },
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
        tmp_ckpt = ckpt_path.with_suffix(".tmp")
        tmp_ckpt.write_bytes(ckpt_bytes)
        tmp_ckpt.replace(ckpt_path)

    val_eval = evaluate_weights_on_samples(artifact_payload, val_samples)
    test_eval = evaluate_weights_on_samples(artifact_payload, test_samples)

    peak_rss_mb = _get_peak_rss_mb()
    if peak_rss_mb > max_memory_mb:
        raise MemoryError(
            f"Training peak RSS ({peak_rss_mb} MB) exceeded configured budget ({max_memory_mb} MB)"
        )

    return {
        "ok": True,
        "backend_used": "numpy_opencv_cpu",
        "dependency_versions": {
            "python": f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}",
            "numpy": str(np.__version__),
            "opencv": str(cv2.__version__),
        },
        "epoch_metrics": epoch_metrics,
        "validation_metrics": val_eval["metrics"],
        "val_evaluation": val_eval,
        "test_evaluation": test_eval,
        "peak_rss_mb": peak_rss_mb,
        "artifact_sha256": artifact_sha256,
        "input_spec": {
            "media_kind": "image",
            "feature_extractor": "p18.hsv_spatial_quality.v1",
            "feature_dim": FEATURE_DIM,
            "input_source_type": "original",
        },
        "output_spec": {
            "task_type": "classification",
            "classes": classes,
            "outputs": ["predicted_label", "probabilities"],
        },
    }


def predict_with_weights(
    weights_path: str | Path,
    expected_sha256: str,
    image_path: str | Path,
) -> dict[str, Any]:
    """Verify SHA-256 of weight file, extract 51 features, and run deterministic prediction."""
    w_path = Path(weights_path)
    raw_bytes = w_path.read_bytes()
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha != expected_sha256:
        raise ValueError(
            f"WEIGHT_CHECKSUM_MISMATCH: expected {expected_sha256}, observed {actual_sha}"
        )

    weights = json.loads(raw_bytes.decode("utf-8"))
    t0 = time.perf_counter()
    feat = extract_features(image_path).reshape(1, -1)
    probs, preds = _forward_model(weights, feat)
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 4)

    classes = [str(c) for c in weights["classes"]]
    pred_idx = int(preds[0])
    prob_vec = [round(float(v), 6) for v in probs[0].tolist()]
    prob_map = {classes[i]: prob_vec[i] for i in range(len(classes))}

    return {
        "ok": True,
        "predicted_label": classes[pred_idx],
        "confidence": prob_vec[pred_idx],
        "probabilities": prob_map,
        "classes": classes,
        "architecture": str(weights["architecture"]),
        "artifact_sha256": actual_sha,
        "latency_ms": latency_ms,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="P18 classical ML training and evaluation CLI")
    sub = parser.add_subparsers(dest="command", required=True)

    train_cmd = sub.add_parser("train", help="Run training and val/test evaluation")
    train_cmd.add_argument("--manifest", required=True)

    eval_cmd = sub.add_parser("evaluate", help="Evaluate frozen model weights on split samples")
    eval_cmd.add_argument("--manifest", required=True)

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

    weights = json.loads(Path(str(manifest["weights_path"])).read_text(encoding="utf-8"))
    res = evaluate_weights_on_samples(weights, manifest["samples"])
    print(json.dumps({"ok": True, **res}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
