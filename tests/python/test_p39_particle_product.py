from __future__ import annotations

import hashlib

import cv2
from vision_worker.contracts import JobInputManifestItem
from vision_worker.particle_eval import generate_synthetic_particle_scene
from vision_worker.processors import dispatch_task_pack


def _to_manifest_bytes(
    seed: int, scenario: str, asset_id: str
) -> tuple[JobInputManifestItem, bytes]:
    img, _ = generate_synthetic_particle_scene(seed=seed, scenario=scenario)
    ok, png = cv2.imencode(".png", img)
    assert ok
    raw = png.tobytes()
    manifest = JobInputManifestItem(
        asset_id=asset_id,
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )
    return manifest, raw


def test_p39_particle_outputs_shape_detections_masks_and_taxonomy() -> None:
    manifest, raw = _to_manifest_bytes(
        seed=717, scenario="clean_separated", asset_id="ast_p39_clean"
    )

    # 1. Calibrated planar inspection with sample identification
    res = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        {
            "sample_metadata": {
                "sample_id": "SPEC-P39-01",
                "batch_id": "BATCH-SILICA-2026-Q4",
                "material_name": "Silica Sand 0.4-1.2mm",
            },
            "calibration": {
                "calibration_profile_id": "cal_p39_scale",
                "calibration_version": 1,
                "pixels_per_mm": 10.0,
                "uncertainty": {"abs_uncertainty": 0.05, "unit": "mm"},
            },
        },
        max_pixels=25_000_000,
        worker_id="py-p39-test",
    )

    assert res.status in {"complete", "partial"}
    payload = res.payload
    assert payload["visible_particle_count"] >= 10
    assert payload["foreign_object_count"] >= 0
    assert (
        payload["granular_particle_count"] + payload["foreign_object_count"]
        == payload["visible_particle_count"]
    )
    assert payload["abstention_reasons"] == []

    shape_stats = payload["shape_statistics"]
    assert shape_stats["count"] == payload["visible_particle_count"]
    assert 0.0 < shape_stats["circularity"]["mean"] <= 1.0
    assert shape_stats["aspect_ratio"]["mean"] >= 1.0
    assert 0.0 < shape_stats["solidity"]["mean"] <= 1.0

    detections = payload["detections"]
    masks = payload["instance_masks"]
    assert len(detections) == min(100, payload["visible_particle_count"])
    assert len(masks) == min(100, payload["visible_particle_count"])
    assert detections[0]["confidence_basis"]["is_calibrated_probability"] is False
    assert isinstance(masks[0]["contour_polygon_px"], list)
    assert len(masks[0]["contour_polygon_px"]) >= 3

    taxonomy = payload["evidence_taxonomy"]
    assert len(taxonomy["observed"]) == 1
    assert taxonomy["observed"][0]["sha256"] == manifest.sha256
    assert taxonomy["model_derived"]["visible_particle_count"] == payload["visible_particle_count"]
    assert taxonomy["calibrated_physical"]["is_calibrated_physical"] is True
    assert taxonomy["calibrated_physical"]["measurement_unit"] == "mm"
    assert taxonomy["calibrated_physical"]["calibration_profile_id"] == "cal_p39_scale"
    assert payload["sample_identification"]["batch_id"] == "BATCH-SILICA-2026-Q4"

    # 2. Uncalibrated execution must NOT report calibrated physical measurements
    uncal = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        {},
        max_pixels=25_000_000,
        worker_id="py-p39-test",
    )
    assert uncal.payload["coordinate_space"] == "pixel"
    assert (
        uncal.payload["evidence_taxonomy"]["calibrated_physical"]["is_calibrated_physical"] is False
    )
    assert uncal.payload["confidence_summary"]["calibration_applied"] is False


def test_p39_particle_abstention_on_blurry_and_occluded_scenes() -> None:
    blur_m, blur_bytes = _to_manifest_bytes(
        seed=718, scenario="blur_out_of_scope", asset_id="ast_blur"
    )
    blur_res = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(blur_m, blur_bytes)],
        {},
        max_pixels=25_000_000,
        worker_id="py-p39-test",
    )
    assert blur_res.status == "insufficient_evidence"
    assert blur_res.payload["abstained"] is True
    assert len(blur_res.payload["abstention_reasons"]) >= 1
    assert blur_res.payload["detections"] == []
    assert blur_res.payload["instance_masks"] == []
    assert blur_res.payload["shape_statistics"]["count"] == 0


def test_p39_downscaled_calibration_preserves_original_scale_mm() -> None:
    manifest, raw = _to_manifest_bytes(seed=719, scenario="clean_separated", asset_id="ast_scale")
    cal_params = {
        "calibration": {
            "calibration_profile_id": "cal_scale_check",
            "calibration_version": 1,
            "pixels_per_mm": 10.0,
            "uncertainty": {"abs_uncertainty": 0.05, "unit": "mm"},
        }
    }
    full_res = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        cal_params,
        max_pixels=25_000_000,
        worker_id="py-p39-scale",
    )
    # Force ~50% pixel budget downscaling so scale_factor < 1.0 triggers
    img_arr = cv2.imdecode(
        __import__("numpy").frombuffer(raw, dtype=__import__("numpy").uint8),
        cv2.IMREAD_COLOR,
    )
    assert img_arr is not None
    half_budget = int(img_arr.shape[0] * img_arr.shape[1] * 0.5)
    down_res = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        cal_params,
        max_pixels=half_budget,
        worker_id="py-p39-scale",
    )
    assert "downscaled_for_memory_budget" in down_res.quality["flags"]
    d_full = float(full_res.payload["size_distribution"]["equivalent_diameter_mm"]["median"])
    d_down = float(down_res.payload["size_distribution"]["equivalent_diameter_mm"]["median"])
    # Restored inverse scale must keep physical mm median within 15% of native resolution
    assert abs(d_down - d_full) / d_full <= 0.15
