"""Automated tests for P65 Manufacturing Surface Inspection v0.2.0 (Glare Suppression & Coreset)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import cv2
import numpy as np
from vision_worker.adapters import (
    TASK_PACK_VERSION_ADAPTER_MAP,
    TRUSTED_ADAPTERS,
    execute_trusted_task_pack,
)
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_inference import LiveInferenceEngine
from vision_worker.manufacturing_inspection_v2 import (
    analyze_surface_image_v2,
    compute_glare_suppressed_anomaly_map,
    compute_specular_glare_mask,
    fit_patch_coreset_bank,
    score_with_patch_coreset,
)

REPO_ROOT = Path(__file__).resolve().parents[2]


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


def _make_part_scene(
    cx: int, cy: int, color: tuple[int, int, int] = (45, 165, 55), *, specular: bool = False
) -> np.ndarray:
    rng = np.random.default_rng(31)
    bg = np.full((256, 256, 3), (125, 128, 130), dtype=np.int16)
    noise = rng.integers(-5, 6, size=(256, 256, 3), dtype=np.int16)
    img = np.clip(bg + noise, 0, 255).astype(np.uint8)
    cv2.ellipse(img, (cx, cy), (34, 18), 15.0, 0, 360, color, -1)
    cv2.ellipse(img, (cx, cy), (34, 18), 15.0, 0, 360, (25, 95, 30), 2)
    if specular:
        # Compact specular highlight spot on the glossy part
        cv2.circle(img, (cx - 10, cy - 4), 4, (255, 255, 255), -1)
    return img


def test_p65_v1_immutable_and_v2_adapter_version_routing() -> None:
    v1_pack = json.loads(
        (REPO_ROOT / "task-packs" / "manufacturing-surface-inspection" / "pack.json").read_text(
            encoding="utf-8"
        )
    )
    v2_pack = json.loads(
        (
            REPO_ROOT
            / "task-packs"
            / "manufacturing-surface-inspection"
            / "versions"
            / "0.2.0"
            / "pack.json"
        ).read_text(encoding="utf-8")
    )
    assert v1_pack["version"] == "0.1.0"
    assert v1_pack["execution"]["adapter"] == "opencv_surface_anomaly"
    assert v2_pack["id"] == "manufacturing-surface-inspection"
    assert v2_pack["version"] == "0.2.0"
    assert v2_pack["execution"]["adapter"] == "opencv_surface_coreset_v2"
    assert (
        TASK_PACK_VERSION_ADAPTER_MAP[("manufacturing-surface-inspection", "0.2.0")]
        == "opencv_surface_coreset_v2"
    )
    assert "opencv_surface_coreset_v2" in TRUSTED_ADAPTERS

    man, raw = _encode_png(_make_part_scene(110, 120), "part_v1_v2")
    env_v1 = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.1.0",
        [(man, raw)],
        {},
        max_pixels=16_000_000,
        worker_id="py-p65-test",
    )
    env_v2 = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.2.0",
        [(man, raw)],
        {"glare_suppression": True},
        max_pixels=16_000_000,
        worker_id="py-p65-test",
    )
    assert env_v1.execution["algorithm_version"] == "opencv-surface-anomaly-0.1"
    assert env_v2.execution["algorithm_version"] == "opencv-surface-coreset-v2-0.2"
    assert env_v2.payload["glare_suppression_enabled"] is True


def test_p65_specular_glare_suppression_and_severe_glare_abstention() -> None:
    glossy_part = _make_part_scene(128, 128, specular=True)
    mask = compute_specular_glare_mask(glossy_part)
    assert bool(np.any(mask))

    map_raw, _ = compute_glare_suppressed_anomaly_map(glossy_part, glare_suppression=False)
    map_sup, frac = compute_glare_suppressed_anomaly_map(glossy_part, glare_suppression=True)
    assert frac > 0.0
    assert float(np.max(map_sup[mask])) < float(np.max(map_raw[mask]))

    # Severe washed-out glare must still abstain cleanly
    severe_glare = glossy_part.copy()
    severe_glare[:190, :190] = (255, 255, 255)
    man, raw = _encode_png(severe_glare, "severe_glare")
    res = analyze_surface_image_v2(man, raw, max_pixels=16_000_000, parameters={})
    assert res["abstained"] is True
    assert any(
        r.startswith("CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT") for r in res["abstention_reasons"]
    )
    assert res["defect_candidate_count"] == 0


def test_p65_patch_coreset_translation_invariance_and_live_batch_parity() -> None:
    train_normals = [
        _make_part_scene(80, 90, specular=True),
        _make_part_scene(120, 140, specular=False),
        _make_part_scene(160, 110, specular=True),
    ]
    bank = fit_patch_coreset_bank(train_normals, max_coreset_size=128, seed=42)

    # Same normal green capsule shifted 40px from all training coordinates -> low score
    shifted_normal = _make_part_scene(95, 165, specular=True)
    # Discolored amber capsule -> clear chromaticity anomaly score
    discolored_anom = _make_part_scene(128, 128, color=(35, 125, 220), specular=False)

    sc_norm, _ = score_with_patch_coreset(shifted_normal, bank)
    sc_anom, _ = score_with_patch_coreset(discolored_anom, bank)
    assert sc_anom > sc_norm * 1.4

    man, raw = _encode_png(discolored_anom, "parity_v2")
    batch_env = execute_trusted_task_pack(
        "manufacturing-surface-inspection",
        "0.2.0",
        [(man, raw)],
        {"surface_category": "capsules"},
        max_pixels=16_000_000,
        worker_id="py-p65-test",
    )
    live_engine = LiveInferenceEngine(max_pixels=16_000_000)
    live_out = live_engine.process_frame(
        {
            "session_id": "lsn_p65_unit",
            "seq": 1,
            "task_pack_id": "manufacturing-surface-inspection",
            "task_pack_version": "0.2.0",
            "mime_type": "image/jpeg",
            "parameters": {"surface_category": "capsules", "live_tracking": {"enabled": False}},
        },
        raw,
    )
    assert live_out["model_version"] == "opencv-surface-coreset-v2@0.2.0"
    assert (
        live_out["current_frame"]["anomaly_score"] == batch_env.payload["items"][0]["anomaly_score"]
    )
    assert (
        live_out["current_frame"]["defect_candidate_count"]
        == batch_env.payload["items"][0]["defect_candidate_count"]
    )
