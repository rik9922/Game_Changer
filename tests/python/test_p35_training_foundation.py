from __future__ import annotations

import hashlib
import json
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
from vision_worker.pipeline import (
    PipelineState,
    _adapt_tensor_to_onnx_input,
    execute_declarative_pipeline,
)
from vision_worker.preprocessing import preprocess_bgr_by_contract
from vision_worker.runtime_providers import ModelCache
from vision_worker.training_engine import (
    ARCHITECTURE_SPECS,
    predict_with_weights,
    run_training_pipeline,
)


def _write_synthetic_patch(path: Path, color_bgr: tuple[int, int, int], seed: int) -> str:
    rng = np.random.default_rng(seed)
    img = np.zeros((72, 72, 3), dtype=np.uint8)
    img[:, :] = color_bgr
    noise = rng.integers(-8, 9, size=img.shape, dtype=np.int16)
    noisy = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
    cv2.circle(noisy, (36, 36), 14, (230, 230, 230), -1)
    assert cv2.imwrite(str(path), noisy)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _build_split_samples(tmp_path: Path) -> list[dict[str, str]]:
    samples: list[dict[str, str]] = []
    specs = [
        ("quartz", (40, 180, 220), "train", 4),
        ("slate", (200, 60, 40), "train", 4),
        ("quartz", (45, 175, 215), "val", 2),
        ("slate", (195, 65, 45), "val", 2),
        ("quartz", (38, 185, 225), "test", 2),
        ("slate", (205, 55, 38), "test", 2),
    ]
    idx = 0
    for label, bgr, split, count in specs:
        for k in range(count):
            idx += 1
            p = tmp_path / f"{split}_{label}_{k}.png"
            sha = _write_synthetic_patch(p, bgr, seed=idx + 100)
            samples.append(
                {
                    "asset_id": f"ast_{idx:03d}",
                    "split": split,
                    "label": label,
                    "path": str(p),
                    "asset_sha256": sha,
                    "annotation_version_id": f"annv_{idx:03d}",
                    "annotation_payload_sha256": sha,
                    "annotation_type": "classification",
                    "acquisition_group_key": f"grp_{split}_{idx:03d}",
                }
            )
    return samples


def test_p35_preprocessing_parity_between_training_and_onnx_pipeline(tmp_path: Path) -> None:
    p = tmp_path / "parity.png"
    _write_synthetic_patch(p, (50, 140, 210), seed=7)
    bgr = cv2.imread(str(p), cv2.IMREAD_COLOR)
    assert bgr is not None

    train_t64 = preprocess_bgr_by_contract(bgr, "p35.rgb_tensor_64x64_unit.v1")
    state = PipelineState(bgr=bgr, width=72, height=72)
    infer_t64, preproc_64 = _adapt_tensor_to_onnx_input(
        state, None, {"preprocessing_version": "p35.rgb_tensor_64x64_unit.v1"}
    )
    assert preproc_64 == "p35.rgb_tensor_64x64_unit.v1"
    assert train_t64.shape == (1, 3, 64, 64)
    assert np.allclose(train_t64, infer_t64, atol=1e-7)

    train_t224 = preprocess_bgr_by_contract(bgr, "p35.rgb_tensor_224x224_imagenet.v1")
    infer_t224, preproc_224 = _adapt_tensor_to_onnx_input(
        state, None, {"preprocessing_version": "p35.rgb_tensor_224x224_imagenet.v1"}
    )
    assert preproc_224 == "p35.rgb_tensor_224x224_imagenet.v1"
    assert train_t224.shape == (1, 3, 224, 224)
    assert np.allclose(train_t224, infer_t224, atol=1e-7)


def test_p35_compact_conv_image_onnx_and_architecture_truthfulness(tmp_path: Path) -> None:
    samples = _build_split_samples(tmp_path)

    # 1. Genuine (1, 3, 64, 64) Conv2D-GAP image classifier ONNX end-to-end + benchmark vs classical
    conv_art = tmp_path / "compact_conv.onnx"
    conv_ckpt = tmp_path / "compact_conv_ckpt.json"
    conv_res = run_training_pipeline(
        {
            "architecture": "compact_conv_image_onnx",
            "dataset_snapshot_sha256": "a" * 64,
            "problem_type": "classification",
            "preprocessing_version": "p35.rgb_tensor_64x64_unit.v1",
            "require_snapshot_provenance": True,
            "hyperparameters": {
                "seed": 42,
                "epochs": 8,
                "learning_rate": 0.15,
                "l2_reg": 1e-4,
                "batch_size": 4,
                "conv_channels": 6,
                "train_augment": True,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(conv_art),
            "checkpoint_path": str(conv_ckpt),
        }
    )
    assert conv_res["ok"] is True
    assert conv_res["input_spec"]["architecture_family"] == "visual_cnn"
    assert conv_res["input_spec"]["input_shape"] == [1, 3, 64, 64]
    assert conv_res["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
    assert conv_res["validation_metrics"]["onnx_export_parity"]["parity_max_abs_diff"] <= 1e-3
    assert conv_res["test_evaluation"]["metrics"]["accuracy"] == 1.0

    pred = predict_with_weights(conv_art, conv_res["artifact_sha256"], samples[0]["path"])
    assert pred["architecture"] == "compact_conv_image_onnx"
    assert pred["predicted_label"] == "quartz"

    # 2. Canonical classical_multiscale_mlp_onnx vs deprecated alias transfer_mobilenet_onnx
    mlp_art = tmp_path / "multiscale_mlp.onnx"
    mlp_res = run_training_pipeline(
        {
            "architecture": "classical_multiscale_mlp_onnx",
            "dataset_snapshot_sha256": "a" * 64,
            "preprocessing_version": "p28.multiscale_transfer_features.v1",
            "require_snapshot_provenance": True,
            "hyperparameters": {"seed": 42, "epochs": 10, "learning_rate": 0.2},
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(mlp_art),
        }
    )
    assert mlp_res["input_spec"]["architecture_family"] == "classical_feature"
    assert "deprecated_alias_of" not in mlp_res["input_spec"]

    legacy_art = tmp_path / "legacy_transfer.onnx"
    legacy_res = run_training_pipeline(
        {
            "architecture": "transfer_mobilenet_onnx",
            "dataset_snapshot_sha256": "a" * 64,
            "hyperparameters": {"seed": 42, "epochs": 6, "learning_rate": 0.2},
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(legacy_art),
        }
    )
    assert legacy_res["input_spec"]["deprecated_alias_of"] == "classical_multiscale_mlp_onnx"
    assert "deprecated_alias_warning" in legacy_res["validation_metrics"]

    # 3. Pretrained MobileNetV3-Small refuses silent download when local weights/extra are absent
    assert ARCHITECTURE_SPECS["pretrained_mobilenet_v3_small_onnx"]["family"] == (
        "pretrained_backbone"
    )
    with pytest.raises(ValueError, match="PRETRAINED_WEIGHTS_REQUIRED"):
        run_training_pipeline(
            {
                "architecture": "pretrained_mobilenet_v3_small_onnx",
                "dataset_snapshot_sha256": "a" * 64,
                "hyperparameters": {"seed": 42, "epochs": 2},
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
                "samples": samples,
                "artifact_path": str(tmp_path / "mobilenet.onnx"),
            }
        )


def test_p35_resumable_checkpoint_parity_and_runtime_budget_enforcement(tmp_path: Path) -> None:
    samples = _build_split_samples(tmp_path)

    # Full 6-epoch uninterrupted baseline
    art_full = tmp_path / "full.onnx"
    ckpt_full = tmp_path / "ckpt_full.json"
    res_full = run_training_pipeline(
        {
            "architecture": "compact_conv_image_onnx",
            "dataset_snapshot_sha256": "b" * 64,
            "hyperparameters": {
                "seed": 77,
                "epochs": 6,
                "learning_rate": 0.12,
                "l2_reg": 1e-4,
                "batch_size": 4,
                "momentum": 0.85,
                "checkpoint_interval": 2,
                "train_augment": False,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_full),
            "checkpoint_path": str(ckpt_full),
        }
    )

    # Interrupted at epoch 3, then resumed cleanly to epoch 6 -> weights & metrics must match
    art_part1 = tmp_path / "part1.onnx"
    ckpt_part1 = tmp_path / "ckpt_part1.json"
    run_training_pipeline(
        {
            "architecture": "compact_conv_image_onnx",
            "dataset_snapshot_sha256": "b" * 64,
            "hyperparameters": {
                "seed": 77,
                "epochs": 3,
                "learning_rate": 0.12,
                "l2_reg": 1e-4,
                "batch_size": 4,
                "momentum": 0.85,
                "checkpoint_interval": 1,
                "train_augment": False,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_part1),
            "checkpoint_path": str(ckpt_part1),
        }
    )
    ckpt_data = json.loads(ckpt_part1.read_text(encoding="utf-8"))
    assert ckpt_data["schema_version"] == "p35.training_checkpoint.v1"
    assert ckpt_data["completed_epoch"] == 3
    assert len(ckpt_data["optimizer_state"]["velocities"]["conv_w"]) > 0

    art_resumed = tmp_path / "resumed.onnx"
    ckpt_resumed = tmp_path / "ckpt_resumed.json"
    res_resumed = run_training_pipeline(
        {
            "architecture": "compact_conv_image_onnx",
            "dataset_snapshot_sha256": "b" * 64,
            "hyperparameters": {
                "seed": 77,
                "epochs": 6,
                "learning_rate": 0.12,
                "l2_reg": 1e-4,
                "batch_size": 4,
                "momentum": 0.85,
                "checkpoint_interval": 1,
                "train_augment": False,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_resumed),
            "checkpoint_path": str(ckpt_resumed),
            "resume_from_checkpoint_path": str(ckpt_part1),
        }
    )
    assert res_resumed["artifact_sha256"] == res_full["artifact_sha256"]
    assert res_resumed["epoch_metrics"] == res_full["epoch_metrics"]

    # Tampered checkpoint checksum & incompatible architecture must be rejected
    tampered_ckpt = tmp_path / "tampered_ckpt.json"
    tampered_obj = dict(ckpt_data)
    tampered_obj["completed_epoch"] = 1
    tampered_ckpt.write_text(json.dumps(tampered_obj), encoding="utf-8")
    with pytest.raises(ValueError, match="CHECKPOINT_CHECKSUM_MISMATCH"):
        run_training_pipeline(
            {
                "architecture": "compact_conv_image_onnx",
                "dataset_snapshot_sha256": "b" * 64,
                "hyperparameters": {"seed": 77, "epochs": 6},
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
                "samples": samples,
                "artifact_path": str(tmp_path / "bad.onnx"),
                "resume_from_checkpoint_path": str(tampered_ckpt),
            }
        )

    # Runtime budget of 0s enforces hard cutoff cleanly
    with pytest.raises(TimeoutError, match="TRAINING_RUNTIME_BUDGET_EXCEEDED"):
        run_training_pipeline(
            {
                "architecture": "classical_logreg_features",
                "dataset_snapshot_sha256": "b" * 64,
                "hyperparameters": {"seed": 77, "epochs": 10},
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 0},
                "samples": samples,
                "artifact_path": str(tmp_path / "timeout.json"),
                "checkpoint_path": str(tmp_path / "timeout_ckpt.json"),
            }
        )


def test_p35_declarative_pipeline_onnx_parity_for_cnn_and_feature_models(tmp_path: Path) -> None:
    samples = []
    for i in range(4):
        p_a = tmp_path / f"pipe_a_{i}.png"
        sha_a = _write_synthetic_patch(p_a, (18, 22, 235), seed=500 + i)
        samples.append(
            {
                "asset_id": f"pa_{i}",
                "split": "train" if i < 2 else ("val" if i == 2 else "test"),
                "label": "red_specimen",
                "path": str(p_a),
                "asset_sha256": sha_a,
            }
        )
        p_b = tmp_path / f"pipe_b_{i}.png"
        sha_b = _write_synthetic_patch(p_b, (230, 30, 15), seed=600 + i)
        samples.append(
            {
                "asset_id": f"pb_{i}",
                "split": "train" if i < 2 else ("val" if i == 2 else "test"),
                "label": "blue_specimen",
                "path": str(p_b),
                "asset_sha256": sha_b,
            }
        )

    probe_path = Path(samples[3]["path"])
    probe_bytes = probe_path.read_bytes()
    manifest_item = JobInputManifestItem(
        asset_id=samples[3]["asset_id"],
        sha256=samples[3]["asset_sha256"],
        mime_type="image/png",
        byte_size=len(probe_bytes),
    )

    for arch, expected_preproc in (
        ("compact_conv_image_onnx", "p35.rgb_tensor_64x64_unit.v1"),
        ("classical_multiscale_mlp_onnx", "p28.multiscale_transfer_features.v1"),
    ):
        onnx_path = tmp_path / f"{arch}.onnx"
        res = run_training_pipeline(
            {
                "architecture": arch,
                "dataset_snapshot_sha256": "c" * 64,
                "hyperparameters": {
                    "seed": 7,
                    "epochs": 4,
                    "batch_size": 2,
                    "train_augment": False,
                },
                "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
                "samples": samples,
                "artifact_path": str(onnx_path),
                "checkpoint_path": str(tmp_path / f"{arch}_ckpt.json"),
            }
        )
        onnx_bytes = onnx_path.read_bytes()
        pred = predict_with_weights(onnx_path, res["artifact_sha256"], probe_path)

        spec = TaskPackExecutionSpec(
            task_pack_id="declarative-check",
            task_pack_version="1.0.0",
            manifest_sha256="d" * 64,
            adapter="declarative_pipeline",
            execution_pipeline=[
                TaskPackPipelineStage(
                    id="classify",
                    kind="onnx_classifier",
                    params={},
                    model_ref={"name": arch, "version": "v1"},
                )
            ],
            model_artifacts=[
                TaskPackModelArtifactRef(
                    model_artifact_id=f"mod_{arch}",
                    name=arch,
                    version="v1",
                    framework="onnxruntime",
                    architecture=arch,
                    preprocessing_version=None,
                    sha256=res["artifact_sha256"],
                    has_weights=True,
                    licence={"model_licence": "workspace-trained"},
                )
            ],
        )

        env = execute_declarative_pipeline(
            spec,
            [(manifest_item, probe_bytes)],
            {},
            max_pixels=4_000_000,
            worker_id="test_worker",
            job_id=f"job_{arch}",
            onnx_cache=ModelCache(max_models=1),
            model_loader=lambda _art, b=onnx_bytes: b,
        )
        cls_out = env.payload["classification"]
        assert cls_out["predicted_label"] == pred["predicted_label"]
        assert cls_out["architecture"] == arch
        assert cls_out["preprocessing_version"] == expected_preproc
        assert abs(float(cls_out["confidence"]) - float(pred["confidence"])) <= 1e-4
