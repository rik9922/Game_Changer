"""P61 Video, Tracking, Live/Batch Parity & Resilience Qualification Tests."""

from __future__ import annotations

import hashlib
import json
import os
import signal
import socket
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_inference import (
    LiveInferenceEngine,
    LiveInferenceSocketServer,
    encode_live_frame_packet,
)
from vision_worker.media_probe import probe_video
from vision_worker.particle_inspection import analyze_particle_image
from vision_worker.synthetic_video_gt import (
    DEFAULT_SCENARIOS,
    SYNTHETIC_VIDEO_GT_SCHEMA,
    decode_mp4_frames_png,
    generate_synthetic_video_scenario,
)
from vision_worker.tracking_eval import evaluate_tracking_sequence, evaluate_zone_line_crossings

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"


def _make_live_hdr(
    *,
    session_id: str,
    task_pack_id: str,
    seq: int,
    ts_ms: float,
    width: int = 640,
    height: int = 480,
) -> dict[str, Any]:
    return {
        "schema_version": "live.frame.v1",
        "session_id": session_id,
        "stream_id": "str_p61_test",
        "seq": seq,
        "capture_ts_ms": ts_ms,
        "monotonic_ms": float(seq * 100),
        "device_id": None,
        "camera_label": "P61 Test Camera",
        "width": width,
        "height": height,
        "rotation_deg": 0,
        "mime_type": "image/png",
        "task_pack_id": task_pack_id,
        "task_pack_version": "0.1.0",
        "calibration_profile_id": None,
    }


def _recv_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise EOFError("Unexpected EOF on live socket")
        buf.extend(chunk)
    return bytes(buf)


def test_p61_synthetic_video_determinism_and_probe(tmp_path: Path) -> None:
    assert len(DEFAULT_SCENARIOS) == 8
    run_a = generate_synthetic_video_scenario("entry_exit_direction_change", tmp_path / "a")
    run_b = generate_synthetic_video_scenario("entry_exit_direction_change", tmp_path / "b")

    man_a = run_a["manifest"]
    man_b = run_b["manifest"]
    assert man_a["schema_version"] == SYNTHETIC_VIDEO_GT_SCHEMA
    assert man_a["evidence_tier"].startswith("Tier 0")
    assert man_a["gt_sha256"] == man_b["gt_sha256"]
    assert man_a["total_frames"] == 46
    assert man_a["gt_event_counts"]["entry"] == 6
    assert man_a["gt_event_counts"]["direction_change"] == 6
    assert man_a["gt_event_counts"]["zone_cross_lr"] == 6
    assert man_a["gt_event_counts"]["exit"] == 6

    probe = probe_video(Path(run_a["video_path"]), "video/mp4")
    assert probe["ok"] is True
    assert probe["codec_name"] == "h264"
    assert probe["width"] == 640
    assert probe["height"] == 480

    # Verify required per-object GT schema fields across occlusion scenario
    occ_run = generate_synthetic_video_scenario("similar_crossing_occlusion", tmp_path / "occ")
    vis_states = {
        obj["visibility_state"]
        for frame in occ_run["manifest"]["frames"]
        for obj in frame["objects"]
    }
    assert "visible" in vis_states
    assert "occluded" in vis_states


def test_p61_tracking_eval_metrics_edge_cases_and_gt_guard() -> None:
    with pytest.raises(ValueError, match="ground truth"):
        evaluate_tracking_sequence({"frames": []}, [])

    # 5-frame perfect 2-object sequence -> IDF1=1.0, HOTA=1.0, MOTA=1.0, IDSW=0, Frag=0
    frames_gt = []
    preds_perfect = []
    for fi in range(5):
        b1 = [round(0.1 + fi * 0.1, 3), 0.2, 0.1, 0.1]
        b2 = [round(0.7 - fi * 0.1, 3), 0.6, 0.1, 0.1]
        ev1 = ["zone_cross_lr"] if fi == 4 else []
        ev2 = ["zone_cross_rl"] if fi == 2 else []
        frames_gt.append(
            {
                "frame_index": fi,
                "objects": [
                    {
                        "object_id": 1,
                        "bbox_norm": b1,
                        "visibility_state": "visible",
                        "event_labels": ev1,
                    },
                    {
                        "object_id": 2,
                        "bbox_norm": b2,
                        "visibility_state": "visible",
                        "event_labels": ev2,
                    },
                ],
            }
        )
        preds_perfect.append(
            [
                {"track_id": 10, "track_state": "active", "bbox_norm": b1},
                {"track_id": 20, "track_state": "active", "bbox_norm": b2},
            ]
        )

    man = {"frames": frames_gt, "counting_line_x_norm": 0.5}
    res_perf = evaluate_tracking_sequence(
        man, preds_perfect, final_aggregate={"total_confirmed_tracks": 2}
    )
    assert res_perf["idf1"] == 1.0
    assert res_perf["hota"] == 1.0
    assert res_perf["mota"] == 1.0
    assert res_perf["id_switches"] == 0
    assert res_perf["track_fragmentations"] == 0
    assert res_perf["track_precision"] == 1.0
    assert res_perf["track_recall"] == 1.0
    assert res_perf["reentry_duplicate_count_delta"] == 0
    assert res_perf["zone_events"]["f1"] == 1.0

    # Forced ID switch + fragmentation + re-entry duplicate (1 drop + switched ID on frame 3..4)
    g0 = [frames_gt[k]["objects"][0]["bbox_norm"] for k in range(5)]
    g1 = [frames_gt[k]["objects"][1]["bbox_norm"] for k in range(5)]
    preds_sw = [
        [
            {"track_id": 10, "track_state": "active", "bbox_norm": g0[0]},
            {"track_id": 20, "track_state": "active", "bbox_norm": g1[0]},
        ],
        [
            {"track_id": 10, "track_state": "active", "bbox_norm": g0[1]},
            {"track_id": 20, "track_state": "active", "bbox_norm": g1[1]},
        ],
        [
            # GT 1 dropped on frame 2 -> causes fragmentation when reacquired on frame 3
            {"track_id": 20, "track_state": "active", "bbox_norm": g1[2]},
        ],
        [
            {"track_id": 99, "track_state": "active", "bbox_norm": g0[3]},
            {"track_id": 20, "track_state": "active", "bbox_norm": g1[3]},
        ],
        [
            {"track_id": 99, "track_state": "active", "bbox_norm": g0[4]},
            {"track_id": 20, "track_state": "active", "bbox_norm": g1[4]},
        ],
    ]
    res_sw = evaluate_tracking_sequence(
        man, preds_sw, final_aggregate={"total_confirmed_tracks": 3}
    )
    assert res_sw["id_switches"] == 1
    assert res_sw["track_fragmentations"] == 1
    assert res_sw["idf1"] < 1.0
    assert res_sw["hota"] < 1.0
    assert res_sw["reentry_duplicate_count_delta"] == 1

    zone_res = evaluate_zone_line_crossings(frames_gt, preds_perfect, counting_line_x_norm=0.5)
    assert zone_res["tp"] == 2
    assert zone_res["fp"] == 0
    assert zone_res["fn"] == 0


def test_p61_live_timings_instrumentation_and_batch_parity(tmp_path: Path) -> None:
    run = generate_synthetic_video_scenario("stationary_bench", tmp_path)
    frames_png = decode_mp4_frames_png(Path(run["video_path"]))
    assert len(frames_png) == 30

    for pack_id in ("particle-inspection", "baseline-inspection"):
        engine = LiveInferenceEngine()
        for idx in (0, 1, 10):
            png = frames_png[idx]
            ts_ms = float(run["manifest"]["frames"][idx]["timestamp_ms"])
            hdr = _make_live_hdr(
                session_id=f"lsn_par_{pack_id}",
                task_pack_id=pack_id,
                seq=idx + 1,
                ts_ms=ts_ms,
            )
            live_res = engine.process_frame(hdr, png, event_seq=idx + 1)
            tm = live_res["timings_ms"]
            assert tm["decode"] > 0.0
            assert tm["preprocess"] > 0.0
            assert tm["inference"] > 0.0
            assert tm["postprocess"] >= 0.0
            assert tm["worker_total"] >= tm["decode"] + tm["preprocess"]

            if idx == 10 and pack_id == "particle-inspection":
                manifest = JobInputManifestItem(
                    asset_id="batch_10",
                    mime_type="image/png",
                    sha256=hashlib.sha256(png).hexdigest(),
                    byte_size=len(png),
                )
                batch_raw = analyze_particle_image(
                    manifest, png, max_pixels=2_000_000, parameters={}
                )
                batch_count = batch_raw["visible_particle_count"]
                assert len(live_res["current_frame"]["detections"]) == batch_count
                assert live_res["abstained"] == batch_raw["abstained"]

    # Regression guard for particle_inspection sparse-vs-empty tray gate (<2% area vs empty tray)
    rng_tex = np.random.default_rng(1337)
    grain = rng_tex.integers(-5, 6, size=(480, 640, 1), dtype=np.int16)
    empty_tray = np.clip(np.full((480, 640, 3), 208, dtype=np.int16) + grain, 0, 255).astype(
        np.uint8
    )
    ok_e, empty_buf = cv2.imencode(".png", empty_tray)
    assert ok_e
    empty_bytes = empty_buf.tobytes()
    res_empty = analyze_particle_image(
        JobInputManifestItem(
            asset_id="empty_tray",
            mime_type="image/png",
            sha256=hashlib.sha256(empty_bytes).hexdigest(),
            byte_size=len(empty_bytes),
        ),
        empty_bytes,
        max_pixels=2_000_000,
        parameters={},
    )
    assert res_empty["abstained"] is False
    assert res_empty["visible_particle_count"] == 0

    sparse_tray = empty_tray.copy()
    cv2.circle(sparse_tray, (200, 240), 20, (34, 42, 54), -1)
    cv2.circle(sparse_tray, (440, 240), 20, (34, 42, 54), -1)
    ok_s, sparse_buf = cv2.imencode(".png", sparse_tray)
    assert ok_s
    sparse_bytes = sparse_buf.tobytes()
    res_sparse = analyze_particle_image(
        JobInputManifestItem(
            asset_id="sparse_tray",
            mime_type="image/png",
            sha256=hashlib.sha256(sparse_bytes).hexdigest(),
            byte_size=len(sparse_bytes),
        ),
        sparse_bytes,
        max_pixels=2_000_000,
        parameters={},
    )
    assert res_sparse["abstained"] is False
    assert res_sparse["visible_particle_count"] == 2


def test_p61_session_resilience_crash_restart_drop_and_background(tmp_path: Path) -> None:
    # 1. Clean cancellation / close_session cleanup + 5s pause/backgrounding resume preservation
    engine = LiveInferenceEngine()
    rng_tex = np.random.default_rng(77)
    grain = rng_tex.integers(-5, 6, size=(480, 640, 1), dtype=np.int16)
    canvas = np.clip(np.full((480, 640, 3), 210, dtype=np.int16) + grain, 0, 255).astype(np.uint8)
    cv2.circle(canvas, (220, 240), 22, (32, 40, 50), -1)
    cv2.circle(canvas, (420, 240), 22, (32, 40, 50), -1)
    ok, buf = cv2.imencode(".png", canvas)
    assert ok
    png_bytes = buf.tobytes()

    for seq in (1, 2):
        engine.process_frame(
            _make_live_hdr(
                session_id="lsn_bg",
                task_pack_id="particle-inspection",
                seq=seq,
                ts_ms=1000.0 + seq * 100.0,
            ),
            png_bytes,
            event_seq=seq,
        )
    # Simulate browser tab backgrounding for 5 seconds followed by resume
    engine.resume_session("lsn_bg", timestamp_ms=6300.0)
    res_bg = engine.process_frame(
        _make_live_hdr(
            session_id="lsn_bg", task_pack_id="particle-inspection", seq=3, ts_ms=6400.0
        ),
        png_bytes,
        event_seq=3,
    )
    assert res_bg["session_aggregate"]["active_tracks"] == 2
    assert res_bg["session_aggregate"]["expired_tracks"] == 0
    assert engine.get_session_summary("lsn_bg") is not None
    engine.close_session("lsn_bg")
    assert engine.get_session_summary("lsn_bg") is None

    # 2. Abrupt TCP network drop mid-stream recovers cleanly on next client connection
    srv = LiveInferenceSocketServer(conn_timeout_s=0.1)
    srv.start()
    try:
        with socket.create_connection(srv.address, timeout=2.0) as c1:
            pkt1 = encode_live_frame_packet(
                _make_live_hdr(
                    session_id="lsn_drop", task_pack_id="baseline-inspection", seq=1, ts_ms=1000.0
                ),
                png_bytes,
            )
            # Send partial header then drop TCP abruptly
            c1.sendall(struct.pack(">I", len(pkt1)) + pkt1[:10])
        with socket.create_connection(srv.address, timeout=2.0) as c2:
            pkt2 = encode_live_frame_packet(
                _make_live_hdr(
                    session_id="lsn_drop", task_pack_id="baseline-inspection", seq=2, ts_ms=1100.0
                ),
                png_bytes,
            )
            c2.sendall(struct.pack(">I", len(pkt2)) + pkt2)
            (rlen,) = struct.unpack(">I", _recv_exact(c2, 4))
            resp2 = json.loads(_recv_exact(c2, rlen).decode("utf-8"))
            assert resp2["schema_version"] == "live.result.v1"
            assert resp2["current_frame"]["detection_count"] == 2
    finally:
        srv.close()

    # 3. Worker subprocess crash (SIGKILL) -> clean restart -> continued inference, zero orphans
    env = {**os.environ, "PYTHONPATH": str(SERVICES_DIR)}

    def _spawn_worker() -> tuple[subprocess.Popen[str], int]:
        proc = subprocess.Popen(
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
        assert proc.stdout is not None
        ready = json.loads(proc.stdout.readline().strip())
        return proc, int(ready["port"])

    proc1, port1 = _spawn_worker()
    try:
        with socket.create_connection(("127.0.0.1", port1), timeout=3.0) as s1:
            pkt = encode_live_frame_packet(
                _make_live_hdr(
                    session_id="lsn_crash", task_pack_id="particle-inspection", seq=1, ts_ms=1000.0
                ),
                png_bytes,
            )
            s1.sendall(struct.pack(">I", len(pkt)) + pkt)
            (rlen,) = struct.unpack(">I", _recv_exact(s1, 4))
            r1 = json.loads(_recv_exact(s1, rlen).decode("utf-8"))
            assert r1["current_frame"]["detection_count"] == 2
    finally:
        proc1.send_signal(signal.SIGKILL)
        proc1.wait(timeout=5.0)
        assert proc1.poll() is not None

    proc2, port2 = _spawn_worker()
    try:
        with socket.create_connection(("127.0.0.1", port2), timeout=3.0) as s2:
            pkt = encode_live_frame_packet(
                _make_live_hdr(
                    session_id="lsn_restart",
                    task_pack_id="particle-inspection",
                    seq=1,
                    ts_ms=2000.0,
                ),
                png_bytes,
            )
            s2.sendall(struct.pack(">I", len(pkt)) + pkt)
            (rlen,) = struct.unpack(">I", _recv_exact(s2, 4))
            r2 = json.loads(_recv_exact(s2, rlen).decode("utf-8"))
            assert r2["schema_version"] == "live.result.v1"
            assert r2["current_frame"]["detection_count"] == 2
    finally:
        proc2.send_signal(signal.SIGTERM)
        ret2 = proc2.wait(timeout=5.0)
        assert ret2 == 0
