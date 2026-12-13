from __future__ import annotations

import base64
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
from vision_worker.pipeline import execute_declarative_pipeline
from vision_worker.runtime_providers import ModelCache
from vision_worker.training_det_seg import (
    _bbox_iou_xywh,
    _mask_iou,
    _split_touching_instances,
    augment_spatial_sample_train_only,
)
from vision_worker.training_engine import predict_with_weights, run_training_pipeline


def _write_shape_image(
    path: Path,
    boxes_spec: list[tuple[int, int, int, int, tuple[int, int, int], str]],
    *,
    width: int = 128,
    height: int = 128,
    diagonal_poly: bool = False,
) -> str:
    img = np.full((height, width, 3), 24, dtype=np.uint8)
    for x, y, w, h, color, _label in boxes_spec:
        if diagonal_poly:
            pts = np.array(
                [[x, y], [x + w // 4, y], [x + w, y + h], [x + w - w // 4, y + h]],
                dtype=np.int32,
            )
            cv2.fillPoly(img, [pts], color)
        else:
            cv2.rectangle(img, (x, y), (x + w, y + h), color, -1)
    cv2.imwrite(str(path), img)
    return hashlib.sha256(path.read_bytes()).hexdigest()


def test_p36_spatial_augmentation_and_true_pixel_mask_iou_vs_bbox_iou() -> None:
    bgr = np.zeros((100, 120, 3), dtype=np.uint8)
    boxes = [{"x": 10.0, "y": 20.0, "width": 30.0, "height": 25.0, "label": "ore"}]
    instances = [
        {"label": "ore", "polygons": [[[10.0, 20.0], [40.0, 20.0], [40.0, 45.0], [10.0, 45.0]]]}
    ]
    aug = augment_spatial_sample_train_only(
        bgr, boxes=boxes, instances=instances, rng=np.random.default_rng(5)
    )
    assert len(aug) == 3
    flipped_box = aug[1]["boxes"][0]
    assert flipped_box["x"] == pytest.approx(120.0 - (10.0 + 30.0))
    assert flipped_box["width"] == pytest.approx(30.0)
    flipped_poly = aug[1]["instances"][0]["polygons"][0]
    assert flipped_poly[0][0] == pytest.approx(110.0)
    assert flipped_poly[1][0] == pytest.approx(80.0)

    # Verify true pixel mask IoU strictly differs from bounding-box IoU on diagonal shapes
    m1 = np.zeros((100, 100), dtype=np.uint8)
    m2 = np.zeros((100, 100), dtype=np.uint8)
    cv2.fillPoly(m1, [np.array([[10, 10], [22, 10], [90, 90], [78, 90]], dtype=np.int32)], 1)
    cv2.fillPoly(m2, [np.array([[78, 10], [90, 10], [22, 90], [10, 90]], dtype=np.int32)], 1)
    assert _bbox_iou_xywh((10, 10, 80, 80), (10, 10, 80, 80)) == pytest.approx(1.0)
    assert _mask_iou(m1, m2) < 0.35

    # Verify watershed instance splitting separates two touching disks cleanly
    touching = np.zeros((120, 120), dtype=np.uint8)
    cv2.circle(touching, (38, 60), 20, 1, -1)
    cv2.circle(touching, (74, 60), 20, 1, -1)
    parts = _split_touching_instances(touching, min_area_px=25)
    assert len(parts) == 2


def test_p36_compact_grid_detector_end_to_end_resume_and_pipeline(tmp_path: Path) -> None:
    specs = [
        (
            "train",
            0,
            [(12, 14, 34, 34, (30, 30, 235), "ore"), (72, 68, 32, 32, (235, 60, 20), "void")],
        ),
        (
            "train",
            1,
            [(18, 70, 30, 30, (30, 30, 235), "ore"), (76, 16, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "val",
            2,
            [(16, 18, 32, 32, (30, 30, 235), "ore"), (74, 72, 30, 30, (235, 60, 20), "void")],
        ),
        (
            "test",
            3,
            [(20, 68, 30, 30, (30, 30, 235), "ore"), (72, 20, 32, 32, (235, 60, 20), "void")],
        ),
    ]
    samples = []
    for split, idx, box_defs in specs:
        p = tmp_path / f"det_{idx}.png"
        sha = _write_shape_image(p, box_defs)
        samples.append(
            {
                "asset_id": f"det_ast_{idx}",
                "split": split,
                "label": box_defs[0][5],
                "annotation_type": "bbox",
                "path": str(p),
                "asset_sha256": sha,
                "spatial_targets": {
                    "boxes": [
                        {"x": x, "y": y, "width": w, "height": h, "label": lbl}
                        for x, y, w, h, _c, lbl in box_defs
                    ]
                },
            }
        )

    art_full = tmp_path / "det_full.onnx"
    ckpt_full = tmp_path / "det_full_ckpt.json"
    res_full = run_training_pipeline(
        {
            "architecture": "compact_grid_detector_onnx",
            "dataset_snapshot_sha256": "1" * 64,
            "problem_type": "detection",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "hyperparameters": {
                "seed": 42,
                "epochs": 4,
                "learning_rate": 0.08,
                "l2_reg": 1e-4,
                "batch_size": 2,
                "momentum": 0.85,
                "checkpoint_interval": 2,
                "train_augment": False,
                "confidence_threshold": 0.25,
                "nms_iou_threshold": 0.45,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_full),
            "checkpoint_path": str(ckpt_full),
        }
    )
    assert res_full["backend_used"] == "onnxruntime_cpu"
    assert res_full["output_spec"]["task_type"] == "detection"
    assert res_full["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
    for metric_key in (
        "precision",
        "recall",
        "f1",
        "ap_50",
        "ap_75",
        "map_50_95",
        "count_mae",
        "foreign_object_fp_rate",
        "abstention_rate",
    ):
        assert metric_key in res_full["test_evaluation"]["metrics"]

    # Deterministic checkpoint resume parity (epoch 2 -> epoch 4 == full 4-epoch SHA-256)
    ckpt_half = tmp_path / "det_half_ckpt.json"
    run_training_pipeline(
        {
            "architecture": "compact_grid_detector_onnx",
            "dataset_snapshot_sha256": "1" * 64,
            "problem_type": "detection",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "hyperparameters": {
                "seed": 42,
                "epochs": 2,
                "learning_rate": 0.08,
                "l2_reg": 1e-4,
                "batch_size": 2,
                "momentum": 0.85,
                "checkpoint_interval": 1,
                "train_augment": False,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(tmp_path / "det_half.onnx"),
            "checkpoint_path": str(ckpt_half),
        }
    )
    art_resumed = tmp_path / "det_resumed.onnx"
    res_resumed = run_training_pipeline(
        {
            "architecture": "compact_grid_detector_onnx",
            "dataset_snapshot_sha256": "1" * 64,
            "problem_type": "detection",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "hyperparameters": {
                "seed": 42,
                "epochs": 4,
                "learning_rate": 0.08,
                "l2_reg": 1e-4,
                "batch_size": 2,
                "momentum": 0.85,
                "checkpoint_interval": 2,
                "train_augment": False,
                "confidence_threshold": 0.25,
                "nms_iou_threshold": 0.45,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_resumed),
            "checkpoint_path": str(tmp_path / "det_resumed_ckpt.json"),
            "resume_from_checkpoint_path": str(ckpt_half),
        }
    )
    assert res_resumed["artifact_sha256"] == res_full["artifact_sha256"]

    # Deployed predict_with_weights and declarative onnx_detector pipeline parity
    probe_path = Path(samples[3]["path"])
    probe_bytes = probe_path.read_bytes()
    pred = predict_with_weights(art_full, res_full["artifact_sha256"], probe_path)
    assert pred["task_type"] == "detection"
    assert pred["architecture"] == "compact_grid_detector_onnx"
    assert isinstance(pred["detections"], list)

    onnx_bytes = art_full.read_bytes()
    spec = TaskPackExecutionSpec(
        task_pack_id="det-pack",
        task_pack_version="1.0.0",
        manifest_sha256="2" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="detect",
                kind="onnx_detector",
                params={"confidence_threshold": 0.25, "nms_iou_threshold": 0.45},
                model_ref={"name": "det-model", "version": "v1"},
            )
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mod_det",
                name="det-model",
                version="v1",
                framework="onnxruntime",
                architecture="compact_grid_detector_onnx",
                preprocessing_version="p36.rgb_tensor_128x128_unit.v1",
                sha256=res_full["artifact_sha256"],
                has_weights=True,
                licence={"model_licence": "workspace-trained"},
            )
        ],
    )
    env = execute_declarative_pipeline(
        spec,
        [
            (
                JobInputManifestItem(
                    asset_id=samples[3]["asset_id"],
                    sha256=samples[3]["asset_sha256"],
                    mime_type="image/png",
                    byte_size=len(probe_bytes),
                ),
                probe_bytes,
            )
        ],
        {},
        max_pixels=4_000_000,
        worker_id="p36_worker",
        job_id="job_det_pipe",
        onnx_cache=ModelCache(max_models=1),
        model_loader=lambda _art: onnx_bytes,
    )
    assert env.payload["detections"] == pred["detections"]


def test_p36_compact_unet_instance_seg_end_to_end_and_negative_gates(tmp_path: Path) -> None:
    specs = [
        (
            "train",
            0,
            [(14, 14, 38, 38, (20, 220, 50), "grain"), (72, 72, 34, 34, (220, 60, 40), "impurity")],
        ),
        (
            "train",
            1,
            [(16, 70, 36, 36, (20, 220, 50), "grain"), (74, 16, 36, 36, (220, 60, 40), "impurity")],
        ),
        (
            "val",
            2,
            [(18, 18, 34, 34, (20, 220, 50), "grain"), (72, 70, 34, 34, (220, 60, 40), "impurity")],
        ),
        (
            "test",
            3,
            [(14, 68, 36, 36, (20, 220, 50), "grain"), (70, 18, 34, 34, (220, 60, 40), "impurity")],
        ),
    ]
    samples = []
    for split, idx, poly_defs in specs:
        p = tmp_path / f"seg_{idx}.png"
        sha = _write_shape_image(p, poly_defs, diagonal_poly=True)
        instances = [
            {
                "label": lbl,
                "polygons": [[[x, y], [x + w // 4, y], [x + w, y + h], [x + w - w // 4, y + h]]],
            }
            for x, y, w, h, _c, lbl in poly_defs
        ]
        samples.append(
            {
                "asset_id": f"seg_ast_{idx}",
                "split": split,
                "label": poly_defs[0][5],
                "annotation_type": "polygon",
                "path": str(p),
                "asset_sha256": sha,
                "spatial_targets": {"instances": instances},
            }
        )

    art_path = tmp_path / "seg.onnx"
    ckpt_path = tmp_path / "seg_ckpt.json"
    res = run_training_pipeline(
        {
            "architecture": "compact_unet_instance_seg_onnx",
            "dataset_snapshot_sha256": "3" * 64,
            "problem_type": "segmentation",
            "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
            "hyperparameters": {
                "seed": 11,
                "epochs": 4,
                "learning_rate": 0.12,
                "l2_reg": 1e-4,
                "batch_size": 2,
                "momentum": 0.85,
                "checkpoint_interval": 2,
                "train_augment": True,
                "mask_threshold": 0.45,
            },
            "resource_budget": {"max_memory_mb": 4096, "max_runtime_seconds": 60},
            "samples": samples,
            "artifact_path": str(art_path),
            "checkpoint_path": str(ckpt_path),
        }
    )
    assert res["backend_used"] == "onnxruntime_cpu"
    assert res["output_spec"]["task_type"] == "segmentation"
    assert res["validation_metrics"]["onnx_export_parity"]["parity_verified"] is True
    test_metrics = res["test_evaluation"]["metrics"]
    assert test_metrics["mask_iou_method"] == "pixel_intersection_over_union"
    for k in ("mean_mask_iou", "pixel_precision", "pixel_recall", "pixel_f1", "ap_50", "map_50_95"):
        assert k in test_metrics

    ckpt_obj = json.loads(ckpt_path.read_text(encoding="utf-8"))
    assert ckpt_obj["schema_version"] == "p35.training_checkpoint.v1"

    probe_path = Path(samples[3]["path"])
    probe_bytes = probe_path.read_bytes()
    pred = predict_with_weights(art_path, res["artifact_sha256"], probe_path)
    assert pred["task_type"] == "segmentation"
    assert pred["segmentation"]["mask_shape"] == [128, 128]
    assert isinstance(pred["overlay_png_base64"], str)
    overlay_bytes = base64.b64decode(pred["overlay_png_base64"])
    assert overlay_bytes[:4] == b"\x89PNG"

    # Declarative onnx_segmenter pipeline execution parity
    onnx_bytes = art_path.read_bytes()
    spec = TaskPackExecutionSpec(
        task_pack_id="seg-pack",
        task_pack_version="1.0.0",
        manifest_sha256="4" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="segment",
                kind="onnx_segmenter",
                params={"mask_threshold": 0.45},
                model_ref={"name": "seg-model", "version": "v1"},
            )
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mod_seg",
                name="seg-model",
                version="v1",
                framework="onnxruntime",
                architecture="compact_unet_instance_seg_onnx",
                preprocessing_version="p36.rgb_tensor_128x128_unit.v1",
                sha256=res["artifact_sha256"],
                has_weights=True,
                licence={"model_licence": "workspace-trained"},
            )
        ],
    )
    env = execute_declarative_pipeline(
        spec,
        [
            (
                JobInputManifestItem(
                    asset_id=samples[3]["asset_id"],
                    sha256=samples[3]["asset_sha256"],
                    mime_type="image/png",
                    byte_size=len(probe_bytes),
                ),
                probe_bytes,
            )
        ],
        {},
        max_pixels=4_000_000,
        worker_id="p36_worker",
        job_id="job_seg_pipe",
        onnx_cache=ModelCache(max_models=1),
        model_loader=lambda _art: onnx_bytes,
    )
    assert env.payload["segmentation"]["instance_count"] == pred["segmentation"]["instance_count"]

    # Negative: unsupported regression task type & cross-task mismatch must fail explicitly
    with pytest.raises(ValueError, match="UNSUPPORTED_TASK_ANNOTATION_COMBINATION"):
        run_training_pipeline(
            {
                "architecture": "compact_grid_detector_onnx",
                "dataset_snapshot_sha256": "5" * 64,
                "problem_type": "regression",
                "preprocessing_version": "p36.rgb_tensor_128x128_unit.v1",
                "samples": samples,
                "artifact_path": str(tmp_path / "bad_reg.onnx"),
            }
        )
    with pytest.raises(ValueError, match="UNSUPPORTED_TASK_ANNOTATION_COMBINATION"):
        run_training_pipeline(
            {
                "architecture": "compact_conv_image_onnx",
                "dataset_snapshot_sha256": "5" * 64,
                "problem_type": "segmentation",
                "preprocessing_version": "p35.rgb_tensor_64x64_unit.v1",
                "samples": samples,
                "artifact_path": str(tmp_path / "bad_cross.onnx"),
            }
        )
