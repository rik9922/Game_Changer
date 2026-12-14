from __future__ import annotations

import hashlib
from pathlib import Path

import cv2
import numpy as np
import pytest
from vision_worker.contracts import (
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
    TaskPackPipelineStage,
)
from vision_worker.pipeline import execute_declarative_pipeline
from vision_worker.runtime_providers import ModelCache
from vision_worker.training_engine import (
    ARCHITECTURE_SPECS,
    evaluate_weights_on_samples,
    predict_with_weights,
    run_training_pipeline,
)
from vision_worker.training_p37 import classify_quality_vs_defect_separation


def _make_textured_normal_image(path: Path, seed: int = 0) -> None:
    """Create sharp 128x128 normal surface texture that passes quality gate."""
    rng = np.random.default_rng(100 + seed)
    yy, xx = np.mgrid[0:128, 0:128]
    grid = (((xx // 8) + (yy // 8)) % 2).astype(np.float32) * 50.0 + 110.0
    noise = rng.normal(0.0, 5.0, size=(128, 128)).astype(np.float32)
    b = np.clip(grid + noise, 0, 255).astype(np.uint8)
    g = np.clip(grid + 15.0 + noise, 0, 255).astype(np.uint8)
    r = np.clip(grid + 5.0 + noise, 0, 255).astype(np.uint8)
    img = cv2.merge([b, g, r])
    cv2.imwrite(str(path), img)


def _make_surface_defect_image(path: Path, seed: int = 0) -> None:
    """Create sharp 128x128 surface containing a localized structural anomaly."""
    _make_textured_normal_image(path, seed=seed)
    img = cv2.imread(str(path), cv2.IMREAD_COLOR)
    assert img is not None
    # High-contrast scratch & hot-spot patch anomaly in center-right
    cv2.rectangle(img, (48, 48), (96, 96), (25, 35, 245), -1)
    cv2.line(img, (40, 40), (104, 104), (255, 255, 255), 3)
    cv2.imwrite(str(path), img)


def _make_blurred_dark_capture(path: Path) -> None:
    """Create severely blurred / underexposed capture that fails quality gate."""
    img = np.full((128, 128, 3), 18, dtype=np.uint8)
    cv2.circle(img, (64, 64), 24, (28, 28, 28), -1)
    blurred = cv2.GaussianBlur(img, (31, 31), 12.0)
    cv2.imwrite(str(path), blurred)


def _make_brightness_target_image(path: Path, target_value: float, seed: int = 0) -> None:
    """Create sharp 128x128 image whose foreground color signal monotonically reflects target."""
    rng = np.random.default_rng(200 + seed)
    yy, xx = np.mgrid[0:128, 0:128]
    # Crisp edge checkerboard modulation for sharpness + linear intensity signal from target_value
    checker = (((xx // 6) + (yy // 6)) % 2).astype(np.float32) * 35.0
    base = 40.0 + float(target_value) * 1.6
    noise = rng.normal(0.0, 2.5, size=(128, 128)).astype(np.float32)
    b = np.clip(45.0 + checker + noise, 0, 255).astype(np.uint8)
    g = np.clip(base + checker * 0.5 + noise, 0, 255).astype(np.uint8)
    r = np.clip(base + checker * 0.8 + noise, 0, 255).astype(np.uint8)
    cv2.imwrite(str(path), cv2.merge([b, g, r]))


def test_p37_anomaly_normal_only_training_parity_pipeline_and_quality_separation(
    tmp_path: Path,
) -> None:
    assert "normal_patch_memory_anomaly_onnx" in ARCHITECTURE_SPECS
    spec = ARCHITECTURE_SPECS["normal_patch_memory_anomaly_onnx"]
    assert spec["task_type"] == "anomaly"
    assert spec["feature_extractor"] == "p37.patch_grid_64x64_unit.v1"

    samples: list[dict[str, object]] = []
    # Train: normal ONLY (6 samples)
    for i in range(6):
        p = tmp_path / f"tr_norm_{i}.png"
        _make_textured_normal_image(p, seed=i)
        samples.append(
            {
                "asset_id": f"asset_tr_n_{i}",
                "path": str(p),
                "label": "normal",
                "annotation_type": "anomaly_label",
                "split": "train",
                "acquisition_group_key": f"grp_tr_n_{i}",
            }
        )

    # Val: 2 normal + 2 anomalous
    for i in range(2):
        pn = tmp_path / f"val_norm_{i}.png"
        _make_textured_normal_image(pn, seed=20 + i)
        samples.append(
            {
                "asset_id": f"asset_val_n_{i}",
                "path": str(pn),
                "label": "normal",
                "annotation_type": "anomaly_label",
                "split": "val",
                "acquisition_group_key": f"grp_val_n_{i}",
            }
        )
        pa = tmp_path / f"val_anom_{i}.png"
        _make_surface_defect_image(pa, seed=40 + i)
        samples.append(
            {
                "asset_id": f"asset_val_a_{i}",
                "path": str(pa),
                "label": "anomalous",
                "annotation_type": "anomaly_label",
                "split": "val",
                "acquisition_group_key": f"grp_val_a_{i}",
            }
        )

    # Test: 2 normal + 2 anomalous
    for i in range(2):
        pn = tmp_path / f"test_norm_{i}.png"
        _make_textured_normal_image(pn, seed=60 + i)
        samples.append(
            {
                "asset_id": f"asset_test_n_{i}",
                "path": str(pn),
                "label": "normal",
                "annotation_type": "anomaly_label",
                "split": "test",
                "acquisition_group_key": f"grp_test_n_{i}",
            }
        )
        pa = tmp_path / f"test_anom_{i}.png"
        _make_surface_defect_image(pa, seed=80 + i)
        samples.append(
            {
                "asset_id": f"asset_test_a_{i}",
                "path": str(pa),
                "label": "anomalous",
                "annotation_type": "anomaly_label",
                "split": "test",
                "acquisition_group_key": f"grp_test_a_{i}",
            }
        )

    artifact_path = tmp_path / "anomaly.onnx"
    manifest = {
        "training_job_id": "tjob_p37_anom_1",
        "architecture": "normal_patch_memory_anomaly_onnx",
        "problem_type": "anomaly",
        "preprocessing_version": "p37.patch_grid_64x64_unit.v1",
        "dataset_snapshot_sha256": hashlib.sha256(b"p37-anom-snap").hexdigest(),
        "artifact_path": str(artifact_path),
        "hyperparameters": {"anomaly_quantile": 0.95, "anomaly_abstain_margin": 0.05},
        "samples": samples,
    }

    res = run_training_pipeline(manifest)
    assert res["ok"] is True
    assert res["backend_used"] == "onnxruntime_cpu"
    assert artifact_path.is_file()
    assert res["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
    assert res["validation_metrics"]["auroc"] == 1.0
    assert res["test_evaluation"]["metrics"]["auroc"] == 1.0
    assert res["test_evaluation"]["metrics"]["f1"] >= 0.99

    # §6.7.4 mandatory specification metadata
    spec_meta = res["output_spec"]["model_specification"]
    assert spec_meta["human_review_required"] is True
    for k in (
        "target_variable",
        "training_assumptions",
        "evaluation_method",
        "threshold_selection",
        "uncertainty",
        "failure_modes",
        "abstention_rules",
    ):
        assert k in spec_meta and isinstance(spec_meta[k], str) and len(spec_meta[k]) > 10

    sha = str(res["artifact_sha256"])

    # Normal sample predicts normal
    pred_norm = predict_with_weights(artifact_path, sha, tmp_path / "test_norm_0.png")
    assert pred_norm["task_type"] == "anomaly"
    assert pred_norm["abstained"] is False
    assert pred_norm["predicted_label"] == "normal"
    assert pred_norm["anomaly"]["is_anomalous"] is False

    # Surface defect predicts anomalous + renders heatmap overlay
    pred_anom = predict_with_weights(artifact_path, sha, tmp_path / "test_anom_0.png")
    assert pred_anom["abstained"] is False
    assert pred_anom["predicted_label"] == "anomalous"
    assert pred_anom["anomaly"]["is_anomalous"] is True
    assert isinstance(pred_anom["overlay_png_base64"], str)
    assert len(pred_anom["overlay_png_base64"]) > 30

    # §6.7.2 Capture-quality failure (blurred & dark) must ABSTAIN as capture failure, not defect!
    blur_path = tmp_path / "blur_dark.png"
    _make_blurred_dark_capture(blur_path)
    blur_bgr = cv2.imread(str(blur_path), cv2.IMREAD_COLOR)
    assert blur_bgr is not None
    sep = classify_quality_vs_defect_separation(blur_bgr)
    assert sep["is_capture_quality_failure"] is True
    assert sep["category"] == "capture_quality_failure_not_product_defect"

    pred_blur = predict_with_weights(artifact_path, sha, blur_path)
    assert pred_blur["abstained"] is True
    assert pred_blur["predicted_label"] == "insufficient_evidence"
    assert pred_blur["anomaly"]["is_anomalous"] is False
    assert (
        pred_blur["quality_vs_defect_separation"]["category"]
        == "capture_quality_failure_not_product_defect"
    )
    assert any(
        "CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT" in r for r in pred_blur["abstention_reasons"]
    )

    # Declarative pipeline stage onnx_anomaly exercises full Task Pack execution path
    blur_bytes = blur_path.read_bytes()
    anom_onnx_bytes = artifact_path.read_bytes()
    tp_spec = TaskPackExecutionSpec(
        task_pack_id="tp_p37_anom_pack",
        task_pack_version="1.0.0",
        manifest_sha256="7" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="anom_stage",
                kind="onnx_anomaly",
                params={},
                model_ref={"name": "surface-anomaly-memory", "version": "1"},
            )
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mod_p37_anom",
                name="surface-anomaly-memory",
                version="1",
                framework="onnxruntime",
                architecture="normal_patch_memory_anomaly_onnx",
                preprocessing_version="p37.patch_grid_64x64_unit.v1",
                sha256=sha,
                has_weights=True,
                licence={"model_licence": "workspace-trained"},
            )
        ],
    )
    pipe_res = execute_declarative_pipeline(
        tp_spec,
        [
            (
                JobInputManifestItem(
                    asset_id="asset_blur",
                    sha256=hashlib.sha256(blur_bytes).hexdigest(),
                    mime_type="image/png",
                    byte_size=len(blur_bytes),
                ),
                blur_bytes,
            )
        ],
        {},
        max_pixels=4_000_000,
        worker_id="w_test",
        job_id="j_test_anom",
        onnx_cache=ModelCache(max_models=1),
        model_loader=lambda _art: anom_onnx_bytes,
    )
    assert pipe_res.status == "insufficient_evidence"
    assert pipe_res.payload["anomaly"]["abstained"] is True
    assert (
        pipe_res.payload["anomaly"]["quality_vs_defect_separation"]["category"]
        == "capture_quality_failure_not_product_defect"
    )

    # evaluate_weights_on_samples works cleanly for ONNX anomaly bundle
    ev_out = evaluate_weights_on_samples(
        artifact_path.read_bytes(), [s for s in samples if s["split"] == "test"]
    )
    assert ev_out["metrics"]["auroc"] == 1.0


def test_p37_anomaly_rejects_anomalous_sample_in_train_split(tmp_path: Path) -> None:
    pn = tmp_path / "norm.png"
    pa = tmp_path / "anom.png"
    _make_textured_normal_image(pn, seed=1)
    _make_surface_defect_image(pa, seed=2)

    with pytest.raises(ValueError, match="ANOMALY_TRAIN_SPLIT_CONTAMINATION"):
        run_training_pipeline(
            {
                "training_job_id": "tjob_p37_bad_anom",
                "architecture": "normal_patch_memory_anomaly_onnx",
                "problem_type": "anomaly",
                "dataset_snapshot_sha256": hashlib.sha256(b"bad").hexdigest(),
                "artifact_path": str(tmp_path / "bad.onnx"),
                "samples": [
                    {
                        "asset_id": "a1",
                        "path": str(pn),
                        "label": "normal",
                        "annotation_type": "anomaly_label",
                        "split": "train",
                    },
                    {
                        "asset_id": "a2",
                        "path": str(pa),
                        "label": "anomalous",
                        "annotation_type": "anomaly_label",
                        "split": "train",
                    },
                ],
            }
        )


def test_p37_compact_visual_regressor_training_resume_onnx_parity_and_uncertainty(
    tmp_path: Path,
) -> None:
    assert "compact_visual_regressor_onnx" in ARCHITECTURE_SPECS
    samples: list[dict[str, object]] = []
    train_vals = [10.0, 20.0, 30.0, 40.0, 50.0, 60.0, 70.0, 80.0]
    val_vals = [15.0, 35.0, 55.0, 75.0]
    test_vals = [25.0, 45.0, 65.0]

    for split_name, vals in [("train", train_vals), ("val", val_vals), ("test", test_vals)]:
        for idx, tv in enumerate(vals):
            p = tmp_path / f"{split_name}_{idx}_{int(tv)}.png"
            _make_brightness_target_image(p, tv, seed=idx + int(tv))
            samples.append(
                {
                    "asset_id": f"reg_{split_name}_{idx}",
                    "path": str(p),
                    "label": "moisture_pct",
                    "annotation_type": "regression_target",
                    "numeric_target": tv,
                    "target_variable": "moisture_pct",
                    "target_unit": "%",
                    "split": split_name,
                    "acquisition_group_key": f"grp_reg_{split_name}_{idx}",
                }
            )

    artifact_path = tmp_path / "regressor.onnx"
    ckpt_path = tmp_path / "regressor_ckpt.json"
    snap_sha = hashlib.sha256(b"p37-reg-snap").hexdigest()

    # Step 1: Run partial epochs and resume from checkpoint cleanly
    res1 = run_training_pipeline(
        {
            "training_job_id": "tjob_p37_reg_1",
            "architecture": "compact_visual_regressor_onnx",
            "problem_type": "regression",
            "preprocessing_version": "p35.rgb_tensor_64x64_unit.v1",
            "dataset_snapshot_sha256": snap_sha,
            "artifact_path": str(artifact_path),
            "checkpoint_path": str(ckpt_path),
            "hyperparameters": {
                "seed": 42,
                "epochs": 20,
                "learning_rate": 0.08,
                "l2_reg": 1e-4,
                "conv_channels": 6,
                "checkpoint_interval": 10,
                "regression_range_margin": 0.5,
            },
            "samples": samples,
        }
    )
    assert res1["ok"] is True
    assert ckpt_path.is_file()

    # Resume up to 50 epochs from checkpoint
    res2 = run_training_pipeline(
        {
            "training_job_id": "tjob_p37_reg_2",
            "architecture": "compact_visual_regressor_onnx",
            "problem_type": "regression",
            "preprocessing_version": "p35.rgb_tensor_64x64_unit.v1",
            "dataset_snapshot_sha256": snap_sha,
            "artifact_path": str(artifact_path),
            "checkpoint_path": str(ckpt_path),
            "resume_from_checkpoint_path": str(ckpt_path),
            "hyperparameters": {
                "seed": 42,
                "epochs": 50,
                "learning_rate": 0.08,
                "l2_reg": 1e-4,
                "conv_channels": 6,
                "checkpoint_interval": 10,
                "regression_range_margin": 0.5,
            },
            "samples": samples,
        }
    )
    assert res2["ok"] is True
    assert len(res2["epoch_metrics"]) == 50
    assert res2["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
    assert res2["test_evaluation"]["metrics"]["r2"] > 0.85
    assert res2["test_evaluation"]["metrics"]["mae"] < 8.0
    assert res2["test_evaluation"]["metrics"]["target_variable"] == "moisture_pct"
    assert res2["test_evaluation"]["metrics"]["target_unit"] == "%"

    reg_spec = res2["output_spec"]["model_specification"]
    assert reg_spec["human_review_required"] is True
    assert "±2σ" in reg_spec["uncertainty"]

    sha = str(res2["artifact_sha256"])
    pred = predict_with_weights(artifact_path, sha, tmp_path / "test_1_45.png")
    assert pred["task_type"] == "regression"
    assert pred["abstained"] is False
    assert pred["regression"]["target_variable"] == "moisture_pct"
    assert pred["regression"]["target_unit"] == "%"
    ci = pred["regression"]["uncertainty_interval_95"]
    assert ci[0] <= pred["regression"]["predicted_value"] <= ci[1]

    # Blurred dark capture abstains cleanly on regression too
    blur_path = tmp_path / "reg_blur.png"
    _make_blurred_dark_capture(blur_path)
    pred_blur = predict_with_weights(artifact_path, sha, blur_path)
    assert pred_blur["abstained"] is True
    assert pred_blur["predicted_label"] == "insufficient_evidence"

    # evaluate_weights_on_samples works cleanly for ONNX regression bundle
    ev_out = evaluate_weights_on_samples(
        artifact_path.read_bytes(), [s for s in samples if s["split"] == "test"]
    )
    assert ev_out["metrics"]["r2"] > 0.85

    # Declarative pipeline stage onnx_regressor exercises full Task Pack execution path
    reg_onnx_bytes = artifact_path.read_bytes()
    reg_tp_spec = TaskPackExecutionSpec(
        task_pack_id="tp_p37_reg_pack",
        task_pack_version="1.0.0",
        manifest_sha256="8" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="reg_stage",
                kind="onnx_regressor",
                params={},
                model_ref={"name": "moisture-visual-regressor", "version": "1"},
            )
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mod_p37_reg",
                name="moisture-visual-regressor",
                version="1",
                framework="onnxruntime",
                architecture="compact_visual_regressor_onnx",
                preprocessing_version="p35.rgb_tensor_64x64_unit.v1",
                sha256=sha,
                has_weights=True,
                licence={"model_licence": "workspace-trained"},
            )
        ],
    )
    clear_bytes = (tmp_path / "test_1_45.png").read_bytes()
    pipe_clear = execute_declarative_pipeline(
        reg_tp_spec,
        [
            (
                JobInputManifestItem(
                    asset_id="asset_reg_clear",
                    sha256=hashlib.sha256(clear_bytes).hexdigest(),
                    mime_type="image/png",
                    byte_size=len(clear_bytes),
                ),
                clear_bytes,
            )
        ],
        {},
        max_pixels=4_000_000,
        worker_id="w_test",
        job_id="j_test_reg_clear",
        onnx_cache=ModelCache(max_models=1),
        model_loader=lambda _art: reg_onnx_bytes,
    )
    assert pipe_clear.status == "complete"
    assert pipe_clear.payload["regression"]["target_variable"] == "moisture_pct"
    assert pipe_clear.payload["regression"]["predicted_value"] is not None

    blur_reg_bytes = blur_path.read_bytes()
    pipe_reg_blur = execute_declarative_pipeline(
        reg_tp_spec,
        [
            (
                JobInputManifestItem(
                    asset_id="asset_reg_blur",
                    sha256=hashlib.sha256(blur_reg_bytes).hexdigest(),
                    mime_type="image/png",
                    byte_size=len(blur_reg_bytes),
                ),
                blur_reg_bytes,
            )
        ],
        {},
        max_pixels=4_000_000,
        worker_id="w_test",
        job_id="j_test_reg_blur",
        onnx_cache=ModelCache(max_models=1),
        model_loader=lambda _art: reg_onnx_bytes,
    )
    assert pipe_reg_blur.status == "insufficient_evidence"
    assert pipe_reg_blur.payload["regression"]["abstained"] is True
    assert pipe_reg_blur.payload["regression"]["predicted_value"] is None
