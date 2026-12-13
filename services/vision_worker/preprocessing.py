"""Canonical image preprocessing and train-only augmentation shared across training & inference."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np

PREPROCESSING_CONTRACTS: dict[str, dict[str, Any]] = {
    "p18.hsv_spatial_quality.v1": {
        "input_kind": "feature_vector",
        "feature_dim": 51,
        "color_space": "bgr_to_hsv_gray",
    },
    "p28.multiscale_transfer_features.v1": {
        "input_kind": "feature_vector",
        "feature_dim": 115,
        "color_space": "bgr_to_hsv_gray_sobel",
    },
    "p35.rgb_tensor_64x64_unit.v1": {
        "input_kind": "image_tensor",
        "layout": "nchw",
        "color_space": "rgb",
        "target_hw": (64, 64),
        "scale": 1.0 / 255.0,
        "mean": (0.0, 0.0, 0.0),
        "std": (1.0, 1.0, 1.0),
    },
    "p35.rgb_tensor_224x224_imagenet.v1": {
        "input_kind": "image_tensor",
        "layout": "nchw",
        "color_space": "rgb",
        "target_hw": (224, 224),
        "scale": 1.0 / 255.0,
        "mean": (0.485, 0.456, 0.406),
        "std": (0.229, 0.224, 0.225),
    },
}


def decode_bounded_bgr_file(
    image_path: str | Path,
    *,
    max_pixels: int = 12_000_000,
) -> np.ndarray:
    """Decode an image file cleanly while bounding oversized rasters for 16 GB unified memory."""
    path = Path(image_path)
    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        raise ValueError(f"Unable to decode image: {path}")
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    if h * w > max_pixels:
        scale = math.sqrt(float(max_pixels) / float(h * w))
        new_w = max(1, int(round(w * scale)))
        new_h = max(1, int(round(h * scale)))
        bgr = cv2.resize(bgr, (new_w, new_h), interpolation=cv2.INTER_AREA)
    return bgr


def preprocess_image_tensor(
    bgr: np.ndarray,
    *,
    resize_hw: tuple[int, int] | list[int] | None = None,
    color_space: str = "rgb",
    scale: float = 1.0 / 255.0,
    mean: tuple[float, float, float] | list[float] | None = None,
    std: tuple[float, float, float] | list[float] | None = None,
    layout: str = "nchw",
) -> np.ndarray:
    """Deterministically convert a BGR raster into an NCHW/NHWC float32 tensor."""
    img = bgr
    if resize_hw is not None and len(resize_hw) == 2:
        th, tw = max(1, int(resize_hw[0])), max(1, int(resize_hw[1]))
        img = cv2.resize(img, (tw, th), interpolation=cv2.INTER_LINEAR)

    cs = color_space.lower()
    if cs == "rgb":
        img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    elif cs == "gray":
        img = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)[:, :, None]

    arr = img.astype(np.float32) * float(scale)
    if mean is not None and std is not None and arr.shape[-1] == len(mean) == len(std):
        mean_arr = np.asarray(mean, dtype=np.float32).reshape((1, 1, len(mean)))
        std_arr = np.asarray(std, dtype=np.float32).reshape((1, 1, len(std)))
        std_arr = np.where(np.abs(std_arr) < 1e-6, 1.0, std_arr)
        arr = (arr - mean_arr) / std_arr

    out = np.transpose(arr, (2, 0, 1))[None, ...] if layout.lower() == "nchw" else arr[None, ...]
    return np.ascontiguousarray(out, dtype=np.float32)


def preprocess_bgr_by_contract(bgr: np.ndarray, contract_id: str) -> np.ndarray:
    """Apply a registered image-tensor contract identically across train & inference."""
    contract = PREPROCESSING_CONTRACTS.get(contract_id)
    if contract is None or contract.get("input_kind") != "image_tensor":
        raise ValueError(f"Unsupported image_tensor preprocessing contract: {contract_id}")
    return preprocess_image_tensor(
        bgr,
        resize_hw=contract["target_hw"],
        color_space=str(contract["color_space"]),
        scale=float(contract["scale"]),
        mean=contract["mean"],
        std=contract["std"],
        layout=str(contract["layout"]),
    )


def augment_bgr_sample_train_only(
    bgr: np.ndarray,
    rng: np.random.Generator,
) -> list[np.ndarray]:
    """Deterministic train-only photometric/mirror augmentation (never used on val/test)."""
    flip_h = cv2.flip(bgr, 1)
    bright_factor = float(rng.uniform(0.92, 1.08))
    bright = np.clip(bgr.astype(np.float32) * bright_factor, 0, 255).astype(np.uint8)
    return [bgr, flip_h, bright]
