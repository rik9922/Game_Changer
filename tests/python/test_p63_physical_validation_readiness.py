"""Automated tests for P63 Physical Validation Readiness & Independent Ground-Truth Harness."""

from __future__ import annotations

import csv
import hashlib
import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest
from vision_worker.particle_eval import generate_synthetic_particle_scene
from vision_worker.physical_validation import (
    REQUIRED_TEMPLATES,
    PhysicalBundleError,
    compute_cohens_kappa,
    evaluate_calibration_reference_gt,
    evaluate_manufacturing_physical_gt,
    evaluate_p63_readiness,
    evaluate_particle_physical_gt,
    run_bundle_evaluation,
    validate_physical_bundle,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


def _write_clean_surface_png(path: Path) -> bytes:
    rng = np.random.default_rng(19)
    base = np.full((320, 320, 3), (185, 190, 192), dtype=np.int16)
    noise = rng.integers(-8, 9, size=(320, 320, 3), dtype=np.int16)
    img = np.clip(base + noise, 0, 255).astype(np.uint8)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    raw = buf.tobytes()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return raw


def _write_scratched_surface_png(path: Path) -> bytes:
    rng = np.random.default_rng(19)
    base = np.full((320, 320, 3), (185, 190, 192), dtype=np.int16)
    noise = rng.integers(-8, 9, size=(320, 320, 3), dtype=np.int16)
    img = np.clip(base + noise, 0, 255).astype(np.uint8)
    cv2.line(img, (80, 90), (225, 210), (20, 30, 215), 6)
    cv2.circle(img, (160, 150), 14, (20, 24, 195), -1)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    raw = buf.tobytes()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(raw)
    return raw


def _write_particle_dry_run_bundle(bundle_dir: Path) -> tuple[dict[str, Any], int]:
    img, gt = generate_synthetic_particle_scene(seed=555, scenario="clean_separated")
    ok, buf = cv2.imencode(".png", img)
    assert ok
    raw = buf.tobytes()
    img_path = bundle_dir / "images" / "spec_pt_001.png"
    img_path.parent.mkdir(parents=True, exist_ok=True)
    img_path.write_bytes(raw)
    sha = hashlib.sha256(raw).hexdigest()

    manifest = {
        "schema_version": "p63.physical_capture_manifest.v1",
        "protocol_id": "p63.physical_validation.v1",
        "tier": "tier0_dry_run_fixture",
        "domain": "materials",
        "task_pack_id": "particle-inspection",
        "task_pack_version": "0.1.0",
        "chain_of_custody": {
            "intake_by": "op_a",
            "captured_by": "op_b",
            "measured_by": "op_c",
        },
        "safety_signoff": True,
        "privacy_consent_verified": True,
        "calibration_profile": {
            "calibration_profile_id": "cal_dry_run_10px",
            "pixels_per_mm": 10.0,
        },
        "specimens": [
            {
                "specimen_id": "SPEC-PT-001",
                "batch_id": "BATCH-DRY-01",
                "material_name": "synthetic_grain_dry_run",
                "acquisition_group_key": "grp_pt_001",
                "repeat_index": 1,
                "split": "holdout_test",
                "image_relpath": "images/spec_pt_001.png",
                "image_sha256": sha,
                "reference_method": "manual_physical_tally",
                "independent_of_model": True,
            },
            {
                "specimen_id": "SPEC-PT-001",
                "batch_id": "BATCH-DRY-01",
                "material_name": "synthetic_grain_dry_run",
                "acquisition_group_key": "grp_pt_001",
                "repeat_index": 2,
                "split": "holdout_test",
                "image_relpath": "images/spec_pt_001.png",
                "image_sha256": sha,
                "reference_method": "manual_physical_tally",
                "independent_of_model": True,
            },
        ],
    }
    (bundle_dir / "physical_capture_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )

    true_total = int(gt["true_total_count"])
    true_foreign = int(gt["true_foreign_count"])
    with (bundle_dir / "particle_ground_truth.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "specimen_id",
                "batch_id",
                "acquisition_group_key",
                "material_name",
                "rater_a_count",
                "rater_b_count",
                "adjudicated_particle_count",
                "expected_foreign_count",
                "caliper_sample_id",
                "caliper_major_mm",
                "caliper_minor_mm",
                "reference_method",
                "independent_of_model",
                "adjudication_notes",
            ]
        )
        writer.writerow(
            [
                "SPEC-PT-001",
                "BATCH-DRY-01",
                "grp_pt_001",
                "synthetic_grain_dry_run",
                true_total,
                true_total,
                true_total,
                true_foreign,
                "CAL-G1",
                "3.1",
                "2.8",
                "manual_physical_tally",
                "true",
                "Dry-run fixture",
            ]
        )

    with (bundle_dir / "calibration_reference_measurements.csv").open(
        "w", encoding="utf-8", newline=""
    ) as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "calibration_profile_id",
                "target_type",
                "certified_reference_mm",
                "measured_planar_mm",
                "abs_error_mm",
                "reported_uncertainty_mm",
                "rms_reprojection_error_px",
                "device_id",
                "working_distance_cm",
                "verified_by",
            ]
        )
        writer.writerow(
            [
                "cal_dry_run_10px",
                "certified_rule",
                "10.0",
                "10.08",
                "0.08",
                "0.15",
                "0.24",
                "dry_run_cam",
                "28.0",
                "op_c",
            ]
        )
    return manifest, true_total


def test_p63_readiness_and_templates_valid() -> None:
    report = evaluate_p63_readiness(REPO_ROOT)
    assert report["schema_version"] == "p63.readiness_report.v1"
    assert report["p63_a_status"] == "READY"
    assert all(report["checklist"].values())
    assert report["p63_b_status"] == "BLOCKED_BY_EXTERNAL_INPUT"
    assert report["verified_tier2_bundles"] == []

    tpl_dir = REPO_ROOT / "data" / "templates" / "p63"
    for name in REQUIRED_TEMPLATES:
        p = tpl_dir / name
        assert p.is_file()
        if p.suffix == ".json":
            data = json.loads(p.read_text(encoding="utf-8"))
            assert data["protocol_id"] == "p63.physical_validation.v1"
        else:
            header = p.read_text(encoding="utf-8").splitlines()[0].split(",")
            assert "independent_of_model" in header or "certified_reference_mm" in header


def test_p63_dry_run_rejected_without_flag_and_evaluated_with_flag(tmp_path: Path) -> None:
    bundle_dir = tmp_path / "pt_dry_run"
    _write_particle_dry_run_bundle(bundle_dir)

    with pytest.raises(PhysicalBundleError) as exc_info:
        validate_physical_bundle(bundle_dir, allow_dry_run=False)
    assert exc_info.value.code == "DRY_RUN_NOT_TIER2_PHYSICAL"

    out = run_bundle_evaluation(bundle_dir, allow_dry_run=True)
    assert out["evidence_tier"] == "tier0_dry_run_not_physical_validation"
    assert out["specimen_count"] == 2
    assert out["distinct_acquisition_groups"] == 1
    assert out["repeat_stability"]["multi_repeat_specimens"] == 1
    assert out["repeat_stability"]["max_count_spread_across_repeats"] == 0
    assert out["repeat_stability"]["repeat_consistency_rate"] == 1.0
    assert out["particle_eval"]["inter_rater_within_5pct_or_1_rate"] == 1.0
    assert out["particle_eval"]["count_mae"] <= 2.0
    assert out["calibration_eval"]["within_uncertainty_rate"] == 1.0
    assert out["calibration_eval"]["max_abs_error_mm"] == 0.08


def test_p63_manufacturing_dry_run_and_kappa_and_evaluators(tmp_path: Path) -> None:
    bundle_dir = tmp_path / "mfg_dry_run"
    raw_clean = _write_clean_surface_png(bundle_dir / "images" / "clean.png")
    raw_anom = _write_scratched_surface_png(bundle_dir / "images" / "anom.png")

    manifest = {
        "schema_version": "p63.physical_capture_manifest.v1",
        "protocol_id": "p63.physical_validation.v1",
        "tier": "tier0_dry_run_fixture",
        "domain": "manufacturing",
        "task_pack_id": "manufacturing-surface-inspection",
        "task_pack_version": "0.1.0",
        "chain_of_custody": {
            "intake_by": "op_a",
            "captured_by": "op_b",
            "measured_by": "op_c",
        },
        "safety_signoff": True,
        "privacy_consent_verified": True,
        "specimens": [
            {
                "specimen_id": "MFG-001",
                "batch_id": "LOT-1",
                "material_name": "plate_al",
                "acquisition_group_key": "grp_mfg_1",
                "split": "holdout_test",
                "image_relpath": "images/clean.png",
                "image_sha256": hashlib.sha256(raw_clean).hexdigest(),
                "independent_of_model": True,
            },
            {
                "specimen_id": "MFG-002",
                "batch_id": "LOT-1",
                "material_name": "plate_al",
                "acquisition_group_key": "grp_mfg_2",
                "split": "holdout_test",
                "image_relpath": "images/anom.png",
                "image_sha256": hashlib.sha256(raw_anom).hexdigest(),
                "independent_of_model": True,
            },
        ],
    }
    (bundle_dir / "physical_capture_manifest.json").write_text(
        json.dumps(manifest), encoding="utf-8"
    )
    with (bundle_dir / "manufacturing_defect_ground_truth.csv").open(
        "w", encoding="utf-8", newline=""
    ) as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "specimen_id",
                "batch_id",
                "acquisition_group_key",
                "part_category",
                "inspector_a_label",
                "inspector_b_label",
                "adjudicated_label",
                "defect_type",
                "mask_relpath",
                "reference_method",
                "independent_of_model",
                "adjudication_notes",
            ]
        )
        writer.writerow(
            [
                "MFG-001",
                "LOT-1",
                "grp_mfg_1",
                "plate_al",
                "normal",
                "normal",
                "normal",
                "none",
                "",
                "expert_manufacturing_defect_review",
                "true",
                "Clean plate",
            ]
        )
        writer.writerow(
            [
                "MFG-002",
                "LOT-1",
                "grp_mfg_2",
                "plate_al",
                "anomalous",
                "anomalous",
                "anomalous",
                "scratch",
                "",
                "expert_manufacturing_defect_review",
                "true",
                "Visible scratch",
            ]
        )

    res = run_bundle_evaluation(bundle_dir, allow_dry_run=True)
    assert res["manufacturing_eval"]["inspector_cohens_kappa"] == 1.0
    assert res["manufacturing_eval"]["f1"] == 1.0
    assert res["manufacturing_eval"]["normal_fpr"] == 0.0
    assert compute_cohens_kappa(["a", "b", "a", "b"], ["a", "b", "b", "b"]) == 0.5
    assert evaluate_calibration_reference_gt([])["count"] == 0
    assert evaluate_particle_physical_gt([], {})["evaluated_specimens"] == 0
    assert evaluate_manufacturing_physical_gt([], {})["evaluated_specimens"] == 0


def test_p63_custody_leakage_sha_and_circular_gt_guards(tmp_path: Path) -> None:
    bundle_dir = tmp_path / "bad_bundle"
    manifest, _ = _write_particle_dry_run_bundle(bundle_dir)

    # 1. Missing privacy consent
    m_priv = {**manifest, "privacy_consent_verified": False}
    (bundle_dir / "physical_capture_manifest.json").write_text(json.dumps(m_priv), encoding="utf-8")
    with pytest.raises(PhysicalBundleError) as e1:
        validate_physical_bundle(bundle_dir, allow_dry_run=True)
    assert e1.value.code == "CUSTODY_POLICY_VIOLATION"

    # 2. Missing safety signoff
    m_safe = {**manifest, "safety_signoff": False}
    (bundle_dir / "physical_capture_manifest.json").write_text(json.dumps(m_safe), encoding="utf-8")
    with pytest.raises(PhysicalBundleError) as e2:
        validate_physical_bundle(bundle_dir, allow_dry_run=True)
    assert e2.value.code == "CUSTODY_POLICY_VIOLATION"

    # 3. Circular GT violation
    m_circ = json.loads(json.dumps(manifest))
    m_circ["specimens"][0]["independent_of_model"] = False
    (bundle_dir / "physical_capture_manifest.json").write_text(json.dumps(m_circ), encoding="utf-8")
    with pytest.raises(PhysicalBundleError) as e3:
        validate_physical_bundle(bundle_dir, allow_dry_run=True)
    assert e3.value.code == "INDEPENDENT_GT_VIOLATION"

    # 4. SHA-256 mismatch
    m_sha = json.loads(json.dumps(manifest))
    m_sha["specimens"][0]["image_sha256"] = "f" * 64
    (bundle_dir / "physical_capture_manifest.json").write_text(json.dumps(m_sha), encoding="utf-8")
    with pytest.raises(PhysicalBundleError) as e4:
        validate_physical_bundle(bundle_dir, allow_dry_run=True)
    assert e4.value.code == "SHA256_MISMATCH"

    # 5. Cross-split acquisition_group_key leakage
    m_leak = json.loads(json.dumps(manifest))
    dup = dict(m_leak["specimens"][0])
    dup["specimen_id"] = "SPEC-PT-001-DUP"
    dup["split"] = "train"
    m_leak["specimens"].append(dup)
    (bundle_dir / "physical_capture_manifest.json").write_text(json.dumps(m_leak), encoding="utf-8")
    with pytest.raises(PhysicalBundleError) as e5:
        validate_physical_bundle(bundle_dir, allow_dry_run=True)
    assert e5.value.code == "GROUP_LEAKAGE_DETECTED"
