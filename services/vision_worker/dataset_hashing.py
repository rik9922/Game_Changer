"""Deterministic classical perceptual hashing and HSV similarity heuristics for P17."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np


def _compute_dhash_hex(gray: np.ndarray) -> str:
    resized = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    diff = resized[:, 1:] > resized[:, :-1]
    bits = 0
    for val in diff.flatten():
        bits = (bits << 1) | int(bool(val))
    return f"{bits:016x}"


def _compute_phash_hex(gray: np.ndarray) -> str:
    resized = cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA).astype(np.float32)
    dct = cv2.dct(resized)
    block = dct[:8, :8]
    ac_values = block.flatten()[1:]
    median = float(np.median(ac_values)) if ac_values.size > 0 else 0.0
    bits = 0
    for val in block.flatten():
        bits = (bits << 1) | (1 if float(val) > median else 0)
    return f"{bits:016x}"


def _compute_hsv_hist(bgr: np.ndarray) -> list[float]:
    hsv = cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)
    h_hist = cv2.calcHist([hsv], [0], None, [16], [0, 180]).flatten().astype(np.float64)
    s_hist = cv2.calcHist([hsv], [1], None, [8], [0, 256]).flatten().astype(np.float64)
    v_hist = cv2.calcHist([hsv], [2], None, [8], [0, 256]).flatten().astype(np.float64)
    combined = np.concatenate([h_hist, s_hist, v_hist])
    norm = float(np.linalg.norm(combined))
    if norm > 0.0:
        combined = combined / norm
    return [round(float(x), 6) for x in combined.tolist()]


def compute_perceptual_hashes(image_path: str | Path) -> dict[str, Any]:
    """Compute dHash, DCT pHash, and 32-bin HSV histogram for an image file."""
    path = Path(image_path)
    if not path.is_file():
        raise FileNotFoundError(f"Image file not found: {path}")

    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        raise ValueError(f"Unable to decode image for perceptual hashing: {path}")

    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    return {
        "dhash_hex": _compute_dhash_hex(gray),
        "phash_hex": _compute_phash_hex(gray),
        "hsv_hist": _compute_hsv_hist(bgr),
        "algorithm_version": "p17.perceptual.v1",
        "width": int(bgr.shape[1]),
        "height": int(bgr.shape[0]),
    }


def hamming_distance_hex(left_hex: str, right_hex: str) -> int:
    """Return Hamming distance between two 16-char hexadecimal 64-bit hashes."""
    return (int(left_hex, 16) ^ int(right_hex, 16)).bit_count()


def compare_perceptual_hashes(
    left: dict[str, Any],
    right: dict[str, Any],
    *,
    hamming_threshold: int = 8,
    hsv_distance_threshold: float = 0.08,
) -> dict[str, Any]:
    """Compare two perceptual signatures. Heuristic review signal, never a 100% guarantee."""
    dhash_dist = hamming_distance_hex(str(left["dhash_hex"]), str(right["dhash_hex"]))
    phash_dist = hamming_distance_hex(str(left["phash_hex"]), str(right["phash_hex"]))

    l_vec = np.asarray(left["hsv_hist"], dtype=np.float64)
    r_vec = np.asarray(right["hsv_hist"], dtype=np.float64)
    denom = float(np.linalg.norm(l_vec) * np.linalg.norm(r_vec))
    cosine_sim = float(np.dot(l_vec, r_vec) / denom) if denom > 0.0 else 0.0
    hsv_dist = max(0.0, round(1.0 - cosine_sim, 6))

    min_hamming = min(dhash_dist, phash_dist)
    flagged = min_hamming <= hamming_threshold or (
        min_hamming <= hamming_threshold + 6 and hsv_dist <= hsv_distance_threshold
    )
    return {
        "dhash_hamming": dhash_dist,
        "phash_hamming": phash_dist,
        "hsv_cosine_distance": hsv_dist,
        "min_hamming": min_hamming,
        "flagged_near_duplicate": bool(flagged),
        "heuristic_note": (
            "Perceptual similarity is a reviewable heuristic and does not guarantee "
            "exhaustive near-duplicate detection."
        ),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Compute P17 perceptual hashes")
    sub = parser.add_subparsers(dest="command", required=True)
    hash_cmd = sub.add_parser("hash", help="Hash a verified original image")
    hash_cmd.add_argument("--input", required=True)

    args = parser.parse_args(argv)
    if args.command == "hash":
        result = compute_perceptual_hashes(args.input)
        print(json.dumps(result))
        return 0
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
