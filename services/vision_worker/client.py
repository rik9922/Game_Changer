from __future__ import annotations

from typing import Any

import requests

from vision_worker.contracts import (
    AnalysisResultEnvelope,
    ClaimedJob,
    ClaimEnvelope,
    HeartbeatResponse,
)


class WorkerClientError(Exception):
    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message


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

    def download_asset(
        self,
        job: ClaimedJob,
        asset_id: str,
        worker_id: str,
        lease_token: str,
    ) -> bytes:
        resp = self.session.get(
            f"{self.base_url}/api/v1/worker/jobs/{job.id}/assets/{asset_id}/content",
            headers={
                "x-worker-id": worker_id,
                "x-lease-token": lease_token,
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return resp.content

    def download_model_weights(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
    ) -> bytes:
        resp = self.session.get(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/model-weights",
            headers={
                "x-worker-id": worker_id,
                "x-lease-token": lease_token,
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return resp.content

    def download_task_pack_model_weights(
        self,
        job_id: str,
        model_artifact_id: str,
        worker_id: str,
        lease_token: str,
    ) -> bytes:
        resp = self.session.get(
            f"{self.base_url}/api/v1/worker/jobs/{job_id}/model-artifacts/{model_artifact_id}/weights",
            headers={
                "x-worker-id": worker_id,
                "x-lease-token": lease_token,
            },
            timeout=self.timeout_seconds,
        )
        self._raise_for_error(resp)
        return resp.content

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
