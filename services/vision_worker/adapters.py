from __future__ import annotations

import hashlib
import time
from abc import ABC, abstractmethod
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np

from vision_worker.contracts import (
    AnalysisResultEnvelope,
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
)
from vision_worker.manufacturing_inspection import run_manufacturing_surface_inspection
from vision_worker.manufacturing_inspection_v2 import run_manufacturing_surface_inspection_v2
from vision_worker.microscopy_morphology import run_microscopy_morphology
from vision_worker.microscopy_morphology_v2 import run_microscopy_morphology_v2
from vision_worker.particle_inspection import run_particle_inspection
from vision_worker.processors import (
    ProcessingError,
    get_process_rss_mb,
    run_baseline_inspection,
    run_calibration_check,
)
from vision_worker.runtime_providers import ModelCache, detect_runtime_capabilities


@dataclass(frozen=True)
class AdapterContext:
    """Constrained execution context passed to trusted Task Pack adapters (no FS/shell access)."""

    worker_id: str
    max_pixels: int
    progress_cb: Callable[[str, int], None] | None = None


class TaskPackAdapter(ABC):
    adapter_id: str
    algorithm_version: str

    @abstractmethod
    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        """Validate inputs and parameters before heavy allocation."""

    @abstractmethod
    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        """Run deterministic or bounded vision processing over in-memory input bytes."""

    @abstractmethod
    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        """Validate output envelope fields before returning to worker API."""


class OpenCvBaselineAdapter(TaskPackAdapter):
    adapter_id = "opencv_baseline"
    algorithm_version = "opencv-baseline-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs:
            raise ProcessingError(
                "MISSING_JOB_INPUTS",
                "baseline-inspection requires at least one input image",
                retryable=False,
            )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_baseline_inspection(
            inputs,
            parameters,
            max_pixels=context.max_pixels,
            worker_id=context.worker_id,
            progress_cb=context.progress_cb,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        if "detected_region_count" not in result.payload or "items" not in result.payload:
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_baseline output missing required payload fields",
                retryable=False,
            )


class OpenCvCalibrationAdapter(TaskPackAdapter):
    adapter_id = "opencv_calibration"
    algorithm_version = "opencv-calibration-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if len(inputs) < 3:
            raise ProcessingError(
                "INSUFFICIENT_CALIBRATION_VIEWS",
                "calibration-check requires at least 3 multi-view calibration images",
                retryable=False,
            )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_calibration_check(
            inputs,
            parameters,
            worker_id=context.worker_id,
            progress_cb=context.progress_cb,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "method",
            "reprojection_error_px",
            "camera_matrix",
            "dist_coeffs",
            "valid_views",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_calibration output missing required intrinsics fields",
                retryable=False,
            )


class SampleColorHistogramAdapter(TaskPackAdapter):
    adapter_id = "sample_color_histogram"
    algorithm_version = "sample-color-histogram-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context
        if not inputs or len(inputs) > 5:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"sample-color-stats requires 1..5 images (got {len(inputs)})",
                retryable=False,
            )
        bins = parameters.get("bins", 16)
        if not isinstance(bins, int) or isinstance(bins, bool) or bins < 4 or bins > 64:
            raise ProcessingError(
                "INVALID_TASK_PARAMETERS",
                "Parameter 'bins' must be an integer between 4 and 64",
                retryable=False,
            )
        for manifest, _raw in inputs:
            if not manifest.mime_type.startswith("image/"):
                raise ProcessingError(
                    "UNSUPPORTED_INPUT_MIME",
                    f"sample-color-stats requires image/* input (got {manifest.mime_type})",
                    retryable=False,
                )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        started = time.perf_counter()
        raw_bins = parameters.get("bins", 16)
        bins = int(raw_bins) if isinstance(raw_bins, int) else 16

        items: list[dict[str, Any]] = []
        total = len(inputs)
        for idx, (manifest, raw_bytes) in enumerate(inputs):
            if context.progress_cb is not None:
                pct = min(90, max(15, int(((idx + 0.5) / total) * 80)))
                context.progress_cb(f"analyzing_color_stats_{idx + 1}_of_{total}", pct)

            actual_sha = hashlib.sha256(raw_bytes).hexdigest()
            if actual_sha.lower() != manifest.sha256.lower():
                raise ProcessingError(
                    "INPUT_HASH_MISMATCH",
                    f"Asset {manifest.asset_id} SHA-256 mismatch against job manifest",
                    retryable=False,
                )

            decoded = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
            if decoded is None or decoded.size == 0:
                raise ProcessingError(
                    "INVALID_IMAGE_DECODE",
                    f"Asset {manifest.asset_id} could not be decoded as a valid image",
                    retryable=False,
                )

            orig_h, orig_w = int(decoded.shape[0]), int(decoded.shape[1])
            working = decoded
            if orig_w * orig_h > context.max_pixels:
                scale = (context.max_pixels / float(orig_w * orig_h)) ** 0.5
                working = cv2.resize(
                    decoded,
                    (max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))),
                    interpolation=cv2.INTER_AREA,
                )

            rgb = cv2.cvtColor(working, cv2.COLOR_BGR2RGB)
            gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)
            hist, _edges = np.histogram(gray, bins=bins, range=(0, 256))
            pixel_count = max(1, int(gray.size))
            normalized_hist = [round(float(h_val) / float(pixel_count), 6) for h_val in hist]

            channel_means = np.mean(rgb, axis=(0, 1))
            channel_stds = np.std(rgb, axis=(0, 1))

            items.append(
                {
                    "asset_id": manifest.asset_id,
                    "sha256": actual_sha,
                    "dimensions_px": {"width": orig_w, "height": orig_h},
                    "mean_rgb": {
                        "r": round(float(channel_means[0]), 2),
                        "g": round(float(channel_means[1]), 2),
                        "b": round(float(channel_means[2]), 2),
                    },
                    "std_rgb": {
                        "r": round(float(channel_stds[0]), 2),
                        "g": round(float(channel_stds[1]), 2),
                        "b": round(float(channel_stds[2]), 2),
                    },
                    "mean_luminance": round(float(np.mean(gray)), 2),
                    "luminance_histogram": normalized_hist,
                }
            )

        elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
        caps = detect_runtime_capabilities()
        return AnalysisResultEnvelope(
            schema_version="1.0",
            status="complete",
            payload={
                "coordinate_space": "pixel",
                "bins": bins,
                "item_count": len(items),
                "items": items,
            },
            quality={"input_count": len(items), "flags": []},
            limitations=[
                (
                    "Reports relative pixel intensity statistics under camera auto-exposure/"
                    "white-balance only; no absolute radiometric calibration."
                )
            ],
            execution={
                "algorithm_version": self.algorithm_version,
                "adapter": self.adapter_id,
                "runtime": "python",
                "python_version": caps.python_version,
                "opencv_version": caps.opencv_version,
                "worker_id": context.worker_id,
                "elapsed_ms": elapsed_ms,
                "peak_rss_mb": get_process_rss_mb(),
            },
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {"coordinate_space", "bins", "item_count", "items"}
        if set(result.payload.keys()) != required or result.payload["coordinate_space"] != "pixel":
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "sample_color_histogram output violated strict Task Pack result schema",
                retryable=False,
            )


class OpenCvParticleWatershedAdapter(TaskPackAdapter):
    adapter_id = "opencv_particle_watershed"
    algorithm_version = "opencv-particle-watershed-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs or len(inputs) > 10:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"particle-inspection requires 1..10 images (got {len(inputs)})",
                retryable=False,
            )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_particle_inspection(
            inputs,
            parameters,
            max_pixels=context.max_pixels,
            worker_id=context.worker_id,
            progress_cb=context.progress_cb,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "coordinate_space",
            "evidence_category",
            "abstained",
            "visible_particle_count",
            "foreign_object_count",
            "size_distribution",
            "items",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_particle_watershed output missing required result fields",
                retryable=False,
            )


class OpenCvSurfaceAnomalyAdapter(TaskPackAdapter):
    adapter_id = "opencv_surface_anomaly"
    algorithm_version = "opencv-surface-anomaly-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs or len(inputs) > 10:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"manufacturing-surface-inspection requires 1..10 images (got {len(inputs)})",
                retryable=False,
            )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_manufacturing_surface_inspection(
            inputs,
            parameters,
            max_pixels=context.max_pixels,
            worker_id=context.worker_id,
            progress_cb=context.progress_cb,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "coordinate_space",
            "evidence_category",
            "benchmark_status",
            "abstained",
            "capture_quality_verdict",
            "defect_candidate_count",
            "human_review_required",
            "items",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_surface_anomaly output missing required result fields",
                retryable=False,
            )


class OpenCvSurfaceCoresetV2Adapter(TaskPackAdapter):
    adapter_id = "opencv_surface_coreset_v2"
    algorithm_version = "opencv-surface-coreset-v2-0.2"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs or len(inputs) > 10:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"manufacturing-surface-inspection requires 1..10 images (got {len(inputs)})",
                retryable=False,
            )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_manufacturing_surface_inspection_v2(
            inputs,
            parameters,
            max_pixels=context.max_pixels,
            worker_id=context.worker_id,
            progress_cb=context.progress_cb,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "coordinate_space",
            "evidence_category",
            "benchmark_status",
            "abstained",
            "capture_quality_verdict",
            "defect_candidate_count",
            "human_review_required",
            "items",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_surface_coreset_v2 output missing required result fields",
                retryable=False,
            )


class OpenCvMicroscopyMorphologyAdapter(TaskPackAdapter):
    adapter_id = "opencv_microscopy_morphology"
    algorithm_version = "opencv-microscopy-morphology-0.1"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs or len(inputs) > 10:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"microscopy-materials-morphology requires 1..10 images (got {len(inputs)})",
                retryable=False,
            )
        for manifest, _raw in inputs:
            if not manifest.mime_type.lower().startswith("image/"):
                raise ProcessingError(
                    "UNSUPPORTED_INPUT_MIME",
                    (
                        "microscopy-materials-morphology supports image/* inputs only "
                        f"(got {manifest.mime_type})"
                    ),
                    retryable=False,
                )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_microscopy_morphology(
            [m for m, _b in inputs],
            parameters,
            lambda manifest: next(b for m, b in inputs if m.asset_id == manifest.asset_id),
            worker_id=context.worker_id,
            max_pixels=context.max_pixels,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "coordinate_space",
            "calibration_verified",
            "evidence_category",
            "benchmark_status",
            "abstained",
            "feature_count",
            "morphology_summary",
            "items",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_microscopy_morphology output missing required result fields",
                retryable=False,
            )


class OpenCvMicroscopyMorphologyV2Adapter(TaskPackAdapter):
    adapter_id = "opencv_microscopy_morphology_v2"
    algorithm_version = "opencv-microscopy-morphology-0.2"

    def validate_inputs(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> None:
        del context, parameters
        if not inputs or len(inputs) > 10:
            raise ProcessingError(
                "INVALID_INPUT_COUNT",
                f"microscopy-materials-morphology requires 1..10 images (got {len(inputs)})",
                retryable=False,
            )
        for manifest, _raw in inputs:
            if not manifest.mime_type.lower().startswith("image/"):
                raise ProcessingError(
                    "UNSUPPORTED_INPUT_MIME",
                    (
                        "microscopy-materials-morphology supports image/* inputs only "
                        f"(got {manifest.mime_type})"
                    ),
                    retryable=False,
                )

    def execute(
        self,
        context: AdapterContext,
        inputs: list[tuple[JobInputManifestItem, bytes]],
        parameters: dict[str, Any],
    ) -> AnalysisResultEnvelope:
        return run_microscopy_morphology_v2(
            [m for m, _b in inputs],
            parameters,
            lambda manifest: next(b for m, b in inputs if m.asset_id == manifest.asset_id),
            worker_id=context.worker_id,
            max_pixels=context.max_pixels,
        )

    def validate_result(self, context: AdapterContext, result: AnalysisResultEnvelope) -> None:
        del context
        required = {
            "coordinate_space",
            "calibration_verified",
            "evidence_category",
            "benchmark_status",
            "abstained",
            "feature_count",
            "morphology_summary",
            "items",
        }
        if not required.issubset(result.payload.keys()):
            raise ProcessingError(
                "INVALID_ADAPTER_OUTPUT",
                "opencv_microscopy_morphology_v2 output missing required result fields",
                retryable=False,
            )


TRUSTED_ADAPTERS: dict[str, TaskPackAdapter] = {
    "opencv_baseline": OpenCvBaselineAdapter(),
    "opencv_calibration": OpenCvCalibrationAdapter(),
    "sample_color_histogram": SampleColorHistogramAdapter(),
    "opencv_particle_watershed": OpenCvParticleWatershedAdapter(),
    "opencv_surface_anomaly": OpenCvSurfaceAnomalyAdapter(),
    "opencv_surface_coreset_v2": OpenCvSurfaceCoresetV2Adapter(),
    "opencv_microscopy_morphology": OpenCvMicroscopyMorphologyAdapter(),
    "opencv_microscopy_morphology_v2": OpenCvMicroscopyMorphologyV2Adapter(),
}

TASK_PACK_ADAPTER_MAP: dict[str, str] = {
    "baseline-inspection": "opencv_baseline",
    "calibration-check": "opencv_calibration",
    "sample-color-stats": "sample_color_histogram",
    "particle-inspection": "opencv_particle_watershed",
    "manufacturing-surface-inspection": "opencv_surface_anomaly",
    "microscopy-materials-morphology": "opencv_microscopy_morphology",
}

TASK_PACK_VERSION_ADAPTER_MAP: dict[tuple[str, str], str] = {
    ("manufacturing-surface-inspection", "0.2.0"): "opencv_surface_coreset_v2",
    ("microscopy-materials-morphology", "0.2.0"): "opencv_microscopy_morphology_v2",
}


def execute_trusted_task_pack(
    task_pack_id: str,
    task_pack_version: str,
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    job_id: str = "job_local",
    task_pack_spec: TaskPackExecutionSpec | None = None,
    onnx_cache: ModelCache | None = None,
    model_loader: Callable[[TaskPackModelArtifactRef], bytes] | None = None,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    if task_pack_spec is not None and task_pack_spec.adapter == "declarative_pipeline":
        from vision_worker.pipeline import execute_declarative_pipeline

        return execute_declarative_pipeline(
            task_pack_spec,
            inputs,
            parameters,
            max_pixels=max_pixels,
            worker_id=worker_id,
            job_id=job_id,
            onnx_cache=onnx_cache,
            model_loader=model_loader,
            progress_cb=progress_cb,
        )

    adapter_id: str | None = TASK_PACK_VERSION_ADAPTER_MAP.get((task_pack_id, task_pack_version))
    if (
        adapter_id is None
        and task_pack_spec is not None
        and task_pack_spec.adapter in TRUSTED_ADAPTERS
    ):
        adapter_id = task_pack_spec.adapter
    if adapter_id is None:
        adapter_id = TASK_PACK_ADAPTER_MAP.get(task_pack_id)
    if adapter_id is None or adapter_id not in TRUSTED_ADAPTERS:
        raise ProcessingError(
            "UNSUPPORTED_TASK_PACK",
            (
                f"Task Pack '{task_pack_id}@{task_pack_version}' has no trusted execution "
                "adapter in this worker runtime"
            ),
            retryable=False,
        )

    adapter = TRUSTED_ADAPTERS[adapter_id]
    context = AdapterContext(worker_id=worker_id, max_pixels=max_pixels, progress_cb=progress_cb)
    adapter.validate_inputs(context, inputs, parameters)
    result = adapter.execute(context, inputs, parameters)
    adapter.validate_result(context, result)
    return result
