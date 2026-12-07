from __future__ import annotations

import hashlib
import json
import time
from typing import Any

import cv2
import numpy as np

from vision_worker.contracts import JobInputManifestItem
from vision_worker.processors import get_process_rss_mb, run_baseline_inspection
from vision_worker.runtime_providers import (
    build_minimal_relu_onnx_bytes,
    create_onnx_session,
    detect_runtime_capabilities,
)


def _make_synthetic_png(width: int, height: int) -> tuple[JobInputManifestItem, bytes]:
    img = np.full((height, width, 3), 24, dtype=np.uint8)
    for idx in range(4):
        cx = int((idx + 1) * width / 5)
        cy = height // 2
        radius = max(12, min(width, height) // 16)
        cv2.circle(img, (cx, cy), radius, (235, 235, 235), thickness=-1)
    ok, encoded = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError("Failed to encode synthetic PNG")
    raw = encoded.tobytes()
    manifest = JobInputManifestItem(
        asset_id=f"bench_{width}x{height}",
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )
    return manifest, raw


def run_benchmark() -> dict[str, Any]:
    caps = detect_runtime_capabilities()
    opencv_benchmarks: list[dict[str, Any]] = []

    for width, height in [(640, 480), (1280, 720), (1920, 1080)]:
        manifest, raw = _make_synthetic_png(width, height)
        cold_start = time.perf_counter()
        res0 = run_baseline_inspection(
            [(manifest, raw)],
            {"minimum_object_area_px": 16},
            max_pixels=25_000_000,
            worker_id="benchmark",
        )
        cold_ms = (time.perf_counter() - cold_start) * 1000.0

        runs = 10
        warm_start = time.perf_counter()
        for _ in range(runs):
            run_baseline_inspection(
                [(manifest, raw)],
                {"minimum_object_area_px": 16},
                max_pixels=25_000_000,
                worker_id="benchmark",
            )
        warm_total_s = time.perf_counter() - warm_start
        warm_avg_ms = (warm_total_s / runs) * 1000.0
        fps = runs / warm_total_s if warm_total_s > 0 else 0.0

        opencv_benchmarks.append(
            {
                "resolution": f"{width}x{height}",
                "detected_region_count": res0.payload["detected_region_count"],
                "cold_ms": round(cold_ms, 2),
                "warm_avg_ms": round(warm_avg_ms, 2),
                "throughput_fps": round(fps, 2),
            }
        )

    # ONNX Runtime CPU vs CoreML parity benchmark
    onnx_bytes = build_minimal_relu_onnx_bytes((1, 3, 224, 224))
    tensor = np.linspace(-1.0, 1.0, 1 * 3 * 224 * 224, dtype=np.float32).reshape(1, 3, 224, 224)

    cpu_t0 = time.perf_counter()
    cpu_sess, cpu_prov, _ = create_onnx_session(onnx_bytes, prefer_coreml=False)
    cpu_load_ms = (time.perf_counter() - cpu_t0) * 1000.0

    y_cpu = np.asarray(cpu_sess.run(["y"], {"x": tensor})[0])
    cpu_inf_t0 = time.perf_counter()
    for _ in range(20):
        y_cpu = np.asarray(cpu_sess.run(["y"], {"x": tensor})[0])
    cpu_avg_ms = ((time.perf_counter() - cpu_inf_t0) / 20.0) * 1000.0

    coreml_report: dict[str, Any] = {
        "available": "CoreMLExecutionProvider" in caps.onnxruntime_providers
    }
    if coreml_report["available"]:
        cm_t0 = time.perf_counter()
        cm_sess, cm_prov, fallback = create_onnx_session(onnx_bytes, prefer_coreml=True)
        cm_load_ms = (time.perf_counter() - cm_t0) * 1000.0

        y_cm = np.asarray(cm_sess.run(["y"], {"x": tensor})[0])
        cm_inf_t0 = time.perf_counter()
        for _ in range(20):
            y_cm = np.asarray(cm_sess.run(["y"], {"x": tensor})[0])
        cm_avg_ms = ((time.perf_counter() - cm_inf_t0) / 20.0) * 1000.0

        max_abs_diff = float(np.max(np.abs(y_cpu - y_cm)))
        coreml_report.update(
            {
                "active_provider": cm_prov,
                "fallback_used": fallback,
                "load_ms": round(cm_load_ms, 2),
                "warm_avg_ms": round(cm_avg_ms, 2),
                "max_abs_diff_vs_cpu": max_abs_diff,
                "within_fp16_tolerance_1e_3": bool(np.allclose(y_cpu, y_cm, atol=1e-3)),
            }
        )

    return {
        "capabilities": {
            "python_version": caps.python_version,
            "platform": caps.platform,
            "machine": caps.machine,
            "opencv_version": caps.opencv_version,
            "numpy_version": caps.numpy_version,
            "onnxruntime_version": caps.onnxruntime_version,
            "onnxruntime_providers": caps.onnxruntime_providers,
            "torch_mps_available": caps.torch_mps_available,
        },
        "opencv_baseline": opencv_benchmarks,
        "onnx_runtime": {
            "cpu": {
                "active_provider": cpu_prov,
                "load_ms": round(cpu_load_ms, 2),
                "warm_avg_ms": round(cpu_avg_ms, 2),
            },
            "coreml": coreml_report,
        },
        "peak_rss_mb": get_process_rss_mb(),
    }


if __name__ == "__main__":
    print(json.dumps(run_benchmark(), indent=2))
