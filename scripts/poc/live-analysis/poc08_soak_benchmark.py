#!/usr/bin/env python3
"""POC-08: Long-running live stability soak harness on Apple Silicon M5 (Phase 16 / P57)."""

from __future__ import annotations

import argparse
import contextlib
import json
import os
import signal
import socket
import statistics
import struct
import subprocess
import sys
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[3]
SERVICES_DIR = REPO_ROOT / "services"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from vision_worker.live_inference import encode_live_frame_packet  # noqa: E402


@dataclass
class SoakBucketMetric:
    bucket_index: int
    elapsed_s: float
    task_pack_id: str
    frames_submitted: int
    frames_processed: int
    dropped_superseded: int
    frames_abstained: int
    errors: int
    e2e_p50_ms: float
    e2e_p95_ms: float
    e2e_p99_ms: float
    result_age_p50_ms: float
    result_age_p95_ms: float
    worker_p50_ms: float
    worker_p95_ms: float
    decode_p50_ms: float
    preprocess_p50_ms: float
    inference_p50_ms: float
    postprocess_p50_ms: float
    max_queue_depth: int
    server_rss_mb: float
    server_cpu_pct: float


def _percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, int(round((pct / 100.0) * (len(ordered) - 1)))))
    return round(float(ordered[idx]), 3)


def _sample_proc_rss_cpu(pid: int) -> tuple[float, float]:
    try:
        out = subprocess.check_output(
            ["ps", "-o", "rss=,%cpu=", "-p", str(pid)],
            text=True,
            timeout=2.0,
        ).strip()
        parts = out.split()
        if len(parts) >= 2:
            rss_kb = float(parts[0])
            cpu_pct = float(parts[1])
            return round(rss_kb / 1024.0, 2), round(cpu_pct, 1)
    except Exception:
        pass
    return 0.0, 0.0


def _build_orbital_jpeg_cycle(cycle_len: int = 60) -> list[bytes]:
    """Build deterministic 640x480 textured frames to exercise CV & ByteTrack."""
    frames: list[bytes] = []
    h, w = 480, 640
    for idx in range(cycle_len):
        canvas = np.full((h, w, 3), 235, dtype=np.uint8)
        angle = (2.0 * np.pi * idx) / float(cycle_len)
        for grain_idx in range(6):
            phase = angle + grain_idx * (np.pi / 3.0)
            cx = int(320 + np.cos(phase) * (95 + grain_idx * 18))
            cy = int(240 + np.sin(phase) * (65 + grain_idx * 14))
            radius = 18 + (grain_idx % 3) * 6
            cv2.circle(canvas, (cx, cy), radius, (24, 32, 42), -1)
        # Keep edge contrast crisp so blur abstention does not reject synthetic scene
        cv2.rectangle(canvas, (24, 24), (72, 72), (18, 18, 18), -1)
        ok, encoded = cv2.imencode(".jpg", canvas, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
        if not ok:
            raise RuntimeError("Failed to encode synthetic soak JPEG frame")
        frames.append(encoded.tobytes())
    return frames


def _recv_exact(sock: socket.socket, length: int) -> bytes:
    buf = bytearray()
    while len(buf) < length:
        chunk = sock.recv(length - len(buf))
        if not chunk:
            raise EOFError("Socket closed while reading response packet")
        buf.extend(chunk)
    return bytes(buf)


def _linear_slope_mb_per_min(buckets: list[SoakBucketMetric]) -> float:
    if len(buckets) < 3:
        return 0.0
    # Exclude initial warm-up bucket 0 so post-warmup slope measures steady-state memory stability.
    sample = buckets[1:]
    xs = [b.elapsed_s / 60.0 for b in sample]
    ys = [b.server_rss_mb for b in sample]
    mean_x = statistics.mean(xs)
    mean_y = statistics.mean(ys)
    denom = sum((x - mean_x) ** 2 for x in xs)
    if denom <= 1e-9:
        return 0.0
    slope = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, ys, strict=True)) / denom
    return round(float(slope), 4)


def run_soak(
    *,
    duration_seconds: float = 300.0,
    fps: float = 10.0,
    bucket_seconds: float = 60.0,
    output_path: Path | None = None,
) -> dict[str, Any]:
    if duration_seconds <= 0 or fps <= 0 or bucket_seconds <= 0:
        raise ValueError("duration_seconds, fps, and bucket_seconds must all be > 0")

    jpeg_cycle = _build_orbital_jpeg_cycle()
    env = {**os.environ, "PYTHONPATH": str(SERVICES_DIR)}
    server_proc = subprocess.Popen(
        [
            sys.executable,
            "-m",
            "vision_worker.live_inference",
            "--host",
            "127.0.0.1",
            "--port",
            "0",
        ],
        cwd=str(REPO_ROOT),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    sock: socket.socket | None = None
    clean_shutdown = False
    try:
        if server_proc.stdout is None:
            raise RuntimeError("Server stdout pipe missing")
        ready_line = server_proc.stdout.readline().strip()
        if not ready_line:
            stderr_tail = server_proc.stderr.read() if server_proc.stderr else ""
            raise RuntimeError(f"Live inference server failed to start: {stderr_tail}")
        ready = json.loads(ready_line)
        host = str(ready["host"])
        port = int(ready["port"])

        sock = socket.create_connection((host, port), timeout=15.0)
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)

        # Warm up both active Task Packs (2 frames total, excluded from soak buckets)
        # so OpenCV buffer pools initialize before measuring steady-state RSS slope.
        for warm_pack in ("baseline-inspection", "particle-inspection"):
            warm_header = {
                "schema_version": "live.frame.v1",
                "session_id": f"lsn_poc08_warmup_{warm_pack.replace('-', '_')}",
                "stream_id": "str_poc08_warmup",
                "seq": 1,
                "capture_ts_ms": round(time.time() * 1000.0, 2),
                "monotonic_ms": 0.0,
                "device_id": None,
                "camera_label": "POC-08 Warmup",
                "width": 640,
                "height": 480,
                "rotation_deg": 0,
                "mime_type": "image/jpeg",
                "task_pack_id": warm_pack,
                "task_pack_version": "0.1.0",
                "calibration_profile_id": None,
            }
            warm_pkt = encode_live_frame_packet(warm_header, jpeg_cycle[0])
            sock.sendall(struct.pack(">I", len(warm_pkt)) + warm_pkt)
            (warm_resp_len,) = struct.unpack(">I", _recv_exact(sock, 4))
            _recv_exact(sock, warm_resp_len)

        # Single-slot latest-frame-wins bounded buffer matching maxQueue=1 semantics.
        slot_lock = threading.Lock()
        slot_cond = threading.Condition(slot_lock)
        pending_slot_ref: list[tuple[int, str, bytes, float] | None] = [None]
        producer_done = False

        stats_lock = threading.Lock()
        total_submitted = 0
        total_processed = 0
        total_dropped_superseded = 0
        total_abstained = 0
        total_errors = 0
        bucket_data: dict[int, dict[str, Any]] = {}

        def _ensure_bucket(idx: int, pack_id: str) -> dict[str, Any]:
            entry = bucket_data.get(idx)
            if entry is None:
                entry = {
                    "pack_id": pack_id,
                    "submitted": 0,
                    "processed": 0,
                    "dropped": 0,
                    "abstained": 0,
                    "errors": 0,
                    "e2e_ms": [],
                    "result_age_ms": [],
                    "worker_ms": [],
                    "decode_ms": [],
                    "preprocess_ms": [],
                    "inference_ms": [],
                    "postprocess_ms": [],
                    "rss_mb": 0.0,
                    "cpu_pct": 0.0,
                }
                bucket_data[idx] = entry
            return entry

        start_mono = time.perf_counter()

        def _worker_loop() -> None:
            nonlocal total_processed, total_abstained, total_errors
            assert sock is not None
            while True:
                with slot_cond:
                    while pending_slot_ref[0] is None and not producer_done:
                        slot_cond.wait(timeout=0.1)
                    if pending_slot_ref[0] is None and producer_done:
                        return
                    item = pending_slot_ref[0]
                    pending_slot_ref[0] = None
                assert item is not None
                seq, pack_id, jpeg_bytes, submitted_mono = item
                elapsed_s = max(0.0, submitted_mono - start_mono)
                b_idx = int(elapsed_s // bucket_seconds)
                session_id = f"lsn_poc08_{pack_id.replace('-', '_')}"
                header = {
                    "schema_version": "live.frame.v1",
                    "session_id": session_id,
                    "stream_id": "str_poc08_1",
                    "seq": seq,
                    "capture_ts_ms": round(time.time() * 1000.0, 2),
                    "monotonic_ms": round(elapsed_s * 1000.0, 2),
                    "device_id": None,
                    "camera_label": "POC-08 M5 Soak Synthetic",
                    "width": 640,
                    "height": 480,
                    "rotation_deg": 0,
                    "mime_type": "image/jpeg",
                    "task_pack_id": pack_id,
                    "task_pack_version": "0.1.0",
                    "calibration_profile_id": None,
                    "_server_parameters": {"dropped_superseded": total_dropped_superseded},
                }
                try:
                    pkt = encode_live_frame_packet(header, jpeg_bytes)
                    sock.sendall(struct.pack(">I", len(pkt)) + pkt)
                    (resp_len,) = struct.unpack(">I", _recv_exact(sock, 4))
                    resp = json.loads(_recv_exact(sock, resp_len).decode("utf-8"))
                    e2e_ms = (time.perf_counter() - submitted_mono) * 1000.0
                    capture_ts = float(header.get("capture_ts_ms", 0.0))
                    completed_ts = float(resp.get("completed_ts_ms", capture_ts))
                    result_age_ms = max(0.0, completed_ts - capture_ts)
                    timings = resp.get("timings_ms", {})
                    is_err = "error_code" in resp
                    with stats_lock:
                        b = _ensure_bucket(b_idx, pack_id)
                        if is_err:
                            total_errors += 1
                            b["errors"] += 1
                        else:
                            total_processed += 1
                            b["processed"] += 1
                            if bool(resp.get("abstained", False)):
                                total_abstained += 1
                                b["abstained"] += 1
                            b["e2e_ms"].append(float(e2e_ms))
                            b["result_age_ms"].append(float(result_age_ms))
                            b["worker_ms"].append(float(timings.get("worker_total", e2e_ms)))
                            b["decode_ms"].append(float(timings.get("decode", 0.0)))
                            b["preprocess_ms"].append(float(timings.get("preprocess", 0.0)))
                            b["inference_ms"].append(float(timings.get("inference", 0.0)))
                            b["postprocess_ms"].append(float(timings.get("postprocess", 0.0)))
                            rss_val = float(resp.get("worker_rss_mb", 0.0))
                            if rss_val > 0:
                                b["rss_mb"] = rss_val
                except Exception:
                    with stats_lock:
                        b = _ensure_bucket(b_idx, pack_id)
                        total_errors += 1
                        b["errors"] += 1

        worker_thread = threading.Thread(target=_worker_loop, daemon=True)
        worker_thread.start()

        # Sampler thread collects OS-level server PID RSS & CPU% per bucket.
        stop_sampler = threading.Event()

        def _sampler_loop() -> None:
            while not stop_sampler.is_set():
                elapsed_s = max(0.0, time.perf_counter() - start_mono)
                b_idx = int(elapsed_s // bucket_seconds)
                rss_mb, cpu_pct = _sample_proc_rss_cpu(server_proc.pid)
                pack_id = (
                    "baseline-inspection"
                    if elapsed_s < (duration_seconds / 2.0)
                    else "particle-inspection"
                )
                with stats_lock:
                    b = _ensure_bucket(b_idx, pack_id)
                    if rss_mb > 0:
                        b["rss_mb"] = rss_mb
                    b["cpu_pct"] = cpu_pct
                stop_sampler.wait(timeout=min(5.0, max(0.25, bucket_seconds / 2.0)))

        sampler_thread = threading.Thread(target=_sampler_loop, daemon=True)
        sampler_thread.start()

        interval_s = 1.0 / fps
        next_tick = start_mono
        seq = 0
        while True:
            now = time.perf_counter()
            elapsed_s = now - start_mono
            if elapsed_s >= duration_seconds:
                break
            seq += 1
            pack_id = (
                "baseline-inspection"
                if elapsed_s < (duration_seconds / 2.0)
                else "particle-inspection"
            )
            jpeg_bytes = jpeg_cycle[seq % len(jpeg_cycle)]
            b_idx = int(elapsed_s // bucket_seconds)
            with stats_lock:
                b = _ensure_bucket(b_idx, pack_id)
                total_submitted += 1
                b["submitted"] += 1
            with slot_cond:
                if pending_slot_ref[0] is not None:
                    prev_elapsed = max(0.0, pending_slot_ref[0][3] - start_mono)
                    prev_bucket = int(prev_elapsed // bucket_seconds)
                    with stats_lock:
                        total_dropped_superseded += 1
                        pb = _ensure_bucket(prev_bucket, pending_slot_ref[0][1])
                        pb["dropped"] += 1
                pending_slot_ref[0] = (seq, pack_id, jpeg_bytes, now)
                slot_cond.notify_all()
            next_tick += interval_s
            sleep_for = next_tick - time.perf_counter()
            if sleep_for > 0:
                time.sleep(sleep_for)

        with slot_cond:
            producer_done = True
            slot_cond.notify_all()
        worker_thread.join(timeout=30.0)
        stop_sampler.set()
        sampler_thread.join(timeout=5.0)
        total_elapsed_s = round(time.perf_counter() - start_mono, 2)

        sock.close()
        sock = None

        server_proc.send_signal(signal.SIGTERM)
        ret = server_proc.wait(timeout=10.0)
        clean_shutdown = ret == 0

        buckets: list[SoakBucketMetric] = []
        for idx in sorted(bucket_data.keys()):
            raw_b = bucket_data[idx]
            buckets.append(
                SoakBucketMetric(
                    bucket_index=idx,
                    elapsed_s=round((idx + 1) * bucket_seconds, 2),
                    task_pack_id=str(raw_b["pack_id"]),
                    frames_submitted=int(raw_b["submitted"]),
                    frames_processed=int(raw_b["processed"]),
                    dropped_superseded=int(raw_b["dropped"]),
                    frames_abstained=int(raw_b["abstained"]),
                    errors=int(raw_b["errors"]),
                    e2e_p50_ms=_percentile(raw_b["e2e_ms"], 50.0),
                    e2e_p95_ms=_percentile(raw_b["e2e_ms"], 95.0),
                    e2e_p99_ms=_percentile(raw_b["e2e_ms"], 99.0),
                    result_age_p50_ms=_percentile(raw_b["result_age_ms"], 50.0),
                    result_age_p95_ms=_percentile(raw_b["result_age_ms"], 95.0),
                    worker_p50_ms=_percentile(raw_b["worker_ms"], 50.0),
                    worker_p95_ms=_percentile(raw_b["worker_ms"], 95.0),
                    decode_p50_ms=_percentile(raw_b["decode_ms"], 50.0),
                    preprocess_p50_ms=_percentile(raw_b["preprocess_ms"], 50.0),
                    inference_p50_ms=_percentile(raw_b["inference_ms"], 50.0),
                    postprocess_p50_ms=_percentile(raw_b["postprocess_ms"], 50.0),
                    max_queue_depth=1,
                    server_rss_mb=round(float(raw_b["rss_mb"]), 2),
                    server_cpu_pct=round(float(raw_b["cpu_pct"]), 1),
                )
            )

        peak_rss_mb = max((b.server_rss_mb for b in buckets), default=0.0)
        min_rss_mb = min(
            (b.server_rss_mb for b in buckets if b.server_rss_mb > 0.0),
            default=0.0,
        )
        rss_slope = _linear_slope_mb_per_min(buckets)
        baseline_buckets = [
            b for b in buckets if b.task_pack_id == "baseline-inspection" and b.e2e_p95_ms > 0
        ]
        particle_buckets = [
            b for b in buckets if b.task_pack_id == "particle-inspection" and b.e2e_p95_ms > 0
        ]

        first_p95 = buckets[0].e2e_p95_ms if buckets and buckets[0].e2e_p95_ms > 0 else 1.0
        last_p95 = buckets[-1].e2e_p95_ms if buckets else first_p95
        drift_ratio = round(last_p95 / max(0.001, first_p95), 3)

        particle_drift_ratio = (
            round(particle_buckets[-1].e2e_p95_ms / max(0.001, particle_buckets[0].e2e_p95_ms), 3)
            if len(particle_buckets) >= 2
            else 1.0
        )
        baseline_drift_ratio = (
            round(baseline_buckets[-1].e2e_p95_ms / max(0.001, baseline_buckets[0].e2e_p95_ms), 3)
            if len(baseline_buckets) >= 2
            else 1.0
        )

        accounted = total_processed + total_dropped_superseded + total_errors
        drop_ratio = round(total_dropped_superseded / float(max(1, total_submitted)), 4)

        passed = (
            total_errors == 0
            and total_processed > 0
            and accounted == total_submitted
            and peak_rss_mb < 2048.0
            and rss_slope <= 5.0
            and clean_shutdown
        )

        report: dict[str, Any] = {
            "schema_version": "poc08.soak_report.v1",
            "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "duration_target_s": duration_seconds,
            "duration_actual_s": total_elapsed_s,
            "target_fps": fps,
            "bucket_seconds": bucket_seconds,
            "passed": passed,
            "clean_shutdown": clean_shutdown,
            "frames_submitted": total_submitted,
            "frames_processed": total_processed,
            "dropped_superseded": total_dropped_superseded,
            "frames_abstained": total_abstained,
            "errors": total_errors,
            "max_queue_depth": 1,
            "frame_accounting_exact": accounted == total_submitted,
            "drop_ratio": drop_ratio,
            "min_rss_mb": min_rss_mb,
            "peak_rss_mb": peak_rss_mb,
            "post_warmup_rss_slope_mb_per_min": rss_slope,
            "overall_e2e_p95_drift_ratio": drift_ratio,
            "baseline_e2e_p95_drift_ratio": baseline_drift_ratio,
            "particle_e2e_p95_drift_ratio": particle_drift_ratio,
            "buckets": [asdict(b) for b in buckets],
        }

        if output_path is not None:
            output_path.parent.mkdir(parents=True, exist_ok=True)
            output_path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

        return report
    finally:
        if sock is not None:
            with contextlib.suppress(Exception):
                sock.close()
        if server_proc.poll() is None:
            server_proc.kill()
            server_proc.wait(timeout=5.0)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run POC-08 continuous live inference soak")
    parser.add_argument("--duration-minutes", type=float, default=None)
    parser.add_argument("--duration-seconds", type=float, default=None)
    parser.add_argument("--fps", type=float, default=10.0)
    parser.add_argument("--bucket-seconds", type=float, default=60.0)
    parser.add_argument(
        "--output",
        type=Path,
        default=REPO_ROOT / "implementation/evidence/phase-57/poc08-soak-results.json",
    )
    args = parser.parse_args(argv)

    dur_s = (
        float(args.duration_seconds)
        if args.duration_seconds is not None
        else (float(args.duration_minutes) * 60.0 if args.duration_minutes is not None else 300.0)
    )
    report = run_soak(
        duration_seconds=dur_s,
        fps=float(args.fps),
        bucket_seconds=float(args.bucket_seconds),
        output_path=args.output,
    )
    print(
        json.dumps(
            {
                "passed": report["passed"],
                "duration_actual_s": report["duration_actual_s"],
                "frames_submitted": report["frames_submitted"],
                "frames_processed": report["frames_processed"],
                "dropped_superseded": report["dropped_superseded"],
                "peak_rss_mb": report["peak_rss_mb"],
                "post_warmup_rss_slope_mb_per_min": report["post_warmup_rss_slope_mb_per_min"],
                "particle_e2e_p95_drift_ratio": report["particle_e2e_p95_drift_ratio"],
                "clean_shutdown": report["clean_shutdown"],
            },
            indent=2,
        )
    )
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
