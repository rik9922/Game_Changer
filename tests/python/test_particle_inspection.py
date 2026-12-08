from __future__ import annotations

import hashlib

import cv2
from vision_worker.contracts import JobInputManifestItem
from vision_worker.particle_eval import (
    evaluate_synthetic_particle_batches,
    generate_synthetic_particle_scene,
)
from vision_worker.particle_inspection import analyze_particle_image
from vision_worker.processors import dispatch_task_pack


def test_particle_inspection_synthetic_benchmarks_and_abstention() -> None:
    report = evaluate_synthetic_particle_batches()
    assert report["dataset_provenance"]["dataset_type"] == "synthetic_debugging_only"
    assert report["dataset_provenance"]["real_world_validation"] == "NOT_TESTED"
    assert report["negative_abstention_rate"] == 1.0
    assert report["valid_or_abstained_rate"] >= 0.95
    assert report["median_abs_count_error_pct"] <= 5.0
    assert report["mean_instance_iou_bbox_approx"] >= 0.75
    assert report["foreign_object"]["recall"] >= 0.90


def test_particle_inspection_dispatch_and_calibration_modes() -> None:
    img, gt = generate_synthetic_particle_scene(seed=555, scenario="clean_separated")
    ok, png = cv2.imencode(".png", img)
    assert ok
    raw = png.tobytes()
    manifest = JobInputManifestItem(
        asset_id="asset_pt_clean",
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )

    uncal = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        {},
        max_pixels=25_000_000,
        worker_id="py-pt-test",
    )
    assert uncal.status in {"complete", "partial"}
    assert uncal.payload["coordinate_space"] == "pixel"
    assert uncal.payload["abstained"] is False
    assert abs(uncal.payload["visible_particle_count"] - gt["true_total_count"]) <= 2
    assert uncal.payload["foreign_object_count"] == gt["true_foreign_count"]
    assert uncal.execution["algorithm_version"] == "opencv-particle-watershed-0.1"

    cal = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest, raw)],
        {"calibration": {"calibration_profile_id": "cal_10px_mm", "pixels_per_mm": 10.0}},
        max_pixels=25_000_000,
        worker_id="py-pt-test",
    )
    assert cal.payload["coordinate_space"] == "planar_mm"
    assert cal.payload["size_distribution"]["unit"] == "mm"
    assert cal.payload["size_distribution"]["equivalent_diameter_mm"]["median"] > 0

    # Blurred scene strictly abstains -> insufficient_evidence
    blur_img, _ = generate_synthetic_particle_scene(seed=401, scenario="blur_out_of_scope")
    ok_b, png_b = cv2.imencode(".png", blur_img)
    assert ok_b
    raw_b = png_b.tobytes()
    manifest_b = JobInputManifestItem(
        asset_id="asset_pt_blur",
        sha256=hashlib.sha256(raw_b).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw_b),
    )
    abstained_res = dispatch_task_pack(
        "particle-inspection",
        "0.1.0",
        [(manifest_b, raw_b)],
        {},
        max_pixels=25_000_000,
        worker_id="py-pt-test",
    )
    assert abstained_res.status == "insufficient_evidence"
    assert abstained_res.payload["abstained"] is True
    assert abstained_res.payload["visible_particle_count"] == 0
    assert analyze_particle_image(manifest_b, raw_b, max_pixels=25_000_000, parameters={})[
        "abstention_reasons"
    ]
