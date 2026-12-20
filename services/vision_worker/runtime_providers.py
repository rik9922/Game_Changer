from __future__ import annotations

import gc
import importlib
import platform
import resource
import sys
import time
from collections import OrderedDict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import onnxruntime as ort


@dataclass(frozen=True)
class RuntimeCapabilities:
    python_version: str
    platform: str
    machine: str
    opencv_version: str
    numpy_version: str
    onnxruntime_version: str
    onnxruntime_providers: list[str]
    torch_mps_available: bool


def detect_runtime_capabilities() -> RuntimeCapabilities:
    torch_mps = False
    try:
        torch_mod = importlib.import_module("torch")
        mps_backend = getattr(getattr(torch_mod, "backends", None), "mps", None)
        if mps_backend is not None and callable(getattr(mps_backend, "is_available", None)):
            torch_mps = bool(mps_backend.is_available())
    except ImportError:
        torch_mps = False

    return RuntimeCapabilities(
        python_version=platform.python_version(),
        platform=platform.platform(),
        machine=platform.machine(),
        opencv_version=cv2.__version__,
        numpy_version=np.__version__,
        onnxruntime_version=ort.__version__,
        onnxruntime_providers=list(ort.get_available_providers()),
        torch_mps_available=torch_mps,
    )


def _varint(val: int) -> bytes:
    out = bytearray()
    v = val
    while True:
        byte = v & 0x7F
        v >>= 7
        if v:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            break
    return bytes(out)


def _len_field(field_num: int, payload: bytes) -> bytes:
    tag = (field_num << 3) | 2
    return _varint(tag) + _varint(len(payload)) + payload


def _varint_field(field_num: int, val: int) -> bytes:
    tag = (field_num << 3) | 0
    return _varint(tag) + _varint(val)


def _tensor_value_info(name: str, dims: tuple[int, ...], elem_type: int = 1) -> bytes:
    dim_msgs = b"".join(_len_field(1, _varint_field(1, d)) for d in dims)
    tensor_type = _varint_field(1, elem_type) + _len_field(2, dim_msgs)
    type_proto = _len_field(1, tensor_type)
    return _len_field(1, name.encode("utf-8")) + _len_field(2, type_proto)


def _tensor_proto_float(name: str, dims: tuple[int, ...], values: list[float]) -> bytes:
    import struct

    raw_bytes = b"".join(struct.pack("<f", float(v)) for v in values)
    dims_fields = b"".join(_varint_field(1, d) for d in dims)
    return (
        dims_fields
        + _varint_field(2, 1)  # FLOAT = 1
        + _len_field(8, name.encode("utf-8"))
        + _len_field(9, raw_bytes)
    )


def build_minimal_classifier_onnx_bytes(
    *,
    channels: int = 3,
    height: int = 32,
    width: int = 32,
    num_classes: int = 2,
) -> bytes:
    """Build a self-contained ONNX ModelProto (`Reshape` -> `MatMul` + `Add` classifier logits)."""
    # Reshape [1, C, H, W] -> [1, C*H*W] with MatMul weight matrix [C*H*W, num_classes]
    flat_dim = channels * height * width
    shape_vals = b"".join(int(v).to_bytes(8, "little", signed=True) for v in (1, flat_dim))
    shape_tensor = (
        _varint_field(1, 2)
        + _varint_field(2, 7)
        + _len_field(8, b"shape_c")
        + _len_field(9, shape_vals)
    )
    # Use small normalized linear weights biased slightly by channel sum
    weights = [
        ((i % num_classes) * 2 - 1) * (0.01 / max(1, flat_dim))
        for i in range(flat_dim * num_classes)
    ]
    w_tensor = _tensor_proto_float("fc_w", (flat_dim, num_classes), weights)
    bias_tensor = _tensor_proto_float(
        "fc_b", (1, num_classes), [0.15 if k == 0 else -0.15 for k in range(num_classes)]
    )

    node1 = (
        _len_field(1, b"x")
        + _len_field(1, b"shape_c")
        + _len_field(2, b"flat")
        + _len_field(4, b"Reshape")
    )
    node2 = (
        _len_field(1, b"flat")
        + _len_field(1, b"fc_w")
        + _len_field(2, b"mm")
        + _len_field(4, b"MatMul")
    )
    node3 = (
        _len_field(1, b"mm")
        + _len_field(1, b"fc_b")
        + _len_field(2, b"logits")
        + _len_field(4, b"Add")
    )

    input_vi = _tensor_value_info("x", (1, channels, height, width))
    output_vi = _tensor_value_info("logits", (1, num_classes))
    graph = (
        _len_field(1, node1)
        + _len_field(1, node2)
        + _len_field(1, node3)
        + _len_field(2, b"minimal_classifier")
        + _len_field(5, shape_tensor)
        + _len_field(5, w_tensor)
        + _len_field(5, bias_tensor)
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    opset = _varint_field(2, 13)
    return _varint_field(1, 7) + _len_field(7, graph) + _len_field(8, opset)


def _rss_mb() -> float:
    raw = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    if sys.platform == "darwin":
        return round(raw / (1024.0 * 1024.0), 2)
    return round(raw / 1024.0, 2)


def _normalize_ort_model_source(model_source: bytes | Path | str) -> bytes | str:
    return str(model_source) if isinstance(model_source, Path) else model_source


def benchmark_onnx_providers(
    model_bytes: bytes | Path | str,
    sample_input: np.ndarray,
    *,
    max_abs_diff: float = 1e-3,
    warmup_runs: int = 1,
    benchmark_runs: int = 3,
) -> dict[str, Any]:
    """
    Benchmark CPUExecutionProvider vs CoreMLExecutionProvider with warmup and numerical parity gate.
    CoreML is selected only if available, parity <= max_abs_diff, and mean latency beats CPU.
    """
    available = list(ort.get_available_providers())
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = 2

    ort_source = _normalize_ort_model_source(model_bytes)
    cpu_sess = ort.InferenceSession(
        ort_source, sess_options=sess_opts, providers=["CPUExecutionProvider"]
    )
    input_name = cpu_sess.get_inputs()[0].name
    feed = {input_name: sample_input.astype(np.float32, copy=False)}

    cpu_ref: Sequence[Any] = []
    for _ in range(max(1, warmup_runs)):
        cpu_ref = cpu_sess.run(None, feed)

    cpu_times: list[float] = []
    for _ in range(max(1, benchmark_runs)):
        t0 = time.perf_counter()
        cpu_ref = cpu_sess.run(None, feed)
        cpu_times.append((time.perf_counter() - t0) * 1000.0)
    cpu_mean_ms = round(sum(cpu_times) / len(cpu_times), 3)

    coreml_mean_ms: float | None = None
    observed_diff: float | None = None
    parity_ok = False
    selected_provider = "CPUExecutionProvider"
    fallback_used = False
    fallback_reason = "CPUExecutionProvider selected as baseline"

    if "CoreMLExecutionProvider" in available:
        try:
            coreml_sess, active, init_fallback = create_onnx_session(
                model_bytes, prefer_coreml=True
            )
            if not init_fallback and active == "CoreMLExecutionProvider":
                c_input = coreml_sess.get_inputs()[0].name
                c_feed = {c_input: sample_input.astype(np.float32, copy=False)}
                coreml_out: Sequence[Any] = []
                for _ in range(max(1, warmup_runs)):
                    coreml_out = coreml_sess.run(None, c_feed)
                c_times: list[float] = []
                for _ in range(max(1, benchmark_runs)):
                    t0 = time.perf_counter()
                    coreml_out = coreml_sess.run(None, c_feed)
                    c_times.append((time.perf_counter() - t0) * 1000.0)
                coreml_mean_ms = round(sum(c_times) / len(c_times), 3)

                diffs = [
                    float(np.max(np.abs(np.asarray(a) - np.asarray(b))))
                    for a, b in zip(cpu_ref, coreml_out, strict=False)
                ]
                observed_diff = round(max(diffs) if diffs else 0.0, 6)
                parity_ok = observed_diff <= max_abs_diff

                if parity_ok and coreml_mean_ms < cpu_mean_ms:
                    selected_provider = "CoreMLExecutionProvider"
                    fallback_used = False
                    fallback_reason = "CoreML verified faster within parity tolerance"
                else:
                    fallback_used = True
                    fallback_reason = (
                        f"parity_failed (max_abs_diff={observed_diff})"
                        if not parity_ok
                        else (
                            f"cpu_faster_or_equal (cpu={cpu_mean_ms}ms <= "
                            f"coreml={coreml_mean_ms}ms)"
                        )
                    )
            else:
                fallback_used = True
                fallback_reason = "coreml_provider_inactive_at_init"
        except Exception as exc:
            fallback_used = True
            fallback_reason = f"coreml_error:{type(exc).__name__}"

    return {
        "selected_provider": selected_provider,
        "fallback_used": fallback_used,
        "fallback_reason": fallback_reason,
        "cpu_latency_ms": cpu_mean_ms,
        "coreml_latency_ms": coreml_mean_ms,
        "max_abs_diff": observed_diff,
        "parity_threshold": max_abs_diff,
        "parity_ok": parity_ok,
        "peak_rss_mb": _rss_mb(),
    }


def build_minimal_relu_onnx_bytes(
    dims: tuple[int, int, int, int] = (1, 3, 224, 224),
) -> bytes:
    """Build a tiny self-contained ONNX ModelProto (Relu) for parity & CoreML/CPU runtime tests."""
    node = _len_field(1, b"x") + _len_field(2, b"y") + _len_field(4, b"Relu")
    input_vi = _tensor_value_info("x", dims)
    output_vi = _tensor_value_info("y", dims)
    graph = (
        _len_field(1, node)
        + _len_field(2, b"minimal_relu")
        + _len_field(11, input_vi)
        + _len_field(12, output_vi)
    )
    opset = _varint_field(2, 13)
    return _varint_field(1, 7) + _len_field(7, graph) + _len_field(8, opset)


def create_onnx_session(
    model_bytes: bytes | Path | str,
    *,
    prefer_coreml: bool = True,
    session_factory: Callable[..., Any] | None = None,
) -> tuple[Any, str, bool]:
    """
    Create an ONNX Runtime session preferring CoreMLExecutionProvider on macOS when requested,
    falling back safely to CPUExecutionProvider if CoreML initialization fails or is unavailable.
    Returns `(session, active_provider, fallback_used)`.
    """
    factory = session_factory or ort.InferenceSession
    available = list(ort.get_available_providers())
    sess_options = ort.SessionOptions()
    sess_options.intra_op_num_threads = 2
    ort_source = _normalize_ort_model_source(model_bytes)

    if prefer_coreml and "CoreMLExecutionProvider" in available:
        try:
            session = factory(
                ort_source,
                sess_options=sess_options,
                providers=["CoreMLExecutionProvider", "CPUExecutionProvider"],
            )
            active = (
                list(session.get_providers())[0]
                if session.get_providers()
                else "CPUExecutionProvider"
            )
            return session, str(active), active != "CoreMLExecutionProvider"
        except Exception:
            session = factory(
                model_bytes,
                sess_options=sess_options,
                providers=["CPUExecutionProvider"],
            )
            return session, "CPUExecutionProvider", True

    session = factory(
        model_bytes,
        sess_options=sess_options,
        providers=["CPUExecutionProvider"],
    )
    return session, "CPUExecutionProvider", False


@dataclass
class _CachedModelEntry:
    model: Any
    loaded_at: float
    last_used_at: float


class ModelCache:
    """Bounded LRU model cache with explicit idle-time unloading for 16 GB local nodes."""

    def __init__(
        self,
        *,
        max_models: int = 2,
        idle_ttl_seconds: float = 300.0,
        clock: Callable[[], float] | None = None,
    ) -> None:
        self.max_models = max(1, max_models)
        self.idle_ttl_seconds = max(0.1, idle_ttl_seconds)
        self._clock = clock or time.monotonic
        self._entries: OrderedDict[str, _CachedModelEntry] = OrderedDict()

    def loaded_count(self) -> int:
        return len(self._entries)

    def keys(self) -> list[str]:
        return list(self._entries.keys())

    def get_or_load(self, key: str, loader: Callable[[], Any]) -> Any:
        now = self._clock()
        entry = self._entries.get(key)
        if entry is not None:
            entry.last_used_at = now
            self._entries.move_to_end(key)
            return entry.model

        while len(self._entries) >= self.max_models:
            self._entries.popitem(last=False)
            gc.collect()

        model = loader()
        self._entries[key] = _CachedModelEntry(
            model=model,
            loaded_at=now,
            last_used_at=now,
        )
        return model

    def unload_idle(self) -> list[str]:
        now = self._clock()
        expired = [
            key
            for key, entry in self._entries.items()
            if (now - entry.last_used_at) >= self.idle_ttl_seconds
        ]
        for key in expired:
            self._entries.pop(key, None)
        if expired:
            gc.collect()
        return expired

    def clear(self) -> None:
        self._entries.clear()
        gc.collect()
