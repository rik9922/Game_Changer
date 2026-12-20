from __future__ import annotations

import contextlib
import hashlib
import os
import shutil
import signal
import tempfile
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from vision_worker.client import StagedFileRef, WorkerApiClient, WorkerClientError
from vision_worker.config import WorkerConfig
from vision_worker.contracts import (
    AnalysisResultEnvelope,
    ClaimEnvelope,
    DeployedModelSpec,
    TaskPackModelArtifactRef,
    WorkerHeartbeatSnapshot,
)
from vision_worker.otel_traces import init_worker_tracing
from vision_worker.processors import ProcessingError, dispatch_task_pack, get_process_rss_mb
from vision_worker.runtime_providers import ModelCache, detect_runtime_capabilities
from vision_worker.training_engine import predict_with_weights


class VisionWorker:
    """Single-concurrency local vision worker managing leases, heartbeats, and CPU/CoreML."""

    def __init__(
        self,
        config: WorkerConfig,
        *,
        client: WorkerApiClient | Any | None = None,
        model_cache: ModelCache | None = None,
    ) -> None:
        self.config = config
        self.client: Any = client or WorkerApiClient(config.api_base_url, config.worker_auth_token)
        self.model_cache = model_cache or ModelCache(
            max_models=2,
            idle_ttl_seconds=config.model_idle_unload_seconds,
        )
        # Bound heavy ONNX Runtime sessions strictly to 1 active graph on 16 GB M5 unified memory
        self.onnx_cache = ModelCache(
            max_models=1,
            idle_ttl_seconds=config.model_idle_unload_seconds,
        )
        self._caps = detect_runtime_capabilities()
        self._tracer, self._tracer_provider = init_worker_tracing(config.var_root)
        self._stop_requested = False

    def request_stop(self) -> None:
        self._stop_requested = True

    def write_heartbeat(self, active_job_id: str | None = None) -> Path:
        hb_path = self.config.heartbeat_path
        hb_path.parent.mkdir(parents=True, exist_ok=True)
        snapshot = WorkerHeartbeatSnapshot(
            timestamp=datetime.now(UTC).isoformat().replace("+00:00", "Z"),
            worker_id=self.config.worker_id,
            pid=os.getpid(),
            rss_mb=get_process_rss_mb(),
            active_job_id=active_job_id,
            providers=self._caps.onnxruntime_providers,
            model_cache_count=self.model_cache.loaded_count(),
        )
        tmp_path = hb_path.with_name(f".{hb_path.name}.{os.getpid()}.tmp")
        tmp_path.write_text(snapshot.model_dump_json(), encoding="utf-8")
        os.replace(tmp_path, hb_path)
        return hb_path

    def _execute_claim(self, claim: ClaimEnvelope) -> str:
        job = claim.job
        started_at = time.monotonic()
        effective_timeout = min(self.config.max_job_timeout_seconds, max(5, job.timeout_seconds))

        self.write_heartbeat(active_job_id=job.id)
        with self._tracer.start_as_current_span("vision_worker.job.execute") as span:
            span.set_attribute("job_id", job.id)
            span.set_attribute("correlation_id", job.id)
            span.set_attribute("worker_id", self.config.worker_id)
            span.set_attribute("task_pack_id", job.task_pack_id)
            try:
                status = self._execute_claim_inner(claim, started_at, effective_timeout)
                span.set_attribute("outcome", status)
                return status
            finally:
                with contextlib.suppress(Exception):
                    self._tracer_provider.force_flush()

    def _execute_claim_inner(
        self,
        claim: ClaimEnvelope,
        started_at: float,
        effective_timeout: float,
    ) -> str:
        job = claim.job
        lease_token = claim.lease_token
        try:
            # Memory safety guard before loading heavy image arrays
            rss_mb = get_process_rss_mb()
            if rss_mb > float(self.config.max_memory_mb):
                self.model_cache.clear()
                self.onnx_cache.clear()
                rss_after_clear = get_process_rss_mb()
                if rss_after_clear > float(self.config.max_memory_mb):
                    raise ProcessingError(
                        "WORKER_MEMORY_EXCEEDED",
                        (
                            f"Worker RSS ({rss_after_clear} MiB) exceeds max_memory_mb "
                            f"({self.config.max_memory_mb})"
                        ),
                        retryable=True,
                    )

            hb = self.client.heartbeat(
                job.id,
                self.config.worker_id,
                lease_token,
                lease_seconds=self.config.lease_seconds,
                progress_stage="downloading_inputs",
                progress_percent=10,
            )
            if hb.cancel_requested:
                return "cancelled"

            with tempfile.TemporaryDirectory(prefix="cip-job-") as staging_dir_raw:
                staging_dir = Path(staging_dir_raw)
                free_bytes = shutil.disk_usage(staging_dir).free
                if free_bytes < self.config.download_chunk_bytes:
                    raise ProcessingError(
                        "DISK_QUOTA_EXCEEDED",
                        "Insufficient free disk space for worker job staging",
                        retryable=True,
                    )

                staged_bytes_total = 0
                staged_inputs: list[tuple[Any, StagedFileRef | bytes]] = []
                use_streaming = callable(getattr(self.client, "download_asset_to_file", None))
                for item in job.input_manifest:
                    if (time.monotonic() - started_at) > effective_timeout:
                        raise ProcessingError(
                            "WORKER_TIMEOUT",
                            f"Job exceeded worker execution timeout ({effective_timeout}s)",
                            retryable=True,
                        )
                    remaining_budget = self.config.max_job_staged_bytes - staged_bytes_total
                    if remaining_budget <= 0:
                        raise ProcessingError(
                            "JOB_STAGING_QUOTA_EXCEEDED",
                            (
                                f"Job inputs exceed max_job_staged_bytes "
                                f"({self.config.max_job_staged_bytes})"
                            ),
                            retryable=False,
                        )
                    per_file_cap = min(self.config.max_asset_download_bytes, remaining_budget)
                    if use_streaming:
                        ref: StagedFileRef = self.client.download_asset_to_file(
                            job,
                            item.asset_id,
                            staging_dir,
                            self.config.worker_id,
                            lease_token,
                            expected_sha256=getattr(item, "sha256", None),
                            expected_byte_size=getattr(item, "byte_size", None),
                            max_bytes=per_file_cap,
                            chunk_bytes=self.config.download_chunk_bytes,
                            max_duration_seconds=self.config.max_download_seconds,
                        )
                        staged_bytes_total += ref.byte_size
                        staged_inputs.append((item, ref))
                    else:
                        raw = self.client.download_asset(
                            job, item.asset_id, self.config.worker_id, lease_token
                        )
                        staged_bytes_total += len(raw)
                        staged_inputs.append((item, raw))

                def report_progress(stage: str, pct: int) -> None:
                    self.write_heartbeat(active_job_id=job.id)
                    hb_inner = self.client.heartbeat(
                        job.id,
                        self.config.worker_id,
                        lease_token,
                        lease_seconds=self.config.lease_seconds,
                        progress_stage=stage,
                        progress_percent=pct,
                    )
                    if hb_inner.cancel_requested:
                        raise ProcessingError(
                            "JOB_CANCELLED", "Job cancelled by operator", retryable=False
                        )
                    if (time.monotonic() - started_at) > effective_timeout:
                        raise ProcessingError(
                            "WORKER_TIMEOUT",
                            f"Job exceeded worker execution timeout ({effective_timeout}s)",
                            retryable=True,
                        )

                if claim.deployed_model is not None:
                    result, model_prov = self._run_deployed_model(
                        job.id,
                        lease_token,
                        claim.deployed_model,
                        staged_inputs,
                        report_progress,
                        staging_dir=staging_dir,
                    )
                    self.client.complete(
                        job.id,
                        self.config.worker_id,
                        lease_token,
                        result,
                        model_provenance=model_prov,
                    )
                    return "succeeded"

                def load_pack_model_weights(art: TaskPackModelArtifactRef) -> Any:
                    stream_fn = getattr(
                        self.client, "download_task_pack_model_weights_to_file", None
                    )
                    if callable(stream_fn):
                        return stream_fn(
                            job.id,
                            art.model_artifact_id,
                            staging_dir,
                            self.config.worker_id,
                            lease_token,
                            expected_sha256=art.sha256,
                            max_bytes=self.config.max_model_download_bytes,
                            chunk_bytes=self.config.download_chunk_bytes,
                            max_duration_seconds=self.config.max_download_seconds,
                        )
                    return self.client.download_task_pack_model_weights(
                        job.id, art.model_artifact_id, self.config.worker_id, lease_token
                    )

                adapter_inputs = [
                    (item, ref.path.read_bytes() if isinstance(ref, StagedFileRef) else ref)
                    for item, ref in staged_inputs
                ]
                result = dispatch_task_pack(
                    job.task_pack_id,
                    job.task_pack_version,
                    adapter_inputs,
                    job.parameters,
                    max_pixels=self.config.max_image_pixels,
                    worker_id=self.config.worker_id,
                    job_id=job.id,
                    task_pack_spec=claim.task_pack_spec,
                    onnx_cache=self.onnx_cache,
                    model_loader=load_pack_model_weights,
                    progress_cb=report_progress,
                )

                self.client.complete(job.id, self.config.worker_id, lease_token, result)
                return "succeeded"

        except ProcessingError as exc:
            self._safe_fail(
                job.id,
                lease_token,
                error_code=exc.error_code,
                error_message=exc.message,
                retryable=exc.retryable,
            )
            return "failed"
        except WorkerClientError as exc:
            if exc.code in {"JOB_CANCELLED", "LEASE_LOST"}:
                return "lease_lost_or_cancelled"
            self._safe_fail(
                job.id,
                lease_token,
                error_code=exc.code,
                error_message=exc.message,
                retryable=exc.status_code >= 500,
            )
            return "failed"
        except Exception as exc:
            self._safe_fail(
                job.id,
                lease_token,
                error_code="WORKER_UNHANDLED_ERROR",
                error_message=str(exc) or "Unexpected vision worker failure",
                retryable=False,
            )
            return "failed"
        finally:
            self.write_heartbeat(active_job_id=None)

    def _run_deployed_model(
        self,
        job_id: str,
        lease_token: str,
        spec: DeployedModelSpec,
        downloaded_inputs: list[tuple[Any, StagedFileRef | bytes]],
        report_progress: Any,
        *,
        staging_dir: Path | None = None,
    ) -> tuple[AnalysisResultEnvelope, dict[str, Any]]:
        if not downloaded_inputs:
            raise ProcessingError(
                "MISSING_JOB_INPUTS",
                "Deployed model inference requires at least one verified image input",
                retryable=False,
            )

        report_progress("loading_deployed_weights", 45)
        is_onnx_arch = (spec.architecture or "").endswith("_onnx")
        stream_weights_fn = getattr(self.client, "download_model_weights_to_file", None)

        with tempfile.TemporaryDirectory(prefix="camera-intel-pred-") as tmpdir:
            tmp = staging_dir or Path(tmpdir)
            if callable(stream_weights_fn):
                ext = ".onnx" if is_onnx_arch else ".bin"
                w_ref: StagedFileRef = stream_weights_fn(
                    job_id,
                    tmp,
                    self.config.worker_id,
                    lease_token,
                    expected_sha256=spec.model_sha256,
                    ext=ext,
                    max_bytes=self.config.max_model_download_bytes,
                    chunk_bytes=self.config.download_chunk_bytes,
                    max_duration_seconds=self.config.max_download_seconds,
                )
                with w_ref.path.open("rb") as fh:
                    head = fh.read(64)
                is_onnx = is_onnx_arch or not head.lstrip().startswith(b"{")
                weights_file = tmp / ("weights.onnx" if is_onnx else "weights.json")
                if w_ref.path != weights_file:
                    os.replace(w_ref.path, weights_file)
            else:
                weights_bytes = self.client.download_model_weights(
                    job_id, self.config.worker_id, lease_token
                )
                actual_sha = hashlib.sha256(weights_bytes).hexdigest().lower()
                if actual_sha != spec.model_sha256.lower():
                    raise ProcessingError(
                        "WEIGHT_CHECKSUM_MISMATCH",
                        f"Downloaded weights SHA-256 mismatch (expected {spec.model_sha256})",
                        retryable=False,
                    )
                is_onnx = is_onnx_arch or not weights_bytes.lstrip().startswith(b"{")
                weights_file = tmp / ("weights.onnx" if is_onnx else "weights.json")
                weights_file.write_bytes(weights_bytes)

            report_progress("running_deployed_inference", 70)
            _manifest, first_input = downloaded_inputs[0]
            if isinstance(first_input, StagedFileRef):
                image_file = first_input.path
            else:
                image_file = tmp / "input_image.bin"
                image_file.write_bytes(first_input)
            try:
                pred = predict_with_weights(weights_file, spec.model_sha256, image_file)
            except ValueError as exc:
                msg = str(exc)
                err_code = msg.split(":", 1)[0] if ":" in msg else "DEPLOYED_PREDICT_FAILED"
                raise ProcessingError(err_code, msg, retryable=False) from exc

        arch_used = str(pred.get("architecture") or spec.architecture or "unknown")
        task_type = str(pred.get("task_type") or "classification")
        if arch_used == "compact_conv_image_onnx":
            model_limitation = (
                "Compact 64x64 pixel-tensor ONNX CNN classification output; "
                "subject to training domain & resolution envelope."
            )
        elif arch_used == "pretrained_mobilenet_v3_small_onnx":
            model_limitation = (
                "Local MobileNetV3-Small transfer-learned ONNX classification output; "
                "subject to training domain envelope."
            )
        elif arch_used == "compact_grid_detector_onnx":
            model_limitation = (
                "Compact 128x128 grid ONNX object detector output; bounding-box detections "
                "require calibration for physical dimensions and human verification."
            )
        elif arch_used == "compact_unet_instance_seg_onnx":
            model_limitation = (
                "Compact 128x128 encoder-decoder ONNX instance-segmentation output; "
                "pixel masks require calibrated planar scale for physical area and review."
            )
        elif arch_used == "normal_patch_memory_anomaly_onnx":
            model_limitation = (
                "Normal-only spatial patch memory ONNX anomaly detector; capture quality "
                "failures abstain cleanly instead of reporting product defects, and human "
                "review is required."
            )
        elif arch_used == "compact_visual_regressor_onnx":
            model_limitation = (
                "Compact 64x64 ONNX continuous regressor with ±2σ validation residual intervals; "
                "out-of-envelope predictions and failed captures abstain and require human review."
            )
        else:
            model_limitation = "Classical engineered-feature trained model classification output."
        backend_used = "onnxruntime_cpu" if is_onnx else "numpy_opencv_cpu"

        threshold = getattr(spec, "abstention_threshold", None)
        conf_val = float(pred["confidence"])
        model_abstained = bool(pred.get("abstained", False))
        conf_abstained = threshold is not None and conf_val < float(threshold)
        abstained = model_abstained or conf_abstained
        abstention_reasons = [str(r) for r in pred.get("abstention_reasons", [])]
        if conf_abstained and threshold is not None:
            abstention_reasons.append(
                f"CONFIDENCE_BELOW_THRESHOLD: {conf_val:.3f} < {float(threshold):.3f}"
            )

        detections_out = pred.get("detections")
        seg_out = pred.get("segmentation")
        anom_out = pred.get("anomaly")
        reg_out = pred.get("regression")
        qvd_sep = pred.get("quality_vs_defect_separation")
        model_spec_meta = pred.get("model_specification")
        payload_out: dict[str, Any] = {
            "summary": {
                "task_type": task_type,
                "predicted_label": None if abstained else pred["predicted_label"],
                "confidence": pred["confidence"],
                "classes": pred["classes"],
                "architecture": arch_used,
                **(
                    {"preprocessing_version": pred["preprocessing_version"]}
                    if pred.get("preprocessing_version")
                    else {}
                ),
                **(
                    {"object_count": 0 if abstained else len(detections_out)}
                    if isinstance(detections_out, list)
                    else {}
                ),
                **(
                    {"instance_count": 0 if abstained else int(seg_out.get("instance_count", 0))}
                    if isinstance(seg_out, dict)
                    else {}
                ),
                **(
                    {
                        "anomaly_score": anom_out.get("anomaly_score"),
                        "is_anomalous": False if abstained else bool(anom_out.get("is_anomalous")),
                    }
                    if isinstance(anom_out, dict)
                    else {}
                ),
                **(
                    {
                        "predicted_value": None if abstained else reg_out.get("predicted_value"),
                        "target_unit": reg_out.get("target_unit"),
                    }
                    if isinstance(reg_out, dict)
                    else {}
                ),
            },
            "probabilities": pred["probabilities"],
            "abstained": abstained,
            "abstention_reasons": abstention_reasons,
            **({"abstention_threshold": float(threshold)} if threshold is not None else {}),
        }
        if isinstance(detections_out, list):
            payload_out["detections"] = [] if abstained else detections_out
        if isinstance(seg_out, dict):
            payload_out["segmentation"] = seg_out
            payload_out["detections"] = [] if abstained else seg_out.get("instances", [])
        if isinstance(anom_out, dict):
            payload_out["anomaly"] = (
                {**anom_out, "abstained": True, "is_anomalous": False} if abstained else anom_out
            )
        if isinstance(reg_out, dict):
            payload_out["regression"] = (
                {**reg_out, "abstained": True, "predicted_value": None} if abstained else reg_out
            )
        if isinstance(qvd_sep, dict):
            payload_out["quality_vs_defect_separation"] = qvd_sep
        if isinstance(model_spec_meta, dict):
            payload_out["model_specification"] = model_spec_meta
        if pred.get("overlay_png_base64"):
            payload_out["overlay_png_base64"] = pred["overlay_png_base64"]

        result = AnalysisResultEnvelope(
            schema_version="1.0",
            status="insufficient_evidence" if abstained else "complete",
            payload=payload_out,
            quality={"deployed_model_verified": True},
            limitations=[model_limitation],
            execution={
                "worker_id": self.config.worker_id,
                "backend": backend_used,
                "architecture": arch_used,
                **(
                    {"preprocessing_version": pred["preprocessing_version"]}
                    if pred.get("preprocessing_version")
                    else {}
                ),
                "model_deployment_id": spec.model_deployment_id,
                "model_artifact_id": spec.model_artifact_id,
                "model_sha256": spec.model_sha256,
                "latency_ms": pred["latency_ms"],
                "peak_rss_mb": get_process_rss_mb(),
            },
        )
        model_prov = {
            "model_deployment_id": spec.model_deployment_id,
            "model_artifact_id": spec.model_artifact_id,
            "model_artifact_kind": spec.model_artifact_kind,
            "model_name": spec.model_name,
            "model_version": spec.model_version,
            "model_sha256": spec.model_sha256,
            "model_signature_status": spec.model_signature_status,
        }
        return result, model_prov

    def _safe_fail(
        self,
        job_id: str,
        lease_token: str,
        *,
        error_code: str,
        error_message: str,
        retryable: bool,
    ) -> None:
        with contextlib.suppress(WorkerClientError):
            self.client.fail(
                job_id,
                self.config.worker_id,
                lease_token,
                error_code=error_code,
                error_message=error_message,
                retryable=retryable,
            )

    def run_once(self) -> str:
        self.model_cache.unload_idle()
        self.write_heartbeat(active_job_id=None)
        claim = self.client.claim(self.config.worker_id, lease_seconds=self.config.lease_seconds)
        if claim is None:
            return "idle"
        return self._execute_claim(claim)

    def run_forever(self) -> None:
        def _handle_sig(_signum: int, _frame: Any) -> None:
            self.request_stop()

        signal.signal(signal.SIGTERM, _handle_sig)
        signal.signal(signal.SIGINT, _handle_sig)

        self.write_heartbeat(active_job_id=None)
        while not self._stop_requested:
            try:
                outcome = self.run_once()
            except Exception:
                outcome = "error"
            if self._stop_requested:
                break
            if outcome == "idle" or outcome == "error":
                time.sleep(self.config.poll_interval_seconds)
