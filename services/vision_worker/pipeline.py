from __future__ import annotations

import hashlib
import json
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

import cv2
import numpy as np

from vision_worker.calibration import (
    measure_planar_distance,
    validate_runtime_calibration_payload,
)
from vision_worker.contracts import (
    AnalysisResultEnvelope,
    JobInputManifestItem,
    TaskPackExecutionSpec,
    TaskPackModelArtifactRef,
    TaskPackPipelineStage,
)
from vision_worker.particle_inspection import run_particle_inspection
from vision_worker.preprocessing import (
    PREPROCESSING_CONTRACTS,
    extract_model_input_by_contract,
    preprocess_image_tensor,
)
from vision_worker.processors import (
    ProcessingError,
    get_process_rss_mb,
    run_baseline_inspection,
    run_calibration_check,
)
from vision_worker.quality_restoration import evaluate_bgr_quality_gate
from vision_worker.runtime_providers import (
    ModelCache,
    benchmark_onnx_providers,
    create_onnx_session,
    detect_runtime_capabilities,
)
from vision_worker.training_det_seg import (
    decode_grid_detector_outputs,
    decode_instance_seg_outputs,
)
from vision_worker.training_p37 import (
    classify_quality_vs_defect_separation,
    decode_anomaly_outputs,
)


@dataclass
class PipelineContext:
    worker_id: str
    job_id: str
    max_pixels: int
    task_pack_spec: TaskPackExecutionSpec
    inputs: list[tuple[JobInputManifestItem, bytes]]
    parameters: dict[str, Any]
    onnx_cache: ModelCache
    model_loader: Callable[[TaskPackModelArtifactRef], bytes] | None = None
    progress_cb: Callable[[str, int], None] | None = None


@dataclass
class PipelineState:
    bgr: np.ndarray
    width: int
    height: int
    preprocessed_tensor: np.ndarray | None = None
    coordinate_space: str = "pixel"
    abstained: bool = False
    status: str = "complete"
    stage_outputs: dict[str, Any] = field(default_factory=dict)
    stage_traces: list[dict[str, Any]] = field(default_factory=list)
    quality_flags: list[str] = field(default_factory=list)
    quality_details: dict[str, Any] = field(default_factory=dict)
    limitations: list[str] = field(default_factory=list)
    detections: list[dict[str, Any]] = field(default_factory=list)
    classification: dict[str, Any] | None = None
    segmentation: dict[str, Any] | None = None
    anomaly: dict[str, Any] | None = None
    regression: dict[str, Any] | None = None
    classical_payload: dict[str, Any] | None = None
    provider_executions: list[dict[str, Any]] = field(default_factory=list)


def _decode_bounded_bgr(raw_bytes: bytes, max_pixels: int) -> np.ndarray:
    buf = np.frombuffer(raw_bytes, dtype=np.uint8)
    mat = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if mat is None or mat.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE_BYTES",
            "Failed to decode input image bytes",
            retryable=False,
        )
    h, w = int(mat.shape[0]), int(mat.shape[1])
    if (h * w) > max_pixels:
        raise ProcessingError(
            "IMAGE_DIMENSIONS_EXCEED_LIMIT",
            f"Image dimensions {w}x{h} exceed worker max_image_pixels ({max_pixels})",
            retryable=False,
        )
    return mat


def _build_tensor_from_bgr(
    bgr: np.ndarray,
    *,
    resize_hw: list[int] | tuple[int, int] | None = None,
    color_space: str = "rgb",
    scale: float = 1.0 / 255.0,
    layout: str = "nchw",
) -> np.ndarray:
    bounded_hw: tuple[int, int] | None = None
    if resize_hw and len(resize_hw) == 2:
        bounded_hw = (
            max(1, min(4096, int(resize_hw[0]))),
            max(1, min(4096, int(resize_hw[1]))),
        )
    return preprocess_image_tensor(
        bgr,
        resize_hw=bounded_hw,
        color_space=color_space,
        scale=scale,
        layout=layout,
    )


def _resolve_onnx_model_meta(session: Any) -> dict[str, Any]:
    try:
        meta_map = session.get_modelmeta().custom_metadata_map
    except Exception:
        return {}
    raw = meta_map.get("camera_intel_meta")
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass
    return {}


def _adapt_tensor_to_onnx_input(
    state: PipelineState,
    input_meta: Any,
    params: dict[str, Any],
    *,
    artifact: TaskPackModelArtifactRef | None = None,
    embedded_meta: dict[str, Any] | None = None,
) -> tuple[np.ndarray, str | None]:
    meta_dict = embedded_meta or {}
    prep_ver = (
        params.get("preprocessing_version")
        or (artifact.preprocessing_version if artifact is not None else None)
        or meta_dict.get("preprocessing_version")
        or meta_dict.get("feature_extractor")
    )
    if isinstance(prep_ver, str) and prep_ver in PREPROCESSING_CONTRACTS:
        arr = extract_model_input_by_contract(state.bgr, prep_ver)
        return np.ascontiguousarray(arr, dtype=np.float32), prep_ver

    raw_shape = getattr(input_meta, "shape", None) or []
    tensor = state.preprocessed_tensor
    target_hw: tuple[int, int] | None = None
    layout = str(params.get("layout", "nchw")).lower()
    channels = 3

    if isinstance(raw_shape, list) and len(raw_shape) == 4:
        d1, d2, d3 = raw_shape[1], raw_shape[2], raw_shape[3]
        if isinstance(d1, int) and d1 in (1, 3):
            layout = "nchw"
            channels = d1
            if isinstance(d2, int) and isinstance(d3, int) and d2 > 0 and d3 > 0:
                target_hw = (d2, d3)
        elif isinstance(d3, int) and d3 in (1, 3):
            layout = "nhwc"
            channels = d3
            if isinstance(d1, int) and isinstance(d2, int) and d1 > 0 and d2 > 0:
                target_hw = (d1, d2)

    if tensor is not None and (target_hw is None or tuple(tensor.shape[2:]) == target_hw):
        return np.ascontiguousarray(tensor, dtype=np.float32), None

    cs = "gray" if channels == 1 else str(params.get("color_space", "rgb"))
    built = _build_tensor_from_bgr(
        state.bgr,
        resize_hw=target_hw or params.get("resize_hw"),
        color_space=cs,
        scale=float(params.get("scale", 1.0 / 255.0)),
        layout=layout,
    )
    return built, None


def _find_artifact_ref(
    spec: TaskPackExecutionSpec, model_ref: dict[str, str] | None
) -> TaskPackModelArtifactRef:
    if not model_ref or not model_ref.get("name") or not model_ref.get("version"):
        raise ProcessingError(
            "MISSING_STAGE_MODEL_REF",
            "ONNX pipeline stage requires a valid model_ref { name, version }",
            retryable=False,
        )
    for art in spec.model_artifacts:
        if art.name == model_ref["name"] and art.version == model_ref["version"]:
            return art
    raise ProcessingError(
        "MODEL_ARTIFACT_UNAVAILABLE",
        f"Referenced model '{model_ref['name']}@{model_ref['version']}' not present in job claim",
        retryable=False,
    )


def _load_and_run_onnx(
    ctx: PipelineContext,
    state: PipelineState,
    stage: TaskPackPipelineStage,
) -> tuple[list[np.ndarray], dict[str, Any], TaskPackModelArtifactRef]:
    art = _find_artifact_ref(ctx.task_pack_spec, stage.model_ref)
    if ctx.model_loader is None:
        raise ProcessingError(
            "MODEL_LOADER_UNAVAILABLE",
            f"Worker has no ONNX binary loader configured for '{art.name}@{art.version}'",
            retryable=False,
        )

    cache_key = f"onnx:{art.model_artifact_id}:{art.sha256}"

    def load_session_bundle() -> tuple[Any, dict[str, Any]]:
        loaded: Any = ctx.model_loader(art) if ctx.model_loader else b""
        model_path_attr = getattr(loaded, "path", None)
        if model_path_attr is not None:
            model_source: Any = Path(str(model_path_attr))
            actual_sha = str(getattr(loaded, "sha256", "")).lower()
            if not actual_sha:
                h = hashlib.sha256()
                with model_source.open("rb") as fh:
                    for chunk in iter(lambda: fh.read(65_536), b""):
                        h.update(chunk)
                actual_sha = h.hexdigest().lower()
        elif isinstance(loaded, Path):
            model_source = loaded
            h = hashlib.sha256()
            with model_source.open("rb") as fh:
                for chunk in iter(lambda: fh.read(65_536), b""):
                    h.update(chunk)
            actual_sha = h.hexdigest().lower()
        else:
            model_source = loaded
            actual_sha = hashlib.sha256(loaded).hexdigest().lower()

        if actual_sha != art.sha256.lower():
            raise ProcessingError(
                "WEIGHT_CHECKSUM_MISMATCH",
                f"ONNX weights SHA-256 mismatch for '{art.name}@{art.version}'",
                retryable=False,
            )

        # Build dummy probe tensor cleanly once to benchmark CPU vs CoreML parity
        cpu_probe_sess, _, _ = create_onnx_session(model_source, prefer_coreml=False)
        embedded_probe_meta = _resolve_onnx_model_meta(cpu_probe_sess)
        probe_tensor, _ = _adapt_tensor_to_onnx_input(
            state,
            cpu_probe_sess.get_inputs()[0],
            stage.params,
            artifact=art,
            embedded_meta=embedded_probe_meta,
        )
        del cpu_probe_sess

        max_abs_diff = float(stage.params.get("coreml_max_abs_diff", 1e-3))
        bench = benchmark_onnx_providers(
            model_source,
            probe_tensor,
            max_abs_diff=max_abs_diff,
            warmup_runs=1,
            benchmark_runs=2,
        )
        prefer_coreml = bench["selected_provider"] == "CoreMLExecutionProvider"
        session, active_provider, init_fallback = create_onnx_session(
            model_source, prefer_coreml=prefer_coreml
        )
        bench["active_provider"] = active_provider
        bench["embedded_meta"] = embedded_probe_meta
        if init_fallback:
            bench["fallback_used"] = True
        return session, bench

    session, bench = ctx.onnx_cache.get_or_load(cache_key, load_session_bundle)
    input_meta = session.get_inputs()[0]
    embedded_meta = bench.get("embedded_meta") or _resolve_onnx_model_meta(session)
    input_tensor, resolved_preproc = _adapt_tensor_to_onnx_input(
        state,
        input_meta,
        stage.params,
        artifact=art,
        embedded_meta=embedded_meta if isinstance(embedded_meta, dict) else None,
    )

    t0 = time.perf_counter()
    outputs = session.run(None, {input_meta.name: input_tensor})
    latency_ms = round((time.perf_counter() - t0) * 1000.0, 3)

    exec_meta = {
        "stage_id": stage.id,
        "stage_kind": stage.kind,
        "model_artifact_id": art.model_artifact_id,
        "model_name": art.name,
        "model_version": art.version,
        "model_sha256": art.sha256,
        "architecture": art.architecture or embedded_meta.get("architecture"),
        "preprocessing_version": resolved_preproc,
        "embedded_classes": embedded_meta.get("classes")
        if isinstance(embedded_meta, dict)
        else None,
        "embedded_meta": embedded_meta if isinstance(embedded_meta, dict) else {},
        "active_provider": bench.get("active_provider", bench.get("selected_provider")),
        "fallback_used": bool(bench.get("fallback_used", False)),
        "fallback_reason": bench.get("fallback_reason"),
        "cpu_latency_ms": bench.get("cpu_latency_ms"),
        "coreml_latency_ms": bench.get("coreml_latency_ms"),
        "max_abs_diff": bench.get("max_abs_diff"),
        "inference_latency_ms": latency_ms,
        "peak_rss_mb": get_process_rss_mb(),
    }
    state.provider_executions.append(exec_meta)
    return [np.asarray(o) for o in outputs], exec_meta, art


def _handle_preprocess(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    del ctx
    resize_hw = stage.params.get("resize_hw")
    color_space = str(stage.params.get("color_space", "rgb"))
    scale = float(stage.params.get("scale", 1.0 / 255.0))
    layout = str(stage.params.get("layout", "nchw"))
    tensor = _build_tensor_from_bgr(
        state.bgr,
        resize_hw=resize_hw if isinstance(resize_hw, list) else None,
        color_space=color_space,
        scale=scale,
        layout=layout,
    )
    state.preprocessed_tensor = tensor
    out = {
        "tensor_shape": list(tensor.shape),
        "color_space": color_space,
        "layout": layout,
        "scale": scale,
    }
    state.stage_outputs[stage.id] = out
    return out


def _handle_quality_gate(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    del ctx
    thresholds = stage.params.get("thresholds")
    qa = evaluate_bgr_quality_gate(
        state.bgr,
        thresholds if isinstance(thresholds, dict) else None,
    )
    state.quality_details["quality_gate"] = qa
    for w in qa.get("warnings", []):
        code = str(w.get("code", "QUALITY_WARNING"))
        if code not in state.quality_flags:
            state.quality_flags.append(code)
    if stage.params.get("abort_on_fail") and qa.get("verdict") == "fail":
        state.abstained = True
        state.status = "insufficient_evidence"
    state.stage_outputs[stage.id] = qa
    return qa


def _handle_classical_cv(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    preset = str(stage.params.get("preset", "baseline_inspection"))
    merged_params = {**ctx.parameters, **stage.params}
    if preset == "particle_watershed":
        env = run_particle_inspection(
            ctx.inputs,
            merged_params,
            max_pixels=ctx.max_pixels,
            worker_id=ctx.worker_id,
            progress_cb=None,
        )
    elif preset == "calibration_check":
        env = run_calibration_check(
            ctx.inputs,
            merged_params,
            worker_id=ctx.worker_id,
            progress_cb=None,
        )
    else:
        env = run_baseline_inspection(
            ctx.inputs,
            merged_params,
            max_pixels=ctx.max_pixels,
            worker_id=ctx.worker_id,
            progress_cb=None,
        )
    state.classical_payload = env.payload
    for lim in env.limitations:
        if lim not in state.limitations:
            state.limitations.append(lim)
    state.stage_outputs[stage.id] = env.payload
    return env.payload


def _handle_onnx_classifier(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    outputs, exec_meta, art = _load_and_run_onnx(ctx, state, stage)
    logits = outputs[0].reshape(-1).astype(np.float64)
    if logits.size == 0:
        raise ProcessingError(
            "INVALID_ONNX_OUTPUT",
            "onnx_classifier model returned empty logits tensor",
            retryable=False,
        )
    shifted = logits - np.max(logits)
    exp_scores = np.exp(shifted)
    probs = exp_scores / np.sum(exp_scores)

    raw_labels = stage.params.get("labels") or exec_meta.get("embedded_classes")
    labels = (
        [str(lbl) for lbl in raw_labels]
        if isinstance(raw_labels, list) and len(raw_labels) == logits.size
        else [f"class_{i}" for i in range(logits.size)]
    )
    best_idx = int(np.argmax(probs))
    out = {
        "predicted_class_index": best_idx,
        "predicted_label": labels[best_idx],
        "confidence": round(float(probs[best_idx]), 6),
        "probabilities": {labels[i]: round(float(probs[i]), 6) for i in range(logits.size)},
        "model": f"{art.name}@{art.version}",
        "architecture": exec_meta.get("architecture"),
        "preprocessing_version": exec_meta.get("preprocessing_version"),
        "provider": exec_meta["active_provider"],
        "fallback_used": exec_meta["fallback_used"],
    }
    state.classification = out
    state.stage_outputs[stage.id] = out
    return out


def _handle_onnx_detector(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    outputs, exec_meta, art = _load_and_run_onnx(ctx, state, stage)
    conf_thresh = float(stage.params.get("confidence_threshold", 0.25))
    iou_thresh = float(stage.params.get("nms_iou_threshold", 0.45))
    max_det = max(1, min(200, int(stage.params.get("max_detections", 50))))
    raw_labels = stage.params.get("labels") or exec_meta.get("embedded_classes")
    labels = [str(lbl) for lbl in raw_labels] if isinstance(raw_labels, list) else []

    if exec_meta.get("architecture") == "compact_grid_detector_onnx":
        detections = decode_grid_detector_outputs(
            outputs[0],
            state.width,
            state.height,
            labels,
            conf_threshold=conf_thresh,
            iou_threshold=iou_thresh,
            max_detections=max_det,
        )
        state.detections = detections
        out = {
            "detected_count": len(detections),
            "detections": detections,
            "confidence_threshold": conf_thresh,
            "nms_iou_threshold": iou_thresh,
            "model": f"{art.name}@{art.version}",
            "architecture": exec_meta.get("architecture"),
            "preprocessing_version": exec_meta.get("preprocessing_version"),
            "provider": exec_meta["active_provider"],
            "fallback_used": exec_meta["fallback_used"],
        }
        state.stage_outputs[stage.id] = out
        return out

    detections: list[dict[str, Any]] = []
    # Support common ONNX detector outputs: [N, 6] or [1, N, 6] ([x1, y1, x2, y2, score, class_id])
    # or two tensors (boxes [1, N, 4], scores [1, N] / [1, N, C])
    primary = outputs[0]
    if primary.ndim == 3 and primary.shape[0] == 1:
        primary = primary[0]

    if primary.ndim == 2 and primary.shape[1] >= 6:
        for idx, row in enumerate(primary[:max_det]):
            score = float(row[4])
            if score < conf_thresh:
                continue
            cls_id = int(round(float(row[5])))
            x1, y1, x2, y2 = [float(v) for v in row[:4]]
            # Auto-rescale normalized [0..1] coords to image pixels if all <= 1.5
            if max(abs(x1), abs(y1), abs(x2), abs(y2)) <= 1.5:
                x1, x2 = x1 * state.width, x2 * state.width
                y1, y2 = y1 * state.height, y2 * state.height
            detections.append(
                {
                    "id": f"det_{idx + 1}",
                    "class_id": cls_id,
                    "label": labels[cls_id] if 0 <= cls_id < len(labels) else f"class_{cls_id}",
                    "confidence": round(score, 6),
                    "bbox": {
                        "x": max(0, round(x1)),
                        "y": max(0, round(y1)),
                        "width": max(1, round(x2 - x1)),
                        "height": max(1, round(y2 - y1)),
                    },
                }
            )
    elif len(outputs) >= 2:
        boxes = outputs[0][0] if outputs[0].ndim == 3 else outputs[0]
        scores_arr = outputs[1][0] if outputs[1].ndim == 3 else outputs[1]
        for idx in range(min(len(boxes), len(scores_arr), max_det)):
            b = boxes[idx]
            s_row = np.asarray(scores_arr[idx]).reshape(-1)
            cls_id = int(np.argmax(s_row)) if s_row.size > 1 else 0
            score = float(s_row[cls_id]) if s_row.size > 0 else 0.0
            if score < conf_thresh:
                continue
            x1, y1, x2, y2 = [float(v) for v in b[:4]]
            if max(abs(x1), abs(y1), abs(x2), abs(y2)) <= 1.5:
                x1, x2 = x1 * state.width, x2 * state.width
                y1, y2 = y1 * state.height, y2 * state.height
            detections.append(
                {
                    "id": f"det_{idx + 1}",
                    "class_id": cls_id,
                    "label": labels[cls_id] if 0 <= cls_id < len(labels) else f"class_{cls_id}",
                    "confidence": round(score, 6),
                    "bbox": {
                        "x": max(0, round(x1)),
                        "y": max(0, round(y1)),
                        "width": max(1, round(x2 - x1)),
                        "height": max(1, round(y2 - y1)),
                    },
                }
            )

    state.detections = detections
    out = {
        "detected_count": len(detections),
        "detections": detections,
        "confidence_threshold": conf_thresh,
        "model": f"{art.name}@{art.version}",
        "provider": exec_meta["active_provider"],
        "fallback_used": exec_meta["fallback_used"],
    }
    state.stage_outputs[stage.id] = out
    return out


def _handle_onnx_segmenter(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    outputs, exec_meta, art = _load_and_run_onnx(ctx, state, stage)
    if exec_meta.get("architecture") == "compact_unet_instance_seg_onnx":
        raw_labels = stage.params.get("labels") or exec_meta.get("embedded_classes")
        labels = [str(lbl) for lbl in raw_labels] if isinstance(raw_labels, list) else []
        mask_thresh = float(stage.params.get("mask_threshold", stage.params.get("threshold", 0.45)))
        decoded = decode_instance_seg_outputs(
            outputs[0],
            state.width,
            state.height,
            labels,
            mask_threshold=mask_thresh,
            render_overlay=bool(stage.params.get("render_overlay", True)),
            bgr=state.bgr,
        )
        state.detections = decoded["instances"]
        out = {
            "mask_shape": decoded["mask_shape"],
            "foreground_pixels": decoded["foreground_pixels"],
            "foreground_ratio": decoded["foreground_ratio"],
            "instance_count": decoded["instance_count"],
            "instances": decoded["instances"],
            "overlay_png_base64": decoded["overlay_png_base64"],
            "model": f"{art.name}@{art.version}",
            "architecture": exec_meta.get("architecture"),
            "preprocessing_version": exec_meta.get("preprocessing_version"),
            "provider": exec_meta["active_provider"],
            "fallback_used": exec_meta["fallback_used"],
        }
        state.segmentation = out
        state.stage_outputs[stage.id] = out
        return out

    logits = outputs[0]
    if logits.ndim == 4:
        logits = logits[0]
    if logits.ndim == 3 and logits.shape[0] > 1:
        mask = np.argmax(logits, axis=0)
        fg = (mask > 0).astype(np.uint8)
    else:
        plane = logits[0] if logits.ndim == 3 else logits
        thresh = float(stage.params.get("threshold", 0.5))
        fg = (plane >= thresh).astype(np.uint8)

    total_px = max(1, int(fg.size))
    fg_px = int(np.count_nonzero(fg))
    out = {
        "mask_shape": [int(fg.shape[0]), int(fg.shape[1])],
        "foreground_pixels": fg_px,
        "foreground_ratio": round(fg_px / total_px, 6),
        "model": f"{art.name}@{art.version}",
        "provider": exec_meta["active_provider"],
        "fallback_used": exec_meta["fallback_used"],
    }
    state.segmentation = out
    state.stage_outputs[stage.id] = out
    return out


def _handle_onnx_anomaly(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    outputs, exec_meta, art = _load_and_run_onnx(ctx, state, stage)
    raw_emb = exec_meta.get("embedded_meta")
    emb: dict[str, Any] = raw_emb if isinstance(raw_emb, dict) else {}
    if exec_meta.get("architecture") == "normal_patch_memory_anomaly_onnx":
        threshold = float(stage.params.get("threshold", emb.get("threshold", 1.0)))
        abstain_margin = float(stage.params.get("abstain_margin", emb.get("abstain_margin", 0.1)))
        dec = decode_anomaly_outputs(
            outputs[0],
            state.bgr,
            threshold=threshold,
            abstain_margin=abstain_margin,
            render_overlay=bool(stage.params.get("render_overlay", True)),
        )
        if dec["abstained"]:
            state.abstained = True
            state.status = "insufficient_evidence"
        out = {
            "anomaly_score": dec["anomaly_score"],
            "max_patch_score": dec["max_patch_score"],
            "max_map_score": dec["max_patch_score"],
            "threshold": dec["threshold"],
            "abstain_band": dec["abstain_band"],
            "is_anomalous": dec["is_anomalous"],
            "predicted_label": dec["predicted_label"],
            "confidence": dec["confidence"],
            "abstained": dec["abstained"],
            "abstention_reasons": dec["abstention_reasons"],
            "map_shape": dec["map_shape"],
            "patch_map": dec["patch_map"],
            "overlay_png_base64": dec["overlay_png_base64"],
            "quality_vs_defect_separation": dec["quality_vs_defect_separation"],
            "model_specification": emb.get("model_specification"),
            "requires_human_verification": True,
            "model": f"{art.name}@{art.version}",
            "architecture": exec_meta.get("architecture"),
            "preprocessing_version": exec_meta.get("preprocessing_version"),
            "provider": exec_meta["active_provider"],
            "fallback_used": exec_meta["fallback_used"],
        }
        state.anomaly = out
        state.stage_outputs[stage.id] = out
        return out

    threshold = float(stage.params.get("threshold", 0.5))
    arr = outputs[0].astype(np.float64)
    score = float(np.mean(np.abs(arr))) if arr.size > 1 else float(arr.reshape(-1)[0])
    max_score = float(np.max(arr)) if arr.size > 0 else score
    out = {
        "anomaly_score": round(score, 6),
        "max_map_score": round(max_score, 6),
        "threshold": threshold,
        "is_anomalous": score >= threshold,
        "requires_human_verification": True,
        "model": f"{art.name}@{art.version}",
        "provider": exec_meta["active_provider"],
        "fallback_used": exec_meta["fallback_used"],
    }
    state.anomaly = out
    state.stage_outputs[stage.id] = out
    return out


def _handle_onnx_regressor(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    outputs, exec_meta, art = _load_and_run_onnx(ctx, state, stage)
    raw_emb = exec_meta.get("embedded_meta")
    emb: dict[str, Any] = raw_emb if isinstance(raw_emb, dict) else {}
    pred_val = round(float(outputs[0].reshape(-1)[0]), 6)
    res_std = float(stage.params.get("residual_std", emb.get("val_residual_std", 0.1)))
    target_var = str(
        stage.params.get("target_variable", emb.get("target_variable", "predicted_value"))
    )
    target_unit = str(stage.params.get("target_unit", emb.get("target_unit", "unit")))
    tr_range = stage.params.get("train_range", emb.get("train_range", [0.0, 1.0]))
    r_margin = float(stage.params.get("range_margin", emb.get("range_margin", 0.5)))
    span = max(1e-3, float(tr_range[1]) - float(tr_range[0]))
    low_lim = float(tr_range[0]) - r_margin * span
    high_lim = float(tr_range[1]) + r_margin * span
    sep = classify_quality_vs_defect_separation(state.bgr)
    abstained = False
    reasons: list[str] = []
    if sep["is_capture_quality_failure"]:
        abstained = True
        codes = ", ".join(sep["warning_codes"])
        reasons.append(f"CAPTURE_QUALITY_FAIL_NOT_PRODUCT_DEFECT: {codes}")
    if pred_val < low_lim or pred_val > high_lim:
        abstained = True
        reasons.append(
            f"OUT_OF_ENVELOPE_EXTRAPOLATION: {pred_val:.4f} outside "
            f"[{low_lim:.4f}, {high_lim:.4f}] {target_unit}"
        )
    if abstained:
        state.abstained = True
        state.status = "insufficient_evidence"
    ci_half = round(1.96 * res_std, 6)
    out = {
        "target_variable": target_var,
        "target_unit": target_unit,
        "predicted_value": None if abstained else pred_val,
        "raw_predicted_value": pred_val,
        "residual_std": round(res_std, 6),
        "uncertainty_interval_95": [round(pred_val - ci_half, 6), round(pred_val + ci_half, 6)],
        "valid_envelope": [round(low_lim, 6), round(high_lim, 6)],
        "abstained": abstained,
        "abstention_reasons": reasons,
        "quality_vs_defect_separation": sep,
        "model_specification": emb.get("model_specification"),
        "requires_human_verification": True,
        "model": f"{art.name}@{art.version}",
        "architecture": exec_meta.get("architecture"),
        "preprocessing_version": exec_meta.get("preprocessing_version"),
        "provider": exec_meta["active_provider"],
        "fallback_used": exec_meta["fallback_used"],
    }
    state.regression = out
    state.stage_outputs[stage.id] = out
    return out


def _handle_postprocess_metrology(
    ctx: PipelineContext, state: PipelineState, stage: TaskPackPipelineStage
) -> dict[str, Any]:
    del stage
    raw_cal = ctx.parameters.get("calibration")
    ok, refusal_reason, cal_cfg = validate_runtime_calibration_payload(
        raw_cal if isinstance(raw_cal, dict) else None
    )

    if not ok or cal_cfg is None:
        state.coordinate_space = "pixel"
        msg = (
            "Client-supplied scale refused without verified calibration_profile_id; "
            "outputs remain in uncalibrated pixel units."
            if raw_cal is not None
            else (
                "No active planar calibration profile provided; outputs remain in "
                "uncalibrated pixel units."
            )
        )
        if msg not in state.limitations:
            state.limitations.append(msg)
        if raw_cal is not None and refusal_reason:
            state.quality_flags.append(f"calibration_refused:{refusal_reason}")
        out = {
            "coordinate_space": "pixel",
            "calibrated": False,
            "physical_units_refused": raw_cal is not None,
            "reason": refusal_reason or "uncalibrated",
            "scale_mm_per_px": None,
            "calibration_provenance": {
                "measurement_coordinate_system": "pixel_space",
                "calibration_profile_id": None,
                "unsupported_coordinate_systems": ["reconstructed_3d"],
            },
        }
        state.stage_outputs["postprocess_metrology"] = out
        return out

    state.coordinate_space = "planar_mm"
    scaled_boxes: list[dict[str, Any]] = []
    for det in state.detections:
        bbox = det.get("bbox", {})
        x_px = float(bbox.get("x", 0.0))
        y_px = float(bbox.get("y", 0.0))
        w_px = float(bbox.get("width", 0.0))
        h_px = float(bbox.get("height", 0.0))
        width_meas = measure_planar_distance(
            (x_px, y_px),
            (x_px + w_px, y_px),
            calibration=cal_cfg,
        )
        height_meas = measure_planar_distance(
            (x_px, y_px),
            (x_px, y_px + h_px),
            calibration=cal_cfg,
        )
        if (
            width_meas["coordinate_space"] == "planar_mm"
            and height_meas["coordinate_space"] == "planar_mm"
        ):
            w_mm = float(width_meas["value"])
            h_mm = float(height_meas["value"])
            scaled_boxes.append(
                {
                    "id": det.get("id"),
                    "width_mm": round(w_mm, 4),
                    "height_mm": round(h_mm, 4),
                    "area_mm2": round(w_mm * h_mm, 4),
                    "width_uncertainty_mm": width_meas["uncertainty"]["abs_uncertainty"],
                    "height_uncertainty_mm": height_meas["uncertainty"]["abs_uncertainty"],
                }
            )
    ppm = cal_cfg.get("pixels_per_mm")
    scale_mm_per_px = (
        round(1.0 / float(ppm), 6) if isinstance(ppm, (int, float)) and ppm > 0 else None
    )
    out = {
        "coordinate_space": "planar_mm",
        "calibrated": True,
        "scale_mm_per_px": scale_mm_per_px,
        "calibration_profile_id": cal_cfg.get("calibration_profile_id"),
        "scaled_detections": scaled_boxes,
        "calibration_provenance": {
            "measurement_coordinate_system": "calibrated_planar",
            "calibration_profile_id": cal_cfg.get("calibration_profile_id"),
            "calibration_version": cal_cfg.get("calibration_version"),
            "method": cal_cfg.get("method"),
            "intrinsics_undistortion_applied": isinstance(cal_cfg.get("camera_matrix"), list)
            and isinstance(cal_cfg.get("dist_coeffs"), list),
            "unsupported_coordinate_systems": ["reconstructed_3d"],
        },
    }
    state.stage_outputs["postprocess_metrology"] = out
    return out


PIPELINE_STAGE_HANDLERS: dict[
    str, Callable[[PipelineContext, PipelineState, TaskPackPipelineStage], dict[str, Any]]
] = {
    "preprocess": _handle_preprocess,
    "quality_gate": _handle_quality_gate,
    "classical_cv": _handle_classical_cv,
    "onnx_classifier": _handle_onnx_classifier,
    "onnx_detector": _handle_onnx_detector,
    "onnx_segmenter": _handle_onnx_segmenter,
    "onnx_anomaly": _handle_onnx_anomaly,
    "onnx_regressor": _handle_onnx_regressor,
    "postprocess_metrology": _handle_postprocess_metrology,
}


def execute_declarative_pipeline(
    spec: TaskPackExecutionSpec,
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    job_id: str = "job_local",
    onnx_cache: ModelCache | None = None,
    model_loader: Callable[[TaskPackModelArtifactRef], bytes] | None = None,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    """Execute a validated declarative Task Pack pipeline without eval/exec/arbitrary code."""
    if not inputs:
        raise ProcessingError(
            "MISSING_JOB_INPUTS",
            (
                f"Task Pack '{spec.task_pack_id}@{spec.task_pack_version}' "
                "requires at least one input image"
            ),
            retryable=False,
        )
    stages = spec.execution_pipeline or []
    if not stages:
        raise ProcessingError(
            "INVALID_TASK_PACK_PIPELINE",
            (
                f"Task Pack '{spec.task_pack_id}@{spec.task_pack_version}' "
                "has empty execution_pipeline"
            ),
            retryable=False,
        )

    started = time.perf_counter()
    bgr = _decode_bounded_bgr(inputs[0][1], max_pixels)
    h, w = int(bgr.shape[0]), int(bgr.shape[1])

    ctx = PipelineContext(
        worker_id=worker_id,
        job_id=job_id,
        max_pixels=max_pixels,
        task_pack_spec=spec,
        inputs=inputs,
        parameters=parameters,
        onnx_cache=onnx_cache or ModelCache(max_models=1, idle_ttl_seconds=120.0),
        model_loader=model_loader,
        progress_cb=progress_cb,
    )
    state = PipelineState(bgr=bgr, width=w, height=h)

    total = len(stages)
    for idx, stage in enumerate(stages):
        handler = PIPELINE_STAGE_HANDLERS.get(stage.kind)
        if handler is None:
            raise ProcessingError(
                "UNTRUSTED_PIPELINE_STAGE",
                f"Stage kind '{stage.kind}' is not in the worker stage allowlist",
                retryable=False,
            )
        if progress_cb is not None:
            pct = 20 + int(((idx + 1) / total) * 65)
            progress_cb(f"pipeline:{stage.kind}", pct)

        t_stage = time.perf_counter()
        stage_out = handler(ctx, state, stage)
        state.stage_traces.append(
            {
                "id": stage.id,
                "kind": stage.kind,
                "elapsed_ms": round((time.perf_counter() - t_stage) * 1000.0, 2),
                "summary_keys": sorted(stage_out.keys()),
            }
        )
        if state.abstained:
            break

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()
    payload: dict[str, Any] = {
        "coordinate_space": state.coordinate_space,
        "pipeline_id": spec.task_pack_id,
        "pipeline_version": spec.task_pack_version,
        "stages": state.stage_traces,
        "stage_outputs": state.stage_outputs,
        "image_dimensions": {"width": state.width, "height": state.height},
    }
    if state.classification is not None:
        payload["classification"] = state.classification
    if state.detections or any(s.kind == "onnx_detector" for s in stages):
        payload["detected_count"] = len(state.detections)
        payload["detections"] = state.detections
    if state.segmentation is not None:
        payload["segmentation"] = state.segmentation
    if state.anomaly is not None:
        payload["anomaly"] = state.anomaly
    if state.regression is not None:
        payload["regression"] = state.regression
    if state.classical_payload is not None:
        payload["classical_cv"] = state.classical_payload

    if not state.limitations:
        state.limitations.append(
            "Declarative Task Pack predictions require human review before acceptance "
            "as verified ground truth."
        )

    return AnalysisResultEnvelope(
        schema_version="1.0",
        status="insufficient_evidence" if state.abstained else "complete",
        payload=payload,
        quality={
            "input_count": len(inputs),
            "flags": state.quality_flags,
            **state.quality_details,
        },
        limitations=state.limitations,
        execution={
            "adapter": "declarative_pipeline",
            "algorithm_version": f"declarative-{spec.task_pack_version}",
            "manifest_sha256": spec.manifest_sha256,
            "runtime": "python+onnxruntime" if state.provider_executions else "python",
            "python_version": caps.python_version,
            "opencv_version": caps.opencv_version,
            "onnxruntime_version": caps.onnxruntime_version,
            "onnx_executions": state.provider_executions,
            "worker_id": worker_id,
            "elapsed_ms": elapsed_ms,
            "peak_rss_mb": get_process_rss_mb(),
        },
    )
