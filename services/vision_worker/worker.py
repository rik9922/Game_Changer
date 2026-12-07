from __future__ import annotations

import contextlib
import os
import signal
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from vision_worker.client import WorkerApiClient, WorkerClientError
from vision_worker.config import WorkerConfig
from vision_worker.contracts import ClaimEnvelope, WorkerHeartbeatSnapshot
from vision_worker.processors import ProcessingError, dispatch_task_pack, get_process_rss_mb
from vision_worker.runtime_providers import ModelCache, detect_runtime_capabilities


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
        self._caps = detect_runtime_capabilities()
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
        lease_token = claim.lease_token
        started_at = time.monotonic()
        effective_timeout = min(self.config.max_job_timeout_seconds, max(5, job.timeout_seconds))

        self.write_heartbeat(active_job_id=job.id)
        try:
            # Memory safety guard before loading heavy image arrays
            rss_mb = get_process_rss_mb()
            if rss_mb > float(self.config.max_memory_mb):
                self.model_cache.clear()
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

            downloaded_inputs = []
            for item in job.input_manifest:
                if (time.monotonic() - started_at) > effective_timeout:
                    raise ProcessingError(
                        "WORKER_TIMEOUT",
                        f"Job exceeded worker execution timeout ({effective_timeout}s)",
                        retryable=True,
                    )
                raw = self.client.download_asset(
                    job, item.asset_id, self.config.worker_id, lease_token
                )
                downloaded_inputs.append((item, raw))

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

            result = dispatch_task_pack(
                job.task_pack_id,
                job.task_pack_version,
                downloaded_inputs,
                job.parameters,
                max_pixels=self.config.max_image_pixels,
                worker_id=self.config.worker_id,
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
