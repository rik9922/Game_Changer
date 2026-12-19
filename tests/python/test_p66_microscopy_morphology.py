"""Phase 66 tests for Microscopy & Materials Lab Morphology Task Pack."""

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
from vision_worker.microscopy_morphology import analyze_microscopy_image
from vision_worker.processors import ProcessingError

REPO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = REPO_ROOT / "task-packs" / "microscopy-materials-morphology" / "pack.json"
SEM_ROOT = REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data"


def _encode_png(bgr: np.ndarray) -> tuple[bytes, str]:
    ok, buf = cv2.imencode(".png", bgr)
    assert ok
    raw = bytes(buf)
    return raw, hashlib.sha256(raw).hexdigest()


def _make_bright_on_dark_micrograph() -> tuple[bytes, str]:
    img = np.full((256, 320, 3), 24, dtype=np.uint8)
    for cx, cy, r in [(70, 80, 18), (150, 85, 22), (240, 95, 16), (110, 175, 20), (220, 180, 24)]:
        cv2.circle(img, (cx, cy), r, (218, 222, 225), -1)
    return _encode_png(img)


def _make_dark_on_bright_micrograph() -> tuple[bytes, str]:
    img = np.full((256, 320, 3), 232, dtype=np.uint8)
    for cx, cy, r in [(70, 80, 18), (155, 85, 22), (245, 95, 16), (115, 175, 20), (220, 180, 24)]:
        cv2.circle(img, (cx, cy), r, (48, 56, 62), -1)
    return _encode_png(img)


def test_p66_manifest_and_non_clinical_constraints() -> None:
    assert MANIFEST_PATH.is_file()
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    assert manifest["id"] == "microscopy-materials-morphology"
    assert manifest["version"] == "0.1.0"
    assert manifest["domain"] == "materials"
    assert manifest["execution"]["adapter"] == "opencv_microscopy_morphology"
    assert manifest["licence"]["pack"] == "MIT"
    assert manifest["live"]["supports_live_input"] is True

    # Ensure strictly non-clinical framing (only allowed inside explicit non_goals disclaimers)
    intended_text = " ".join(manifest["intended_use"]).lower()
    for forbidden in ("clinical diagnosis", "patient", "blood smear", "histopathology", "cancer"):
        assert forbidden not in intended_text


def test_p66_auto_polarity_and_morphology_metrics() -> None:
    sem_bytes, sem_sha = _make_bright_on_dark_micrograph()
    bf_bytes, bf_sha = _make_dark_on_bright_micrograph()

    sem_env = execute_trusted_task_pack(
        "microscopy-materials-morphology",
        "0.1.0",
        [
            (
                JobInputManifestItem(
                    asset_id="syn_sem",
                    sha256=sem_sha,
                    mime_type="image/png",
                    byte_size=len(sem_bytes),
                ),
                sem_bytes,
            )
        ],
        {"background_polarity": "auto"},
        max_pixels=2_000_000,
        worker_id="test-p66",
    )
    assert sem_env.status == "complete"
    sem_item = sem_env.payload["items"][0]
    assert sem_item["polarity_used"] == "bright_on_dark"
    assert sem_item["feature_count"] == 5
    summary = sem_env.payload["morphology_summary"]
    assert 0.0 < summary["d10_px"] <= summary["d50_px"] <= summary["d90_px"]
    assert summary["mean_circularity"] >= 0.7
    assert summary["mean_solidity"] >= 0.85
    assert summary["mean_aspect_ratio"] >= 1.0

    bf_res = analyze_microscopy_image(
        JobInputManifestItem(
            asset_id="syn_bf",
            sha256=bf_sha,
            mime_type="image/png",
            byte_size=len(bf_bytes),
        ),
        bf_bytes,
        {"background_polarity": "auto"},
    )
    assert bf_res["polarity_used"] == "dark_on_bright"
    assert bf_res["feature_count"] == 5
    assert bf_res["coordinate_space"] == "pixel"


def test_p66_strict_stage_micrometer_verification_gate() -> None:
    bf_bytes, bf_sha = _make_dark_on_bright_micrograph()
    item_ref = JobInputManifestItem(
        asset_id="cal_bf",
        sha256=bf_sha,
        mime_type="image/png",
        byte_size=len(bf_bytes),
    )

    # Verified stage micrometer unlocks calibrated_um with >= 2.0% uncertainty floor
    verified = analyze_microscopy_image(
        item_ref,
        bf_bytes,
        {
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 1.0,  # clamped up to >= 2.0%
        },
    )
    assert verified["coordinate_space"] == "calibrated_um"
    assert verified["calibration_verified"] is True
    assert verified["morphology_summary"]["uncertainty_pct"] >= 2.0
    assert verified["morphology_summary"]["d50_um"] > 0.0
    first_feat = verified["features"][0]
    assert first_feat["equivalent_diameter_um"] > 0.0
    assert first_feat["uncertainty_um"] >= first_feat["equivalent_diameter_um"] * 0.02 - 1e-3

    # Missing or False stage_micrometer_verified MUST refuse and keep pixel units
    for bad_params in (
        {"stage_micrometer_um_per_px": 0.5},
        {"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": False},
    ):
        refused = analyze_microscopy_image(item_ref, bf_bytes, bad_params)
        assert refused["coordinate_space"] == "pixel"
        assert refused["calibration_verified"] is False
        assert "calibration_refused:unverified_stage_micrometer" in refused["quality_flags"]
        assert "d50_um" not in refused["morphology_summary"]
        assert "equivalent_diameter_um" not in refused["features"][0]


def test_p66_blur_and_dark_frames_abstain() -> None:
    bf_bytes, _ = _make_dark_on_bright_micrograph()
    decoded = cv2.imdecode(np.frombuffer(bf_bytes, np.uint8), cv2.IMREAD_COLOR)
    assert decoded is not None
    blur_bytes, blur_sha = _encode_png(cv2.GaussianBlur(decoded, (0, 0), sigmaX=15.0))
    dark_bytes, dark_sha = _encode_png(np.full((256, 320, 3), 3, dtype=np.uint8))

    for aid, raw, sha in [("blur_1", blur_bytes, blur_sha), ("dark_1", dark_bytes, dark_sha)]:
        res = analyze_microscopy_image(
            JobInputManifestItem(
                asset_id=aid,
                sha256=sha,
                mime_type="image/png",
                byte_size=len(raw),
            ),
            raw,
            {},
        )
        assert res["abstained"] is True
        assert res["feature_count"] == 0
        assert res["capture_quality_verdict"] == "fail"
        assert any(
            r.startswith("CAPTURE_QUALITY_FAIL_NOT_MORPHOLOGY_SAMPLE")
            for r in res["abstention_reasons"]
        )


def test_p66_live_batch_parity_and_non_clinical_output() -> None:
    bf_bytes, bf_sha = _make_dark_on_bright_micrograph()
    params = {
        "background_polarity": "auto",
        "stage_micrometer_um_per_px": 0.5,
        "stage_micrometer_verified": True,
    }
    batch_res = analyze_microscopy_image(
        JobInputManifestItem(
            asset_id="parity_bf",
            sha256=bf_sha,
            mime_type="image/png",
            byte_size=len(bf_bytes),
        ),
        bf_bytes,
        params,
    )

    engine = LiveInferenceEngine(max_pixels=2_000_000)
    live_res = engine.process_frame(
        {
            "schema_version": "live.frame.v1",
            "session_id": "lsn_p66_unit_1",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.1.0",
            "mime_type": "image/png",
        },
        bf_bytes,
        parameters=params,
    )
    assert live_res["coordinate_space"] == "calibrated_um"
    assert live_res["evidence_taxonomy"] == "calibrated_physical"
    cf = live_res["current_frame"]
    assert cf["feature_count"] == batch_res["feature_count"]
    assert cf["morphology_summary"]["d50_px"] == batch_res["morphology_summary"]["d50_px"]
    assert cf["detections"][0]["class_label"] == "morphology_feature"
    assert cf["detections"][0]["measurements"]["unit"] == "um2"

    # Unverified micrometer in live path must refuse and drop back to pixel
    unverified_live = engine.process_frame(
        {
            "schema_version": "live.frame.v1",
            "session_id": "lsn_p66_unit_2",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.1.0",
            "mime_type": "image/png",
        },
        bf_bytes,
        parameters={"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": False},
    )
    assert unverified_live["coordinate_space"] == "pixel"
    assert "calibration_refused:unverified_stage_micrometer" in unverified_live["quality_flags"]


def test_p66_adapter_input_count_and_mime_validation() -> None:
    bf_bytes, bf_sha = _make_dark_on_bright_micrograph()
    too_many = [
        (
            JobInputManifestItem(
                asset_id=f"img_{i}",
                sha256=bf_sha,
                mime_type="image/png",
                byte_size=len(bf_bytes),
            ),
            bf_bytes,
        )
        for i in range(11)
    ]
    with pytest.raises(ProcessingError) as exc_cnt:
        execute_trusted_task_pack(
            "microscopy-materials-morphology",
            "0.1.0",
            too_many,
            {},
            max_pixels=2_000_000,
            worker_id="test-p66",
        )
    assert exc_cnt.value.error_code == "INVALID_INPUT_COUNT"

    bad_mime = [
        (
            JobInputManifestItem(
                asset_id="vid_1",
                sha256=bf_sha,
                mime_type="video/mp4",
                byte_size=len(bf_bytes),
            ),
            bf_bytes,
        )
    ]
    with pytest.raises(ProcessingError) as exc_mime:
        execute_trusted_task_pack(
            "microscopy-materials-morphology",
            "0.1.0",
            bad_mime,
            {},
            max_pixels=2_000_000,
            worker_id="test-p66",
        )
    assert exc_mime.value.error_code == "UNSUPPORTED_INPUT_MIME"


@pytest.mark.skipif(not SEM_ROOT.is_dir(), reason="Zenodo SEM dataset not downloaded locally")
def test_p66_zenodo_sem_holdout_smoke() -> None:
    sem_imgs = sorted(SEM_ROOT.glob("micrographs/HC1/*n.jpg"))
    assert sem_imgs
    raw = sem_imgs[0].read_bytes()
    res = analyze_microscopy_image(
        JobInputManifestItem(
            asset_id="sem_hc1_smoke",
            sha256=hashlib.sha256(raw).hexdigest(),
            mime_type="image/jpeg",
            byte_size=len(raw),
        ),
        raw,
        {"background_polarity": "auto"},
        max_pixels=4_000_000,
    )
    assert res["abstained"] is False
    assert res["polarity_used"] == "bright_on_dark"
    assert res["feature_count"] >= 5
    assert res["morphology_summary"]["d50_px"] > 0.0
