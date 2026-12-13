from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
import pytest
from vision_worker.training_engine import (
    evaluate_weights_on_samples,
    predict_with_weights,
    run_training_pipeline,
)


def _make_color_sample(
    path: Path,
    bgr_color: tuple[int, int, int],
    stripe_color: tuple[int, int, int],
) -> str:
    img = np.zeros((48, 48, 3), dtype=np.uint8)
    img[:, :] = bgr_color
    img[12:36, 12:36] = stripe_color
    ok = cv2.imwrite(str(path), img)
    assert ok
    return str(path)


def test_training_engine_is_reproducible_and_evaluates_independent_test_split(
    tmp_path: Path,
) -> None:
    specs = [
        ("a1", "train", "quartz", "t1.png", (210, 40, 20), (240, 240, 240)),
        ("a2", "train", "quartz", "t2.png", (200, 50, 25), (235, 235, 235)),
        ("a3", "train", "mica", "t3.png", (20, 190, 40), (30, 30, 30)),
        ("a4", "train", "mica", "t4.png", (25, 180, 45), (35, 35, 35)),
        ("a5", "val", "quartz", "v1.png", (205, 45, 20), (238, 238, 238)),
        ("a6", "val", "mica", "v2.png", (22, 185, 42), (32, 32, 32)),
        ("a7", "test", "quartz", "te1.png", (208, 42, 22), (242, 242, 242)),
        ("a8", "test", "mica", "te2.png", (18, 192, 38), (28, 28, 28)),
    ]
    samples = [
        {
            "asset_id": aid,
            "split": split,
            "label": label,
            "path": _make_color_sample(tmp_path / fname, bg, fg),
        }
        for aid, split, label, fname, bg, fg in specs
    ]

    art1 = tmp_path / "weights1.json"
    art2 = tmp_path / "weights2.json"
    ckpt = tmp_path / "ckpt1.json"

    base_manifest = {
        "architecture": "classical_logreg_features",
        "dataset_snapshot_sha256": "a" * 64,
        "hyperparameters": {
            "seed": 42,
            "epochs": 30,
            "learning_rate": 0.2,
            "train_augment": True,
        },
        "resource_budget": {"max_memory_mb": 4096},
        "samples": samples,
    }

    r1 = run_training_pipeline(
        {**base_manifest, "artifact_path": str(art1), "checkpoint_path": str(ckpt)}
    )
    r2 = run_training_pipeline({**base_manifest, "artifact_path": str(art2)})

    assert r1["artifact_sha256"] == r2["artifact_sha256"]
    assert art1.read_bytes() == art2.read_bytes()
    assert ckpt.is_file()
    assert len(r1["epoch_metrics"]) == 30
    assert r1["test_evaluation"]["metrics"]["accuracy"] == 1.0
    assert r1["peak_rss_mb"] > 0

    mlp_art = tmp_path / "mlp.json"
    r_mlp = run_training_pipeline(
        {
            **base_manifest,
            "architecture": "classical_mlp_features",
            "artifact_path": str(mlp_art),
        }
    )
    assert len(r_mlp["artifact_sha256"]) == 64
    assert r_mlp["test_evaluation"]["metrics"]["accuracy"] == 1.0

    frozen_eval = evaluate_weights_on_samples(
        json.loads(art1.read_text(encoding="utf-8")),
        [s for s in samples if s["split"] == "test"],
    )
    assert frozen_eval["metrics"]["macro_f1"] == 1.0

    pred = predict_with_weights(art1, r1["artifact_sha256"], samples[6]["path"])
    assert pred["predicted_label"] == "quartz"
    assert pred["confidence"] > 0.5
    assert pred["artifact_sha256"] == r1["artifact_sha256"]

    with pytest.raises(ValueError, match="WEIGHT_CHECKSUM_MISMATCH"):
        predict_with_weights(art1, "0" * 64, samples[6]["path"])


def test_p28_onnx_export_parity_ece_calibration_and_prediction(tmp_path: Path) -> None:
    specs = [
        ("a1", "train", "quartz", "t1.png", (210, 40, 20), (240, 240, 240)),
        ("a2", "train", "quartz", "t2.png", (200, 50, 25), (235, 235, 235)),
        ("a3", "train", "mica", "t3.png", (20, 190, 40), (30, 30, 30)),
        ("a4", "train", "mica", "t4.png", (25, 180, 45), (35, 35, 35)),
        ("a5", "val", "quartz", "v1.png", (205, 45, 20), (238, 238, 238)),
        ("a6", "val", "mica", "v2.png", (22, 185, 42), (32, 32, 32)),
        ("a7", "test", "quartz", "te1.png", (208, 42, 22), (242, 242, 242)),
        ("a8", "test", "mica", "te2.png", (18, 192, 38), (28, 28, 28)),
    ]
    samples = [
        {
            "asset_id": aid,
            "split": split,
            "label": label,
            "path": _make_color_sample(tmp_path / fname, bg, fg),
        }
        for aid, split, label, fname, bg, fg in specs
    ]

    for arch, out_name in [
        ("classical_logreg_onnx", "logreg.onnx"),
        ("transfer_mobilenet_onnx", "transfer.onnx"),
    ]:
        onnx_path = tmp_path / out_name
        res = run_training_pipeline(
            {
                "architecture": arch,
                "dataset_snapshot_sha256": "b" * 64,
                "hyperparameters": {"seed": 42, "epochs": 20, "learning_rate": 0.2},
                "resource_budget": {"max_memory_mb": 4096},
                "samples": samples,
                "artifact_path": str(onnx_path),
            }
        )
        assert onnx_path.is_file()
        assert res["input_spec"]["weight_format"] == "onnx"
        assert res["output_spec"]["weight_format"] == "onnx"
        assert res["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
        assert res["validation_metrics"]["onnx_export_parity"]["parity_max_abs_diff"] <= 1e-3
        assert res["peak_rss_mb"] <= 8192.0
        assert "ece" in res["test_evaluation"]["metrics"]
        assert 0.0 <= res["test_evaluation"]["metrics"]["ece"] <= 1.0
        assert len(res["test_evaluation"]["metrics"]["calibration_bins"]) == 10
        assert "val_loss" in res["epoch_metrics"][0]

        pred = predict_with_weights(onnx_path, res["artifact_sha256"], samples[6]["path"])
        assert pred["predicted_label"] == "quartz"
        assert pred["architecture"] == arch
        assert pred["artifact_sha256"] == res["artifact_sha256"]


def test_p32_trainer_rejects_unlabeled_bbox_sha_mismatch_and_leakage(tmp_path: Path) -> None:
    import hashlib

    p1 = Path(_make_color_sample(tmp_path / "p1.png", (210, 40, 20), (240, 240, 240)))
    p2 = Path(_make_color_sample(tmp_path / "p2.png", (20, 190, 40), (30, 30, 30)))
    sha1 = hashlib.sha256(p1.read_bytes()).hexdigest()
    sha2 = hashlib.sha256(p2.read_bytes()).hexdigest()

    base_samples = [
        {
            "asset_id": "a1",
            "split": "train",
            "label": "quartz",
            "path": str(p1),
            "asset_sha256": sha1,
            "annotation_version_id": "annv_1",
            "annotation_payload_sha256": "a" * 64,
            "annotation_type": "classification",
            "acquisition_group_key": "specimen:s1",
        },
        {
            "asset_id": "a2",
            "split": "val",
            "label": "mica",
            "path": str(p2),
            "asset_sha256": sha2,
            "annotation_version_id": "annv_2",
            "annotation_payload_sha256": "b" * 64,
            "annotation_type": "classification",
            "acquisition_group_key": "specimen:s2",
        },
    ]

    manifest_base = {
        "architecture": "classical_logreg_features",
        "dataset_snapshot_sha256": "c" * 64,
        "problem_type": "classification",
        "preprocessing_version": "p18.hsv_spatial_quality.v1",
        "require_snapshot_provenance": True,
        "hyperparameters": {"seed": 42, "epochs": 5},
        "resource_budget": {"max_memory_mb": 4096},
        "artifact_path": str(tmp_path / "out.json"),
    }

    # 1. Refuses 'unlabeled'
    s_unlabeled = [{**base_samples[0], "label": "unlabeled"}, base_samples[1]]
    with pytest.raises(ValueError, match="INVALID_ANNOTATION_LABEL"):
        run_training_pipeline({**manifest_base, "samples": s_unlabeled})

    # 2. Refuses bbox annotation_type in classification trainer
    s_bbox = [{**base_samples[0], "annotation_type": "bbox"}, base_samples[1]]
    with pytest.raises(ValueError, match="UNSUPPORTED_TASK_ANNOTATION_COMBINATION"):
        run_training_pipeline({**manifest_base, "samples": s_bbox})

    # 3. Refuses detection problem_type in classification trainer
    with pytest.raises(ValueError, match="UNSUPPORTED_TASK_ANNOTATION_COMBINATION"):
        run_training_pipeline(
            {**manifest_base, "problem_type": "detection", "samples": base_samples}
        )

    # 4. Refuses missing frozen annotation provenance when required
    s_missing_ann = [
        {k: v for k, v in base_samples[0].items() if k != "annotation_version_id"},
        base_samples[1],
    ]
    with pytest.raises(ValueError, match="MISSING_ANNOTATION_VERSION"):
        run_training_pipeline({**manifest_base, "samples": s_missing_ann})

    # 5. Refuses media SHA-256 tamper on disk
    s_bad_sha = [{**base_samples[0], "asset_sha256": "0" * 64}, base_samples[1]]
    with pytest.raises(ValueError, match="MEDIA_INTEGRITY_MISMATCH"):
        run_training_pipeline({**manifest_base, "samples": s_bad_sha})

    # 6. Refuses cross-split physical acquisition group leakage
    s_leak_grp = [base_samples[0], {**base_samples[1], "acquisition_group_key": "specimen:s1"}]
    with pytest.raises(ValueError, match="DATASET_LEAKAGE_DETECTED"):
        run_training_pipeline({**manifest_base, "samples": s_leak_grp})

    # 7. Refuses cross-split exact duplicate SHA-256
    s_leak_sha = [base_samples[0], {**base_samples[1], "path": str(p1), "asset_sha256": sha1}]
    with pytest.raises(ValueError, match="DATASET_LEAKAGE_DETECTED"):
        run_training_pipeline({**manifest_base, "samples": s_leak_sha})
