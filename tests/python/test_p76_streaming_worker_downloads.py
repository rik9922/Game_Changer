"""Phase 76 (adapted from Master Prompt proposed P73) tests:
Streaming worker downloads, bounded memory, integrity verification, and per-job staging cleanup.
"""

from __future__ import annotations

import hashlib
import http.server
import socketserver
import threading
import tracemalloc
from pathlib import Path
from typing import Any

import pytest
from vision_worker.client import StagedFileRef, WorkerApiClient, WorkerClientError
from vision_worker.config import WorkerConfig
from vision_worker.contracts import ClaimedJob, ClaimEnvelope, JobInputManifestItem
from vision_worker.runtime_providers import build_minimal_relu_onnx_bytes, create_onnx_session
from vision_worker.worker import VisionWorker


def _serve_once(
    handler_cls: type[http.server.BaseHTTPRequestHandler],
) -> tuple[int, threading.Thread]:
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler_cls)
    port = int(httpd.server_address[1])

    def _run() -> None:
        with httpd:
            httpd.handle_request()

    thread = threading.Thread(target=_run, daemon=True)
    thread.start()
    return port, thread


def test_p76_streaming_download_bounds_python_memory(tmp_path: Path) -> None:
    """8 MiB download streams in 64 KiB chunks with peak Python memory << payload size."""
    chunk = b"A" * 65_536
    total_chunks = 128  # 8 MiB total
    h = hashlib.sha256()
    for _ in range(total_chunks):
        h.update(chunk)
    expected_sha = h.hexdigest()
    expected_size = len(chunk) * total_chunks

    class LargeHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(expected_size))
            self.send_header("X-Asset-Sha256", expected_sha)
            self.send_header("X-Asset-Byte-Size", str(expected_size))
            self.end_headers()
            for _ in range(total_chunks):
                self.wfile.write(chunk)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    port, t = _serve_once(LargeHandler)
    client = WorkerApiClient(f"http://127.0.0.1:{port}", "tok", timeout_seconds=10.0)
    job = ClaimedJob.model_construct(id="job_stream_8m")

    tracemalloc.start()
    ref = client.download_asset_to_file(
        job,
        "ast_stream_8m",
        tmp_path,
        "w1",
        "lease1",
        expected_sha256=expected_sha,
        expected_byte_size=expected_size,
        max_bytes=16 * 1024 * 1024,
        chunk_bytes=65_536,
    )
    _, peak_bytes = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    t.join(timeout=3.0)

    assert isinstance(ref, StagedFileRef)
    assert ref.byte_size == expected_size
    assert ref.sha256 == expected_sha
    assert ref.path.stat().st_size == expected_size
    # Peak traced Python RAM must stay well under payload size (no full-body buffering)
    assert peak_bytes < 2 * 1024 * 1024, f"Expected bounded RAM < 2 MiB, got {peak_bytes}"
    assert list(tmp_path.glob("*.part")) == []


def test_p76_rejects_wrong_sha256_and_cleans_part_file(tmp_path: Path) -> None:
    payload = b"hello-world-p76"

    class BadShaHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("X-Asset-Sha256", "0" * 64)
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    port, t = _serve_once(BadShaHandler)
    client = WorkerApiClient(f"http://127.0.0.1:{port}", "tok")
    job = ClaimedJob.model_construct(id="job_bad_sha")
    with pytest.raises(WorkerClientError) as exc_info:
        client.download_asset_to_file(job, "ast_bad", tmp_path, "w1", "lease1")
    t.join(timeout=2.0)

    assert exc_info.value.code == "ASSET_CHECKSUM_MISMATCH"
    assert list(tmp_path.iterdir()) == []


def test_p76_rejects_excess_without_content_length_and_truncation(tmp_path: Path) -> None:
    # 1. Missing Content-Length exceeding max_bytes
    class ExcessChunkedHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.end_headers()
            self.wfile.write(b"Z" * 10_000)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    port, t = _serve_once(ExcessChunkedHandler)
    client = WorkerApiClient(f"http://127.0.0.1:{port}", "tok")
    job = ClaimedJob.model_construct(id="job_excess")
    with pytest.raises(WorkerClientError) as exc_info:
        client.download_asset_to_file(job, "ast_excess", tmp_path, "w1", "lease1", max_bytes=4096)
    t.join(timeout=2.0)
    assert exc_info.value.code == "DOWNLOAD_TOO_LARGE"
    assert list(tmp_path.iterdir()) == []

    # 2. Declared Content-Length larger than actual bytes (truncated stream)
    class TruncatedHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", "5000")
            self.end_headers()
            self.wfile.write(b"T" * 1000)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    port2, t2 = _serve_once(TruncatedHandler)
    client2 = WorkerApiClient(f"http://127.0.0.1:{port2}", "tok")
    with pytest.raises(Exception):
        client2.download_asset_to_file(job, "ast_trunc", tmp_path, "w1", "lease1", max_bytes=10_000)
    t2.join(timeout=2.0)
    assert list(tmp_path.iterdir()) == []

    # 3. Declared Content-Length over max_bytes rejected immediately
    class OversizedHeaderHandler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Length", "9999999")
            self.end_headers()

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    port3, t3 = _serve_once(OversizedHeaderHandler)
    client3 = WorkerApiClient(f"http://127.0.0.1:{port3}", "tok")
    with pytest.raises(WorkerClientError) as exc_hdr:
        client3.download_asset_to_file(job, "ast_hdr", tmp_path, "w1", "lease1", max_bytes=1024)
    t3.join(timeout=2.0)
    assert exc_hdr.value.code == "DOWNLOAD_TOO_LARGE"
    assert list(tmp_path.iterdir()) == []


def test_p76_create_onnx_session_accepts_staged_path(tmp_path: Path) -> None:
    model_path = tmp_path / "relu.onnx"
    model_path.write_bytes(build_minimal_relu_onnx_bytes(dims=(1, 3, 8, 8)))
    sess, provider, _fallback = create_onnx_session(model_path, prefer_coreml=False)
    assert provider == "CPUExecutionProvider"
    assert sess.get_inputs()[0].name == "x"


def test_p76_worker_enforces_staging_quota_and_cleans_up(tmp_path: Path) -> None:
    failures: list[dict[str, Any]] = []

    class FakeHB:
        cancel_requested = False

    class QuotaClient:
        def heartbeat(self, *_args: Any, **_kwargs: Any) -> FakeHB:
            return FakeHB()

        def download_asset_to_file(
            self,
            _job: ClaimedJob,
            asset_id: str,
            dest_dir: Path,
            _worker_id: str,
            _lease_token: str,
            *,
            max_bytes: int,
            **_kwargs: Any,
        ) -> StagedFileRef:
            if max_bytes < 4096:
                raise WorkerClientError(
                    413, "DOWNLOAD_TOO_LARGE", "exceeds remaining staging quota"
                )
            p = dest_dir / f"{asset_id}.bin"
            data = b"B" * 4096
            p.write_bytes(data)
            return StagedFileRef(
                path=p, byte_size=len(data), sha256=hashlib.sha256(data).hexdigest()
            )

        def fail(
            self,
            job_id: str,
            _worker_id: str,
            _lease_token: str,
            *,
            error_code: str,
            error_message: str,
            retryable: bool,
        ) -> dict[str, Any]:
            failures.append(
                {
                    "job_id": job_id,
                    "error_code": error_code,
                    "error_message": error_message,
                    "retryable": retryable,
                }
            )
            return {}

    cfg = WorkerConfig(
        worker_auth_token="test-token",
        var_root=tmp_path,
        heartbeat_path=tmp_path / "run" / "hb.json",
        max_job_staged_bytes=5000,
        max_asset_download_bytes=10_000,
    )
    worker = VisionWorker(cfg, client=QuotaClient())
    item1 = JobInputManifestItem(
        asset_id="ast_1",
        role="primary",
        mime_type="image/png",
        byte_size=4096,
        sha256="a" * 64,
        original_filename="one.png",
    )
    item2 = JobInputManifestItem(
        asset_id="ast_2",
        role="primary",
        mime_type="image/png",
        byte_size=4096,
        sha256="b" * 64,
        original_filename="two.png",
    )
    claim = ClaimEnvelope(
        job=ClaimedJob(
            id="job_quota",
            workspace_id="ws_1",
            project_id="prj_1",
            task_pack_id="baseline-inspection",
            task_pack_version="0.1.0",
            timeout_seconds=30,
            parameters={},
            input_manifest=[item1, item2],
        ),
        lease_token="lease_q",
        lease_expires_at="2099-01-01T00:00:00Z",
    )
    outcome = worker._execute_claim(claim)
    assert outcome == "failed"
    assert failures and failures[0]["error_code"] == "DOWNLOAD_TOO_LARGE"
