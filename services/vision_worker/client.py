from __future__ import annotations

import hashlib
import os
import tempfile
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import requests

from vision_worker.contracts import (
    AnalysisResultEnvelope,
    ClaimedJob,
    ClaimEnvelope,
    HeartbeatResponse,
)

DEFAULT_DOWNLOAD_CHUNK_BYTES = 65_536
DEFAULT_MAX_ASSET_BYTES = 200 * 1024 * 1024
DEFAULT_MAX_MODEL_BYTES = 256 * 1024 * 1024
DEFAULT_MAX_DOWNLOAD_SECONDS = 60.0


@dataclass(frozen=True)
class StagedFileRef:
    """Verified, immutable local file reference staged inside a job-isolated directory."""

    path: Path
    byte_size: int
    sha256: str
    content_type: str = "application/octet-stream"


class WorkerClientError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


def _safe_staged_filename(prefix: str, identifier: str, ext: str = ".bin") -> str:
    digest = hashlib.sha256(identifier.encode("utf-8")).hexdigest()[:16]
    safe_ext = ext if ext.startswith(".") and ext[1:].isalnum() else ".bin"
    return f"{prefix}_{digest}{safe_ext}"


class WorkerApiClient:
    """HTTP client talking strictly to authenticated Node API worker lease endpoints."""

    def __init__(
        self, base_url: str, worker_auth_token: str, *, timeout_seconds: float = 15.0
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.timeout_seconds = timeout_seconds
        self.session = requests.Session()
        self.session.headers.update({"x-worker-token": worker_auth_token})

    def _raise_for_error(self, resp: requests.Response) -> None:
        if resp.ok:
            return
        code = f"HTTP_{resp.status_code}"
        message = f"API error {resp.status_code}"
        try:
            body = resp.json()
            err = body.get("error", {}) if isinstance(body, dict) else {}
            if isinstance(err.get("code"), str):
                code = err["code"]
            if isinstance(err.get("message"), str):
                message = err["message"]
        except ValueError:
            pass
        raise WorkerClientError(resp.status_code, code, message)

    def _stream_to_file(
        self,
        url: str,
        *,
        headers: dict[str, str],
        dest_dir: Path,
        safe_filename: str,
        max_bytes: int,
        expected_sha256: str | None = None,
        expected_byte_size: int | None = None,
        sha_header_name: str | None = None,
        size_header_name: str | None = None,
        checksum_error_code: str = "DOWNLOAD_CHECKSUM_MISMATCH",
        chunk_bytes: int = DEFAULT_DOWNLOAD_CHUNK_BYTES,
        max_duration_seconds: float = DEFAULT_MAX_DOWNLOAD_SECONDS,
    ) -> StagedFileRef:
        """Stream an HTTP body to a verified file in `dest_dir` with bounded RAM."""
        if max_bytes <= 0:
            raise WorkerClientError(400, "INVALID_DOWNLOAD_LIMIT", "max_bytes must be positive")

        dest_dir.mkdir(parents=True, exist_ok=True)
        final_path = dest_dir / safe_filename
        if final_path.resolve().parent != dest_dir.resolve():
            raise WorkerClientError(400, "INVALID_STAGED_PATH", "Unsafe staged filename rejected")

        part_path = dest_dir / f".{safe_filename}.{uuid.uuid4().hex}.part"
        started = time.monotonic()
        expected_content_length: int | None = None

        with self.session.get(
            url,
            headers=headers,
            stream=True,
            timeout=(min(10.0, self.timeout_seconds), self.timeout_seconds),
        ) as resp:
            self._raise_for_error(resp)

            raw_cl = resp.headers.get("Content-Length")
            if raw_cl is not None and raw_cl.strip() != "":
                try:
                    parsed_cl = int(raw_cl.strip())
                except ValueError as exc:
                    raise WorkerClientError(
                        502, "INVALID_CONTENT_LENGTH", "Malformed Content-Length header"
                    ) from exc
                if parsed_cl < 0:
                    raise WorkerClientError(
                        502, "INVALID_CONTENT_LENGTH", "Negative Content-Length header"
                    )
                if parsed_cl > max_bytes:
                    raise WorkerClientError(
                        413,
                        "DOWNLOAD_TOO_LARGE",
                        f"Declared Content-Length ({parsed_cl}) exceeds max_bytes ({max_bytes})",
                    )
                expected_content_length = parsed_cl

            header_sha = (
                resp.headers.get(sha_header_name, "").strip().lower() if sha_header_name else ""
            )
            effective_sha = (expected_sha256 or header_sha or "").strip().lower() or None

            header_size: int | None = None
            if size_header_name:
                raw_sz = resp.headers.get(size_header_name)
                if raw_sz is not None and raw_sz.strip() != "":
                    try:
                        header_size = int(raw_sz.strip())
                    except ValueError:
                        header_size = None
            effective_size = expected_byte_size if expected_byte_size is not None else header_size
            if effective_size is not None and effective_size > max_bytes:
                raise WorkerClientError(
                    413,
                    "DOWNLOAD_TOO_LARGE",
                    f"Expected byte size ({effective_size}) exceeds max_bytes ({max_bytes})",
                )

            hasher = hashlib.sha256()
            total_bytes = 0
            content_type = resp.headers.get("Content-Type", "application/octet-stream")
            fd = os.open(str(part_path), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                with os.fdopen(fd, "wb") as fh:
                    for chunk in resp.iter_content(chunk_size=max(1024, chunk_bytes)):
                        if not chunk:
                            continue
                        if (time.monotonic() - started) > max_duration_seconds:
                            raise WorkerClientError(
                                504,
                                "DOWNLOAD_TIMEOUT",
                                f"Download exceeded max duration ({max_duration_seconds}s)",
                            )
                        total_bytes += len(chunk)
                        if total_bytes > max_bytes:
                            raise WorkerClientError(
                                413,
                                "DOWNLOAD_TOO_LARGE",
                                f"Stream exceeded max_bytes ({max_bytes})",
                            )
                        hasher.update(chunk)
                        fh.write(chunk)
                    fh.flush()
                    os.fsync(fh.fileno())

                if expected_content_length is not None and total_bytes != expected_content_length:
                    raise WorkerClientError(
                        502,
                        "TRUNCATED_DOWNLOAD",
                        (
                            f"Received {total_bytes} bytes but Content-Length "
                            f"declared {expected_content_length}"
                        ),
                    )
                if effective_size is not None and total_bytes != effective_size:
                    raise WorkerClientError(
                        502,
                        "TRUNCATED_DOWNLOAD",
                        f"Received {total_bytes} bytes but expected {effective_size}",
                    )
                actual_sha = hasher.hexdigest().lower()
                if effective_sha is not None and actual_sha != effective_sha:
                    raise WorkerClientError(
                        422,
                        checksum_error_code,
                        f"SHA-256 mismatch (expected {effective_sha[:12]}..., got {actual_sha[:12]}...)",
                    )
                os.replace(part_path, final_path)
                return StagedFileRef(
                    path=final_path,
                    byte_size=total_bytes,
                    sha256=actual_sha,
                    content_type=content_type,
                )
            except Exception:
                part_path.unlink(missing_ok=True)
                raise

    def claim(self, worker_id: str, lease_seconds: int = 60) -> ClaimEnvelope | None:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/jobs/claim",
            json={"worker_id": worker_id, "lease_seconds": lease_seconds},
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        data = resp.json()
        claim = data.get("claim")
        if claim is None:
            return None
        return ClaimEnvelope.model_validate(claim)

    def heartbeat(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        *,
        lease_seconds: int = 60,
        progress_stage: str | None = None,
        progress_percent: int | None = None,
    ) -> HeartbeatResponse:
        payload: dict[str, Any] = {
            "worker_id": worker_id,
            "lease_token": lease_token,
            "lease_seconds": lease_seconds,
        }
        if progress_stage is not None:
            payload["progress_stage"] = progress_stage
        if progress_percent is not None:
            payload["progress_percent"] = progress_percent

        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/heartbeat",
            json=payload,
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return HeartbeatResponse.model_validate(resp.json())

    def download_asset_to_file(
        self,
        job: ClaimedJob,
        asset_id: str,
        dest_dir: Path,
        worker_id: str,
        lease_token: str,
        *,
        expected_sha256: str | None = None,
        expected_byte_size: int | None = None,
        max_bytes: int = DEFAULT_MAX_ASSET_BYTES,
        chunk_bytes: int = DEFAULT_DOWNLOAD_CHUNK_BYTES,
        max_duration_seconds: float = DEFAULT_MAX_DOWNLOAD_SECONDS,
    ) -> StagedFileRef:
        return self._stream_to_file(
            f"{self.base_url}/api/v1/worker/jobs/{job.id}/assets/{asset_id}/content",
            headers={"x-worker-id": worker_id, "x-lease-token": lease_token},
            dest_dir=dest_dir,
            safe_filename=_safe_staged_filename("asset", asset_id, ".bin"),
            max_bytes=max_bytes,
            expected_sha256=expected_sha256,
            expected_byte_size=expected_byte_size,
            sha_header_name="X-Asset-Sha256",
            size_header_name="X-Asset-Byte-Size",
            checksum_error_code="ASSET_CHECKSUM_MISMATCH",
            chunk_bytes=chunk_bytes,
            max_duration_seconds=max_duration_seconds,
        )

    def download_model_weights_to_file(
        self,
        job_id: str,
        dest_dir: Path,
        worker_id: str,
        lease_token: str,
        *,
        expected_sha256: str | None = None,
        ext: str = ".bin",
        max_bytes: int = DEFAULT_MAX_MODEL_BYTES,
        chunk_bytes: int = DEFAULT_DOWNLOAD_CHUNK_BYTES,
        max_duration_seconds: float = DEFAULT_MAX_DOWNLOAD_SECONDS,
    ) -> StagedFileRef:
        return self._stream_to_file(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/model-weights",
            headers={"x-worker-id": worker_id, "x-lease-token": lease_token},
            dest_dir=dest_dir,
            safe_filename=_safe_staged_filename("deployed_model", job_id, ext),
            max_bytes=max_bytes,
            expected_sha256=expected_sha256,
            sha_header_name="X-Model-Sha256",
            size_header_name="X-Model-Byte-Size",
            checksum_error_code="WEIGHT_CHECKSUM_MISMATCH",
            chunk_bytes=chunk_bytes,
            max_duration_seconds=max_duration_seconds,
        )

    def download_task_pack_model_weights_to_file(
        self,
        job_id: str,
        model_artifact_id: str,
        dest_dir: Path,
        worker_id: str,
        lease_token: str,
        *,
        expected_sha256: str | None = None,
        max_bytes: int = DEFAULT_MAX_MODEL_BYTES,
        chunk_bytes: int = DEFAULT_DOWNLOAD_CHUNK_BYTES,
        max_duration_seconds: float = DEFAULT_MAX_DOWNLOAD_SECONDS,
    ) -> StagedFileRef:
        return self._stream_to_file(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/model-artifacts/{model_artifact_id}/weights",
            headers={"x-worker-id": worker_id, "x-lease-token": lease_token},
            dest_dir=dest_dir,
            safe_filename=_safe_staged_filename("pack_model", model_artifact_id, ".onnx"),
            max_bytes=max_bytes,
            expected_sha256=expected_sha256,
            sha_header_name="X-Model-Sha256",
            size_header_name="X-Model-Byte-Size",
            checksum_error_code="WEIGHT_CHECKSUM_MISMATCH",
            chunk_bytes=chunk_bytes,
            max_duration_seconds=max_duration_seconds,
        )

    def download_asset(
        self,
        job: ClaimedJob,
        asset_id: str,
        worker_id: str,
        lease_token: str,
        *,
        max_bytes: int = DEFAULT_MAX_ASSET_BYTES,
    ) -> bytes:
        """Bounded streaming compatibility wrapper returning bytes; prefer `download_asset_to_file`."""
        with tempfile.TemporaryDirectory(prefix="cip-dl-asset-") as tmpdir:
            ref = self.download_asset_to_file(
                job,
                asset_id,
                Path(tmpdir),
                worker_id,
                lease_token,
                max_bytes=max_bytes,
            )
            return ref.path.read_bytes()

    def download_model_weights(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        *,
        max_bytes: int = DEFAULT_MAX_MODEL_BYTES,
    ) -> bytes:
        """Bounded streaming compatibility wrapper returning bytes; prefer `download_model_weights_to_file`."""
        with tempfile.TemporaryDirectory(prefix="cip-dl-model-") as tmpdir:
            ref = self.download_model_weights_to_file(
                job_id,
                Path(tmpdir),
                worker_id,
                lease_token,
                max_bytes=max_bytes,
            )
            return ref.path.read_bytes()

    def download_task_pack_model_weights(
        self,
        job_id: str,
        model_artifact_id: str,
        worker_id: str,
        lease_token: str,
        *,
        max_bytes: int = DEFAULT_MAX_MODEL_BYTES,
    ) -> bytes:
        """Bounded streaming compatibility wrapper returning bytes; prefer `download_task_pack_model_weights_to_file`."""
        with tempfile.TemporaryDirectory(prefix="cip-dl-packmodel-") as tmpdir:
            ref = self.download_task_pack_model_weights_to_file(
                job_id,
                model_artifact_id,
                Path(tmpdir),
                worker_id,
                lease_token,
                max_bytes=max_bytes,
            )
            return ref.path.read_bytes()

    def complete(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        result: AnalysisResultEnvelope,
        *,
        model_provenance: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "worker_id": worker_id,
            "lease_token": lease_token,
            "result": result.model_dump(),
        }
        if model_provenance is not None:
            payload["model_provenance"] = model_provenance
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/complete",
            json=payload,
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return dict(resp.json())

    def fail(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        *,
        error_code: str,
        error_message: str,
        retryable: bool,
    ) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/fail",
            json={
                "worker_id": worker_id,
                "lease_token": lease_token,
                "error_code": error_code[:80],
                "error_message": error_message[:500],
                "retryable": retryable,
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return dict(resp.json())

    def claim_media_verification(
        self, worker_id: str, lease_seconds: int = 30
    ) -> dict[str, Any] | None:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/media-verification/claim",
            json={"worker_id": worker_id, "lease_seconds": lease_seconds},
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        data = resp.json()
        claim = data.get("claim")
        return dict(claim) if isinstance(claim, dict) else None

    def complete_media_verification(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        probed_metadata: dict[str, Any],
    ) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/media-verification/{job_id}/complete",
            json={
                "worker_id": worker_id,
                "lease_token": lease_token,
                "probed_metadata": probed_metadata,
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return dict(resp.json())

    def fail_media_verification(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        *,
        error_code: str,
        error_message: str,
    ) -> dict[str, Any]:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/media-verification/{job_id}/fail",
            json={
                "worker_id": worker_id,
                "lease_token": lease_token,
                "error_code": error_code[:80],
                "error_message": error_message[:500],
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return dict(resp.json())

    def claim_derivative(self, worker_id: str, lease_seconds: int = 30) -> dict[str, Any] | None:
        resp = self.session.post(
            f"{self.base_url}/api/v1/worker/derivatives/claim",
            json={"worker_id": worker_id, "lease_seconds": lease_seconds},
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        data = resp.json()
        claim = data.get("claim")
        return dict(claim) if isinstance(claim, dict) else None
