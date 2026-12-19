"""Phase 68 tests for Microscopy v0.2.0 shading-resistant morphology & rollback."""

from __future__ import annotations

import hashlib
import json
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from vision_worker.adapters import execute_trusted_task_pack
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_inference import LiveInferenceEngine
from vision_worker.microscopy_morphology_v2 import analyze_microscopy_image_v2
from vision_worker.processors import ProcessingError

REPO_ROOT = Path(__file__).resolve().parents[2]
V1_MANIFEST = REPO_ROOT / "task-packs" / "microscopy-materials-morphology" / "pack.json"
V2_MANIFEST = (
    REPO_ROOT
    / "task-packs"
    / "microscopy-materials-morphology"
    / "versions"
    / "0.2.0"
    / "pack.json"
)
SEM_ROOT = REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data"


def _encode_png(bgr: np.ndarray) -> tuple[bytes, str]:
    ok, buf = cv2.imencode(".png", bgr)
    assert ok
    raw = bytes(buf)
    return raw, hashlib.sha256(raw).hexdigest()


def _make_vignetted_brightfield() -> tuple[bytes, str]:
    h, w = 384, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist_norm = np.sqrt(((xx - w * 0.5) / (w * 0.5)) ** 2 + ((yy - h * 0.5) / (h * 0.5)) ** 2)
    bg = np.clip(245.0 - 70.0 * (dist_norm**1.35), 145.0, 245.0).astype(np.uint8)
    canvas = np.dstack([bg, bg, bg])
    for cx, cy, r in [
        (72, 74, 18),
        (180, 82, 22),
        (330, 86, 20),
        (445, 76, 17),
        (78, 300, 19),
        (205, 290, 24),
        (345, 298, 21),
        (448, 308, 18),
    ]:
        cv2.circle(canvas, (cx, cy), r, (58, 66, 72), -1)
    return _encode_png(canvas)


def _make_shaded_sem_spheres_with_dark_centers() -> tuple[bytes, str]:
    img = np.full((320, 420, 3), 18, dtype=np.uint8)
    for cx, cy, r in [
        (95, 105, 34),
        (210, 110, 36),
        (325, 105, 32),
        (150, 225, 35),
        (275, 220, 34),
    ]:
        cv2.circle(img, (cx, cy), r, (215, 215, 215), -1)
        # Simulated enclosed dark shadow core on a 3D SEM sphere
        cv2.circle(img, (cx, cy), 10, (25, 25, 25), -1)
    return _encode_png(img)


def test_p68_manifests_coexist_with_distinct_adapters() -> None:
    assert V1_MANIFEST.is_file()
    assert V2_MANIFEST.is_file()
    v1 = json.loads(V1_MANIFEST.read_text(encoding="utf-8"))
    v2 = json.loads(V2_MANIFEST.read_text(encoding="utf-8"))
    assert v1["version"] == "0.1.0"
    assert v1["execution"]["adapter"] == "opencv_microscopy_morphology"
    assert v2["version"] == "0.2.0"
    assert v2["execution"]["adapter"] == "opencv_microscopy_morphology_v2"
    assert v2["licence"]["pack"] == "MIT"
    assert "illumination_flatten" in v2["parameters_schema"]["properties"]
    assert "fill_internal_holes" in v2["parameters_schema"]["properties"]
    assert "auto_min_area" in v2["parameters_schema"]["properties"]


def test_p68_vignetted_brightfield_and_shaded_sem_hole_closing() -> None:
    vig_bytes, vig_sha = _make_vignetted_brightfield()
    env_v2 = execute_trusted_task_pack(
        "microscopy-materials-morphology",
        "0.2.0",
        [
            (
                JobInputManifestItem(
                    asset_id="vig_bf",
                    sha256=vig_sha,
                    mime_type="image/png",
                    byte_size=len(vig_bytes),
                ),
                vig_bytes,
            )
        ],
        {"background_polarity": "auto", "illumination_flatten": True},
        max_pixels=4_000_000,
        worker_id="test-p68",
    )
    assert env_v2.status == "complete"
    assert env_v2.execution["algorithm_version"] == "opencv-microscopy-morphology-0.2"
    assert env_v2.payload["segmentation_mode"] == "shading_resistant_v2"
    assert env_v2.payload["feature_count"] == 8

    # Immutable 0.1.0 rollback remains executable distinctly
    env_v1 = execute_trusted_task_pack(
        "microscopy-materials-morphology",
        "0.1.0",
        [
            (
                JobInputManifestItem(
                    asset_id="vig_bf_rb",
                    sha256=vig_sha,
                    mime_type="image/png",
                    byte_size=len(vig_bytes),
                ),
                vig_bytes,
            )
        ],
        {"background_polarity": "auto"},
        max_pixels=4_000_000,
        worker_id="test-p68",
    )
    assert env_v1.execution["algorithm_version"] == "opencv-microscopy-morphology-0.1"

    # Hole closing keeps shaded 3D spheres intact (5 solid objects, high solidity)
    sem_bytes, sem_sha = _make_shaded_sem_spheres_with_dark_centers()
    sem_res = analyze_microscopy_image_v2(
        JobInputManifestItem(
            asset_id="shaded_sem",
            sha256=sem_sha,
            mime_type="image/png",
            byte_size=len(sem_bytes),
        ),
        sem_bytes,
        {"background_polarity": "auto", "fill_internal_holes": True},
    )
    assert sem_res["polarity_used"] == "bright_on_dark"
    assert sem_res["feature_count"] == 5
    assert sem_res["morphology_summary"]["mean_solidity"] >= 0.9


def test_p68_micrometer_gating_abstention_live_parity_and_validation() -> None:
    vig_bytes, vig_sha = _make_vignetted_brightfield()
    man = JobInputManifestItem(
        asset_id="p68_cal",
        sha256=vig_sha,
        mime_type="image/png",
        byte_size=len(vig_bytes),
    )

    verified = analyze_microscopy_image_v2(
        man,
        vig_bytes,
        {
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 1.0,  # clamped >= 2.0%
        },
    )
    assert verified["coordinate_space"] == "calibrated_um"
    assert verified["morphology_summary"]["uncertainty_pct"] >= 2.0

    refused = analyze_microscopy_image_v2(
        man,
        vig_bytes,
        {"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": False},
    )
    assert refused["coordinate_space"] == "pixel"
    assert "calibration_refused:unverified_stage_micrometer" in refused["quality_flags"]

    decoded = cv2.imdecode(np.frombuffer(vig_bytes, np.uint8), cv2.IMREAD_COLOR)
    assert decoded is not None
    blur_bytes, blur_sha = _encode_png(cv2.GaussianBlur(decoded, (0, 0), sigmaX=15.0))
    dark_bytes, dark_sha = _encode_png(np.full((256, 320, 3), 3, dtype=np.uint8))
    for aid, b, s in [("b", blur_bytes, blur_sha), ("d", dark_bytes, dark_sha)]:
        r = analyze_microscopy_image_v2(
            JobInputManifestItem(asset_id=aid, sha256=s, mime_type="image/png", byte_size=len(b)),
            b,
            {},
        )
        assert r["abstained"] is True
        assert r["feature_count"] == 0

    engine = LiveInferenceEngine(max_pixels=4_000_000)
    live_res = engine.process_frame(
        {
            "schema_version": "live.frame.v1",
            "session_id": "lsn_p68_v2",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.2.0",
            "mime_type": "image/png",
        },
        vig_bytes,
        parameters={"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": True},
    )
    assert live_res["model_version"] == "opencv-microscopy-morphology-v2@0.2.0"
    assert live_res["coordinate_space"] == "calibrated_um"
    assert live_res["current_frame"]["segmentation_mode"] == "shading_resistant_v2"
    assert live_res["current_frame"]["feature_count"] == verified["feature_count"]

    with pytest.raises(ProcessingError) as exc_mime:
        execute_trusted_task_pack(
            "microscopy-materials-morphology",
            "0.2.0",
            [
                (
                    JobInputManifestItem(
                        asset_id="v",
                        sha256=vig_sha,
                        mime_type="video/mp4",
                        byte_size=len(vig_bytes),
                    ),
                    vig_bytes,
                )
            ],
            {},
            max_pixels=2_000_000,
            worker_id="test-p68",
        )
    assert exc_mime.value.error_code == "UNSUPPORTED_INPUT_MIME"


@pytest.mark.skipif(not SEM_ROOT.is_dir(), reason="Zenodo SEM dataset not downloaded locally")
def test_p68_zenodo_sem_hc1_smoke() -> None:
    sem_imgs = sorted(SEM_ROOT.glob("micrographs/HC1/*n.jpg"))
    assert sem_imgs
    raw = sem_imgs[0].read_bytes()
    t0 = time.perf_counter()
    res = analyze_microscopy_image_v2(
        JobInputManifestItem(
            asset_id="sem_v2_smoke",
            sha256=hashlib.sha256(raw).hexdigest(),
            mime_type="image/jpeg",
            byte_size=len(raw),
        ),
        raw,
        {"background_polarity": "auto"},
        max_pixels=4_000_000,
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert res["abstained"] is False
    assert res["segmentation_mode"] == "shading_resistant_v2"
    assert res["feature_count"] >= 5
    assert elapsed_ms < 1500.0
