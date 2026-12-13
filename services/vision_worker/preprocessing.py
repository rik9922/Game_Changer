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
    "p36.rgb_tensor_128x128_unit.v1": {
        "input_kind": "image_tensor",
        "layout": "nchw",
        "color_space": "rgb",
        "target_hw": (128, 128),
        "scale": 1.0 / 255.0,
        "mean": (0.0, 0.0, 0.0),
        "std": (1.0, 1.0, 1.0),
    },
    "p37.patch_grid_64x64_unit.v1": {
        "input_kind": "image_tensor",
        "layout": "nchw",
        "color_space": "rgb",
        "target_hw": (64, 64),
        "scale": 1.0 / 255.0,
        "mean": (0.0, 0.0, 0.0),
        "std": (1.0, 1.0, 1.0),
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


def extract_transfer_features_from_bgr(bgr: np.ndarray) -> np.ndarray:
    """Extract 115 multi-scale visual + spatial gradient features from a BGR raster."""
    base = extract_features_from_bgr(bgr)
    bgr_4x4 = cv2.resize(bgr, (4, 4), interpolation=cv2.INTER_AREA).astype(np.float64) / 255.0
    bgr_flat = bgr_4x4.flatten()  # 48 dims
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    gx = cv2.Sobel(gray, cv2.CV_64F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_64F, 0, 1, ksize=3)
    grad_mag = np.sqrt(gx * gx + gy * gy)
    grad_4x4 = (
        cv2.resize(grad_mag, (4, 4), interpolation=cv2.INTER_AREA).flatten().astype(np.float64)
        / 255.0
    )
    return np.concatenate([base, bgr_flat, np.clip(grad_4x4, 0.0, 4.0)])


def extract_features_by_id(bgr: np.ndarray, extractor_id: str) -> np.ndarray:
    if extractor_id == "p28.multiscale_transfer_features.v1":
        return extract_transfer_features_from_bgr(bgr)
    return extract_features_from_bgr(bgr)


def extract_model_input_by_contract(bgr: np.ndarray, extractor_id: str) -> np.ndarray:
    """Shared deterministic extraction for both tabular feature vectors and 4D RGB image tensors."""
    contract = PREPROCESSING_CONTRACTS.get(extractor_id)
    if contract is not None and contract.get("input_kind") == "image_tensor":
        return preprocess_bgr_by_contract(bgr, extractor_id)
    return extract_features_by_id(bgr, extractor_id).reshape(1, -1)


def augment_bgr_sample_train_only(
    bgr: np.ndarray,
    rng: np.random.Generator,
) -> list[np.ndarray]:
    """Deterministic train-only photometric/mirror augmentation (never used on val/test)."""
    flip_h = cv2.flip(bgr, 1)
    bright_factor = float(rng.uniform(0.92, 1.08))
    bright = np.clip(bgr.astype(np.float32) * bright_factor, 0, 255).astype(np.uint8)
    return [bgr, flip_h, bright]
