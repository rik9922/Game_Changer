"""Isolated POC-04 local streaming vision server with latest-frame-wins queue."""

from __future__ import annotations

import json
import queue
import socket
import struct
import threading
import time
from typing import Any

import cv2
import numpy as np
from vision_worker.contracts import JobInputManifestItem
from vision_worker.particle_inspection import analyze_particle_image
from vision_worker.processors import _analyze_single_image, get_process_rss_mb
from vision_worker.runtime_providers import (
    build_minimal_classifier_onnx_bytes,
    create_onnx_session,
)

# Frame protocol: [uint32BE hdr_len][JSON hdr][uint32BE payload_len][image bytes].
# Server responds with [uint32BE json_len][JSON response].


def _recv_exact(conn: socket.socket, n: int) -> bytes | None:
    chunks: list[bytes] = []
    remaining = n
    while remaining > 0:
        chunk = conn.recv(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def _send_json(conn: socket.socket, payload: dict[str, Any]) -> None:
    raw = json.dumps(payload).encode("utf-8")
    conn.sendall(struct.pack(">I", len(raw)) + raw)


class LatestFrameBuffer:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._latest: tuple[dict[str, Any], bytes, float] | None = None
        self._closed = False
        self.dropped_superseded = 0

    def push(self, header: dict[str, Any], image_bytes: bytes, recv_ts: float) -> None:
        with self._lock:
            if self._latest is not None:
                self.dropped_superseded += 1
            self._latest = (header, image_bytes, recv_ts)
            self._cond.notify()

    def pop(self) -> tuple[dict[str, Any], bytes, float] | None:
        with self._lock:
            while self._latest is None and not self._closed:
                self._cond.wait(timeout=0.05)
            if self._latest is None:
                return None
            item = self._latest
            self._latest = None
            return item

    def close(self) -> None:
        with self._lock:
            self._closed = True
            self._cond.notify_all()


class PocStreamProcessor:
    def __init__(self) -> None:
        onnx_bytes = build_minimal_classifier_onnx_bytes(
            channels=3, height=64, width=64, num_classes=2
        )
        self.onnx_cpu, _, _ = create_onnx_session(onnx_bytes, prefer_coreml=False)
        self.onnx_coreml, self.coreml_provider, self.coreml_fallback = create_onnx_session(
            onnx_bytes, prefer_coreml=True
        )
        self.onnx_input_name = self.onnx_cpu.get_inputs()[0].name

    def process_frame(
        self, header: dict[str, Any], raw_bytes: bytes, recv_ts: float
    ) -> dict[str, Any]:
        mode = str(header.get("mode", "opencv_baseline"))
        seq = int(header.get("seq", 0))
        sha256 = str(header.get("sha256", ""))
        manifest = JobInputManifestItem(
            asset_id=f"live-frame-{seq}",
            mime_type="image/jpeg",
            sha256=sha256,
            byte_size=len(raw_bytes),
        )

        t_proc_start = time.perf_counter()
        if mode == "opencv_baseline":
            res = _analyze_single_image(
                manifest,
                raw_bytes,
                max_pixels=4_000_000,
                min_region_area_px=16,
            )
            inference_ms = (time.perf_counter() - t_proc_start) * 1000.0
            extra = {"detected_count": int(res["detected_region_count"])}
            decode_ms = 0.0
        elif mode == "opencv_particle_watershed":
            res = analyze_particle_image(
                manifest,
                raw_bytes,
                max_pixels=4_000_000,
                parameters={},
            )
            inference_ms = (time.perf_counter() - t_proc_start) * 1000.0
            extra = {"detected_count": int(res["visible_particle_count"])}
            decode_ms = 0.0
        elif mode in ("onnx_cpu", "onnx_coreml"):
            t_dec = time.perf_counter()
            arr = np.frombuffer(raw_bytes, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if img is None:
                raise ValueError("Invalid JPEG frame")
            resized = cv2.resize(img, (64, 64), interpolation=cv2.INTER_AREA)
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            tensor = np.transpose(rgb, (2, 0, 1))[None, ...].astype(np.float32, copy=False)
            decode_ms = (time.perf_counter() - t_dec) * 1000.0

            t_inf = time.perf_counter()
            sess = self.onnx_cpu if mode == "onnx_cpu" else self.onnx_coreml
            out = sess.run(None, {self.onnx_input_name: tensor})
            inference_ms = (time.perf_counter() - t_inf) * 1000.0
            extra = {
                "logits": [round(float(v), 5) for v in np.asarray(out[0]).ravel()[:2]],
                "provider": (
                    "CPUExecutionProvider" if mode == "onnx_cpu" else self.coreml_provider
                ),
            }
        else:
            raise ValueError(f"Unsupported mode: {mode}")

        total_worker_ms = (time.perf_counter() - recv_ts) * 1000.0
        return {
            "seq": seq,
            "mode": mode,
            "decode_ms": round(decode_ms, 3),
            "inference_ms": round(inference_ms, 3),
            "worker_total_ms": round(total_worker_ms, 3),
            "rss_mb": get_process_rss_mb(),
            **extra,
        }


def handle_client(conn: socket.socket, processor: PocStreamProcessor) -> None:
    q_responses: queue.Queue[dict[str, Any] | None] = queue.Queue()
    mode_state = {"burst": False}
    buf = LatestFrameBuffer()

    def worker_loop() -> None:
        while True:
            item = buf.pop()
            if item is None:
                break
            header, raw_bytes, recv_ts = item
            try:
                res = processor.process_frame(header, raw_bytes, recv_ts)
                res["dropped_superseded"] = buf.dropped_superseded
                q_responses.put(res)
            except Exception as exc:
                q_responses.put({"seq": header.get("seq", 0), "error": str(exc)})
        q_responses.put(None)

    def writer_loop() -> None:
        while True:
            msg = q_responses.get()
            if msg is None:
                break
            _send_json(conn, msg)

    w_thread = threading.Thread(target=worker_loop, daemon=True)
    tx_thread = threading.Thread(target=writer_loop, daemon=True)
    w_thread.start()
    tx_thread.start()

    try:
        while True:
            hdr_len_bytes = _recv_exact(conn, 4)
            if hdr_len_bytes is None:
                break
            (hdr_len,) = struct.unpack(">I", hdr_len_bytes)
            hdr_raw = _recv_exact(conn, hdr_len)
            if hdr_raw is None:
                break
            header = json.loads(hdr_raw.decode("utf-8"))

            payload_len_bytes = _recv_exact(conn, 4)
            if payload_len_bytes is None:
                break
            (payload_len,) = struct.unpack(">I", payload_len_bytes)
            payload = _recv_exact(conn, payload_len) if payload_len > 0 else b""
            if payload is None:
                break

            recv_ts = time.perf_counter()
            if header.get("cmd") == "flush":
                buf.close()
                break
            if header.get("async_latest_wins", False):
                mode_state["burst"] = True
                buf.push(header, payload, recv_ts)
            else:
                res = processor.process_frame(header, payload, recv_ts)
                res["dropped_superseded"] = 0
                q_responses.put(res)
    finally:
        buf.close()
        w_thread.join(timeout=2.0)
        tx_thread.join(timeout=2.0)


def main() -> None:
    processor = PocStreamProcessor()
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(4)
    port = srv.getsockname()[1]
    print(
        json.dumps(
            {
                "ready": True,
                "port": port,
                "coreml_provider": processor.coreml_provider,
                "coreml_fallback": processor.coreml_fallback,
                "rss_start_mb": get_process_rss_mb(),
            }
        ),
        flush=True,
    )

    try:
        while True:
            conn, _ = srv.accept()
            with conn:
                handle_client(conn, processor)
    except KeyboardInterrupt:
        pass
    finally:
        srv.close()


if __name__ == "__main__":
    main()
