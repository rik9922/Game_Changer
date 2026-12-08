from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from vision_worker.dataset_hashing import (
    compare_perceptual_hashes,
    compute_perceptual_hashes,
)


def _write_png(path: Path, img: np.ndarray) -> Path:
    ok = cv2.imwrite(str(path), img)
    assert ok
    return path


def test_perceptual_hash_flags_minor_perturbation_and_distinguishes_unrelated(
    tmp_path: Path,
) -> None:
    base = np.zeros((128, 128, 3), dtype=np.uint8)
    cv2.rectangle(base, (16, 16), (96, 96), (40, 180, 220), -1)
    cv2.circle(base, (64, 64), 24, (220, 50, 30), -1)

    slightly_brightened = np.clip(base.astype(np.int16) + 8, 0, 255).astype(np.uint8)

    different = np.zeros((128, 128, 3), dtype=np.uint8)
    for y in range(128):
        for x in range(128):
            if ((x // 16) + (y // 16)) % 2 == 0:
                different[y, x] = (240, 240, 20)
            else:
                different[y, x] = (20, 20, 200)

    p_base = _write_png(tmp_path / "base.png", base)
    p_near = _write_png(tmp_path / "near.png", slightly_brightened)
    p_diff = _write_png(tmp_path / "diff.png", different)

    h_base = compute_perceptual_hashes(p_base)
    h_near = compute_perceptual_hashes(p_near)
    h_diff = compute_perceptual_hashes(p_diff)

    assert len(h_base["dhash_hex"]) == 16
    assert len(h_base["phash_hex"]) == 16
    assert len(h_base["hsv_hist"]) == 32

    near_cmp = compare_perceptual_hashes(h_base, h_near)
    diff_cmp = compare_perceptual_hashes(h_base, h_diff)

    assert near_cmp["flagged_near_duplicate"] is True
    assert near_cmp["dhash_hamming"] <= 4
    assert "does not guarantee" in near_cmp["heuristic_note"]
    assert diff_cmp["flagged_near_duplicate"] is False
    assert diff_cmp["min_hamming"] > 8
