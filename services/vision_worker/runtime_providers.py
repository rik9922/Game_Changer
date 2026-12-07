from __future__ import annotations

import importlib
import platform
import time
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass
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
    model_bytes: bytes,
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

    if prefer_coreml and "CoreMLExecutionProvider" in available:
        try:
            session = factory(
                model_bytes,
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
        return expired

    def clear(self) -> None:
        self._entries.clear()
