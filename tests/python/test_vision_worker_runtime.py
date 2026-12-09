from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest
from vision_worker.client import WorkerClientError
from vision_worker.config import WorkerConfig, derive_worker_auth_token
from vision_worker.contracts import (
    AnalysisResultEnvelope,
    ClaimedJob,
    ClaimEnvelope,
    DeployedModelSpec,
    HeartbeatResponse,
    JobInputManifestItem,
)
from vision_worker.processors import ProcessingError, dispatch_task_pack, run_baseline_inspection
from vision_worker.runtime_providers import (
    ModelCache,
    build_minimal_relu_onnx_bytes,
    create_onnx_session,
    detect_runtime_capabilities,
)
from vision_worker.training_engine import extract_features_from_bgr
from vision_worker.worker import VisionWorker


def _encode_png(img: np.ndarray) -> tuple[JobInputManifestItem, bytes]:
    ok, encoded = cv2.imencode(".png", img)
    assert ok
    raw = encoded.tobytes()
    h, w = img.shape[:2]
    item = JobInputManifestItem(
        asset_id=f"ast_{w}x{h}",
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )
    return item, raw


def test_model_cache_lru_eviction_and_idle_unload() -> None:
    now = [100.0]
    cache = ModelCache(max_models=2, idle_ttl_seconds=30.0, clock=lambda: now[0])

    loads = 0

    def loader(name: str):
        def _inner() -> str:
            nonlocal loads
            loads += 1
            return f"loaded:{name}"

        return _inner

    assert cache.get_or_load("m1", loader("m1")) == "loaded:m1"
    now[0] = 110.0
    assert cache.get_or_load("m2", loader("m2")) == "loaded:m2"
    # Touch m1 so m2 becomes least recently used
    now[0] = 115.0
    assert cache.get_or_load("m1", loader("m1")) == "loaded:m1"
    assert loads == 2

    # Adding m3 evicts LRU (m2)
    now[0] = 120.0
    assert cache.get_or_load("m3", loader("m3")) == "loaded:m3"
    assert cache.keys() == ["m1", "m3"]

    # Advance past idle TTL for m1 only
    now[0] = 146.0
    expired = cache.unload_idle()
    assert expired == ["m1"]
    assert cache.keys() == ["m3"]

    cache.clear()
    assert cache.loaded_count() == 0


def test_onnx_runtime_cpu_coreml_parity_and_safe_fallback() -> None:
    caps = detect_runtime_capabilities()
    assert "CPUExecutionProvider" in caps.onnxruntime_providers

    model_bytes = build_minimal_relu_onnx_bytes((1, 3, 224, 224))
    x = np.linspace(-1.0, 1.0, 1 * 3 * 224 * 224, dtype=np.float32).reshape(1, 3, 224, 224)

    cpu_sess, cpu_provider, cpu_fallback = create_onnx_session(model_bytes, prefer_coreml=False)
    assert cpu_provider == "CPUExecutionProvider"
    assert cpu_fallback is False
    y_cpu = cpu_sess.run(["y"], {"x": x})[0]
    assert np.allclose(y_cpu, np.maximum(x, 0.0), atol=1e-6)

    if "CoreMLExecutionProvider" in caps.onnxruntime_providers:
        coreml_sess, coreml_provider, coreml_fallback = create_onnx_session(
            model_bytes, prefer_coreml=True
        )
        assert coreml_provider == "CoreMLExecutionProvider"
        assert coreml_fallback is False
        y_coreml = coreml_sess.run(["y"], {"x": x})[0]
        # CoreML ANE/GPU executes in FP16 on Apple Silicon (~2^-12 precision vs FP32 CPU)
        assert np.allclose(y_coreml, y_cpu, atol=1e-3)

        # Verify automatic fallback to CPU when CoreML initialization fails
        def flaky_factory(bytes_arg: bytes, **kwargs: Any) -> Any:
            providers = kwargs.get("providers", [])
            if "CoreMLExecutionProvider" in providers:
                raise RuntimeError("Simulated CoreML init error")
            import onnxruntime as ort

            return ort.InferenceSession(bytes_arg, providers=["CPUExecutionProvider"])

        fb_sess, fb_provider, fb_used = create_onnx_session(
            model_bytes, prefer_coreml=True, session_factory=flaky_factory
        )
        assert fb_provider == "CPUExecutionProvider"
        assert fb_used is True
        y_fb = fb_sess.run(["y"], {"x": x})[0]
        assert np.allclose(y_fb, y_cpu, atol=1e-6)


def test_baseline_inspection_detection_quality_flags_and_errors() -> None:
    # 3 crisp bright disks on dark 800x600 frame
    img = np.full((600, 800, 3), 25, dtype=np.uint8)
    for cx in (200, 400, 600):
        cv2.circle(img, (cx, 300), 35, (230, 230, 230), thickness=-1)
    item, raw = _encode_png(img)

    result = run_baseline_inspection(
        [(item, raw)],
        {"minimum_object_area_px": 50},
        max_pixels=25_000_000,
        worker_id="unit-worker",
    )
    assert result.status == "complete"
    assert result.payload["coordinate_space"] == "pixel"
    assert result.payload["detected_region_count"] == 3
    assert result.execution["algorithm_version"] == "opencv-baseline-0.1"
    assert result.limitations

    # Dark uniform low-res image triggers quality flags cleanly
    dark = np.full((240, 320, 3), 10, dtype=np.uint8)
    dark_item, dark_raw = _encode_png(dark)
    dark_res = run_baseline_inspection(
        [(dark_item, dark_raw)], {}, max_pixels=25_000_000, worker_id="unit-worker"
    )
    assert set(dark_res.quality["flags"]) >= {"low_resolution", "underexposed", "blur_warning"}

    # SHA-256 mismatch rejected non-retryably
    bad_hash_item = JobInputManifestItem(
        asset_id="ast_bad",
        sha256="0" * 64,
        mime_type="image/png",
        byte_size=len(raw),
    )
    with pytest.raises(ProcessingError) as hash_exc:
        run_baseline_inspection(
            [(bad_hash_item, raw)], {}, max_pixels=25_000_000, worker_id="unit-worker"
        )
    assert hash_exc.value.error_code == "INPUT_HASH_MISMATCH"
    assert hash_exc.value.retryable is False

    # Corrupt image bytes rejected non-retryably
    corrupt = b"not-a-valid-png"
    corrupt_item = JobInputManifestItem(
        asset_id="ast_corrupt",
        sha256=hashlib.sha256(corrupt).hexdigest(),
        mime_type="image/png",
        byte_size=len(corrupt),
    )
    with pytest.raises(ProcessingError) as decode_exc:
        run_baseline_inspection(
            [(corrupt_item, corrupt)], {}, max_pixels=25_000_000, worker_id="unit-worker"
        )
    assert decode_exc.value.error_code == "INVALID_IMAGE_DECODE"

    # Unknown Task Pack blocked safely
    with pytest.raises(ProcessingError) as pack_exc:
        dispatch_task_pack(
            "arbitrary-untrusted-pack",
            "0.1.0",
            [(item, raw)],
            {},
            max_pixels=25_000_000,
            worker_id="unit-worker",
        )
    assert pack_exc.value.error_code == "UNSUPPORTED_TASK_PACK"


class _FakeWorkerClient:
    def __init__(
        self,
        claim: ClaimEnvelope | None,
        asset_bytes: dict[str, bytes],
        *,
        weight_bytes: bytes | None = None,
    ) -> None:
        self._claim = claim
        self._asset_bytes = asset_bytes
        self._weight_bytes = weight_bytes
        self.heartbeats: list[tuple[str, str | None, int | None]] = []
        self.completed: list[AnalysisResultEnvelope] = []
        self.completed_provenance: list[dict[str, Any] | None] = []
        self.failed: list[tuple[str, str, bool]] = []

    def claim(self, worker_id: str, lease_seconds: int = 60) -> ClaimEnvelope | None:
        return self._claim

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
        self.heartbeats.append((job_id, progress_stage, progress_percent))
        return HeartbeatResponse(
            ok=True,
            cancel_requested=False,
            lease_expires_at="2026-12-07T23:59:59.000Z",
        )

    def download_asset(
        self, job: ClaimedJob, asset_id: str, worker_id: str, lease_token: str
    ) -> bytes:
        if asset_id not in self._asset_bytes:
            raise WorkerClientError(404, "RESOURCE_NOT_FOUND", "Asset missing")
        return self._asset_bytes[asset_id]

    def download_model_weights(self, job_id: str, worker_id: str, lease_token: str) -> bytes:
        del job_id, worker_id, lease_token
        if self._weight_bytes is None:
            raise WorkerClientError(404, "RESOURCE_NOT_FOUND", "Weights missing")
        return self._weight_bytes

    def complete(
        self,
        job_id: str,
        worker_id: str,
        lease_token: str,
        result: AnalysisResultEnvelope,
        *,
        model_provenance: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        del job_id, worker_id, lease_token
        self.completed.append(result)
        self.completed_provenance.append(model_provenance)
        return {"ok": True}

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
        self.failed.append((error_code, error_message, retryable))
        return {"ok": True}


def test_vision_worker_run_once_heartbeat_completion_and_failure(tmp_path: Path) -> None:
    cfg = WorkerConfig(
        api_base_url="http://127.0.0.1:4000",
        worker_id="unit-worker",
        worker_auth_token=derive_worker_auth_token("unit-test-session-secret-padding"),
        var_root=tmp_path,
        heartbeat_path=tmp_path / "run" / "worker.heartbeat.json",
    )

    # 1. Idle poll still updates atomic heartbeat JSON
    idle_client = _FakeWorkerClient(claim=None, asset_bytes={})
    worker_idle = VisionWorker(cfg, client=idle_client)
    assert worker_idle.run_once() == "idle"
    hb_json = json.loads(cfg.heartbeat_path.read_text(encoding="utf-8"))
    assert hb_json["worker_id"] == "unit-worker"
    assert hb_json["active_job_id"] is None

    # 2. Valid claim executes baseline-inspection and calls complete()
    img = np.full((500, 700, 3), 20, dtype=np.uint8)
    cv2.circle(img, (350, 250), 30, (240, 240, 240), thickness=-1)
    manifest, raw = _encode_png(img)
    claim = ClaimEnvelope(
        job=ClaimedJob(
            id="job_unit_1",
            workspace_id="ws_1",
            project_id="prj_1",
            task_pack_id="baseline-inspection",
            task_pack_version="0.1.0",
            parameters={"minimum_object_area_px": 25},
            input_manifest=[manifest],
            attempt=1,
            max_attempts=3,
            timeout_seconds=60,
        ),
        lease_token="lease_unit_1",
        lease_expires_at="2026-12-07T23:59:59.000Z",
    )
    ok_client = _FakeWorkerClient(claim=claim, asset_bytes={manifest.asset_id: raw})
    worker_ok = VisionWorker(cfg, client=ok_client)
    assert worker_ok.run_once() == "succeeded"
    assert len(ok_client.completed) == 1
    assert ok_client.completed[0].payload["detected_region_count"] == 1
    assert not ok_client.failed

    # 3. Invalid image fails cleanly without crashing worker
    bad_bytes = b"not-an-image"
    bad_manifest = JobInputManifestItem(
        asset_id="ast_bad",
        sha256=hashlib.sha256(bad_bytes).hexdigest(),
        mime_type="image/png",
        byte_size=len(bad_bytes),
    )
    bad_claim = ClaimEnvelope(
        job=ClaimedJob(
            id="job_unit_2",
            workspace_id="ws_1",
            project_id="prj_1",
            task_pack_id="baseline-inspection",
            task_pack_version="0.1.0",
            parameters={},
            input_manifest=[bad_manifest],
            attempt=1,
            max_attempts=3,
            timeout_seconds=60,
        ),
        lease_token="lease_unit_2",
        lease_expires_at="2026-12-07T23:59:59.000Z",
    )
    fail_client = _FakeWorkerClient(claim=bad_claim, asset_bytes={"ast_bad": bad_bytes})
    worker_fail = VisionWorker(cfg, client=fail_client)
    assert worker_fail.run_once() == "failed"
    assert len(fail_client.failed) == 1
    assert fail_client.failed[0][0] == "INVALID_IMAGE_DECODE"
    assert fail_client.failed[0][2] is False


def test_vision_worker_executes_deployed_model_and_rejects_tamper(tmp_path: Path) -> None:
    cfg = WorkerConfig(
        api_base_url="http://127.0.0.1:4000",
        worker_id="unit-worker-deployed",
        worker_auth_token=derive_worker_auth_token("unit-test-session-secret-padding"),
        var_root=tmp_path,
        heartbeat_path=tmp_path / "run" / "worker.heartbeat.json",
    )

    img = np.full((64, 64, 3), 220, dtype=np.uint8)
    cv2.rectangle(img, (16, 16), (48, 48), (240, 240, 240), thickness=-1)
    manifest, raw = _encode_png(img)
    feat_len = len(extract_features_from_bgr(img))

    weights_obj = {
        "architecture": "classical_logreg_features",
        "classes": ["quartz", "feldspar"],
        "scaler_mean": [0.0] * feat_len,
        "scaler_std": [1.0] * feat_len,
        "weights": {
            "W": [[0.1, -0.1] for _ in range(feat_len)],
            "b": [0.5, -0.5],
        },
    }
    weight_bytes = json.dumps(weights_obj).encode("utf-8")
    weight_sha = hashlib.sha256(weight_bytes).hexdigest()

    spec = DeployedModelSpec(
        model_deployment_id="mdep_unit_1",
        model_artifact_id="mod_unit_1",
        model_artifact_kind="classical_trained_model",
        model_name="mineral-clf",
        model_version="1.0.0",
        model_sha256=weight_sha,
        model_signature_status="unsigned_checksum_only",
        framework="numpy_opencv_cpu",
        architecture="classical_logreg_features",
    )
    claim = ClaimEnvelope(
        job=ClaimedJob(
            id="job_dep_1",
            workspace_id="ws_1",
            project_id="prj_1",
            task_pack_id="baseline-inspection",
            task_pack_version="0.1.0",
            parameters={},
            input_manifest=[manifest],
            attempt=1,
            max_attempts=3,
            timeout_seconds=60,
        ),
        lease_token="lease_dep_1",
        lease_expires_at="2026-12-09T23:59:59.000Z",
        deployed_model=spec,
    )

    client_ok = _FakeWorkerClient(
        claim=claim,
        asset_bytes={manifest.asset_id: raw},
        weight_bytes=weight_bytes,
    )
    worker_ok = VisionWorker(cfg, client=client_ok)
    assert worker_ok.run_once() == "succeeded"
    assert len(client_ok.completed) == 1
    assert client_ok.completed[0].payload["summary"]["predicted_label"] in {"quartz", "feldspar"}
    assert client_ok.completed_provenance[0] is not None
    assert client_ok.completed_provenance[0]["model_deployment_id"] == "mdep_unit_1"
    assert client_ok.completed_provenance[0]["model_sha256"] == weight_sha

    # Tampered weights rejected cleanly with WEIGHT_CHECKSUM_MISMATCH
    client_bad = _FakeWorkerClient(
        claim=claim,
        asset_bytes={manifest.asset_id: raw},
        weight_bytes=weight_bytes + b" ",
    )
    worker_bad = VisionWorker(cfg, client=client_bad)
    assert worker_bad.run_once() == "failed"
    assert len(client_bad.failed) == 1
    assert client_bad.failed[0][0] == "WEIGHT_CHECKSUM_MISMATCH"
    assert client_bad.failed[0][2] is False
