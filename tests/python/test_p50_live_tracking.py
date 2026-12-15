"""Stateful ByteTrack tracking, temporal metrics & calibration-guard tests (P50 / POC-07)."""

from __future__ import annotations

import json
import random
import socket
import struct
import time

import cv2
import numpy as np
import pytest
from vision_worker.live_inference import (
    LiveInferenceEngine,
    LiveInferenceSocketServer,
    decode_live_frame_packet,
    encode_live_frame_packet,
)
from vision_worker.live_tracker import ByteTrackTracker, TrackerConfig
from vision_worker.particle_eval import generate_synthetic_particle_scene
from vision_worker.processors import ProcessingError


def _det(
    x: float,
    y: float,
    w: float,
    h: float,
    *,
    conf: float = 0.92,
    class_label: str = "granular_particle",
) -> dict[str, object]:
    return {
        "track_id": None,
        "track_state": "untracked",
        "class_label": class_label,
        "confidence": conf,
        "confidence_basis": "heuristic_score",
        "bbox_norm": [round(x, 4), round(y, 4), round(w, 4), round(h, 4)],
        "measurements": {
            "area_px": 400,
            "area_mm2": None,
            "diameter_mm": None,
            "unit": "px2",
            "uncertainty": None,
        },
    }


def _encode_png(img: np.ndarray[tuple[int, ...], np.dtype[np.uint8]]) -> bytes:
    ok, raw = cv2.imencode(".png", img)
    assert ok
    return raw.tobytes()


def _live_header(
    *,
    session_id: str = "lsn_p50",
    task_pack_id: str = "particle-inspection",
    seq: int = 1,
    ts_ms: float = 1765809600000.0,
    calibration_profile_id: str | None = None,
) -> dict[str, object]:
    return {
        "schema_version": "live.frame.v1",
        "session_id": session_id,
        "stream_id": "str_p50",
        "seq": seq,
        "capture_ts_ms": ts_ms,
        "monotonic_ms": float(seq * 100),
        "device_id": None,
        "camera_label": "POC-07 Bench Camera",
        "width": 640,
        "height": 480,
        "rotation_deg": 0,
        "mime_type": "image/png",
        "task_pack_id": task_pack_id,
        "task_pack_version": "0.1.0",
        "calibration_profile_id": calibration_profile_id,
    }


def test_stationary_bench_jitter_stability_and_reset() -> None:
    rng = random.Random(42)
    tracker = ByteTrackTracker(TrackerConfig(counting_semantics="stationary_bench", confirm_hits=2))
    base_coords = [(0.08 + (i % 5) * 0.17, 0.18 + (i // 5) * 0.35, 0.08, 0.10) for i in range(10)]

    last_agg: dict[str, object] = {}
    for frame_idx in range(30):
        ts_ms = 1000.0 + frame_idx * 100.0
        jittered = [
            _det(
                x + rng.uniform(-0.003, 0.003),
                y + rng.uniform(-0.004, 0.004),
                w,
                h,
            )
            for (x, y, w, h) in base_coords
        ]
        annotated, agg = tracker.update(jittered, timestamp_ms=ts_ms)
        last_agg = agg
        assert len(annotated) == 10

    assert last_agg["active_tracks"] == 10
    assert last_agg["unique_session_count"] == 10
    assert last_agg["total_confirmed_tracks"] == 10
    assert last_agg["counting_semantics"] == "stationary_bench"
    assert last_agg["tracking_degraded"] is False

    tracker.reset()
    _empty, after_reset = tracker.update([], timestamp_ms=5000.0)
    assert after_reset["active_tracks"] == 0
    assert after_reset["unique_session_count"] == 0
    assert after_reset["total_confirmed_tracks"] == 0


def test_flow_counting_accuracy_and_track_expiry() -> None:
    tracker = ByteTrackTracker(
        TrackerConfig(
            counting_semantics="flow_counting",
            confirm_hits=2,
            max_lost_ms=500.0,
        )
    )
    # 6 distinct objects staggered along conveyor moving steadily +x at 0.032 / frame
    spawn_frames = [0, 6, 12, 18, 24, 30]
    y_slots = [0.15, 0.35, 0.55, 0.25, 0.45, 0.65]
    last_agg: dict[str, object] = {}

    # Run 47 frames so the last object (last seen step 40) exceeds max_lost_ms=500ms by step 46
    for step in range(47):
        ts_ms = 2000.0 + step * 100.0
        frame_dets: list[dict[str, object]] = []
        for idx, start_f in enumerate(spawn_frames):
            age = step - start_f
            if 0 <= age <= 10:
                x_pos = 0.08 + age * 0.032
                frame_dets.append(_det(x_pos, y_slots[idx], 0.09, 0.11))
        _dets, agg = tracker.update(frame_dets, timestamp_ms=ts_ms)
        last_agg = agg

    assert last_agg["unique_session_count"] == 6
    assert last_agg["total_confirmed_tracks"] == 6
    assert last_agg["active_tracks"] == 0
    assert last_agg["expired_tracks"] == 6


def test_bytetrack_low_score_rescue_and_occlusion_reacquisition() -> None:
    tracker = ByteTrackTracker(
        TrackerConfig(
            counting_semantics="stationary_bench",
            confirm_hits=2,
            max_lost_ms=1000.0,
        )
    )
    track_id_initial: int | None = None

    # Frames 0..3: establish confirmed moving object
    for i in range(4):
        ts = 1000.0 + i * 100.0
        dets, agg = tracker.update(
            [_det(0.15 + i * 0.02, 0.4, 0.12, 0.14, conf=0.9)], timestamp_ms=ts
        )
        if i >= 1:
            assert dets[0]["track_state"] == "active"
            track_id_initial = int(dets[0]["track_id"])
            assert agg["active_tracks"] == 1

    assert track_id_initial is not None

    # Frame 4: blurred low-confidence detection (0.25) rescued via ByteTrack Stage 2
    dets_blur, agg_blur = tracker.update(
        [_det(0.23, 0.4, 0.12, 0.14, conf=0.25)], timestamp_ms=1400.0
    )
    assert dets_blur[0]["track_id"] == track_id_initial
    assert agg_blur["active_tracks"] == 1

    # Frames 5..8 (400ms): full occlusion -> lost state inside max_lost_ms=1000ms
    for j in range(4):
        ts = 1500.0 + j * 100.0
        _empty, agg_occ = tracker.update([], timestamp_ms=ts)
        assert agg_occ["lost_tracks"] == 1
        assert agg_occ["unique_session_count"] == 1

    # Frame 9 (500ms after last seen): object reappears near predicted constant-velocity position
    dets_reacq, agg_reacq = tracker.update(
        [_det(0.33, 0.4, 0.12, 0.14, conf=0.88)], timestamp_ms=1900.0
    )
    assert dets_reacq[0]["track_id"] == track_id_initial
    assert dets_reacq[0]["track_state"] == "active"
    assert agg_reacq["active_tracks"] == 1
    assert agg_reacq["unique_session_count"] == 1


def test_crossing_tracks_preserve_distinct_identities() -> None:
    tracker = ByteTrackTracker(TrackerConfig(counting_semantics="flow_counting", confirm_hits=2))
    # Two tracks moving orthogonally at different speeds/paths that pass near each other
    id_a: set[int] = set()
    id_b: set[int] = set()
    for step in range(18):
        ts = 5000.0 + step * 100.0
        a_box = _det(0.10 + step * 0.04, 0.25 + step * 0.02, 0.08, 0.08)
        b_box = _det(0.10 + step * 0.04, 0.65 - step * 0.02, 0.08, 0.08)
        dets, agg = tracker.update([a_box, b_box], timestamp_ms=ts)
        if step >= 1:
            id_a.add(int(dets[0]["track_id"]))
            id_b.add(int(dets[1]["track_id"]))
            assert agg["active_tracks"] == 2
            assert agg["unique_session_count"] == 2

    assert len(id_a) == 1
    assert len(id_b) == 1
    assert id_a != id_b


def test_wall_clock_ttl_parity_3fps_vs_15fps_and_resume_gap() -> None:
    # Identical 1000ms wall-clock max_lost_ms under 3 FPS vs 15 FPS sampling
    for step_ms in (333.3, 66.7):
        tracker = ByteTrackTracker(TrackerConfig(confirm_hits=2, max_lost_ms=1000.0))
        t = 1000.0
        for _ in range(3):
            tracker.update([_det(0.4, 0.4, 0.15, 0.15)], timestamp_ms=t)
            t += step_ms
        seen_t = t - step_ms
        # At ~600ms occluded -> track must still be alive ('lost')
        _d1, agg_600 = tracker.update([], timestamp_ms=seen_t + 600.0)
        assert agg_600["lost_tracks"] == 1
        assert agg_600["expired_tracks"] == 0
        # At 1100ms occluded -> track must expire cleanly
        _d2, agg_1100 = tracker.update([], timestamp_ms=seen_t + 1100.0)
        assert agg_1100["lost_tracks"] == 0
        assert agg_1100["expired_tracks"] == 1

    # Pause/resume gap shift via LiveInferenceEngine prevents false expiry during pause
    engine = LiveInferenceEngine()
    img, _ = generate_synthetic_particle_scene(seed=5, scenario="clean_separated")
    raw = _encode_png(img)
    for seq in range(1, 3):
        engine.process_frame(
            _live_header(session_id="lsn_pause", seq=seq, ts_ms=1000.0 + seq * 100.0),
            raw,
            event_seq=seq,
        )
    # Pause for 5 seconds, then call resume_session before next frame
    engine.resume_session("lsn_pause", timestamp_ms=6200.0)
    res_after = engine.process_frame(
        _live_header(session_id="lsn_pause", seq=3, ts_ms=6300.0),
        raw,
        event_seq=3,
    )
    assert res_after["session_aggregate"]["expired_tracks"] == 0
    assert res_after["session_aggregate"]["active_tracks"] >= 1


def test_single_frame_false_positive_suppressed_and_degraded_warnings() -> None:
    tracker = ByteTrackTracker(
        TrackerConfig(
            counting_semantics="stationary_bench",
            confirm_hits=2,
            max_lost_ms=1000.0,
        )
    )
    persistent = [_det(0.2, 0.2, 0.1, 0.1), _det(0.6, 0.2, 0.1, 0.1)]
    # Frame 1: 2 persistent + 1 spurious transient detection
    dets1, agg1 = tracker.update([*persistent, _det(0.8, 0.8, 0.05, 0.05)], timestamp_ms=1000.0)
    assert dets1[2]["track_state"] == "tentative"
    assert agg1["active_tracks"] == 0
    assert agg1["tentative_tracks"] == 3

    # Frame 2: transient detection gone; only 2 confirmed active
    _dets2, agg2 = tracker.update(persistent, timestamp_ms=1100.0)
    assert agg2["active_tracks"] == 2
    assert agg2["unique_session_count"] == 2
    assert agg2["total_confirmed_tracks"] == 2

    # Frame 3: Rapid camera pan (+0.22 shift > 0.12 threshold) + high drop ratio (> 0.5)
    panned = [_det(0.42, 0.2, 0.1, 0.1), _det(0.82, 0.2, 0.1, 0.1)]
    _dets3, agg3 = tracker.update(panned, timestamp_ms=1200.0, drop_ratio=0.72)
    assert agg3["tracking_degraded"] is True
    assert "tracking_degraded:rapid_camera_pan" in agg3["degradation_reasons"]
    assert "tracking_degraded:high_drop_ratio" in agg3["degradation_reasons"]


def test_zero_calibration_and_invalid_calibration_pixel_enforcement() -> None:
    img, _ = generate_synthetic_particle_scene(seed=77, scenario="clean_separated")
    raw = _encode_png(img)
    engine = LiveInferenceEngine()

    invalid_cases: list[tuple[str, dict[str, object] | None, str | None]] = [
        ("missing", None, None),
        ("header_id_without_payload", None, "cal_phantom"),
        (
            "expired",
            {"calibration_profile_id": "cal_exp", "pixels_per_mm": 10.0, "status": "expired"},
            "cal_exp",
        ),
        (
            "revoked",
            {"calibration_profile_id": "cal_rev", "pixels_per_mm": 10.0, "status": "revoked"},
            "cal_rev",
        ),
        (
            "out_of_plane",
            {"calibration_profile_id": "cal_oop", "pixels_per_mm": 10.0, "out_of_plane": True},
            "cal_oop",
        ),
        (
            "client_unverified",
            {
                "calibration_profile_id": "cal_cli",
                "pixels_per_mm": 10.0,
                "calibration_verified_server": False,
            },
            "cal_cli",
        ),
    ]

    for idx, (label, cal_payload, hdr_cal_id) in enumerate(invalid_cases, start=1):
        res = engine.process_frame(
            _live_header(
                session_id=f"lsn_cal_{label}",
                seq=idx,
                calibration_profile_id=hdr_cal_id,
            ),
            raw,
            calibration=cal_payload,
            event_seq=idx,
        )
        assert res["coordinate_space"] == "pixel", f"{label} leaked non-pixel coordinate_space"
        assert res["calibration_profile_id"] is None, f"{label} leaked calibration_profile_id"
        assert res["evidence_taxonomy"] == "model_derived"
        for det in res["current_frame"]["detections"]:
            assert det["measurements"]["unit"] == "px2"
            assert det["measurements"]["diameter_mm"] is None
            assert det["measurements"]["area_mm2"] is None
        if cal_payload is not None or hdr_cal_id is not None:
            assert any(f.startswith("calibration_refused:") for f in res["quality_flags"])


def test_live_quality_abstention_debouncing_and_session_summary() -> None:
    engine = LiveInferenceEngine()
    img, _ = generate_synthetic_particle_scene(seed=77, scenario="clean_separated")
    good_raw = _encode_png(img)
    dark_blurry = _encode_png(np.full((480, 640, 3), 12, dtype=np.uint8))

    # Frames 1..2: good frames establish tracks
    for seq in (1, 2):
        res = engine.process_frame(
            _live_header(session_id="lsn_summary", seq=seq, ts_ms=1000.0 + seq * 100.0),
            good_raw,
            event_seq=seq,
        )
        assert res["abstained"] is False

    # Frames 3..5: consecutive blurry dark frames within 2000ms cooldown trigger 1 debounced alert
    alert_count = 0
    for seq in (3, 4, 5):
        res_bad = engine.process_frame(
            _live_header(session_id="lsn_summary", seq=seq, ts_ms=1000.0 + seq * 100.0),
            dark_blurry,
            event_seq=seq,
        )
        assert res_bad["abstained"] is True
        assert res_bad["current_frame"]["detection_count"] == 0
        alert_count += len(
            [m for m in res_bad["milestone_events"] if m["kind"] == "quality_gate_triggered"]
        )

    assert alert_count == 1
    summary = engine.get_session_summary("lsn_summary")
    assert summary is not None
    assert summary["schema_version"] == "live.session_summary.v1"
    assert summary["frames_processed"] == 5
    assert summary["frames_abstained"] == 3
    assert summary["coordinate_space"] == "pixel"


def test_poc07_55_object_tracker_performance_and_socket_resilience() -> None:
    tracker = ByteTrackTracker(TrackerConfig(counting_semantics="stationary_bench", confirm_hits=2))
    # 55 non-overlapping objects grid across 60 frames
    base_55 = [(0.03 + (i % 11) * 0.085, 0.05 + (i // 11) * 0.18, 0.05, 0.08) for i in range(55)]
    post_times_ms: list[float] = []
    for step in range(60):
        dets = [_det(x + (step % 2) * 0.001, y, w, h) for (x, y, w, h) in base_55]
        t0 = time.perf_counter()
        _out, agg = tracker.update(dets, timestamp_ms=10_000.0 + step * 50.0)
        post_times_ms.append((time.perf_counter() - t0) * 1000.0)
        if step >= 1:
            assert agg["active_tracks"] == 55

    p95_ms = float(np.percentile(np.array(post_times_ms, dtype=np.float64), 95))
    assert p95_ms < 5.0, f"POC-07 55-object tracker postprocess p95 {p95_ms:.3f}ms exceeded 5.0ms"

    # Reject boolean width/height in wire decoder
    bad_hdr = _live_header(task_pack_id="baseline-inspection", seq=1)
    bad_hdr["width"] = True
    raw_bad_pkt = encode_live_frame_packet(bad_hdr, b"\x89PNG\r\n\x1a\n")
    with pytest.raises(ProcessingError) as exc:
        decode_live_frame_packet(raw_bad_pkt)
    assert exc.value.error_code == "INVALID_FRAME_DIMENSIONS"

    # Persistent socket server survives idle timeout + sudden client close
    valid_bytes = _encode_png(np.full((240, 320, 3), 220, dtype=np.uint8))
    srv = LiveInferenceSocketServer(conn_timeout_s=0.08)
    srv.start()
    try:
        # Connect client 1, wait past idle timeout (> 0.08s), then drop abruptly
        with socket.create_connection(srv.address, timeout=1.0):
            time.sleep(0.16)

        # Client 2 connects cleanly after Client 1 dropped and sends packet after an idle pause
        with socket.create_connection(srv.address, timeout=2.0) as conn2:
            time.sleep(0.16)
            pkt = encode_live_frame_packet(
                _live_header(session_id="lsn_sock_p50", task_pack_id="baseline-inspection", seq=1),
                valid_bytes,
            )
            conn2.sendall(struct.pack(">I", len(pkt)) + pkt)
            raw_len = conn2.recv(4)
            assert len(raw_len) == 4
            (resp_len,) = struct.unpack(">I", raw_len)
            resp = json.loads(conn2.recv(resp_len).decode("utf-8"))
            assert resp["schema_version"] == "live.result.v1"
            assert resp["session_id"] == "lsn_sock_p50"
    finally:
        srv.close()
