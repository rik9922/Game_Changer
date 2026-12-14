from __future__ import annotations

import hashlib
from pathlib import Path

import cv2
import numpy as np
import pytest
from vision_worker.training_engine import run_qualification_from_manifest, run_training_pipeline


def _make_quartz_or_pyrite(path: Path, is_quartz: bool, seed: int) -> None:
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:96, 0:96]
    checker = (((xx // 8) + (yy // 8)) % 2).astype(np.float32) * 35.0
    noise = rng.normal(0.0, 4.0, size=(96, 96)).astype(np.float32)
    if is_quartz:
        b = np.clip(50.0 + checker + noise, 0, 255).astype(np.uint8)
        g = np.clip(60.0 + checker + noise, 0, 255).astype(np.uint8)
        r = np.clip(185.0 + checker + noise, 0, 255).astype(np.uint8)
    else:
        b = np.clip(45.0 + checker + noise, 0, 255).astype(np.uint8)
        g = np.clip(185.0 + checker + noise, 0, 255).astype(np.uint8)
        r = np.clip(45.0 + checker + noise, 0, 255).astype(np.uint8)
    cv2.imwrite(str(path), cv2.merge([b, g, r]))


def _make_out_of_scope_gray(path: Path) -> None:
    yy, xx = np.mgrid[0:96, 0:96]
    tex = (((xx // 4) + (yy // 4)) % 2).astype(np.uint8) * 18 + 115
    img = cv2.merge([tex, tex, tex])
    cv2.imwrite(str(path), img)


def _make_blurry_underexposed(path: Path) -> None:
    img = np.full((96, 96, 3), 12, dtype=np.uint8)
    cv2.imwrite(str(path), img)


def test_p38_independent_qualification_robustness_oos_and_gate_failures(tmp_path: Path) -> None:
    samples: list[dict[str, object]] = []
    for split_name, count in [("train", 8), ("val", 4), ("test", 4)]:
        for i in range(count):
            is_q = i % 2 == 0
            p = tmp_path / f"{split_name}_{i}.png"
            _make_quartz_or_pyrite(p, is_q, seed=i + len(split_name) * 31)
            samples.append(
                {
                    "asset_id": f"a_{split_name}_{i}",
                    "path": str(p),
                    "label": "quartz" if is_q else "pyrite",
                    "split": split_name,
                    "acquisition_group_key": f"grp_{split_name}_{i}",
                    "device_label": "iphone_15" if i < count // 2 else "pixel_8",
                }
            )

    art_path = tmp_path / "cls.onnx"
    train_res = run_training_pipeline(
        {
            "training_job_id": "tjob_p38_cls",
            "architecture": "compact_conv_image_onnx",
            "problem_type": "classification",
            "preprocessing_version": "p35.rgb_tensor_64x64_unit.v1",
            "dataset_snapshot_sha256": hashlib.sha256(b"p38-snap").hexdigest(),
            "artifact_path": str(art_path),
            "hyperparameters": {
                "seed": 42,
                "epochs": 25,
                "learning_rate": 0.12,
                "l2_reg": 1e-4,
                "conv_channels": 8,
            },
            "samples": samples,
        }
    )
    assert train_res["ok"] is True
    sha = str(train_res["artifact_sha256"])

    test_samples = [s for s in samples if s["split"] == "test"]
    oos_path = tmp_path / "oos.png"
    _make_out_of_scope_gray(oos_path)
    qf_path = tmp_path / "qf.png"
    _make_blurry_underexposed(qf_path)

    # 1. Passing predeclared thresholds on frozen model + full 7-condition robustness suite
    qual_pass = run_qualification_from_manifest(
        {
            "weights_path": str(art_path),
            "expected_sha256": sha,
            "samples": test_samples,
            "negative_oos_samples": [
                {"asset_id": "oos_1", "path": str(oos_path), "device_label": "pixel_8"}
            ],
            "quality_failure_samples": [
                {"asset_id": "qf_1", "path": str(qf_path), "device_label": "pixel_8"}
            ],
            "thresholds": {
                "min_accuracy": 0.75,
                "min_macro_f1": 0.75,
                "max_false_positive_rate": 0.25,
                "min_robustness_retention": 0.5,
                "min_capture_quality_abstention_rate": 1.0,
            },
            "confidence_threshold": 0.5,
            "run_robustness_suite": True,
        }
    )
    assert qual_pass["ok"] is True
    assert qual_pass["threshold_gate_passed"] is True
    assert qual_pass["blocking_reasons"] == []

    stat = qual_pass["statistical_report"]
    assert len(stat["wilson_ci_95"]) == 2
    assert "iphone_15" in stat["device_stratified"]
    assert "pixel_8" in stat["device_stratified"]
    assert len(stat["risk_coverage_curve"]) == 4
    assert "does NOT establish reliability" in stat["ece_sufficiency_note"]
    assert stat["negative_oos_report"]["sample_count"] == 1

    rob = qual_pass["robustness_report"]
    assert rob["evaluated"] is True
    for cond in (
        "lighting_bright",
        "lighting_dark",
        "defocus_blur",
        "camera_noise",
        "jpeg_compression",
        "distance_scale",
        "perspective_tilt",
    ):
        assert cond in rob["conditions"]
    assert rob["capture_quality_failure_check"]["capture_quality_abstention_rate"] == 1.0

    # 2. Deliberately flipped ground-truth labels trigger failed threshold gate + failure_cases
    mislabeled = [
        {
            **test_samples[0],
            "label": "pyrite" if test_samples[0]["label"] == "quartz" else "quartz",
        }
    ]
    qual_fail = run_qualification_from_manifest(
        {
            "weights_path": str(art_path),
            "expected_sha256": sha,
            "samples": mislabeled,
            "negative_oos_samples": [],
            "quality_failure_samples": [],
            "thresholds": {"min_accuracy": 0.9, "max_false_positive_rate": 0.05},
            "confidence_threshold": 0.5,
            "run_robustness_suite": False,
        }
    )
    assert qual_fail["threshold_gate_passed"] is False
    assert len(qual_fail["failure_cases"]) >= 1
    assert any("ACCURACY_BELOW_THRESHOLD" in r for r in qual_fail["blocking_reasons"])

    # 3. Checksum tamper rejection
    with pytest.raises(ValueError, match="WEIGHT_CHECKSUM_MISMATCH"):
        run_qualification_from_manifest(
            {
                "weights_path": str(art_path),
                "expected_sha256": "0" * 64,
                "samples": test_samples,
                "negative_oos_samples": [],
                "quality_failure_samples": [],
                "thresholds": {},
            }
        )

    # 4. Selective risk-coverage & quality-abstention guard: quality-rejected dark sample
    # still leaves clean curve intact while strict threshold calibration rejects model_abstained
    from vision_worker.evaluation_p38 import _evaluate_sample_predictions

    seg_none_stats = _evaluate_sample_predictions(
        test_samples[:2],
        task_type="segmentation",
        classes=["quartz", "pyrite"],
        predict_bgr_fn=lambda _bgr, _is_qf=False: {
            "predicted_label": "quartz",
            "confidence": 0.92,
            "abstained": False,
            "segmentation": None,
        },
        confidence_threshold=0.5,
        max_pixels=262144,
    )
    assert seg_none_stats["sample_count"] == 2
    assert seg_none_stats["risk_coverage_curve"][-1]["accepted_count"] == 2

    abstain_stats = _evaluate_sample_predictions(
        test_samples[:2],
        task_type="classification",
        classes=["quartz", "pyrite"],
        predict_bgr_fn=lambda _bgr, _is_qf=False: {
            "predicted_label": "quartz",
            "confidence": 0.96,
            "abstained": True,
        },
        confidence_threshold=0.5,
        max_pixels=262144,
    )
    assert abstain_stats["risk_coverage_curve"][0]["accepted_count"] == 0
