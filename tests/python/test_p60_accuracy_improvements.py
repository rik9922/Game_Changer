"""Phase 60: Regression tests for particle, detector, quality, and parity improvements."""

from __future__ import annotations

import hashlib
import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts/benchmarks/run_p60_accuracy_experiments.py"


def _load_p60_mod() -> Any:
    spec = importlib.util.spec_from_file_location("run_p60_accuracy_experiments", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_p60_particle_rollback_vs_adaptive_bimodal_on_shaded_border_spheres() -> None:
    from vision_worker.contracts import JobInputManifestItem
    from vision_worker.particle_inspection import analyze_particle_image

    # Build a synthetic dark-background SEM-like scene where shaded spheres touch the border
    # Keep background >= 44 so mean luminance stays cleanly above the <35 underexposure gate.
    h, w = 240, 320
    bgr = np.full((h, w, 3), 44, dtype=np.uint8)
    centers = [(20, 22, 18), (110, 80, 20), (190, 110, 22), (275, 190, 19), (80, 185, 20)]
    yy, xx = np.mgrid[0:h, 0:w]
    for cx, cy, rad in centers:
        dist2 = (xx - cx) ** 2 + (yy - cy) ** 2
        inside = dist2 <= rad**2
        # Top-lit 3D shading gradient across each sphere (similar to SEM micrographs)
        val = np.clip(90.0 + 145.0 * (1.0 - (yy - (cy - rad)) / float(2 * rad)), 60, 240)
        bgr[inside] = np.stack([val[inside], val[inside], val[inside]], axis=-1).astype(np.uint8)

    ok, enc = cv2.imencode(".png", bgr)
    assert ok
    raw = enc.tobytes()
    manifest = JobInputManifestItem(
        asset_id="shaded_spheres",
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )

    v1 = analyze_particle_image(
        manifest, raw, max_pixels=2_000_000, parameters={"_segmentation_mode": "border_lab_v1"}
    )
    v2 = analyze_particle_image(
        manifest,
        raw,
        max_pixels=2_000_000,
        parameters={"_segmentation_mode": "adaptive_bimodal_v2"},
    )
    assert v1["segmentation_strategy"] == "border_lab_v1"
    assert v2["segmentation_strategy"] == "adaptive_bimodal_v2"
    assert v2["visible_particle_count"] == len(centers)
    assert v1["visible_particle_count"] >= v2["visible_particle_count"]


def test_p60_grid_detector_focal_convergence_beats_p59_baseline(tmp_path: Path) -> None:
    from vision_worker.training_engine import run_training_pipeline

    mod = _load_p60_mod()
    samples, _bgr, _boxes = mod._build_spatial_tier0_samples(tmp_path, problem_type="detection")
    art = tmp_path / "det_p60_test.onnx"
    res = run_training_pipeline(
        {
            "training_job_id": "p60_unit_det",
            "architecture": "compact_grid_detector_onnx",
            "problem_type": "detection",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "dataset_snapshot_sha256": "a" * 64,
            "artifact_path": str(art),
            "hyperparameters": {
                "epochs": 12,
                "batch_size": 2,
                "learning_rate": 0.02,
                "train_augment": False,
                "seed": 42,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
        }
    )
    metrics = res["test_evaluation"]["metrics"]
    ce = res["test_evaluation"]["confusion_or_error"]
    # Regression guard against P59 baseline failure (F1=0.0645, AP50=0.0179, 56 FPs)
    assert float(metrics["ap_50"]) >= 0.75
    assert float(metrics["f1"]) >= 0.50
    assert int(ce["false_positives"]) <= 4


def test_p60_noise_compensated_sharpness_metrics() -> None:
    from vision_worker.quality_restoration import compute_quality_metrics

    yy, xx = np.mgrid[0:128, 0:128]
    tile = (((xx // 16) + (yy // 16)) % 2).astype(np.float32) * 140.0 + 50.0
    clean = cv2.merge([tile, tile, tile]).astype(np.uint8)
    rng = np.random.default_rng(7)
    noisy = np.clip(clean.astype(np.float32) + rng.normal(0.0, 18.0, clean.shape), 0, 255).astype(
        np.uint8
    )

    m_clean = compute_quality_metrics(clean)
    m_noisy = compute_quality_metrics(noisy)
    raw_ratio = float(m_noisy["laplacian_var"]) / float(m_clean["laplacian_var"])
    den_ratio = float(m_noisy["denoised_laplacian_var"]) / float(m_clean["denoised_laplacian_var"])
    assert den_ratio < raw_ratio
    assert float(m_noisy["sharpness_to_noise_ratio"]) < float(m_clean["sharpness_to_noise_ratio"])


def test_p60_cli_parity_smoke(tmp_path: Path) -> None:
    mod = _load_p60_mod()
    out_dir = tmp_path / "p60_parity"
    rc = mod.main(["--experiments", "parity", "--output-dir", str(out_dir)])
    assert rc == 0
    reg = json.loads((out_dir / "p60_experiment_register.json").read_text(encoding="utf-8"))
    exp5 = reg["experiments"]["exp05_parity"]
    assert exp5["tensor_preprocessing_max_diff"] == 0.0
    assert exp5["declarative_pipeline_exact_match"] is True
    assert exp5["live_vs_batch_particle_parity"]["nominal_flow"]["live_batch_count_diff_max"] == 0
    assert (out_dir / "p60_ablation_comparison.csv").is_file()
