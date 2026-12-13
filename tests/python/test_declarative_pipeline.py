from __future__ import annotations

import hashlib

import cv2
import numpy as np
import pytest
from vision_worker.adapters import execute_trusted_task_pack
from vision_worker.contracts import (
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
    TaskPackPipelineStage,
)
from vision_worker.processors import ProcessingError
from vision_worker.runtime_providers import (
    ModelCache,
    benchmark_onnx_providers,
    build_minimal_classifier_onnx_bytes,
    build_minimal_relu_onnx_bytes,
)


def _encode_png(seed: int = 1) -> bytes:
    img = np.zeros((64, 64, 3), dtype=np.uint8)
    cv2.rectangle(img, (12, 12), (52, 52), (40 + seed * 10, 200, 120), -1)
    ok, buf = cv2.imencode(".png", img)
    assert ok
    return buf.tobytes()


def test_declarative_onnx_classifier_pipeline_and_metrology() -> None:
    png_bytes = _encode_png(1)
    model_bytes = build_minimal_classifier_onnx_bytes(
        channels=3, height=32, width=32, num_classes=2
    )
    model_sha = hashlib.sha256(model_bytes).hexdigest()

    spec = TaskPackExecutionSpec(
        task_pack_id="custom-surface-onnx",
        task_pack_version="1.0.0",
        manifest_sha256="a" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="prep",
                kind="preprocess",
                params={"resize_hw": [32, 32], "color_space": "rgb", "layout": "nchw"},
            ),
            TaskPackPipelineStage(id="qa", kind="quality_gate", params={"thresholds": {}}),
            TaskPackPipelineStage(
                id="clf",
                kind="onnx_classifier",
                model_ref={"name": "surface-clf", "version": "1.0.0"},
                params={"labels": ["ok", "defect"]},
            ),
            TaskPackPipelineStage(id="metrology", kind="postprocess_metrology"),
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mdl_surface_1",
                name="surface-clf",
                version="1.0.0",
                framework="onnxruntime",
                sha256=model_sha,
                has_weights=True,
                licence={"spdx": "Apache-2.0"},
            )
        ],
    )

    manifest_item = JobInputManifestItem(
        asset_id="ast_p26_1",
        sha256=hashlib.sha256(png_bytes).hexdigest(),
        mime_type="image/png",
        byte_size=len(png_bytes),
    )

    cache = ModelCache(max_models=1, idle_ttl_seconds=60.0)
    result = execute_trusted_task_pack(
        "custom-surface-onnx",
        "1.0.0",
        [(manifest_item, png_bytes)],
        {},
        max_pixels=10_000_000,
        worker_id="wrk_p26_unit",
        task_pack_spec=spec,
        onnx_cache=cache,
        model_loader=lambda _art: model_bytes,
    )

    assert result.status == "complete"
    assert result.execution["adapter"] == "declarative_pipeline"
    assert result.payload["coordinate_space"] == "pixel"
    assert result.payload["classification"]["predicted_label"] in {"ok", "defect"}
    assert len(result.payload["stages"]) == 4
    assert len(result.execution["onnx_executions"]) == 1
    exec_info = result.execution["onnx_executions"][0]
    assert exec_info["peak_rss_mb"] <= 2500.0
    assert cache.loaded_count() == 1


def test_onnx_provider_benchmark_parity_and_bounded_cache() -> None:
    relu_bytes = build_minimal_relu_onnx_bytes((1, 3, 32, 32))
    sample = np.random.default_rng(7).uniform(-1.0, 1.0, size=(1, 3, 32, 32)).astype(np.float32)

    bench = benchmark_onnx_providers(
        relu_bytes, sample, max_abs_diff=1e-3, warmup_runs=1, benchmark_runs=2
    )
    assert bench["selected_provider"] in {"CPUExecutionProvider", "CoreMLExecutionProvider"}
    assert isinstance(bench["fallback_used"], bool)
    assert bench["cpu_latency_ms"] >= 0.0
    assert bench["peak_rss_mb"] <= 2500.0
    if bench["coreml_latency_ms"] is not None:
        assert bench["max_abs_diff"] <= 1e-3

    # Bounded LRU cache (max_models=1) evicts previous ONNX session cleanly
    cache = ModelCache(max_models=1, idle_ttl_seconds=60.0)
    cache.get_or_load("onnx:first", lambda: "sess_1")
    assert cache.loaded_count() == 1
    cache.get_or_load("onnx:second", lambda: "sess_2")
    assert cache.loaded_count() == 1
    assert cache.keys() == ["onnx:second"]


def test_declarative_onnx_detector_segmenter_anomaly_and_guards() -> None:
    png_bytes = _encode_png(2)
    relu_bytes = build_minimal_relu_onnx_bytes((1, 3, 16, 16))
    relu_sha = hashlib.sha256(relu_bytes).hexdigest()

    spec = TaskPackExecutionSpec(
        task_pack_id="custom-multi-stage",
        task_pack_version="1.0.0",
        manifest_sha256="b" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[
            TaskPackPipelineStage(
                id="prep",
                kind="preprocess",
                params={"resize_hw": [16, 16]},
            ),
            TaskPackPipelineStage(
                id="seg",
                kind="onnx_segmenter",
                model_ref={"name": "seg-onnx", "version": "1.0.0"},
                params={"threshold": 0.2},
            ),
            TaskPackPipelineStage(
                id="anom",
                kind="onnx_anomaly",
                model_ref={"name": "seg-onnx", "version": "1.0.0"},
                params={"threshold": 0.9},
            ),
            TaskPackPipelineStage(
                id="cv",
                kind="classical_cv",
                params={"preset": "baseline_inspection"},
            ),
            TaskPackPipelineStage(id="cal", kind="postprocess_metrology"),
        ],
        model_artifacts=[
            TaskPackModelArtifactRef(
                model_artifact_id="mdl_seg_1",
                name="seg-onnx",
                version="1.0.0",
                framework="onnxruntime",
                sha256=relu_sha,
                has_weights=True,
                licence={"spdx": "Apache-2.0"},
            )
        ],
    )
    item = JobInputManifestItem(
        asset_id="ast_p26_2",
        sha256=hashlib.sha256(png_bytes).hexdigest(),
        mime_type="image/png",
        byte_size=len(png_bytes),
    )

    # Raw client scale without calibration_profile_id must refuse physical units
    raw_out = execute_trusted_task_pack(
        "custom-multi-stage",
        "1.0.0",
        [(item, png_bytes)],
        {"calibration": {"scale_mm_per_px": 0.1}},
        max_pixels=10_000_000,
        worker_id="wrk_p26_unit",
        task_pack_spec=spec,
        model_loader=lambda _art: relu_bytes,
    )
    assert raw_out.status == "complete"
    assert raw_out.payload["coordinate_space"] == "pixel"
    assert (
        raw_out.payload["stage_outputs"]["postprocess_metrology"]["physical_units_refused"] is True
    )

    # Verified server calibration profile enables calibrated planar metrology
    out = execute_trusted_task_pack(
        "custom-multi-stage",
        "1.0.0",
        [(item, png_bytes)],
        {
            "calibration": {
                "calibration_profile_id": "cal_p34_decl",
                "scale_mm_per_px": 0.1,
                "calibration_verified_server": True,
            }
        },
        max_pixels=10_000_000,
        worker_id="wrk_p26_unit",
        task_pack_spec=spec,
        model_loader=lambda _art: relu_bytes,
    )
    assert out.status == "complete"
    assert out.payload["coordinate_space"] == "planar_mm"
    assert out.payload["segmentation"]["mask_shape"] == [16, 16]
    assert out.payload["anomaly"]["requires_human_verification"] is True
    assert "classical_cv" in out.payload
    assert (
        out.payload["stage_outputs"]["postprocess_metrology"]["calibration_provenance"][
            "calibration_profile_id"
        ]
        == "cal_p34_decl"
    )

    # Checksum mismatch must fail cleanly
    with pytest.raises(ProcessingError) as mismatch_exc:
        execute_trusted_task_pack(
            "custom-multi-stage",
            "1.0.0",
            [(item, png_bytes)],
            {},
            max_pixels=10_000_000,
            worker_id="wrk_p26_unit",
            task_pack_spec=spec,
            model_loader=lambda _art: b"tampered-bytes",
        )
    assert mismatch_exc.value.error_code == "WEIGHT_CHECKSUM_MISMATCH"

    # Untrusted stage kind must fail cleanly
    bad_spec = TaskPackExecutionSpec(
        task_pack_id="bad-stage",
        task_pack_version="1.0.0",
        manifest_sha256="c" * 64,
        adapter="declarative_pipeline",
        execution_pipeline=[TaskPackPipelineStage(id="x", kind="eval_python")],
    )
    with pytest.raises(ProcessingError) as stage_exc:
        execute_trusted_task_pack(
            "bad-stage",
            "1.0.0",
            [(item, png_bytes)],
            {},
            max_pixels=10_000_000,
            worker_id="wrk_p26_unit",
            task_pack_spec=bad_spec,
        )
    assert stage_exc.value.error_code == "UNTRUSTED_PIPELINE_STAGE"
