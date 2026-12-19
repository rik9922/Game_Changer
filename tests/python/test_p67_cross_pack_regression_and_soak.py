"""Phase 67 automated regression, licence, cross-pack live isolation & soak tests."""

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
from vision_worker.physical_validation import _compute_repeat_stability, run_bundle_evaluation

REPO_ROOT = Path(__file__).resolve().parents[2]
P67_JSON = (
    REPO_ROOT / "implementation" / "evidence" / "phase-67" / "p67_holdout_audit_and_soak.json"
)


def _encode_png(bgr: np.ndarray) -> tuple[bytes, str]:
    ok, buf = cv2.imencode(".png", bgr)
    assert ok
    raw = bytes(buf)
    return raw, hashlib.sha256(raw).hexdigest()


def _make_sample_png(width: int = 320, height: int = 240) -> tuple[bytes, str]:
    canvas = np.full((height, width, 3), 234, dtype=np.uint8)
    for cx, cy, r in [(75, 80, 18), (165, 85, 22), (245, 95, 16), (125, 175, 20)]:
        cv2.circle(canvas, (cx, cy), r, (48, 56, 62), -1)
    return _encode_png(canvas)


def test_p67_all_task_pack_manifests_licences_and_trusted_execution() -> None:
    manifest_paths = sorted(
        list((REPO_ROOT / "task-packs").glob("*/pack.json"))
        + list((REPO_ROOT / "task-packs").glob("*/versions/*/pack.json"))
    )
    assert len(manifest_paths) >= 6

    sample_bytes, sample_sha = _make_sample_png()
    man = JobInputManifestItem(
        asset_id="p67_manifest_smoke",
        sha256=sample_sha,
        mime_type="image/png",
        byte_size=len(sample_bytes),
    )

    banned_tokens = ("gpl", "agpl", "non-commercial", "cc-by-nc", "ultralytics")
    for mpath in manifest_paths:
        data = json.loads(mpath.read_text(encoding="utf-8"))
        for key in (
            "manifest_version",
            "id",
            "version",
            "display_name",
            "domain",
            "execution",
            "licence",
        ):
            assert key in data, f"{mpath} missing {key}"
        licence_blob = json.dumps(data["licence"]).lower()
        for bad in banned_tokens:
            assert bad not in licence_blob, f"{mpath} violated permissive licence: {bad}"

        if data["id"] == "calibration-check":
            continue

        env = execute_trusted_task_pack(
            str(data["id"]),
            str(data["version"]),
            [(man, sample_bytes)],
            {},
            max_pixels=2_000_000,
            worker_id="p67-manifest-audit",
        )
        assert env.schema_version == "1.0"
        assert env.status in ("complete", "partial", "insufficient_evidence")


def test_p67_cross_pack_live_engine_lru_and_state_isolation() -> None:
    sample_bytes, _ = _make_sample_png()
    engine = LiveInferenceEngine(max_pixels=2_000_000, max_sessions=3)

    packs = [
        ("lsn_1", "particle-inspection", "0.1.0", {}),
        ("lsn_2", "manufacturing-surface-inspection", "0.1.0", {}),
        ("lsn_3", "manufacturing-surface-inspection", "0.2.0", {}),
        (
            "lsn_4",
            "microscopy-materials-morphology",
            "0.1.0",
            {"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": True},
        ),
        ("lsn_5", "baseline-inspection", "0.1.0", {}),
        ("lsn_6", "sample-color-stats", "0.1.0", {}),
    ]

    for idx, (sid, pid, ver, params) in enumerate(packs, start=1):
        res = engine.process_frame(
            {
                "schema_version": "live.frame.v1",
                "session_id": sid,
                "seq": 1,
                "capture_ts_ms": float(time.time() * 1000.0 + idx),
                "task_pack_id": pid,
                "task_pack_version": ver,
                "mime_type": "image/png",
            },
            sample_bytes,
            parameters=params,
        )
        assert res["schema_version"] == "live.result.v1"
        if pid == "microscopy-materials-morphology":
            assert res["coordinate_space"] == "calibrated_um"
        else:
            assert res["coordinate_space"] == "pixel"

        # Bounded session cache never exceeds max_sessions=3
        assert len(engine._sessions) <= 3

    # Re-check unverified micrometer never bleeds from previous calibrated microscopy session
    refused = engine.process_frame(
        {
            "schema_version": "live.frame.v1",
            "session_id": "lsn_unver",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.1.0",
            "mime_type": "image/png",
        },
        sample_bytes,
        parameters={"stage_micrometer_um_per_px": 0.5, "stage_micrometer_verified": False},
    )
    assert refused["coordinate_space"] == "pixel"
    assert "calibration_refused:unverified_stage_micrometer" in refused["quality_flags"]

    for sid, *_rest in packs:
        engine.close_session(sid)
    engine.close_session("lsn_unver")
    assert len(engine._sessions) == 0


def test_p67_dense_microscopy_latency_guard_and_p63_microscopy_repeat_stability(
    tmp_path: Path,
) -> None:
    # 1. Regression guard for adaptive watershed + ROI slicing on dense 1280x960 micrograph
    dense = np.full((960, 1280, 3), 232, dtype=np.uint8)
    for row in range(8):
        for col in range(10):
            cx = 70 + col * 118 + (15 if row % 2 else 0)
            cy = 65 + row * 108
            cv2.circle(dense, (cx, cy), 22, (48, 56, 62), -1)
    dense_bytes, dense_sha = _encode_png(dense)

    t0 = time.perf_counter()
    env = execute_trusted_task_pack(
        "microscopy-materials-morphology",
        "0.1.0",
        [
            (
                JobInputManifestItem(
                    asset_id="dense_micro",
                    sha256=dense_sha,
                    mime_type="image/png",
                    byte_size=len(dense_bytes),
                ),
                dense_bytes,
            )
        ],
        {"background_polarity": "auto"},
        max_pixels=4_000_000,
        worker_id="p67-latency-guard",
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    assert env.status == "complete"
    assert env.payload["feature_count"] == 80
    assert elapsed_ms < 1500.0

    # 2. P63 repeat stability & bundle evaluation forwarding for microscopy-materials-morphology
    rep_stats = _compute_repeat_stability(
        {"spec_1": [{"feature_count": 40}, {"feature_count": 41}]},
        "microscopy-materials-morphology",
    )
    assert rep_stats["multi_repeat_specimens"] == 1
    assert rep_stats["max_count_spread_across_repeats"] == 1
    assert rep_stats["repeat_consistency_rate"] == 1.0

    bundle = tmp_path / "p67_micro_bundle"
    img_dir = bundle / "images"
    img_dir.mkdir(parents=True)
    img_path = img_dir / "micro_01.png"
    img_bytes, img_sha = _make_sample_png()
    img_path.write_bytes(img_bytes)
    (bundle / "calibration_reference_measurements.csv").write_text(
        "specimen_id,reference_mm,measured_mm\n",
        encoding="utf-8",
    )
    (bundle / "particle_ground_truth.csv").write_text(
        "specimen_id,count\n",
        encoding="utf-8",
    )
    (bundle / "manufacturing_defect_ground_truth.csv").write_text(
        "specimen_id,is_anomalous\n",
        encoding="utf-8",
    )
    manifest = {
        "protocol_id": "p63.physical_validation.v1",
        "tier": "tier0_dry_run_fixture",
        "task_pack_id": "microscopy-materials-morphology",
        "task_pack_version": "0.1.0",
        "safety_signoff": True,
        "privacy_consent_verified": True,
        "chain_of_custody": {
            "intake_by": "test-intake",
            "captured_by": "test-capture",
            "measured_by": "test-metrology",
        },
        "calibration_profile": {
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 2.5,
        },
        "specimens": [
            {
                "specimen_id": "spec_m1",
                "acquisition_group_key": "grp_val_1",
                "split": "val",
                "repeat_index": 1,
                "independent_of_model": True,
                "image_relpath": "images/micro_01.png",
                "image_sha256": img_sha,
            },
            {
                "specimen_id": "spec_m2",
                "acquisition_group_key": "grp_test_1",
                "split": "test",
                "repeat_index": 1,
                "independent_of_model": True,
                "image_relpath": "images/micro_01.png",
                "image_sha256": img_sha,
            },
        ],
    }
    (bundle / "physical_capture_manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    bundle_res = run_bundle_evaluation(bundle, allow_dry_run=True)
    assert bundle_res["task_pack_id"] == "microscopy-materials-morphology"
    assert bundle_res["specimen_count"] == 2


@pytest.mark.skipif(not P67_JSON.is_file(), reason="P67 JSON artifact not yet generated")
def test_p67_benchmark_soak_artifact_integrity() -> None:
    data = json.loads(P67_JSON.read_text(encoding="utf-8"))
    assert data["phase"] == "P67"
    assert data["overall_status"] == "PASS"
    assert data["cross_pack_live_soak"]["total_errors"] == 0
    assert data["cross_pack_live_soak"]["clean_shutdown"] is True
    assert data["microscopy_and_utilities_audit"]["live_batch_mismatch_count"] == 0
