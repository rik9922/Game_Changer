"""Automated verification tests for P62 Manufacturing Surface Inspection Task Pack."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
import pytest
from vision_worker.adapters import (
    TASK_PACK_ADAPTER_MAP,
    TRUSTED_ADAPTERS,
    execute_trusted_task_pack,
)
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_inference import LiveInferenceEngine
from vision_worker.manufacturing_inspection import analyze_surface_image

REPO_ROOT = Path(__file__).resolve().parents[2]
VISA_SUBSET = REPO_ROOT / "data" / "external" / "visa" / "extracted_subset"


def _encode_png(bgr: np.ndarray, asset_id: str) -> tuple[JobInputManifestItem, bytes]:
    ok, buf = cv2.imencode(".png", bgr)
    assert ok
    raw = buf.tobytes()
    man = JobInputManifestItem(
        asset_id=asset_id,
        mime_type="image/png",
        sha256=hashlib.sha256(raw).hexdigest(),
        byte_size=len(raw),
    )
    return man, raw


def _make_clean_surface_bgr() -> np.ndarray:
    rng = np.random.default_rng(7)
    base = np.full((320, 320, 3), (185, 190, 192), dtype=np.int16)
    # Fine uniform matte grain gives high Laplacian sharpness variance without discrete defects
    noise = rng.integers(-8, 9, size=(320, 320, 3), dtype=np.int16)
    return np.clip(base + noise, 0, 255).astype(np.uint8)


def _make_scratched_surface_bgr() -> np.ndarray:
    img = _make_clean_surface_bgr()
    cv2.line(img, (80, 90), (225, 210), (25, 35, 210), 6)
    cv2.circle(img, (160, 150), 14, (20, 24, 195), -1)
    return img


def test_p62_manifest_and_adapter_registration() -> None:
    pack_path = REPO_ROOT / "task-packs" / "manufacturing-surface-inspection" / "pack.json"
    manifest = json.loads(pack_path.read_text(encoding="utf-8"))
    assert manifest["id"] == "manufacturing-surface-inspection"
    assert manifest["version"] == "0.1.0"
    assert manifest["domain"] == "manufacturing"
    assert manifest["execution"]["adapter"] == "opencv_surface_anomaly"
    assert manifest["live"]["supports_live_input"] is True
    assert manifest["licence"]["pack"] == "MIT"
    assert TASK_PACK_ADAPTER_MAP["manufacturing-surface-inspection"] == "opencv_surface_anomaly"
    assert "opencv_surface_anomaly" in TRUSTED_ADAPTERS


def test_p62_clean_vs_anomalous_surface_and_scientific_integrity() -> None:
    clean_man, clean_bytes = _encode_png(_make_clean_surface_bgr(), "clean_plate")
    anom_man, anom_bytes = _encode_png(_make_scratched_surface_bgr(), "scratched_plate")

    clean_env = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.1.0",
        [(clean_man, clean_bytes)],
        {"surface_category": "general_bench_surface", "anomaly_threshold": 4.5},
        max_pixels=16_000_000,
        worker_id="py-p62-test",
    )
    assert clean_env.status == "complete"
    assert (
        clean_env.payload["benchmark_status"] == "tier1_public_visa_benchmark_not_factory_qualified"
    )
    assert clean_env.payload["coordinate_space"] == "pixel"
    assert clean_env.payload["abstained"] is False
    clean_item = clean_env.payload["items"][0]
    assert clean_item["is_anomalous"] is False

    anom_env = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.1.0",
        [(anom_man, anom_bytes)],
        {"surface_category": "general_bench_surface", "anomaly_threshold": 4.5},
        max_pixels=16_000_000,
        worker_id="py-p62-test",
    )
    assert anom_env.status == "complete"
    assert anom_env.payload["defect_candidate_count"] >= 1
    assert anom_env.payload["human_review_required"] is True
    assert anom_env.payload["items"][0]["anomaly_score"] > clean_item["anomaly_score"]
    serialized = json.dumps(anom_env.payload).lower()
    assert "particle" not in serialized
    assert "soil" not in serialized
    assert anom_env.payload["defect_candidates"][0]["label"] == "surface_anomaly_candidate"


def test_p62_capture_quality_failures_abstain_never_defect() -> None:
    clean = _make_clean_surface_bgr()
    blurred = cv2.GaussianBlur(clean, (45, 45), 18.0)
    dark = np.clip(clean.astype(np.float32) * 0.05, 0, 255).astype(np.uint8)
    glare = clean.copy()
    glare[:220, :220] = (255, 255, 255)

    for tag, img in (("blur", blurred), ("dark", dark), ("glare", glare)):
        man, raw = _encode_png(img, f"qual_{tag}")
        env = execute_trusted_task_pack(
            "manufacturing-surface-inspection",
            "0.1.0",
            [(man, raw)],
            {},
            max_pixels=16_000_000,
            worker_id="py-p62-test",
        )
        assert env.status == "insufficient_evidence"
        assert env.payload["abstained"] is True
        assert any(
            reason.startswith("CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT")
            for reason in env.payload["abstention_reasons"]
        )
        assert env.payload["defect_candidate_count"] == 0
        assert env.payload["human_review_required"] is True


def test_p62_calibration_planar_mm_and_live_batch_parity() -> None:
    man, raw = _encode_png(_make_scratched_surface_bgr(), "cal_plate")
    batch_cal = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.1.0",
        [(man, raw)],
        {"calibration": {"calibration_profile_id": "cal_p62_10px", "pixels_per_mm": 10.0}},
        max_pixels=16_000_000,
        worker_id="py-p62-test",
    )
    assert batch_cal.payload["coordinate_space"] == "planar_mm"
    cand = batch_cal.payload["items"][0]["defect_candidates"][0]
    assert "width_mm" in cand and cand["width_mm"] > 0
    assert "uncertainty_mm" in cand

    live_engine = LiveInferenceEngine(max_pixels=16_000_000)
    live_res = live_engine.process_frame(
        {
            "session_id": "lsn_p62_unit",
            "seq": 1,
            "task_pack_id": "manufacturing-surface-inspection",
            "task_pack_version": "0.1.0",
            "mime_type": "image/png",
            "parameters": {
                "surface_category": "general_bench_surface",
                "live_tracking": {"enabled": False},
            },
        },
        raw,
    )
    batch_uncal = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.1.0",
        [(man, raw)],
        {"surface_category": "general_bench_surface"},
        max_pixels=16_000_000,
        worker_id="py-p62-test",
    )
    assert live_res["task_pack_id"] == "manufacturing-surface-inspection"
    assert (
        live_res["current_frame"]["anomaly_score"]
        == batch_uncal.payload["items"][0]["anomaly_score"]
    )
    assert (
        live_res["current_frame"]["defect_candidate_count"]
        == batch_uncal.payload["items"][0]["defect_candidate_count"]
    )
    assert (
        len(live_res["current_frame"]["detections"])
        == batch_uncal.payload["items"][0]["defect_candidate_count"]
    )


@pytest.mark.skipif(
    not (VISA_SUBSET / "capsules" / "image_anno.csv").exists()
    or not (VISA_SUBSET / "candle" / "image_anno.csv").exists(),
    reason="Extracted VisA complete subset not present on this machine",
)
def test_p62_real_visa_capsules_candle_mask_gt_zero_and_surface_run() -> None:
    for cat in ("capsules", "candle"):
        anno_csv = VISA_SUBSET / cat / "image_anno.csv"
        with anno_csv.open("r", encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        anom_row = next(r for r in rows if r["label"].lower() != "normal" and r["mask"])
        mask_raw = cv2.imread(str(VISA_SUBSET / anom_row["mask"]), cv2.IMREAD_GRAYSCALE)
        assert mask_raw is not None
        assert int(np.sum(mask_raw > 0)) > 0

        raw_img = (VISA_SUBSET / anom_row["image"]).read_bytes()
        man = JobInputManifestItem(
            asset_id=anom_row["image"],
            mime_type="image/jpeg",
            sha256=hashlib.sha256(raw_img).hexdigest(),
            byte_size=len(raw_img),
        )
        res = analyze_surface_image(
            man, raw_img, max_pixels=16_000_000, parameters={"surface_category": cat}
        )
        assert res["abstained"] is False
        assert res["anomaly_score"] >= 0.0
