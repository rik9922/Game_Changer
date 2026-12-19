"""Phase 69 unit tests for Frame Suitability Advisor, A/B comparison & P63 microscopy GT."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "services"))

from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.frame_advisor import (  # noqa: E402
    compare_pack_versions,
    compute_frame_suitability,
)
from vision_worker.physical_validation import (  # noqa: E402
    evaluate_microscopy_physical_gt,
    evaluate_p63_readiness,
)


def _encode_png(img: np.ndarray) -> bytes:
    ok, enc = cv2.imencode(".png", img)
    assert ok
    return bytes(enc)


def test_frame_advisor_detects_vignetting_glare_blur_and_dark() -> None:
    # 1. Vignetted brightfield
    h, w = 256, 320
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt(((xx - w * 0.5) / (w * 0.5)) ** 2 + ((yy - h * 0.5) / (h * 0.5)) ** 2)
    bg = np.clip(245.0 - 70.0 * (d**1.35), 145.0, 245.0).astype(np.uint8)
    vig = np.dstack([bg, bg, bg])
    for cx, cy in [(60, 60), (240, 60), (60, 190), (240, 190)]:
        cv2.circle(vig, (cx, cy), 18, (50, 55, 60), -1)
    adv_vig = compute_frame_suitability(
        _encode_png(vig), task_pack_id="microscopy-materials-morphology"
    )
    assert adv_vig["evidence_type"] == "heuristic_capture_advisory"
    assert adv_vig["metrics"]["radial_vignette_delta"] >= 25.0
    assert adv_vig["recommendations"][0]["recommended_version"] == "0.2.0"

    # 2. Specular glare surface
    glare = np.full((240, 320, 3), (95, 100, 105), dtype=np.uint8)
    cv2.circle(glare, (160, 120), 65, (254, 254, 254), -1)
    for x in range(8, 312, 20):
        cv2.line(glare, (x, 0), (x, 240), (70, 75, 80), 1)
    adv_glare = compute_frame_suitability(
        _encode_png(glare), task_pack_id="manufacturing-surface-inspection"
    )
    assert adv_glare["metrics"]["specular_glare_fraction"] >= 0.05
    assert adv_glare["recommendations"][0]["recommended_version"] == "0.2.0"

    # 3. Blur & dark fail gates
    blur = cv2.GaussianBlur(np.full((180, 240, 3), 120, dtype=np.uint8), (15, 15), 5.0)
    assert compute_frame_suitability(_encode_png(blur))["capture_quality_verdict"] == "fail"
    dark = np.full((180, 240, 3), 2, dtype=np.uint8)
    assert compute_frame_suitability(_encode_png(dark))["capture_quality_verdict"] == "fail"


def test_frame_advisor_recommends_v010_rollback_for_dense_bright_on_dark() -> None:
    canvas = np.full((240, 320, 3), 18, dtype=np.uint8)
    # Dense touching bright spheres covering >30% of image and touching borders
    for y in range(20, 230, 44):
        for x in range(20, 310, 44):
            cv2.circle(canvas, (x, y), 24, (205, 205, 205), -1)
    adv = compute_frame_suitability(
        _encode_png(canvas), task_pack_id="microscopy-materials-morphology"
    )
    assert adv["metrics"]["inferred_polarity"] == "bright_on_dark"
    assert adv["recommendations"][0]["recommended_version"] == "0.1.0"


def test_compare_pack_versions_microscopy_and_artifact_integrity() -> None:
    h, w = 256, 320
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt(((xx - w * 0.5) / (w * 0.5)) ** 2 + ((yy - h * 0.5) / (h * 0.5)) ** 2)
    bg = np.clip(245.0 - 70.0 * (d**1.35), 145.0, 245.0).astype(np.uint8)
    vig = np.dstack([bg, bg, bg])
    for cx, cy in [(60, 60), (240, 60), (60, 190), (240, 190)]:
        cv2.circle(vig, (cx, cy), 18, (50, 55, 60), -1)
    raw = _encode_png(vig)
    manifest = JobInputManifestItem(
        asset_id="ast_cmp_1",
        mime_type="image/png",
        sha256=hashlib.sha256(raw).hexdigest(),
        byte_size=len(raw),
    )
    cmp = compare_pack_versions(
        manifest,
        raw,
        "microscopy-materials-morphology",
        "0.1.0",
        "0.2.0",
        {"background_polarity": "dark_on_bright"},
    )
    assert cmp["schema_version"] == "p69.task_pack_version_comparison.v1"
    assert cmp["evidence_type"] == "read_only_side_by_side_comparison"
    assert cmp["version_a"]["task_pack_version"] == "0.1.0"
    assert cmp["version_b"]["task_pack_version"] == "0.2.0"
    assert cmp["version_b"]["segmentation_mode"] == "shading_resistant_v2"
    assert cmp["version_b"]["primary_count"] == 4

    report_path = REPO_ROOT / "implementation/evidence/phase-69/p69_advisor_benchmark.json"
    if report_path.is_file():
        data = json.loads(report_path.read_text(encoding="utf-8"))
        assert data["phase"] == "P69"
        assert len(data["tier1_summaries"]) == 5


def test_p63_microscopy_physical_gt_evaluator_and_readiness() -> None:
    res = evaluate_microscopy_physical_gt(
        [
            {
                "specimen_id": "mic_1",
                "adjudicated_feature_count": "10",
                "reference_d50_um": "20.0",
                "reference_mean_circularity": "0.90",
                "independent_of_model": "true",
            },
            {
                "specimen_id": "mic_2",
                "adjudicated_feature_count": "5",
                "independent_of_model": "true",
            },
        ],
        {
            "mic_1": {
                "abstained": False,
                "coordinate_space": "calibrated_um",
                "feature_count": 12,
                "morphology_summary": {"d50_um": 21.5, "mean_circularity": 0.85},
            },
            "mic_2": {
                "abstained": True,
                "coordinate_space": "pixel",
                "feature_count": 0,
            },
        },
    )
    assert res["evaluated_specimens"] == 2
    assert res["abstained_count"] == 1
    assert res["calibrated_um_specimens"] == 1
    assert res["feature_count_mae"] == 2.0
    assert res["d50_um_mae"] == 1.5
    assert res["circularity_mae"] == 0.05

    readiness = evaluate_p63_readiness(REPO_ROOT)
    assert readiness["p63_a_status"] == "READY"
    assert readiness["checklist"]["templates_present_and_valid"] is True
