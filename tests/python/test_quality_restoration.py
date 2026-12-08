from __future__ import annotations

import hashlib
from pathlib import Path

import cv2
import numpy as np
from vision_worker.quality_restoration import apply_restoration, assess_image_quality


def _make_sharp_image(path: Path) -> None:
    # Crisp checkerboard pattern -> high Laplacian variance and good contrast
    tile = np.zeros((128, 128, 3), dtype=np.uint8)
    for y in range(0, 128, 8):
        for x in range(0, 128, 8):
            if ((x // 8) + (y // 8)) % 2 == 0:
                tile[y : y + 8, x : x + 8] = (210, 210, 210)
            else:
                tile[y : y + 8, x : x + 8] = (40, 40, 40)
    cv2.imwrite(str(path), tile)


def test_quality_assessment_sharp_vs_blurry_vs_dark_and_overexposed(tmp_path: Path) -> None:
    sharp_path = tmp_path / "sharp.png"
    _make_sharp_image(sharp_path)
    sharp_res = assess_image_quality(sharp_path)
    assert sharp_res["ok"] is True
    assert sharp_res["verdict"] == "pass"
    assert float(sharp_res["metrics"]["laplacian_var"]) > 100.0

    # Blurred version fails or warns sharpness
    sharp_img = cv2.imread(str(sharp_path))
    assert sharp_img is not None
    blur_img = cv2.GaussianBlur(sharp_img, (21, 21), 8.0)
    blur_path = tmp_path / "blur.png"
    cv2.imwrite(str(blur_path), blur_img)
    blur_res = assess_image_quality(blur_path)
    assert blur_res["ok"] is True
    assert blur_res["verdict"] in {"warn", "fail"}
    assert any(w["code"] in {"SEVERE_BLUR", "LOW_SHARPNESS"} for w in blur_res["warnings"])

    # Dark image triggers underexposure failure
    dark_path = tmp_path / "dark.png"
    cv2.imwrite(str(dark_path), np.full((96, 96, 3), 5, dtype=np.uint8))
    dark_res = assess_image_quality(dark_path)
    assert dark_res["ok"] is True
    assert dark_res["verdict"] == "fail"
    assert any(w["code"] == "SEVERE_UNDEREXPOSURE" for w in dark_res["warnings"])

    # Glare / clipped white image
    white_path = tmp_path / "glare.png"
    cv2.imwrite(str(white_path), np.full((96, 96, 3), 252, dtype=np.uint8))
    white_res = assess_image_quality(white_path)
    assert white_res["ok"] is True
    assert white_res["verdict"] == "fail"
    assert any(
        w["code"] in {"SEVERE_OVEREXPOSURE", "SPECULAR_GLARE"} for w in white_res["warnings"]
    )


def test_controlled_restoration_preserves_original_and_reports_deltas(tmp_path: Path) -> None:
    src_path = tmp_path / "noisy.png"
    base = np.full((128, 128, 3), 85, dtype=np.uint8)
    rng = np.random.default_rng(seed=7)
    noise = rng.integers(-25, 26, size=base.shape, dtype=np.int16)
    noisy = np.clip(base.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    cv2.imwrite(str(src_path), noisy)

    orig_sha = hashlib.sha256(src_path.read_bytes()).hexdigest()
    dst_path = tmp_path / "restored.webp"

    res = apply_restoration(
        src_path,
        dst_path,
        operations=["denoise_bilateral", "clahe_contrast"],
        parameters={"bilateral_d": 7, "clip_limit": 2.0},
    )
    assert res["ok"] is True
    assert res["width"] == 128
    assert res["height"] == 128
    assert res["byte_size"] > 0
    assert dst_path.is_file()
    assert len(res["caution_flags"]) >= 2
    assert float(res["after_metrics"]["noise_sigma"]) < float(res["before_metrics"]["noise_sigma"])
    # Strict original immutability
    assert hashlib.sha256(src_path.read_bytes()).hexdigest() == orig_sha

    # Disallowed operation cleanly rejected
    bad_res = apply_restoration(
        src_path, tmp_path / "bad.png", operations=["hallucinate_gan"], parameters={}
    )
    assert bad_res["ok"] is False
    assert bad_res["error_code"] == "UNSUPPORTED_RESTORATION_OP"
