"""Compact object detection and instance-segmentation training, ONNX export & evaluation (P36)."""

from __future__ import annotations

import base64
import json
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

from vision_worker.preprocessing import PREPROCESSING_CONTRACTS, preprocess_bgr_by_contract
from vision_worker.runtime_providers import (
    _len_field,
    _tensor_proto_float,
    _tensor_value_info,
    _varint_field,
)
from vision_worker.training_cnn import (
    _attr_ints,
    _col2im_3x3_stride2_pad1,
    _im2col_3x3_stride2_pad1,
)

DET_SEG_CONTRACT_ID = "p36.rgb_tensor_128x128_unit.v1"
DET_GRID_SIZE = 16
SEG_MASK_HW = (64, 64)


def _attr_string(name: str, val: str) -> bytes:
    """Serialize ONNX AttributeProto (type=STRING=3, field 4 s)."""
    return (
        _len_field(1, name.encode("utf-8"))
        + _len_field(4, val.encode("utf-8"))
        + _varint_field(20, 3)
    )


def _sigmoid(x: np.ndarray) -> np.ndarray:
    clipped = np.clip(x, -40.0, 40.0)
    return 1.0 / (1.0 + np.exp(-clipped))


def _softmax_axis(logits: np.ndarray, axis: int) -> np.ndarray:
    shifted = logits - np.max(logits, axis=axis, keepdims=True)
    exp = np.exp(shifted)
    denom = np.sum(exp, axis=axis, keepdims=True)
    return exp / np.where(denom > 0.0, denom, 1.0)


def _conv2d_3x3_pad1_s1_forward(
    x: np.ndarray, w: np.ndarray, b: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """Forward 3x3 stride-1 pad-1 convolution returning `(output_nchw, im2col_matrix)`."""
    n, c, h, width = x.shape
    c_out = w.shape[0]
    padded = np.pad(x, ((0, 0), (0, 0), (1, 1), (1, 1)), mode="constant")
    win = np.lib.stride_tricks.sliding_window_view(padded, (3, 3), axis=(2, 3))
    # (N, H, W, C, 3, 3) -> (N, H*W, C*9)
    cols = np.ascontiguousarray(win.transpose(0, 2, 3, 1, 4, 5).reshape(n, h * width, c * 9))
    w_flat = w.reshape(c_out, -1).T
    out = (cols @ w_flat + b.reshape(1, 1, c_out)).transpose(0, 2, 1).reshape(n, c_out, h, width)
    return out, cols


def _conv2d_3x3_pad1_s1_backward(
    d_out: np.ndarray,
    cols: np.ndarray,
    x_shape: tuple[int, int, int, int],
    w: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Backward 3x3 stride-1 pad-1 convolution returning `(d_x, d_w, d_b)`."""
    n, c, h, width = x_shape
    c_out = w.shape[0]
    d_flat = d_out.reshape(n, c_out, h * width).transpose(0, 2, 1)  # (N, L, C_out)
    d_b = np.sum(d_flat, axis=(0, 1))
    d_w = np.einsum("nlk,nld->kd", d_flat, cols).reshape(w.shape)
    w_flat = w.reshape(c_out, -1)  # (C_out, C*9)
    d_cols = d_flat @ w_flat  # (N, L, C*9)
    d_patches = d_cols.reshape(n, h, width, c, 3, 3).transpose(0, 3, 1, 2, 4, 5)
    padded = np.zeros((n, c, h + 2, width + 2), dtype=np.float64)
    for ky in range(3):
        for kx in range(3):
            padded[:, :, ky : ky + h, kx : kx + width] += d_patches[:, :, :, :, ky, kx]
    return padded[:, :, 1 : 1 + h, 1 : 1 + width], d_w, d_b


def _conv2d_1x1_forward(x: np.ndarray, w: np.ndarray, b: np.ndarray) -> np.ndarray:
    """Forward 1x1 conv where w has shape `(C_out, C_in, 1, 1)`."""
    n, c_in, h, width = x.shape
    c_out = w.shape[0]
    w_mat = w.reshape(c_out, c_in)  # (C_out, C_in)
    x_flat = x.reshape(n, c_in, h * width)
    out = np.einsum("kc,ncl->nkl", w_mat, x_flat) + b.reshape(1, c_out, 1)
    return out.reshape(n, c_out, h, width)


def _conv2d_1x1_backward(
    d_out: np.ndarray, x: np.ndarray, w: np.ndarray
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Backward 1x1 conv returning `(d_x, d_w, d_b)`."""
    n, c_in, h, width = x.shape
    c_out = w.shape[0]
    d_flat = d_out.reshape(n, c_out, h * width)
    x_flat = x.reshape(n, c_in, h * width)
    d_b = np.sum(d_flat, axis=(0, 2))
    d_w = np.einsum("nkl,ncl->kc", d_flat, x_flat).reshape(w.shape)
    w_mat = w.reshape(c_out, c_in)
    d_x = np.einsum("kc,nkl->ncl", w_mat, d_flat).reshape(n, c_in, h, width)
    return d_x, d_w, d_b


def _conv2d_s2_forward(
    x: np.ndarray, w: np.ndarray, b: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    n, _c, h, width = x.shape
    ho, wo = (h + 1) // 2, (width + 1) // 2
    c_out = w.shape[0]
    cols = _im2col_3x3_stride2_pad1(x)
    w_flat = w.reshape(c_out, -1).T
    out = (cols @ w_flat + b.reshape(1, 1, c_out)).transpose(0, 2, 1).reshape(n, c_out, ho, wo)
    return out, cols


def _conv2d_s2_backward(
    d_out: np.ndarray,
    cols: np.ndarray,
    x_shape: tuple[int, int, int, int],
    w: np.ndarray,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    n, _c, h, width = x_shape
    ho, wo = (h + 1) // 2, (width + 1) // 2
    c_out = w.shape[0]
    d_flat = d_out.reshape(n, c_out, ho * wo).transpose(0, 2, 1)
    d_b = np.sum(d_flat, axis=(0, 1))
    d_w = np.einsum("nlk,nld->kd", d_flat, cols).reshape(w.shape)
    d_cols = d_flat @ w.reshape(c_out, -1)
    d_x = _col2im_3x3_stride2_pad1(d_cols, x_shape)
    return d_x, d_w, d_b


def augment_spatial_sample_train_only(
    bgr: np.ndarray,
    *,
    boxes: list[dict[str, Any]] | None,
    instances: list[dict[str, Any]] | None,
    rng: np.random.Generator,
) -> list[dict[str, Any]]:
    """
    Deterministic train-only spatial & photometric augmentation preserving boxes & polygons.
    Never called on validation or test splits.
    """
    w = int(bgr.shape[1])
    out: list[dict[str, Any]] = [{"bgr": bgr, "boxes": boxes or [], "instances": instances or []}]

    # 1. Synchronized horizontal flip
    flip_bgr = cv2.flip(bgr, 1)
    flipped_boxes: list[dict[str, Any]] = []
    for box in boxes or []:
        bx = float(box["x"])
        bw = float(box["width"])
        flipped_boxes.append(
            {
                "x": max(0.0, float(w) - (bx + bw)),
                "y": float(box["y"]),
                "width": bw,
                "height": float(box["height"]),
                "label": str(box["label"]),
            }
        )
    flipped_instances: list[dict[str, Any]] = []
    for inst in instances or []:
        new_polys = []
        for poly in inst.get("polygons", []):
            new_polys.append([[max(0.0, float(w) - float(pt[0])), float(pt[1])] for pt in poly])
        item: dict[str, Any] = {
            "label": str(inst["label"]),
            "polygons": new_polys,
        }
        if isinstance(inst.get("mask_array"), np.ndarray):
            item["mask_array"] = cv2.flip(inst["mask_array"], 1)
        elif inst.get("mask_path"):
            item["mask_path"] = inst["mask_path"]
            item["flip_h"] = True
        flipped_instances.append(item)
    out.append({"bgr": flip_bgr, "boxes": flipped_boxes, "instances": flipped_instances})

    # 2. Photometric brightness jitter (spatial coords unchanged)
    bright_factor = float(rng.uniform(0.9, 1.1))
    bright_bgr = np.clip(bgr.astype(np.float32) * bright_factor, 0, 255).astype(np.uint8)
    out.append(
        {
            "bgr": bright_bgr,
            "boxes": list(boxes or []),
            "instances": list(instances or []),
        }
    )
    return out


def _bbox_iou_xywh(
    box_a: tuple[float, float, float, float], box_b: tuple[float, float, float, float]
) -> float:
    ax, ay, aw, ah = box_a
    bx, by, bw, bh = box_b
    ax2, ay2 = ax + max(0.0, aw), ay + max(0.0, ah)
    bx2, by2 = bx + max(0.0, bw), by + max(0.0, bh)
    ix1 = max(ax, bx)
    iy1 = max(ay, by)
    ix2 = min(ax2, bx2)
    iy2 = min(ay2, by2)
    inter = max(0.0, ix2 - ix1) * max(0.0, iy2 - iy1)
    if inter <= 0.0:
        return 0.0
    union = max(1e-9, max(0.0, aw) * max(0.0, ah) + max(0.0, bw) * max(0.0, bh) - inter)
    return inter / union


def _greedy_nms(
    detections: list[dict[str, Any]],
    iou_threshold: float,
    max_detections: int = 50,
) -> list[dict[str, Any]]:
    ordered = sorted(detections, key=lambda d: float(d["confidence"]), reverse=True)
    kept: list[dict[str, Any]] = []
    for det in ordered:
        b = det["bbox"]
        box_a = (float(b["x"]), float(b["y"]), float(b["width"]), float(b["height"]))
        suppressed = False
        for k in kept:
            if k["class_id"] != det["class_id"]:
                continue
            kb = k["bbox"]
            box_b = (float(kb["x"]), float(kb["y"]), float(kb["width"]), float(kb["height"]))
            if _bbox_iou_xywh(box_a, box_b) > iou_threshold:
                suppressed = True
                break
        if not suppressed:
            kept.append(det)
            if len(kept) >= max_detections:
                break
    return kept


def decode_grid_detector_outputs(
    raw_output: np.ndarray,
    orig_width: int,
    orig_height: int,
    classes: list[str],
    *,
    conf_threshold: float = 0.25,
    iou_threshold: float = 0.45,
    max_detections: int = 50,
) -> list[dict[str, Any]]:
    """Decode `(1, 5 + C, G, G)` detector grid predictions with NMS in original pixel space."""
    arr = np.asarray(raw_output, dtype=np.float64)
    if arr.ndim == 4:
        arr = arr[0]
    c_count = len(classes)
    if arr.ndim != 3 or arr.shape[0] < 5 + c_count:
        raise ValueError(
            f"Invalid detector output shape {arr.shape}; expected (>= {5 + c_count}, G, G)"
        )
    grid_h, grid_w = int(arr.shape[1]), int(arr.shape[2])
    obj_probs = _sigmoid(arr[4])
    obj_f32 = obj_probs.astype(np.float32)
    local_peak = obj_f32 >= (cv2.dilate(obj_f32, np.ones((3, 3), dtype=np.uint8)) - 1e-6)
    cls_probs = _softmax_axis(arr[5 : 5 + c_count], axis=0)

    candidates: list[dict[str, Any]] = []
    for gy in range(grid_h):
        for gx in range(grid_w):
            if not bool(local_peak[gy, gx]):
                continue
            obj = float(obj_probs[gy, gx])
            cls_vec = cls_probs[:, gy, gx]
            cls_idx = int(np.argmax(cls_vec))
            cls_p = float(cls_vec[cls_idx]) if c_count > 0 else 1.0
            score = obj * cls_p
            if score < conf_threshold:
                continue
            cx_norm = (float(gx) + float(_sigmoid(arr[0, gy, gx]))) / float(grid_w)
            cy_norm = (float(gy) + float(_sigmoid(arr[1, gy, gx]))) / float(grid_h)
            w_norm = float(np.exp(np.clip(arr[2, gy, gx], -4.0, 2.5)) / float(grid_w) * 3.0)
            h_norm = float(np.exp(np.clip(arr[3, gy, gx], -4.0, 2.5)) / float(grid_h) * 3.0)
            w_px = max(2.0, min(float(orig_width), w_norm * float(orig_width)))
            h_px = max(2.0, min(float(orig_height), h_norm * float(orig_height)))
            x_px = max(0.0, min(float(orig_width) - w_px, cx_norm * float(orig_width) - 0.5 * w_px))
            y_px = max(
                0.0, min(float(orig_height) - h_px, cy_norm * float(orig_height) - 0.5 * h_px)
            )
            candidates.append(
                {
                    "id": f"cand_{gy}_{gx}",
                    "class_id": cls_idx,
                    "label": classes[cls_idx] if 0 <= cls_idx < c_count else f"class_{cls_idx}",
                    "confidence": round(score, 6),
                    "bbox": {
                        "x": int(round(x_px)),
                        "y": int(round(y_px)),
                        "width": max(1, int(round(w_px))),
                        "height": max(1, int(round(h_px))),
                    },
                }
            )

    kept = _greedy_nms(candidates, iou_threshold=iou_threshold, max_detections=max_detections)
    for idx, det in enumerate(kept, start=1):
        det["id"] = f"det_{idx}"
    return kept


def forward_compact_grid_detector_numpy(
    x_nchw: np.ndarray,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
) -> np.ndarray:
    mean_b = channel_mean.astype(np.float32).reshape(1, 3, 1, 1)
    std_b = channel_std.astype(np.float32).reshape(1, 3, 1, 1)
    x_norm = ((x_nchw.astype(np.float32) - mean_b) / std_b).astype(np.float32)
    c1_out, _ = _conv2d_s2_forward(
        x_norm,
        np.asarray(weights["w1"], dtype=np.float32),
        np.asarray(weights["b1"], dtype=np.float32),
    )
    h1 = np.maximum(np.float32(0.0), c1_out.astype(np.float32))
    c2_out, _ = _conv2d_s2_forward(
        h1,
        np.asarray(weights["w2"], dtype=np.float32),
        np.asarray(weights["b2"], dtype=np.float32),
    )
    h2 = np.maximum(np.float32(0.0), c2_out.astype(np.float32))
    c3_out, _ = _conv2d_s2_forward(
        h2,
        np.asarray(weights["w3"], dtype=np.float32),
        np.asarray(weights["b3"], dtype=np.float32),
    )
    h3 = np.maximum(np.float32(0.0), c3_out.astype(np.float32))
    return _conv2d_1x1_forward(
        h3,
        np.asarray(weights["head_w"], dtype=np.float32),
        np.asarray(weights["head_b"], dtype=np.float32),
    ).astype(np.float64)


def build_compact_grid_detector_onnx_bytes(
    *,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    classes: list[str],
    meta_extra: dict[str, Any],
) -> bytes:
    w1 = np.asarray(weights["w1"], dtype=np.float32)
    b1 = np.asarray(weights["b1"], dtype=np.float32)
    w2 = np.asarray(weights["w2"], dtype=np.float32)
    b2 = np.asarray(weights["b2"], dtype=np.float32)
    w3 = np.asarray(weights["w3"], dtype=np.float32)
    b3 = np.asarray(weights["b3"], dtype=np.float32)
    hw = np.asarray(weights["head_w"], dtype=np.float32)
    hb = np.asarray(weights["head_b"], dtype=np.float32)

    out_ch = 5 + len(classes)
    initializers = [
        _tensor_proto_float("channel_mean", (1, 3, 1, 1), channel_mean.flatten().tolist()),
        _tensor_proto_float("channel_std", (1, 3, 1, 1), channel_std.flatten().tolist()),
        _tensor_proto_float("w1", w1.shape, w1.flatten().tolist()),
        _tensor_proto_float("b1", b1.shape, b1.flatten().tolist()),
        _tensor_proto_float("w2", w2.shape, w2.flatten().tolist()),
        _tensor_proto_float("b2", b2.shape, b2.flatten().tolist()),
        _tensor_proto_float("w3", w3.shape, w3.flatten().tolist()),
        _tensor_proto_float("b3", b3.shape, b3.flatten().tolist()),
        _tensor_proto_float("head_w", hw.shape, hw.flatten().tolist()),
        _tensor_proto_float("head_b", hb.shape, hb.flatten().tolist()),
    ]
    s2_attrs = (
        _len_field(5, _attr_ints("kernel_shape", [3, 3]))
        + _len_field(5, _attr_ints("strides", [2, 2]))
        + _len_field(5, _attr_ints("pads", [1, 1, 1, 1]))
    )
    k1_attrs = _len_field(5, _attr_ints("kernel_shape", [1, 1]))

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
        + _len_field(1, b"w1")
        + _len_field(1, b"b1")
        + _len_field(2, b"c1")
        + _len_field(4, b"Conv")
        + s2_attrs,
        _len_field(1, b"c1") + _len_field(2, b"h1") + _len_field(4, b"Relu"),
        _len_field(1, b"h1")
        + _len_field(1, b"w2")
        + _len_field(1, b"b2")
        + _len_field(2, b"c2")
        + _len_field(4, b"Conv")
        + s2_attrs,
        _len_field(1, b"c2") + _len_field(2, b"h2") + _len_field(4, b"Relu"),
        _len_field(1, b"h2")
        + _len_field(1, b"w3")
        + _len_field(1, b"b3")
        + _len_field(2, b"c3")
        + _len_field(4, b"Conv")
        + s2_attrs,
        _len_field(1, b"c3") + _len_field(2, b"h3") + _len_field(4, b"Relu"),
        _len_field(1, b"h3")
        + _len_field(1, b"head_w")
        + _len_field(1, b"head_b")
        + _len_field(2, b"grid_predictions")
        + _len_field(4, b"Conv")
        + k1_attrs,
    ]
    input_vi = _tensor_value_info("x", (1, 3, 128, 128))
    output_vi = _tensor_value_info("grid_predictions", (1, out_ch, DET_GRID_SIZE, DET_GRID_SIZE))
    graph = (
        b"".join(_len_field(1, n) for n in nodes)
        + _len_field(2, b"compact_grid_detector_onnx_graph")
        + b"".join(_len_field(5, t) for t in initializers)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    meta_payload = json.dumps(
        {
            "schema_version": "p36.detector_onnx.v1",
            "task_type": "detection",
            "architecture": "compact_grid_detector_onnx",
            "classes": classes,
            "input_shape": [1, 3, 128, 128],
            "grid_size": DET_GRID_SIZE,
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


def _encode_det_targets_batch(
    boxes_batch: list[list[dict[str, Any]]],
    img_sizes: list[tuple[int, int]],
    class_to_idx: dict[str, int],
    num_classes: int,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Encode ground-truth boxes onto the `(N, 16, 16)` anchor grid."""
    n = len(boxes_batch)
    obj_target = np.zeros((n, DET_GRID_SIZE, DET_GRID_SIZE), dtype=np.float64)
    box_target = np.zeros((n, 4, DET_GRID_SIZE, DET_GRID_SIZE), dtype=np.float64)
    cls_target = np.zeros((n, num_classes, DET_GRID_SIZE, DET_GRID_SIZE), dtype=np.float64)

    for b_idx, boxes in enumerate(boxes_batch):
        img_w, img_h = max(1.0, float(img_sizes[b_idx][0])), max(1.0, float(img_sizes[b_idx][1]))
        for box in boxes:
            bx, by = float(box["x"]), float(box["y"])
            bw, bh = max(1.0, float(box["width"])), max(1.0, float(box["height"]))
            cx = max(0.0, min(0.999, (bx + 0.5 * bw) / img_w))
            cy = max(0.0, min(0.999, (by + 0.5 * bh) / img_h))
            gx = min(DET_GRID_SIZE - 1, max(0, int(cx * DET_GRID_SIZE)))
            gy = min(DET_GRID_SIZE - 1, max(0, int(cy * DET_GRID_SIZE)))
            tx = cx * DET_GRID_SIZE - float(gx)
            ty = cy * DET_GRID_SIZE - float(gy)
            tw = float(np.log(max(1e-2, (bw / img_w) * DET_GRID_SIZE / 3.0)))
            th = float(np.log(max(1e-2, (bh / img_h) * DET_GRID_SIZE / 3.0)))

            c_idx = class_to_idx.get(str(box["label"]), 0)
            x1_g = max(0, min(DET_GRID_SIZE - 1, int((bx / img_w) * DET_GRID_SIZE)))
            y1_g = max(0, min(DET_GRID_SIZE - 1, int((by / img_h) * DET_GRID_SIZE)))
            x2_g = max(0, min(DET_GRID_SIZE - 1, int(((bx + bw) / img_w) * DET_GRID_SIZE)))
            y2_g = max(0, min(DET_GRID_SIZE - 1, int(((by + bh) / img_h) * DET_GRID_SIZE)))
            for iy in range(y1_g, y2_g + 1):
                for ix in range(x1_g, x2_g + 1):
                    # Encode CenterNet-style soft negative relaxation in obj_target (<0 signals
                    # box interior with soft Gaussian decay weight stored as -(gaussian_val) < 0)
                    # while keeping the exact center cell == 1.0.
                    d2 = float((ix - gx) ** 2 + (iy - gy) ** 2)
                    g_val = float(np.exp(-d2 / 1.5))
                    if (ix != gx or iy != gy) and obj_target[b_idx, iy, ix] < 0.5:
                        prev = (
                            -obj_target[b_idx, iy, ix] if obj_target[b_idx, iy, ix] < 0.0 else 0.0
                        )
                        obj_target[b_idx, iy, ix] = -max(prev, g_val)
                        cls_target[b_idx, :, iy, ix] = 0.0
                        cls_target[b_idx, c_idx, iy, ix] = 1.0

            obj_target[b_idx, gy, gx] = 1.0
            box_target[b_idx, :, gy, gx] = [tx, ty, tw, th]
            cls_target[b_idx, :, gy, gx] = 0.0
            cls_target[b_idx, c_idx, gy, gx] = 1.0
    return obj_target, box_target, cls_target


def train_compact_grid_detector(
    train_samples: list[dict[str, Any]],
    val_samples: list[dict[str, Any]],
    classes: list[str],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    *,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int = 8,
    momentum: float = 0.85,
    checkpoint_interval: int = 5,
    deadline_monotonic: float | None = None,
    rss_check_cb: Callable[[], None] | None = None,
    resume_state: dict[str, Any] | None = None,
    epoch_checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]]], None]
    | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    """Train `(1, 3, 128, 128)` Conv2D grid object detector via SGD+momentum with checkpoints."""
    rng = np.random.default_rng(seed)
    c1, c2, c3 = 8, 12, 12
    out_ch = 5 + len(classes)
    class_to_idx = {lbl: idx for idx, lbl in enumerate(classes)}

    if resume_state is not None:
        rw = resume_state["weights"]
        weights = {
            k: np.asarray(rw[k], dtype=np.float64).copy()
            for k in ("w1", "b1", "w2", "b2", "w3", "b3", "head_w", "head_b")
        }
        rv = resume_state.get("optimizer_state", {}).get("velocities", {})
        velocities = {
            k: np.asarray(rv[k], dtype=np.float64).copy() if k in rv else np.zeros_like(v)
            for k, v in weights.items()
        }
        start_epoch = int(resume_state.get("completed_epoch", 0))
        step_count = int(resume_state.get("optimizer_state", {}).get("step", 0))
        epoch_metrics = list(resume_state.get("epoch_metrics", []))
        rng_offset = start_epoch * 100
        if rng_offset > 0:
            rng.random(rng_offset)
    else:
        head_b = np.zeros((out_ch,), dtype=np.float64)
        head_b[4] = -2.2  # Sparse-foreground focal prior (~0.10) avoids initial FP flooding
        weights = {
            "w1": rng.normal(0.0, np.sqrt(2.0 / 27.0), size=(c1, 3, 3, 3)),
            "b1": np.zeros((c1,), dtype=np.float64),
            "w2": rng.normal(0.0, np.sqrt(2.0 / (c1 * 9.0)), size=(c2, c1, 3, 3)),
            "b2": np.zeros((c2,), dtype=np.float64),
            "w3": rng.normal(0.0, np.sqrt(2.0 / (c2 * 9.0)), size=(c3, c2, 3, 3)),
            "b3": np.zeros((c3,), dtype=np.float64),
            "head_w": rng.normal(0.0, 0.05, size=(out_ch, c3, 1, 1)),
            "head_b": head_b,
        }
        velocities = {k: np.zeros_like(v) for k, v in weights.items()}
        start_epoch = 0
        step_count = 0
        epoch_metrics = []

    x_train = np.concatenate([s["tensor"] for s in train_samples], axis=0).astype(np.float64)
    mean_b = channel_mean.reshape(1, 3, 1, 1).astype(np.float64)
    std_b = channel_std.reshape(1, 3, 1, 1).astype(np.float64)
    x_train_norm = (x_train - mean_b) / std_b
    obj_t, box_t, cls_t = _encode_det_targets_batch(
        [s["boxes"] for s in train_samples],
        [(s["orig_width"], s["orig_height"]) for s in train_samples],
        class_to_idx,
        len(classes),
    )

    x_val_norm: np.ndarray | None = None
    val_obj_t = val_box_t = val_cls_t = None
    if val_samples:
        xv = np.concatenate([s["tensor"] for s in val_samples], axis=0).astype(np.float64)
        x_val_norm = (xv - mean_b) / std_b
        val_obj_t, val_box_t, val_cls_t = _encode_det_targets_batch(
            [s["boxes"] for s in val_samples],
            [(s["orig_width"], s["orig_height"]) for s in val_samples],
            class_to_idx,
            len(classes),
        )

    n_train = max(1, x_train_norm.shape[0])
    bs = max(1, min(batch_size, n_train))

    def _compute_loss_and_grads(
        xb: np.ndarray, ob: np.ndarray, bb: np.ndarray, cb: np.ndarray
    ) -> tuple[float, float, dict[str, np.ndarray]]:
        z1, cols1 = _conv2d_s2_forward(xb, weights["w1"], weights["b1"])
        h1 = np.maximum(0.0, z1)
        z2, cols2 = _conv2d_s2_forward(h1, weights["w2"], weights["b2"])
        h2 = np.maximum(0.0, z2)
        z3, cols3 = _conv2d_s2_forward(h2, weights["w3"], weights["b3"])
        h3 = np.maximum(0.0, z3)
        preds = _conv2d_1x1_forward(h3, weights["head_w"], weights["head_b"])  # (N, 5+C, 16, 16)

        sig_xy = _sigmoid(preds[:, 0:2])
        pred_wh = preds[:, 2:4]
        obj_p = _sigmoid(preds[:, 4])
        cls_p = _softmax_axis(preds[:, 5:], axis=1)

        pos_mask = (ob > 0.5).astype(np.float64)  # (N, 16, 16)
        soft_y = np.where(ob < 0.0, -ob, np.where(ob > 0.5, 1.0, 0.0))
        neg_weight = (1.0 - pos_mask) * ((1.0 - soft_y) ** 4)
        cls_mask = ((ob > 0.5) | (ob < -0.1)).astype(np.float64)
        pos_count = max(1.0, float(np.sum(pos_mask)))
        cls_count = max(1.0, float(np.sum(cls_mask)))

        # CenterNet Gaussian-relaxed focal loss (gamma=2), normalized by pos_count (Lin et al.)
        obj_p_c = np.clip(obj_p, 1e-8, 1.0 - 1e-8)
        fl_pos = -np.sum(pos_mask * ((1.0 - obj_p_c) ** 2) * np.log(obj_p_c)) / pos_count
        fl_neg = -np.sum(neg_weight * (obj_p_c**2) * np.log(1.0 - obj_p_c)) / pos_count
        obj_loss = fl_pos + 0.5 * fl_neg

        d_fl_pos = (
            pos_mask * ((1.0 - obj_p_c) ** 2) * (2.0 * obj_p_c * np.log(obj_p_c) - (1.0 - obj_p_c))
        ) / pos_count
        d_fl_neg = (
            neg_weight * (obj_p_c**2) * (obj_p_c - 2.0 * (1.0 - obj_p_c) * np.log(1.0 - obj_p_c))
        ) / pos_count
        d_obj_logit = d_fl_pos + 0.5 * d_fl_neg

        # Box L2 regression on positive center cells
        pos_4 = pos_mask[:, None, :, :]
        diff_xy = (sig_xy - bb[:, 0:2]) * pos_4
        diff_wh = (pred_wh - bb[:, 2:4]) * pos_4
        box_loss = float(0.5 * (np.sum(diff_xy**2) + np.sum(diff_wh**2)) / pos_count)
        d_xy = (diff_xy * sig_xy * (1.0 - sig_xy)) / pos_count
        d_wh = diff_wh / pos_count

        # Class CE on all foreground GT-box footprint cells
        cls_loss = -float(
            np.sum(cls_mask[:, None, :, :] * cb * np.log(np.clip(cls_p, 1e-8, 1.0))) / cls_count
        )
        d_cls = cls_mask[:, None, :, :] * (cls_p - cb) / cls_count

        d_preds = np.zeros_like(preds)
        d_preds[:, 0:2] = 2.0 * d_xy
        d_preds[:, 2:4] = 2.0 * d_wh
        d_preds[:, 4] = d_obj_logit
        d_preds[:, 5:] = d_cls

        d_h3, d_hw, d_hb = _conv2d_1x1_backward(d_preds, h3, weights["head_w"])
        d_z3 = d_h3 * (z3 > 0.0)
        d_h2, d_w3, d_b3 = _conv2d_s2_backward(d_z3, cols3, h2.shape, weights["w3"])
        d_z2 = d_h2 * (z2 > 0.0)
        d_h1, d_w2, d_b2 = _conv2d_s2_backward(d_z2, cols2, h1.shape, weights["w2"])
        d_z1 = d_h1 * (z1 > 0.0)
        _dx, d_w1, d_b1 = _conv2d_s2_backward(d_z1, cols1, xb.shape, weights["w1"])

        total_loss = obj_loss + 2.0 * box_loss + cls_loss
        obj_acc = float(np.mean(((obj_p >= 0.5) == (ob > 0.5)).astype(np.float64)))
        grads = {
            "w1": d_w1 + l2_reg * weights["w1"],
            "b1": d_b1,
            "w2": d_w2 + l2_reg * weights["w2"],
            "b2": d_b2,
            "w3": d_w3 + l2_reg * weights["w3"],
            "b3": d_b3,
            "head_w": d_hw + l2_reg * weights["head_w"],
            "head_b": d_hb,
        }
        return float(total_loss), obj_acc, grads

    for epoch in range(start_epoch + 1, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() > deadline_monotonic:
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED: detector stopped before epoch {epoch}"
            )

        perm = rng.permutation(n_train)
        for start in range(0, n_train, bs):
            if deadline_monotonic is not None and time.monotonic() > deadline_monotonic:
                raise TimeoutError(
                    f"TRAINING_RUNTIME_BUDGET_EXCEEDED: detector cutoff mid-epoch {epoch}"
                )
            b_idx = perm[start : start + bs]
            _bloss, _bacc, grads = _compute_loss_and_grads(
                x_train_norm[b_idx], obj_t[b_idx], box_t[b_idx], cls_t[b_idx]
            )
            step_count += 1
            grad_norm = float(np.sqrt(sum(float(np.sum(g * g)) for g in grads.values())))
            norm_scale = min(1.0, 5.0 / max(1e-9, grad_norm))
            for k, grad in grads.items():
                velocities[k] = momentum * velocities[k] - lr * (grad * norm_scale)
                weights[k] = weights[k] + velocities[k]

        full_loss, full_acc, _ = _compute_loss_and_grads(x_train_norm, obj_t, box_t, cls_t)
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(full_loss, 6),
            "train_accuracy": round(full_acc, 6),
        }
        if (
            x_val_norm is not None
            and val_obj_t is not None
            and val_box_t is not None
            and val_cls_t is not None
        ):
            vloss, vacc, _ = _compute_loss_and_grads(x_val_norm, val_obj_t, val_box_t, val_cls_t)
            entry["val_loss"] = round(vloss, 6)
            entry["val_accuracy"] = round(vacc, 6)
        epoch_metrics.append(entry)

        if epoch_checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            epoch_checkpoint_cb(
                epoch,
                {k: v.tolist() for k, v in weights.items()},
                {
                    "algorithm": "sgd_momentum",
                    "step": step_count,
                    "velocities": {k: v.tolist() for k, v in velocities.items()},
                },
                epoch_metrics,
            )

    weights_json = {k: v.tolist() for k, v in weights.items()}
    opt_state = {
        "algorithm": "sgd_momentum",
        "step": step_count,
        "velocities": {k: v.tolist() for k, v in velocities.items()},
    }
    return weights_json, epoch_metrics, opt_state


def _rasterize_instances_to_masks(
    instances: list[dict[str, Any]],
    class_to_idx: dict[str, int],
    img_h: int,
    img_w: int,
) -> tuple[list[np.ndarray], list[int]]:
    """Rasterize GT polygon/mask instances onto `(H, W)` uint8 binary masks cleanly."""
    masks: list[np.ndarray] = []
    cls_ids: list[int] = []
    for inst in instances:
        m = np.zeros((img_h, img_w), dtype=np.uint8)
        loaded_mask = inst.get("mask_array")
        if isinstance(loaded_mask, np.ndarray) and loaded_mask.size > 0:
            resized = cv2.resize(
                loaded_mask.astype(np.uint8), (img_w, img_h), interpolation=cv2.INTER_NEAREST
            )
            m = (resized > 0).astype(np.uint8)
        elif isinstance(inst.get("mask_path"), str):
            raw_m = cv2.imread(str(inst["mask_path"]), cv2.IMREAD_GRAYSCALE)
            if raw_m is not None and raw_m.size > 0:
                if inst.get("flip_h"):
                    raw_m = cv2.flip(raw_m, 1)
                resized = cv2.resize(raw_m, (img_w, img_h), interpolation=cv2.INTER_NEAREST)
                m = (resized > 0).astype(np.uint8)
        else:
            for poly in inst.get("polygons", []):
                pts = np.asarray(poly, dtype=np.float64).reshape(-1, 2)
                if pts.shape[0] >= 3:
                    pts_i = np.round(pts).astype(np.int32)
                    cv2.fillPoly(m, [pts_i], 1)
        if np.any(m):
            masks.append(m)
            cls_ids.append(class_to_idx.get(str(inst.get("label", "")), 0))
    return masks, cls_ids


def forward_compact_unet_seg_numpy(
    x_nchw: np.ndarray,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
) -> np.ndarray:
    """Forward pass `(N, 3, 128, 128) -> (N, 1 + C, 64, 64)` U-Net skip logits."""
    mean_b = channel_mean.astype(np.float32).reshape(1, 3, 1, 1)
    std_b = channel_std.astype(np.float32).reshape(1, 3, 1, 1)
    x_norm = ((x_nchw.astype(np.float32) - mean_b) / std_b).astype(np.float32)
    c1, _ = _conv2d_s2_forward(
        x_norm,
        np.asarray(weights["enc1_w"], dtype=np.float32),
        np.asarray(weights["enc1_b"], dtype=np.float32),
    )
    h1 = np.maximum(np.float32(0.0), c1.astype(np.float32))
    c2, _ = _conv2d_s2_forward(
        h1,
        np.asarray(weights["enc2_w"], dtype=np.float32),
        np.asarray(weights["enc2_b"], dtype=np.float32),
    )
    h2 = np.maximum(np.float32(0.0), c2.astype(np.float32))
    up2 = np.repeat(np.repeat(h2, 2, axis=2), 2, axis=3)
    h_skip = (h1 + up2).astype(np.float32)
    seg_logits, _ = _conv2d_3x3_pad1_s1_forward(
        h_skip,
        np.asarray(weights["dec_w"], dtype=np.float32),
        np.asarray(weights["dec_b"], dtype=np.float32),
    )
    return seg_logits.astype(np.float64)


def build_compact_unet_seg_onnx_bytes(
    *,
    weights: dict[str, Any],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    classes: list[str],
    meta_extra: dict[str, Any],
) -> bytes:
    enc1_w = np.asarray(weights["enc1_w"], dtype=np.float32)
    enc1_b = np.asarray(weights["enc1_b"], dtype=np.float32)
    enc2_w = np.asarray(weights["enc2_w"], dtype=np.float32)
    enc2_b = np.asarray(weights["enc2_b"], dtype=np.float32)
    dec_w = np.asarray(weights["dec_w"], dtype=np.float32)
    dec_b = np.asarray(weights["dec_b"], dtype=np.float32)

    out_ch = 1 + len(classes)
    initializers = [
        _tensor_proto_float("channel_mean", (1, 3, 1, 1), channel_mean.flatten().tolist()),
        _tensor_proto_float("channel_std", (1, 3, 1, 1), channel_std.flatten().tolist()),
        _tensor_proto_float("enc1_w", enc1_w.shape, enc1_w.flatten().tolist()),
        _tensor_proto_float("enc1_b", enc1_b.shape, enc1_b.flatten().tolist()),
        _tensor_proto_float("enc2_w", enc2_w.shape, enc2_w.flatten().tolist()),
        _tensor_proto_float("enc2_b", enc2_b.shape, enc2_b.flatten().tolist()),
        _tensor_proto_float("up_scales", (4,), [1.0, 1.0, 2.0, 2.0]),
        _tensor_proto_float("dec_w", dec_w.shape, dec_w.flatten().tolist()),
        _tensor_proto_float("dec_b", dec_b.shape, dec_b.flatten().tolist()),
    ]
    s2_attrs = (
        _len_field(5, _attr_ints("kernel_shape", [3, 3]))
        + _len_field(5, _attr_ints("strides", [2, 2]))
        + _len_field(5, _attr_ints("pads", [1, 1, 1, 1]))
    )
    s1_attrs = (
        _len_field(5, _attr_ints("kernel_shape", [3, 3]))
        + _len_field(5, _attr_ints("strides", [1, 1]))
        + _len_field(5, _attr_ints("pads", [1, 1, 1, 1]))
    )
    resize_attrs = (
        _len_field(5, _attr_string("mode", "nearest"))
        + _len_field(5, _attr_string("coordinate_transformation_mode", "asymmetric"))
        + _len_field(5, _attr_string("nearest_mode", "floor"))
    )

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
        + _len_field(1, b"enc1_w")
        + _len_field(1, b"enc1_b")
        + _len_field(2, b"c1")
        + _len_field(4, b"Conv")
        + s2_attrs,
        _len_field(1, b"c1") + _len_field(2, b"h1") + _len_field(4, b"Relu"),
        _len_field(1, b"h1")
        + _len_field(1, b"enc2_w")
        + _len_field(1, b"enc2_b")
        + _len_field(2, b"c2")
        + _len_field(4, b"Conv")
        + s2_attrs,
        _len_field(1, b"c2") + _len_field(2, b"h2") + _len_field(4, b"Relu"),
        _len_field(1, b"h2")
        + _len_field(1, b"")
        + _len_field(1, b"up_scales")
        + _len_field(2, b"up2")
        + _len_field(4, b"Resize")
        + resize_attrs,
        _len_field(1, b"h1")
        + _len_field(1, b"up2")
        + _len_field(2, b"h_skip")
        + _len_field(4, b"Add"),
        _len_field(1, b"h_skip")
        + _len_field(1, b"dec_w")
        + _len_field(1, b"dec_b")
        + _len_field(2, b"seg_logits")
        + _len_field(4, b"Conv")
        + s1_attrs,
    ]
    input_vi = _tensor_value_info("x", (1, 3, 128, 128))
    output_vi = _tensor_value_info("seg_logits", (1, out_ch, SEG_MASK_HW[0], SEG_MASK_HW[1]))
    graph = (
        b"".join(_len_field(1, n) for n in nodes)
        + _len_field(2, b"compact_unet_instance_seg_onnx_graph")
        + b"".join(_len_field(5, t) for t in initializers)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    meta_payload = json.dumps(
        {
            "schema_version": "p36.instance_seg_onnx.v1",
            "task_type": "segmentation",
            "architecture": "compact_unet_instance_seg_onnx",
            "classes": classes,
            "input_shape": [1, 3, 128, 128],
            "mask_hw": list(SEG_MASK_HW),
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


def _split_touching_instances(fg_mask: np.ndarray, min_area_px: int) -> list[np.ndarray]:
    """Split binary foreground pixels into instance masks using distance-transform watershed."""
    num_cc, cc_labels, stats, _ = cv2.connectedComponentsWithStats(fg_mask, connectivity=8)
    instance_masks: list[np.ndarray] = []
    for cc_id in range(1, num_cc):
        area = int(stats[cc_id, cv2.CC_STAT_AREA])
        if area < min_area_px:
            continue
        comp = (cc_labels == cc_id).astype(np.uint8)
        dist = cv2.distanceTransform(comp, cv2.DIST_L2, 5)
        max_d = float(np.max(dist))
        if max_d >= 4.0 and area >= min_area_px * 4:
            # Local maxima dilation peak finding on normalized distance transform
            kernel = np.ones((7, 7), np.uint8)
            dilated = cv2.dilate(dist, kernel)
            peaks = ((dist == dilated) & (dist >= 0.45 * max_d)).astype(np.uint8)
            n_peaks, peak_markers = cv2.connectedComponents(peaks)
            if n_peaks > 2:
                comp_bgr = cv2.cvtColor(comp * 255, cv2.COLOR_GRAY2BGR)
                ws_markers = np.where(comp > 0, 0, 1).astype(np.int32)
                for p_id in range(1, n_peaks):
                    ws_markers[peak_markers == p_id] = p_id + 1
                cv2.watershed(comp_bgr, ws_markers)
                split_found = False
                for p_id in range(1, n_peaks):
                    sub = ((ws_markers == p_id + 1) & (comp > 0)).astype(np.uint8)
                    if int(np.count_nonzero(sub)) >= min_area_px:
                        instance_masks.append(sub)
                        split_found = True
                if split_found:
                    continue
        instance_masks.append(comp)
    return instance_masks


def _render_segmentation_overlay_png_b64(
    bgr: np.ndarray,
    instances: list[dict[str, Any]],
    instance_masks: list[np.ndarray],
) -> str:
    canvas = bgr.copy()
    palette = [
        (88, 122, 52),
        (146, 120, 76),
        (43, 111, 169),
        (60, 125, 200),
        (120, 80, 175),
    ]
    for idx, mask in enumerate(instance_masks):
        color = palette[idx % len(palette)]
        m_bool = mask > 0
        if np.any(m_bool):
            overlay_pix = (
                canvas[m_bool].astype(np.float32) * 0.55
                + np.asarray(color, dtype=np.float32) * 0.45
            )
            canvas[m_bool] = np.clip(overlay_pix, 0, 255).astype(np.uint8)
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            cv2.drawContours(canvas, contours, -1, color, 2)
        if idx < len(instances):
            bbox = instances[idx]["bbox"]
            cv2.putText(
                canvas,
                f"{instances[idx]['label']} ({instances[idx]['confidence']:.2f})",
                (int(bbox["x"]), max(14, int(bbox["y"]) - 4)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.45,
                color,
                1,
                cv2.LINE_AA,
            )
    ok, enc = cv2.imencode(".png", canvas)
    if not ok:
        return ""
    return base64.b64encode(enc.tobytes()).decode("ascii")


def decode_instance_seg_outputs(
    seg_logits: np.ndarray,
    orig_width: int,
    orig_height: int,
    classes: list[str],
    *,
    mask_threshold: float = 0.45,
    min_area_px: int = 8,
    render_overlay: bool = True,
    bgr: np.ndarray | None = None,
) -> dict[str, Any]:
    """Decode `(1, 1 + C, H, W)` segmentation logits into masks, contours, overlay & metrics."""
    arr = np.asarray(seg_logits, dtype=np.float64)
    if arr.ndim == 4:
        arr = arr[0]
    c_count = len(classes)
    if arr.ndim != 3 or arr.shape[0] < 1:
        raise ValueError(f"Invalid segmentation output shape {arr.shape}")

    fg_prob_low = _sigmoid(arr[0]).astype(np.float32)
    fg_prob = cv2.resize(fg_prob_low, (orig_width, orig_height), interpolation=cv2.INTER_LINEAR)
    fg_mask = (fg_prob >= mask_threshold).astype(np.uint8)

    cls_probs_full: np.ndarray | None = None
    if arr.shape[0] >= 1 + c_count and c_count > 0:
        cls_low = _softmax_axis(arr[1 : 1 + c_count], axis=0).astype(np.float32)
        cls_planes = [
            cv2.resize(cls_low[i], (orig_width, orig_height), interpolation=cv2.INTER_LINEAR)
            for i in range(c_count)
        ]
        cls_probs_full = np.stack(cls_planes, axis=0)

    scaled_min_area = max(min_area_px, int((orig_width * orig_height) * 0.0005))
    raw_instance_masks = _split_touching_instances(fg_mask, min_area_px=scaled_min_area)

    instances: list[dict[str, Any]] = []
    valid_masks: list[np.ndarray] = []
    for idx, mask in enumerate(raw_instance_masks, start=1):
        ys, xs = np.where(mask > 0)
        if ys.size == 0:
            continue
        x1, y1, x2, y2 = int(np.min(xs)), int(np.min(ys)), int(np.max(xs)), int(np.max(ys))
        fg_conf = float(np.mean(fg_prob[mask > 0]))
        cls_idx = 0
        if cls_probs_full is not None and c_count > 0:
            mean_cls = np.mean(cls_probs_full[:, mask > 0], axis=1)
            cls_idx = int(np.argmax(mean_cls))
            conf = fg_conf * float(mean_cls[cls_idx])
        else:
            conf = fg_conf

        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        polygon: list[list[int]] = []
        if contours:
            largest = max(contours, key=cv2.contourArea)
            eps = max(1.0, 0.02 * cv2.arcLength(largest, True))
            approx = cv2.approxPolyDP(largest, eps, True)
            polygon = [[int(pt[0][0]), int(pt[0][1])] for pt in approx]

        valid_masks.append(mask)
        instances.append(
            {
                "id": f"inst_{idx}",
                "class_id": cls_idx,
                "label": classes[cls_idx] if 0 <= cls_idx < c_count else f"class_{cls_idx}",
                "confidence": round(float(conf), 6),
                "area_px": int(ys.size),
                "bbox": {
                    "x": x1,
                    "y": y1,
                    "width": max(1, x2 - x1 + 1),
                    "height": max(1, y2 - y1 + 1),
                },
                "polygon": polygon,
            }
        )

    instances_sorted = sorted(
        zip(instances, valid_masks, strict=True),
        key=lambda pair: float(pair[0]["confidence"]),
        reverse=True,
    )
    sorted_instances = [p[0] for p in instances_sorted]
    sorted_masks = [p[1] for p in instances_sorted]
    for i, item in enumerate(sorted_instances, start=1):
        item["id"] = f"inst_{i}"

    overlay_b64 = (
        _render_segmentation_overlay_png_b64(bgr, sorted_instances, sorted_masks)
        if render_overlay and bgr is not None
        else None
    )
    fg_px = int(np.count_nonzero(fg_mask))
    total_px = max(1, orig_width * orig_height)
    return {
        "mask_shape": [orig_height, orig_width],
        "foreground_pixels": fg_px,
        "foreground_ratio": round(fg_px / float(total_px), 6),
        "instance_count": len(sorted_instances),
        "instances": sorted_instances,
        "overlay_png_base64": overlay_b64,
        "_instance_masks": sorted_masks,
    }


def train_compact_unet_instance_seg(
    train_samples: list[dict[str, Any]],
    val_samples: list[dict[str, Any]],
    classes: list[str],
    channel_mean: np.ndarray,
    channel_std: np.ndarray,
    *,
    seed: int,
    epochs: int,
    lr: float,
    l2_reg: float,
    batch_size: int = 8,
    momentum: float = 0.85,
    checkpoint_interval: int = 5,
    deadline_monotonic: float | None = None,
    rss_check_cb: Callable[[], None] | None = None,
    resume_state: dict[str, Any] | None = None,
    epoch_checkpoint_cb: Callable[[int, dict[str, Any], dict[str, Any], list[dict[str, Any]]], None]
    | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any]]:
    """Train `(1, 3, 128, 128) -> (1, 1+C, 64, 64)` U-Net instance segmenter via SGD+momentum."""
    rng = np.random.default_rng(seed)
    ch = 12
    out_ch = 1 + len(classes)
    class_to_idx = {lbl: idx for idx, lbl in enumerate(classes)}

    if resume_state is not None:
        rw = resume_state["weights"]
        weights = {
            k: np.asarray(rw[k], dtype=np.float64).copy()
            for k in ("enc1_w", "enc1_b", "enc2_w", "enc2_b", "dec_w", "dec_b")
        }
        rv = resume_state.get("optimizer_state", {}).get("velocities", {})
        velocities = {
            k: np.asarray(rv[k], dtype=np.float64).copy() if k in rv else np.zeros_like(v)
            for k, v in weights.items()
        }
        start_epoch = int(resume_state.get("completed_epoch", 0))
        step_count = int(resume_state.get("optimizer_state", {}).get("step", 0))
        epoch_metrics = list(resume_state.get("epoch_metrics", []))
        if start_epoch > 0:
            rng.random(start_epoch * 100)
    else:
        weights = {
            "enc1_w": rng.normal(0.0, np.sqrt(2.0 / 27.0), size=(ch, 3, 3, 3)),
            "enc1_b": np.zeros((ch,), dtype=np.float64),
            "enc2_w": rng.normal(0.0, np.sqrt(2.0 / (ch * 9.0)), size=(ch, ch, 3, 3)),
            "enc2_b": np.zeros((ch,), dtype=np.float64),
            "dec_w": rng.normal(0.0, np.sqrt(2.0 / (ch * 9.0)), size=(out_ch, ch, 3, 3)),
            "dec_b": np.zeros((out_ch,), dtype=np.float64),
        }
        velocities = {k: np.zeros_like(v) for k, v in weights.items()}
        start_epoch = 0
        step_count = 0
        epoch_metrics = []

    def _encode_mask_targets(
        sample_list: list[dict[str, Any]],
    ) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        mh, mw = SEG_MASK_HW
        x_arr = np.concatenate([s["tensor"] for s in sample_list], axis=0).astype(np.float64)
        fg_t = np.zeros((len(sample_list), mh, mw), dtype=np.float64)
        cls_t = np.zeros((len(sample_list), len(classes), mh, mw), dtype=np.float64)
        for i, samp in enumerate(sample_list):
            ow, oh = max(1, int(samp["orig_width"])), max(1, int(samp["orig_height"]))
            inst_masks, inst_cls = _rasterize_instances_to_masks(
                samp["instances"], class_to_idx, oh, ow
            )
            for m_full, cid in zip(inst_masks, inst_cls, strict=True):
                m_low = cv2.resize(m_full, (mw, mh), interpolation=cv2.INTER_NEAREST) > 0
                fg_t[i, m_low] = 1.0
                cls_t[i, :, m_low] = 0.0
                cls_t[i, cid, m_low] = 1.0
        return x_arr, fg_t, cls_t

    mean_b = channel_mean.reshape(1, 3, 1, 1).astype(np.float64)
    std_b = channel_std.reshape(1, 3, 1, 1).astype(np.float64)
    x_tr_raw, fg_tr, cls_tr = _encode_mask_targets(train_samples)
    x_train_norm = (x_tr_raw - mean_b) / std_b

    x_val_norm = fg_val = cls_val = None
    if val_samples:
        xv_raw, fg_val, cls_val = _encode_mask_targets(val_samples)
        x_val_norm = (xv_raw - mean_b) / std_b

    n_train = max(1, x_train_norm.shape[0])
    bs = max(1, min(batch_size, n_train))
    hw_pixels = float(SEG_MASK_HW[0] * SEG_MASK_HW[1])

    def _loss_and_grads(
        xb: np.ndarray, fgb: np.ndarray, clsb: np.ndarray
    ) -> tuple[float, float, dict[str, np.ndarray]]:
        bn = float(xb.shape[0])
        c1, cols1 = _conv2d_s2_forward(xb, weights["enc1_w"], weights["enc1_b"])
        h1 = np.maximum(0.0, c1)
        c2, cols2 = _conv2d_s2_forward(h1, weights["enc2_w"], weights["enc2_b"])
        h2 = np.maximum(0.0, c2)
        up2 = np.repeat(np.repeat(h2, 2, axis=2), 2, axis=3)
        h_skip = h1 + up2
        logits, cols_dec = _conv2d_3x3_pad1_s1_forward(h_skip, weights["dec_w"], weights["dec_b"])

        fg_p = _sigmoid(logits[:, 0])
        cls_p = _softmax_axis(logits[:, 1:], axis=1)

        bce = -float(
            np.mean(
                fgb * np.log(np.clip(fg_p, 1e-8, 1.0))
                + (1.0 - fgb) * np.log(np.clip(1.0 - fg_p, 1e-8, 1.0))
            )
        )
        # Soft Dice loss on foreground pixels
        inter = np.sum(fg_p * fgb)
        union_sum = np.sum(fg_p) + np.sum(fgb) + 1e-6
        dice_loss = float(1.0 - (2.0 * inter + 1e-6) / union_sum)
        d_dice_fgp = -2.0 * (fgb * union_sum - (2.0 * inter + 1e-6)) / (union_sum**2)
        d_fg_logit = ((fg_p - fgb) / (bn * hw_pixels)) + (d_dice_fgp * fg_p * (1.0 - fg_p))

        pos_pix = max(1.0, float(np.sum(fgb)))
        cls_ce = -float(
            np.sum(fgb[:, None, :, :] * clsb * np.log(np.clip(cls_p, 1e-8, 1.0))) / pos_pix
        )
        d_cls_logit = fgb[:, None, :, :] * (cls_p - clsb) / pos_pix

        d_logits = np.zeros_like(logits)
        d_logits[:, 0] = d_fg_logit
        d_logits[:, 1:] = d_cls_logit

        d_skip, d_dec_w, d_dec_b = _conv2d_3x3_pad1_s1_backward(
            d_logits, cols_dec, h_skip.shape, weights["dec_w"]
        )
        d_up2 = d_skip.reshape(xb.shape[0], ch, 32, 2, 32, 2).sum(axis=(3, 5))
        d_c2 = d_up2 * (c2 > 0.0)
        d_h1_from_c2, d_enc2_w, d_enc2_b = _conv2d_s2_backward(
            d_c2, cols2, h1.shape, weights["enc2_w"]
        )
        d_c1 = (d_skip + d_h1_from_c2) * (c1 > 0.0)
        _dx, d_enc1_w, d_enc1_b = _conv2d_s2_backward(d_c1, cols1, xb.shape, weights["enc1_w"])

        # Compute pixel IoU on foreground for epoch accuracy telemetry
        pred_bin = fg_p >= 0.45
        gt_bin = fgb > 0.5
        pix_inter = float(np.sum(pred_bin & gt_bin))
        pix_union = float(np.sum(pred_bin | gt_bin))
        pix_iou = pix_inter / pix_union if pix_union > 0.0 else 1.0
        grads = {
            "enc1_w": d_enc1_w + l2_reg * weights["enc1_w"],
            "enc1_b": d_enc1_b,
            "enc2_w": d_enc2_w + l2_reg * weights["enc2_w"],
            "enc2_b": d_enc2_b,
            "dec_w": d_dec_w + l2_reg * weights["dec_w"],
            "dec_b": d_dec_b,
        }
        return float(bce + dice_loss + cls_ce), float(pix_iou), grads

    for epoch in range(start_epoch + 1, epochs + 1):
        if rss_check_cb is not None:
            rss_check_cb()
        if deadline_monotonic is not None and time.monotonic() > deadline_monotonic:
            raise TimeoutError(
                f"TRAINING_RUNTIME_BUDGET_EXCEEDED: segmenter stopped before epoch {epoch}"
            )

        perm = rng.permutation(n_train)
        for start in range(0, n_train, bs):
            if deadline_monotonic is not None and time.monotonic() > deadline_monotonic:
                raise TimeoutError(
                    f"TRAINING_RUNTIME_BUDGET_EXCEEDED: segmenter cutoff mid-epoch {epoch}"
                )
            b_idx = perm[start : start + bs]
            _bl, _bi, grads = _loss_and_grads(x_train_norm[b_idx], fg_tr[b_idx], cls_tr[b_idx])
            step_count += 1
            grad_norm = float(np.sqrt(sum(float(np.sum(g * g)) for g in grads.values())))
            norm_scale = min(1.0, 5.0 / max(1e-9, grad_norm))
            for k, grad in grads.items():
                velocities[k] = momentum * velocities[k] - lr * (grad * norm_scale)
                weights[k] = weights[k] + velocities[k]

        t_loss, t_iou, _ = _loss_and_grads(x_train_norm, fg_tr, cls_tr)
        entry: dict[str, Any] = {
            "epoch": epoch,
            "train_loss": round(t_loss, 6),
            "train_accuracy": round(t_iou, 6),
        }
        if x_val_norm is not None and fg_val is not None and cls_val is not None:
            v_loss, v_iou, _ = _loss_and_grads(x_val_norm, fg_val, cls_val)
            entry["val_loss"] = round(v_loss, 6)
            entry["val_accuracy"] = round(v_iou, 6)
        epoch_metrics.append(entry)

        if epoch_checkpoint_cb is not None and (
            epoch % max(1, checkpoint_interval) == 0 or epoch == epochs
        ):
            epoch_checkpoint_cb(
                epoch,
                {k: v.tolist() for k, v in weights.items()},
                {
                    "algorithm": "sgd_momentum",
                    "step": step_count,
                    "velocities": {k: v.tolist() for k, v in velocities.items()},
                },
                epoch_metrics,
            )

    weights_json = {k: v.tolist() for k, v in weights.items()}
    opt_state = {
        "algorithm": "sgd_momentum",
        "step": step_count,
        "velocities": {k: v.tolist() for k, v in velocities.items()},
    }
    return weights_json, epoch_metrics, opt_state


def _compute_ap_from_pr(recalls: np.ndarray, precisions: np.ndarray) -> float:
    if recalls.size == 0:
        return 0.0
    mrec = np.concatenate(([0.0], recalls, [1.0]))
    mpre = np.concatenate(([1.0], precisions, [0.0]))
    for i in range(mpre.size - 1, 0, -1):
        mpre[i - 1] = max(mpre[i - 1], mpre[i])
    idx = np.where(mrec[1:] != mrec[:-1])[0]
    return float(np.sum((mrec[idx + 1] - mrec[idx]) * mpre[idx + 1]))


def _mask_iou(mask_a: np.ndarray, mask_b: np.ndarray) -> float:
    inter = int(np.count_nonzero((mask_a > 0) & (mask_b > 0)))
    if inter == 0:
        return 0.0
    union = int(np.count_nonzero((mask_a > 0) | (mask_b > 0)))
    return float(inter) / float(max(1, union))


def evaluate_spatial_samples(
    samples: list[dict[str, Any]],
    classes: list[str],
    *,
    task_type: str,
    forward_fn: Callable[[np.ndarray], np.ndarray],
    conf_threshold: float = 0.25,
    nms_iou_threshold: float = 0.45,
    mask_threshold: float = 0.45,
) -> dict[str, Any]:
    """
    Evaluate detection or instance-segmentation samples rigorously (`§6.6.4`).
    Mask IoU uses true pixel-level `(intersection / union)`, never bounding-box approximation.
    """
    if not samples:
        return {
            "sample_count": 0,
            "metrics": {
                "sample_count": 0,
                "precision": 0.0,
                "recall": 0.0,
                "f1": 0.0,
                "ap_50": 0.0,
                "ap_75": 0.0,
                "map_50_95": 0.0,
                "count_mae": 0.0,
                "foreign_object_fp_rate": 0.0,
                "abstention_rate": 1.0,
                **(
                    {"mean_mask_iou": 0.0, "mask_iou_method": "pixel_intersection_over_union"}
                    if task_type == "segmentation"
                    else {}
                ),
                "per_class": {},
            },
            "confusion_or_error": {"classes": classes, "matrix": []},
            "latency_benchmark": {"sample_count": 0, "mean_ms": 0.0, "p50_ms": 0.0, "p95_ms": 0.0},
        }

    assert PREPROCESSING_CONTRACTS[DET_SEG_CONTRACT_ID]["input_kind"] == "image_tensor"
    c_count = len(classes)
    class_to_idx = {lbl: idx for idx, lbl in enumerate(classes)}
    conf_mat = np.zeros((c_count, c_count), dtype=np.int64)
    iou_thresholds = [round(0.5 + 0.05 * k, 2) for k in range(10)]

    # Store per-class predictions & gt totals across all samples
    all_preds_by_cls: dict[int, list[dict[str, Any]]] = {i: [] for i in range(c_count)}
    gt_counts_by_cls: dict[int, int] = {i: 0 for i in range(c_count)}
    gt_records: list[dict[str, Any]] = []  # per sample GT items for IoU matching

    latencies_ms: list[float] = []
    abs_count_errors: list[int] = []
    signed_count_errors: list[int] = []
    abstained_images = 0
    total_fp_50 = 0
    total_tp_50 = 0
    total_fn_50 = 0
    total_pred_count = 0
    matched_mask_ious: list[float] = []
    pixel_inter_sum = 0
    pixel_pred_sum = 0
    pixel_gt_sum = 0

    for sample_idx, samp in enumerate(samples):
        bgr = cv2.imread(str(samp["path"]), cv2.IMREAD_COLOR)
        if bgr is None:
            raise ValueError(f"Unable to read evaluation image: {samp['path']}")
        h, w = int(bgr.shape[0]), int(bgr.shape[1])

        t0 = time.perf_counter()
        tensor = preprocess_bgr_by_contract(bgr, DET_SEG_CONTRACT_ID)
        raw_out = forward_fn(tensor)
        if task_type == "detection":
            preds = decode_grid_detector_outputs(
                raw_out,
                w,
                h,
                classes,
                conf_threshold=conf_threshold,
                iou_threshold=nms_iou_threshold,
            )
            pred_masks: list[np.ndarray] = []
            pred_union = np.zeros((h, w), dtype=np.uint8)
        else:
            seg_dec = decode_instance_seg_outputs(
                raw_out,
                w,
                h,
                classes,
                mask_threshold=mask_threshold,
                render_overlay=False,
                bgr=None,
            )
            preds = seg_dec["instances"]
            pred_masks = seg_dec["_instance_masks"]
            pred_union = np.zeros((h, w), dtype=np.uint8)
            for pm in pred_masks:
                pred_union |= (pm > 0).astype(np.uint8)
        latencies_ms.append((time.perf_counter() - t0) * 1000.0)

        if len(preds) == 0:
            abstained_images += 1

        # Load ground-truth targets cleanly
        if task_type == "detection":
            raw_boxes = list(samp.get("spatial_targets", {}).get("boxes", []))
            gt_items = [
                {
                    "class_id": class_to_idx.get(str(b["label"]), 0),
                    "bbox": (float(b["x"]), float(b["y"]), float(b["width"]), float(b["height"])),
                    "matched_at": set(),
                }
                for b in raw_boxes
            ]
        else:
            raw_insts = list(samp.get("spatial_targets", {}).get("instances", []))
            g_masks, g_cls = _rasterize_instances_to_masks(raw_insts, class_to_idx, h, w)
            gt_union = np.zeros((h, w), dtype=np.uint8)
            gt_items = []
            for gm, gc in zip(g_masks, g_cls, strict=True):
                gt_union |= (gm > 0).astype(np.uint8)
                gt_items.append({"class_id": gc, "mask": gm, "matched_at": set()})
            pixel_inter_sum += int(np.count_nonzero((pred_union > 0) & (gt_union > 0)))
            pixel_pred_sum += int(np.count_nonzero(pred_union > 0))
            pixel_gt_sum += int(np.count_nonzero(gt_union > 0))

        for gt in gt_items:
            gt_counts_by_cls[gt["class_id"]] = gt_counts_by_cls.get(gt["class_id"], 0) + 1
        gt_records.append({"gt_items": gt_items})

        abs_count_errors.append(abs(len(preds) - len(gt_items)))
        signed_count_errors.append(len(preds) - len(gt_items))
        total_pred_count += len(preds)

        # Match predictions against GT at IoU=0.50 cleanly for P/R/F1, class confusion, & mask IoU
        used_gt_50: set[int] = set()
        for p_idx, pred in enumerate(preds):
            cls_id = int(pred["class_id"])
            best_iou = 0.0
            best_gt_idx = -1
            for g_idx, gt in enumerate(gt_items):
                if g_idx in used_gt_50:
                    continue
                if task_type == "detection":
                    pb = pred["bbox"]
                    iou_val = _bbox_iou_xywh(
                        (float(pb["x"]), float(pb["y"]), float(pb["width"]), float(pb["height"])),
                        gt["bbox"],
                    )
                else:
                    iou_val = _mask_iou(pred_masks[p_idx], gt["mask"])
                if iou_val > best_iou:
                    best_iou = iou_val
                    best_gt_idx = g_idx

            if best_gt_idx >= 0 and best_iou >= 0.5:
                gt_cls = int(gt_items[best_gt_idx]["class_id"])
                conf_mat[gt_cls, cls_id] += 1
                if gt_cls == cls_id:
                    used_gt_50.add(best_gt_idx)
                    total_tp_50 += 1
                    if task_type == "segmentation":
                        matched_mask_ious.append(best_iou)
                else:
                    total_fp_50 += 1
            else:
                total_fp_50 += 1

            # Store for multi-threshold AP calculation
            all_preds_by_cls.setdefault(cls_id, []).append(
                {
                    "sample_idx": sample_idx,
                    "confidence": float(pred["confidence"]),
                    "bbox": (
                        float(pred["bbox"]["x"]),
                        float(pred["bbox"]["y"]),
                        float(pred["bbox"]["width"]),
                        float(pred["bbox"]["height"]),
                    ),
                    "mask": pred_masks[p_idx] if task_type == "segmentation" else None,
                }
            )

        total_fn_50 += max(0, len(gt_items) - len(used_gt_50))

    # Multi-threshold AP@50, AP@75, mAP@[0.50:0.95] per class
    per_class_out: dict[str, Any] = {}
    ap50_list: list[float] = []
    ap75_list: list[float] = []
    map_list: list[float] = []

    for c_idx, label in enumerate(classes):
        n_gt = gt_counts_by_cls.get(c_idx, 0)
        cls_preds = sorted(
            all_preds_by_cls.get(c_idx, []), key=lambda x: x["confidence"], reverse=True
        )
        ap_per_thresh: dict[float, float] = {}
        tp50_c = 0
        fp50_c = 0
        cls_mask_ious: list[float] = []

        for thresh in iou_thresholds:
            matched_flags = [set() for _ in samples]
            tp_vec = np.zeros(len(cls_preds), dtype=np.float64)
            fp_vec = np.zeros(len(cls_preds), dtype=np.float64)
            for idx_p, cp in enumerate(cls_preds):
                s_idx = int(cp["sample_idx"])
                best_iou = 0.0
                best_g = -1
                for g_i, gt in enumerate(gt_records[s_idx]["gt_items"]):
                    if gt["class_id"] != c_idx or g_i in matched_flags[s_idx]:
                        continue
                    iou_val = (
                        _bbox_iou_xywh(cp["bbox"], gt["bbox"])
                        if task_type == "detection"
                        else _mask_iou(cp["mask"], gt["mask"])
                    )
                    if iou_val > best_iou:
                        best_iou = iou_val
                        best_g = g_i
                if best_g >= 0 and best_iou >= thresh:
                    matched_flags[s_idx].add(best_g)
                    tp_vec[idx_p] = 1.0
                    if thresh == 0.5 and task_type == "segmentation":
                        cls_mask_ious.append(best_iou)
                else:
                    fp_vec[idx_p] = 1.0
            if thresh == 0.5:
                tp50_c = int(np.sum(tp_vec))
                fp50_c = int(np.sum(fp_vec))

            if n_gt > 0 and tp_vec.size > 0:
                cum_tp = np.cumsum(tp_vec)
                cum_fp = np.cumsum(fp_vec)
                rec = cum_tp / float(n_gt)
                prec = cum_tp / np.maximum(1e-9, cum_tp + cum_fp)
                ap_per_thresh[thresh] = _compute_ap_from_pr(rec, prec)
            else:
                ap_per_thresh[thresh] = 0.0

        prec_c = tp50_c / float(tp50_c + fp50_c) if (tp50_c + fp50_c) > 0 else 0.0
        rec_c = tp50_c / float(n_gt) if n_gt > 0 else 0.0
        f1_c = (2.0 * prec_c * rec_c / (prec_c + rec_c)) if (prec_c + rec_c) > 0 else 0.0
        if n_gt > 0:
            ap50_list.append(ap_per_thresh[0.5])
            ap75_list.append(ap_per_thresh[0.75])
            map_list.append(float(np.mean(list(ap_per_thresh.values()))))

        per_class_out[label] = {
            "precision": round(prec_c, 6),
            "recall": round(rec_c, 6),
            "f1": round(f1_c, 6),
            "ap_50": round(ap_per_thresh[0.5], 6),
            "support": n_gt,
            **(
                {"mean_mask_iou": round(float(np.mean(cls_mask_ious)) if cls_mask_ious else 0.0, 6)}
                if task_type == "segmentation"
                else {}
            ),
        }

    overall_prec = (
        total_tp_50 / float(total_tp_50 + total_fp_50) if (total_tp_50 + total_fp_50) > 0 else 0.0
    )
    overall_rec = (
        total_tp_50 / float(total_tp_50 + total_fn_50) if (total_tp_50 + total_fn_50) > 0 else 0.0
    )
    overall_f1 = (
        (2.0 * overall_prec * overall_rec / (overall_prec + overall_rec))
        if (overall_prec + overall_rec) > 0
        else 0.0
    )

    lat_arr = np.asarray(latencies_ms, dtype=np.float64)
    metrics: dict[str, Any] = {
        "sample_count": len(samples),
        "precision": round(overall_prec, 6),
        "recall": round(overall_rec, 6),
        "f1": round(overall_f1, 6),
        # Populate macro_f1/accuracy keys so shared comparison views stay compatible
        "macro_precision": round(overall_prec, 6),
        "macro_recall": round(overall_rec, 6),
        "macro_f1": round(overall_f1, 6),
        "accuracy": round(overall_f1, 6),
        "ap_50": round(float(np.mean(ap50_list)) if ap50_list else 0.0, 6),
        "ap_75": round(float(np.mean(ap75_list)) if ap75_list else 0.0, 6),
        "map_50_95": round(float(np.mean(map_list)) if map_list else 0.0, 6),
        "count_mae": round(float(np.mean(abs_count_errors)), 6),
        "count_bias": round(float(np.mean(signed_count_errors)), 6),
        "foreign_object_fp_rate": round(
            float(total_fp_50) / float(total_pred_count) if total_pred_count > 0 else 0.0, 6
        ),
        "abstention_rate": round(float(abstained_images) / float(len(samples)), 6),
        "per_class": per_class_out,
    }
    if task_type == "segmentation":
        pix_prec = float(pixel_inter_sum) / float(pixel_pred_sum) if pixel_pred_sum > 0 else 0.0
        pix_rec = float(pixel_inter_sum) / float(pixel_gt_sum) if pixel_gt_sum > 0 else 0.0
        pix_f1 = (
            (2.0 * pix_prec * pix_rec / (pix_prec + pix_rec)) if (pix_prec + pix_rec) > 0 else 0.0
        )
        metrics.update(
            {
                "mask_iou_method": "pixel_intersection_over_union",
                "mean_mask_iou": round(
                    float(np.mean(matched_mask_ious)) if matched_mask_ious else 0.0, 6
                ),
                "pixel_precision": round(pix_prec, 6),
                "pixel_recall": round(pix_rec, 6),
                "pixel_f1": round(pix_f1, 6),
            }
        )

    return {
        "sample_count": len(samples),
        "metrics": metrics,
        "confusion_or_error": {
            "classes": classes,
            "matrix": conf_mat.tolist(),
            "iou_threshold": 0.5,
            "true_positives": total_tp_50,
            "false_positives": total_fp_50,
            "false_negatives": total_fn_50,
        },
        "latency_benchmark": {
            "sample_count": len(samples),
            "mean_ms": round(float(np.mean(lat_arr)), 4),
            "p50_ms": round(float(np.percentile(lat_arr, 50)), 4),
            "p95_ms": round(float(np.percentile(lat_arr, 95)), 4),
        },
    }
