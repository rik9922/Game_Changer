"""Compact image-tensor Conv2D-GAP CNN & optional pretrained MobileNetV3-Small trainer (P35)."""

from __future__ import annotations

import hashlib
import importlib
import json
import os
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import numpy as np

from vision_worker.runtime_providers import (
    _len_field,
    _tensor_proto_float,
    _tensor_value_info,
    _varint_field,
)


def _attr_int(name: str, val: int) -> bytes:
    """Serialize ONNX AttributeProto (type=INT=2, field 3 i)."""
    return _len_field(1, name.encode("utf-8")) + _varint_field(3, val) + _varint_field(20, 2)


def _attr_ints(name: str, vals: list[int]) -> bytes:
    """Serialize ONNX AttributeProto (type=INTS=7, field 8 repeated int64)."""
    out = _len_field(1, name.encode("utf-8"))
    for v in vals:
        out += _varint_field(8, v)
    out += _varint_field(20, 7)
    return out


def _softmax(logits: np.ndarray) -> np.ndarray:
    shifted = logits - np.max(logits, axis=1, keepdims=True)
    exp = np.exp(shifted)
    denom = np.sum(exp, axis=1, keepdims=True)
    return exp / np.where(denom > 0.0, denom, 1.0)


def _im2col_3x3_stride2_pad1(x_nchw: np.ndarray) -> np.ndarray:
    """Extract patches (N, C, H_out, W_out, 3, 3) -> flattened (N, H_out*W_out, C*9)."""
    padded = np.pad(x_nchw, ((0, 0), (0, 0), (1, 1), (1, 1)), mode="constant")
    win = np.lib.stride_tricks.sliding_window_view(padded, (3, 3), axis=(2, 3))
    # win: (N, C, H_in, W_in, 3, 3); stride 2 in H and W:
    strided = win[:, :, ::2, ::2, :, :]
    n, c, ho, wo, _, _ = strided.shape
    # transpose to (N, H_out, W_out, C, 3, 3) -> reshape (N, H_out*W_out, C*9)
    return np.ascontiguousarray(strided.transpose(0, 2, 3, 1, 4, 5).reshape(n, ho * wo, c * 9))


def _col2im_3x3_stride2_pad1(
    d_cols: np.ndarray,
    x_shape: tuple[int, int, int, int],
) -> np.ndarray:
    """Scatter patch gradients back to NCHW tensor shape (used for testing/backprop parity)."""
    n, c, h, w = x_shape
    ho = (h + 1) // 2
    wo = (w + 1) // 2
    padded = np.zeros((n, c, h + 2, w + 2), dtype=np.float64)
    d_patches = d_cols.reshape(n, ho, wo, c, 3, 3).transpose(0, 3, 1, 2, 4, 5)
    for ky in range(3):
        for kx in range(3):
            padded[:, :, ky : ky + 2 * ho : 2, kx : kx + 2 * wo : 2] += d_patches[
                :, :, :, :, ky, kx
            ]
    return padded[:, :, 1 : 1 + h, 1 : 1 + w]


def forward_compact_conv_numpy(
    x_nchw: np.ndarray,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Run forward pass of (N, 3, 64, 64) -> logits via 3x3 stride-2 Conv + ReLU + GAP + Linear."""
    mean_b = channel_mean.reshape(1, 3, 1, 1).astype(np.float64)
    std_b = channel_std.reshape(1, 3, 1, 1).astype(np.float64)
    x_norm = (x_nchw.astype(np.float64) - mean_b) / std_b

    conv_w = np.asarray(weights["conv_w"], dtype=np.float64)  # (C_out, 3, 3, 3)
    conv_b = np.asarray(weights["conv_b"], dtype=np.float64)  # (C_out,)
    head_w = np.asarray(weights["head_w"], dtype=np.float64)  # (C_out, K)
    head_b = np.asarray(weights["head_b"], dtype=np.float64)  # (K,)

    c_out = conv_w.shape[0]
    cols = _im2col_3x3_stride2_pad1(x_norm)  # (N, L, 27)
    w_flat = conv_w.reshape(c_out, -1).T  # (27, C_out)
    conv_pre = cols @ w_flat + conv_b.reshape(1, 1, c_out)  # (N, L, C_out)
    relu_out = np.maximum(0.0, conv_pre)
    pooled = np.mean(relu_out, axis=1)  # (N, C_out)
    logits = pooled @ head_w + head_b
    probs = _softmax(logits)
    preds = np.argmax(probs, axis=1)
    return probs, preds


def train_compact_conv_image(
    x_train_raw: np.ndarray,
    y_train: np.ndarray,
    x_val_raw: np.ndarray | None,
    y_val: np.ndarray | None,
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    *,
    num_classes: int,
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
    checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]], bool], None]
    | None = None,
    resume_state: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    """Train genuine (N, 3, 64, 64) Conv2D->ReLU->GAP->Linear with mini-batch SGD & checkpoints."""
    mean_b = channel_mean.reshape(1, 3, 1, 1).astype(np.float64)
    std_b = channel_std.reshape(1, 3, 1, 1).astype(np.float64)
    x_tr = (x_train_raw.astype(np.float64) - mean_b) / std_b
    x_va = (x_val_raw.astype(np.float64) - mean_b) / std_b if x_val_raw is not None else None

    if resume_state is not None:
        w_init = resume_state["weights"]
        conv_w = np.asarray(w_init["conv_w"], dtype=np.float64).copy()
        conv_b = np.asarray(w_init["conv_b"], dtype=np.float64).copy()
        head_w = np.asarray(w_init["head_w"], dtype=np.float64).copy()
        head_b = np.asarray(w_init["head_b"], dtype=np.float64).copy()
        opt = resume_state.get("optimizer_state", {})
        vels = opt.get("velocities", {})
        v_cw = np.asarray(vels.get("conv_w", np.zeros_like(conv_w)), dtype=np.float64).copy()
        v_cb = np.asarray(vels.get("conv_b", np.zeros_like(conv_b)), dtype=np.float64).copy()
        v_hw = np.asarray(vels.get("head_w", np.zeros_like(head_w)), dtype=np.float64).copy()
        v_hb = np.asarray(vels.get("head_b", np.zeros_like(head_b)), dtype=np.float64).copy()
        step_count = int(opt.get("step", 0))
        start_epoch = int(resume_state.get("completed_epoch", 0)) + 1
        epoch_metrics: list[dict[str, Any]] = list(resume_state.get("epoch_metrics", []))
    else:
        rng = np.random.default_rng(seed)
        conv_w = rng.normal(0.0, np.sqrt(2.0 / 27.0), size=(conv_channels, 3, 3, 3)).astype(
            np.float64
        )
        conv_b = np.zeros((conv_channels,), dtype=np.float64)
        head_w = rng.normal(0.0, np.sqrt(2.0 / conv_channels), size=(conv_channels, num_classes))
        head_b = np.zeros((num_classes,), dtype=np.float64)
        v_cw = np.zeros_like(conv_w)
        v_cb = np.zeros_like(conv_b)
        v_hw = np.zeros_like(head_w)
        v_hb = np.zeros_like(head_b)
        step_count = 0
        start_epoch = 1
        epoch_metrics = []

    n_samples = x_tr.shape[0]
    y_onehot = np.eye(num_classes, dtype=np.float64)[y_train]

    def _pack_weights() -> dict[str, Any]:
        return {
            "conv_w": conv_w.tolist(),
            "conv_b": conv_b.tolist(),
            "head_w": head_w.tolist(),
            "head_b": head_b.tolist(),
        }

    def _pack_opt() -> dict[str, Any]:
        return {
            "name": "sgd_momentum",
            "lr": lr,
            "momentum": momentum,
            "step": step_count,
            "velocities": {
                "conv_w": v_cw.tolist(),
                "conv_b": v_cb.tolist(),
                "head_w": v_hw.tolist(),
                "head_b": v_hb.tolist(),
            },
        }

    for epoch in range(start_epoch, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
            if checkpoint_cb is not None:
                checkpoint_cb(epoch - 1, _pack_weights(), _pack_opt(), epoch_metrics, True)
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED before epoch {epoch} (saved checkpoint)"
            )

        shuffle_rng = np.random.default_rng(seed * 1009 + epoch)
        order = shuffle_rng.permutation(n_samples)

        for start_idx in range(0, n_samples, max(1, batch_size)):
            if deadline_monotonic is not None and time.monotonic() >= deadline_monotonic:
                if checkpoint_cb is not None:
                    checkpoint_cb(epoch - 1, _pack_weights(), _pack_opt(), epoch_metrics, True)
                raise TimeoutError(
                    f"TRAINING_RUNTIME_BUDGET_EXCEEDED mid-epoch {epoch} (saved resumable ckpt)"
                )

            batch_idx = order[start_idx : start_idx + max(1, batch_size)]
            xb = x_tr[batch_idx]
            yb_oh = y_onehot[batch_idx]
            bs = float(xb.shape[0])

            cols = _im2col_3x3_stride2_pad1(xb)  # (B, L, 27)
            l_pos = float(cols.shape[1])
            w_flat = conv_w.reshape(conv_channels, -1).T  # (27, C_out)
            conv_pre = cols @ w_flat + conv_b.reshape(1, 1, conv_channels)
            relu_out = np.maximum(0.0, conv_pre)
            pooled = np.mean(relu_out, axis=1)  # (B, C_out)
            logits = pooled @ head_w + head_b
            probs = _softmax(logits)

            d_logits = (probs - yb_oh) / bs
            d_hw = pooled.T @ d_logits + l2_reg * head_w
            d_hb = np.sum(d_logits, axis=0)
            d_pooled = d_logits @ head_w.T  # (B, C_out)
            d_relu = np.broadcast_to(d_pooled[:, None, :] / l_pos, conv_pre.shape)
            d_conv_pre = d_relu * (conv_pre > 0.0)

            d_cb = np.sum(d_conv_pre, axis=(0, 1))
            d_w_flat = np.einsum("blf,blc->cf", cols, d_conv_pre)
            d_cw = d_w_flat.reshape(conv_w.shape) + l2_reg * conv_w

            v_hw = momentum * v_hw + d_hw
            v_hb = momentum * v_hb + d_hb
            v_cw = momentum * v_cw + d_cw
            v_cb = momentum * v_cb + d_cb
            head_w -= lr * v_hw
            head_b -= lr * v_hb
            conv_w -= lr * v_cw
            conv_b -= lr * v_cb
            step_count += 1

        # Epoch metrics over full train + val without augmentation/gradients
        tr_probs, tr_preds = forward_compact_conv_numpy(
            x_train_raw, _pack_weights(), channel_mean, channel_std
        )
        tr_loss = -float(np.mean(np.sum(y_onehot * np.log(np.clip(tr_probs, 1e-12, 1.0)), axis=1)))
        tr_loss += 0.5 * l2_reg * float(np.sum(conv_w * conv_w) + np.sum(head_w * head_w))
        tr_acc = float(np.mean(tr_preds == y_train))
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(tr_loss, 6),
            "train_accuracy": round(tr_acc, 6),
        }
        if x_va is not None and y_val is not None and x_val_raw is not None and y_val.size > 0:
            val_probs, val_preds = forward_compact_conv_numpy(
                x_val_raw, _pack_weights(), channel_mean, channel_std
            )
            val_oh = np.eye(num_classes, dtype=np.float64)[y_val]
            val_loss = -float(
                np.mean(np.sum(val_oh * np.log(np.clip(val_probs, 1e-12, 1.0)), axis=1))
            )
            entry["val_loss"] = round(val_loss, 6)
            entry["val_accuracy"] = round(float(np.mean(val_preds == y_val)), 6)
        epoch_metrics.append(entry)

        if checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            checkpoint_cb(epoch, _pack_weights(), _pack_opt(), epoch_metrics, False)

    return _pack_weights(), epoch_metrics, _pack_opt()


def build_compact_conv_onnx_bytes(
    *,
    architecture: str,
    classes: list[str],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    weights_dict: dict[str, Any],
    meta_extra: dict[str, Any],
) -> bytes:
    """Build self-contained ONNX ModelProto (ir=7, opset=13) for (1, 3, 64, 64) Conv-GAP model."""
    num_classes = len(classes)
    conv_w = np.asarray(weights_dict["conv_w"], dtype=np.float32)
    conv_b = np.asarray(weights_dict["conv_b"], dtype=np.float32)
    head_w = np.asarray(weights_dict["head_w"], dtype=np.float32)
    head_b = np.asarray(weights_dict["head_b"], dtype=np.float32)
    c_out = int(conv_w.shape[0])

    initializers = [
        _tensor_proto_float("channel_mean", (1, 3, 1, 1), channel_mean.flatten().tolist()),
        _tensor_proto_float("channel_std", (1, 3, 1, 1), channel_std.flatten().tolist()),
        _tensor_proto_float("conv_w", (c_out, 3, 3, 3), conv_w.flatten().tolist()),
        _tensor_proto_float("conv_b", (c_out,), conv_b.flatten().tolist()),
        _tensor_proto_float("head_w", (c_out, num_classes), head_w.flatten().tolist()),
        _tensor_proto_float("head_b", (1, num_classes), head_b.flatten().tolist()),
    ]

    conv_attrs = (
        _len_field(5, _attr_ints("kernel_shape", [3, 3]))
        + _len_field(5, _attr_ints("strides", [2, 2]))
        + _len_field(5, _attr_ints("pads", [1, 1, 1, 1]))
    )
    flatten_attrs = _len_field(5, _attr_int("axis", 1))

    nodes = [
        _len_field(1, b"x")
        + _len_field(1, b"channel_mean")
        + _len_field(2, b"x_c")
        + _len_field(4, b"Sub"),
        _len_field(1, b"x_c")
        + _len_field(1, b"channel_std")
        + _len_field(2, b"x_norm")
        + _len_field(4, b"Div"),
        _len_field(1, b"x_norm")
        + _len_field(1, b"conv_w")
        + _len_field(1, b"conv_b")
        + _len_field(2, b"conv_out")
        + _len_field(4, b"Conv")
        + conv_attrs,
        _len_field(1, b"conv_out") + _len_field(2, b"relu_out") + _len_field(4, b"Relu"),
        _len_field(1, b"relu_out")
        + _len_field(2, b"gap_out")
        + _len_field(4, b"GlobalAveragePool"),
        _len_field(1, b"gap_out")
        + _len_field(2, b"flat_out")
        + _len_field(4, b"Flatten")
        + flatten_attrs,
        _len_field(1, b"flat_out")
        + _len_field(1, b"head_w")
        + _len_field(2, b"mm_out")
        + _len_field(4, b"MatMul"),
        _len_field(1, b"mm_out")
        + _len_field(1, b"head_b")
        + _len_field(2, b"logits")
        + _len_field(4, b"Add"),
    ]

    input_vi = _tensor_value_info("x", (1, 3, 64, 64))
    output_vi = _tensor_value_info("logits", (1, num_classes))
    graph = (
        b"".join(_len_field(1, n) for n in nodes)
        + _len_field(2, f"{architecture}_graph".encode())
        + b"".join(_len_field(5, t) for t in initializers)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    meta_payload = json.dumps(
        {
            "schema_version": "p35.image_cnn_onnx.v1",
            "architecture": architecture,
            "classes": classes,
            "input_shape": [1, 3, 64, 64],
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


def train_mobilenet_v3_small_local_transfer(
    *,
    x_train: np.ndarray,
    y_train: np.ndarray,
    x_val: np.ndarray | None,
    y_val: np.ndarray | None,
    classes: list[str],
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int,
    weights_path: str | None,
    expected_weights_sha256: str | None,
    artifact_meta: dict[str, Any],
) -> tuple[bytes, list[dict[str, Any]], dict[str, Any], bool, str]:
    """Train MobileNetV3-Small classifier head via local verified weights (no downloads)."""
    try:
        torch = importlib.import_module("torch")
        torchvision_models = importlib.import_module("torchvision.models")
    except ImportError as exc:
        raise ValueError(
            "PRETRAINED_WEIGHTS_REQUIRED: pretrained_mobilenet_v3_small_onnx requires optional "
            "[train] dependencies (torch + torchvision) and verified local backbone weights; "
            "implicit internet downloads are disabled."
        ) from exc

    if not weights_path or not Path(weights_path).is_file():
        raise ValueError(
            "PRETRAINED_WEIGHTS_REQUIRED: pretrained_mobilenet_v3_small_onnx requires an existing "
            "local pretrained_weights_path (automatic cloud weight downloads are disabled)."
        )

    raw_ckpt = Path(weights_path).read_bytes()
    actual_sha = hashlib.sha256(raw_ckpt).hexdigest().lower()
    if expected_weights_sha256 and actual_sha != expected_weights_sha256.lower():
        raise ValueError(
            "PRETRAINED_WEIGHTS_CHECKSUM_MISMATCH: "
            f"expected {expected_weights_sha256}, got {actual_sha}"
        )

    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")
    torch.manual_seed(seed)
    mps_backend = getattr(getattr(torch, "backends", None), "mps", None)
    mps_ok = bool(mps_backend and mps_backend.is_available())
    device_name = "mps" if mps_ok else "cpu"
    device = torch.device(device_name)

    backbone = torchvision_models.mobilenet_v3_small(weights=None)
    state_dict = torch.load(str(weights_path), map_location="cpu", weights_only=True)
    backbone.load_state_dict(state_dict, strict=False)
    for param in backbone.features.parameters():
        param.requires_grad = False
    in_feats = int(backbone.classifier[-1].in_features)
    backbone.classifier[-1] = torch.nn.Linear(in_feats, len(classes))
    backbone = backbone.to(device)

    optimizer = torch.optim.SGD(
        backbone.classifier.parameters(), lr=lr, momentum=0.85, weight_decay=l2_reg
    )
    criterion = torch.nn.CrossEntropyLoss()
    n_samples = x_train.shape[0]
    epoch_metrics: list[dict[str, Any]] = []

    for epoch in range(1, epochs + 1):
        backbone.train()
        shuffle_rng = np.random.default_rng(seed * 1009 + epoch)
        order = shuffle_rng.permutation(n_samples)
        for start in range(0, n_samples, max(1, batch_size)):
            idx = order[start : start + max(1, batch_size)]
            xb = torch.tensor(x_train[idx], dtype=torch.float32, device=device)
            yb = torch.tensor(y_train[idx], dtype=torch.long, device=device)
            optimizer.zero_grad()
            logits = backbone(xb)
            loss = criterion(logits, yb)
            loss.backward()
            optimizer.step()

        backbone.eval()
        with torch.no_grad():
            tx = torch.tensor(x_train, dtype=torch.float32, device=device)
            ty = torch.tensor(y_train, dtype=torch.long, device=device)
            tr_logits = backbone(tx)
            entry: dict[str, Any] = {
                "epoch": epoch,
                "train_loss": round(float(criterion(tr_logits, ty).item()), 6),
                "train_accuracy": round(
                    float((torch.argmax(tr_logits, dim=1) == ty).float().mean().item()), 6
                ),
            }
            if x_val is not None and y_val is not None and x_val.shape[0] > 0:
                vx = torch.tensor(x_val, dtype=torch.float32, device=device)
                vy = torch.tensor(y_val, dtype=torch.long, device=device)
                v_logits = backbone(vx)
                entry["val_loss"] = round(float(criterion(v_logits, vy).item()), 6)
                entry["val_accuracy"] = round(
                    float((torch.argmax(v_logits, dim=1) == vy).float().mean().item()), 6
                )
            epoch_metrics.append(entry)

    backbone_cpu = backbone.to("cpu").eval()
    dummy = torch.zeros((1, 3, 224, 224), dtype=torch.float32)
    import io

    buf = io.BytesIO()
    torch.onnx.export(
        backbone_cpu,
        dummy,
        buf,
        input_names=["x"],
        output_names=["logits"],
        opset_version=13,
    )
    weight_provenance = {
        "backbone": "torchvision.models.mobilenet_v3_small",
        "licence": "BSD-3-Clause",
        "backbone_weights_sha256": actual_sha,
        "auto_download_disabled": True,
        "input_shape": [1, 3, 224, 224],
        **artifact_meta,
    }
    return buf.getvalue(), epoch_metrics, weight_provenance, True, device_name
