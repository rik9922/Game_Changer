"""Cross-stack live inference engine & persistent stream tests (P49 / POC-06)."""

from __future__ import annotations

import hashlib
import json
import socket
import struct
import time

import cv2
import numpy as np
import pytest
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_inference import (
    BoundedModelCache,
    LatestFrameSlot,
    LiveInferenceEngine,
    LiveInferenceSocketServer,
    LiveStreamRunner,
    decode_live_frame_packet,
    encode_live_frame_packet,
)
from vision_worker.particle_eval import generate_synthetic_particle_scene
from vision_worker.particle_inspection import analyze_particle_image
from vision_worker.processors import ProcessingError, dispatch_task_pack


def _encode_png(img: np.ndarray[tuple[int, ...], np.dtype[np.uint8]]) -> bytes:
    ok, raw = cv2.imencode(".png", img)
    assert ok
    return raw.tobytes()


def _make_baseline_test_frame() -> bytes:
    canvas = np.full((480, 640, 3), 240, dtype=np.uint8)
    cv2.rectangle(canvas, (70, 80), (190, 210), (30, 30, 30), -1)
    cv2.circle(canvas, (430, 290), 55, (20, 40, 60), -1)
    return _encode_png(canvas)


def _live_header(
    *,
    task_pack_id: str,
    seq: int = 1,
    width: int = 640,
    height: int = 480,
    mime_type: str = "image/png",
    calibration_profile_id: str | None = None,
) -> dict[str, object]:
    return {
        "schema_version": "live.frame.v1",
        "session_id": "lsn_p49_test",
        "stream_id": "str_p49_1",
        "seq": seq,
        "capture_ts_ms": 1765809600000.0 + seq * 100.0,
        "monotonic_ms": float(seq * 100),
        "device_id": None,
        "camera_label": "POC Synthetic Camera",
        "width": width,
        "height": height,
        "rotation_deg": 0,
        "mime_type": mime_type,
        "task_pack_id": task_pack_id,
        "task_pack_version": "0.1.0",
        "calibration_profile_id": calibration_profile_id,
    }


def test_baseline_live_parity_against_batch_pipeline() -> None:
    frame_bytes = _make_baseline_test_frame()
    manifest = JobInputManifestItem(
        asset_id="batch_baseline_1",
        mime_type="image/png",
        sha256=hashlib.sha256(frame_bytes).hexdigest(),
        byte_size=len(frame_bytes),
    )
    batch = dispatch_task_pack(
        "baseline-inspection",
        "0.1.0",
        [(manifest, frame_bytes)],
        {"minimum_object_area_px": 16},
        max_pixels=2_000_000,
        worker_id="py-batch-parity",
    )

    engine = LiveInferenceEngine(max_pixels=2_000_000)
    live = engine.process_frame(
        _live_header(task_pack_id="baseline-inspection", seq=1),
        frame_bytes,
        parameters={"minimum_object_area_px": 16},
        event_seq=1,
    )

    assert live["schema_version"] == "live.result.v1"
    assert live["coordinate_space"] == "pixel"
    assert live["abstained"] is False
    assert live["quality_flags"] == batch.payload["items"][0]["quality_flags"]
    expected_count = batch.payload["items"][0]["detected_region_count"]
    assert live["current_frame"]["detection_count"] == expected_count
    for det in live["current_frame"]["detections"]:
        x, y, w, h = det["bbox_norm"]
        assert 0.0 <= x <= 1.0
        assert 0.0 <= y <= 1.0
        assert 0.0 < w <= 1.0
        assert 0.0 < h <= 1.0
        assert det["measurements"]["unit"] == "px2"
        assert det["measurements"]["uncertainty"] is None


def test_particle_live_parity_calibrated_and_blur_abstention() -> None:
    img, _gt = generate_synthetic_particle_scene(seed=77, scenario="clean_separated")
    raw = _encode_png(img)
    manifest = JobInputManifestItem(
        asset_id="batch_particle_1",
        mime_type="image/png",
        sha256=hashlib.sha256(raw).hexdigest(),
        byte_size=len(raw),
    )

    cal = {"calibration_profile_id": "cal_10px_mm", "pixels_per_mm": 10.0}
    batch_uncal = analyze_particle_image(manifest, raw, max_pixels=2_000_000, parameters={})
    batch_cal = analyze_particle_image(
        manifest, raw, max_pixels=2_000_000, parameters={"calibration": cal}
    )

    engine = LiveInferenceEngine(max_pixels=2_000_000)
    live_uncal = engine.process_frame(
        _live_header(task_pack_id="particle-inspection", seq=2),
        raw,
        event_seq=2,
    )
    assert live_uncal["coordinate_space"] == "pixel"
    assert live_uncal["abstained"] is False
    assert (
        live_uncal["current_frame"]["visible_particle_count"]
        == batch_uncal["visible_particle_count"]
    )
    assert (
        live_uncal["current_frame"]["foreign_object_count"] == batch_uncal["foreign_object_count"]
    )

    live_cal = engine.process_frame(
        _live_header(
            task_pack_id="particle-inspection",
            seq=3,
            calibration_profile_id="cal_10px_mm",
        ),
        raw,
        calibration=cal,
        event_seq=3,
    )
    assert live_cal["coordinate_space"] == "planar_mm"
    assert live_cal["evidence_taxonomy"] == "calibrated_physical"
    assert (
        live_cal["current_frame"]["visible_particle_count"] == batch_cal["visible_particle_count"]
    )
    assert live_cal["current_frame"]["detections"][0]["measurements"]["unit"] == "mm2"
    assert live_cal["current_frame"]["detections"][0]["measurements"]["diameter_mm"] is not None

    # Uniform gray blurry/featureless frame must abstain cleanly
    flat = np.full((480, 640, 3), 120, dtype=np.uint8)
    flat_bytes = _encode_png(flat)
    live_abstain = engine.process_frame(
        _live_header(task_pack_id="particle-inspection", seq=4),
        flat_bytes,
        event_seq=4,
    )
    assert live_abstain["abstained"] is True
    assert len(live_abstain["abstention_reasons"]) >= 1
    assert live_abstain["current_frame"]["detection_count"] == 0


def test_color_stats_and_calibration_pack_rejection() -> None:
    frame_bytes = _make_baseline_test_frame()
    engine = LiveInferenceEngine()

    color_res = engine.process_frame(
        _live_header(task_pack_id="sample-color-stats", seq=1),
        frame_bytes,
        parameters={"bins": 8},
        event_seq=1,
    )
    assert color_res["current_frame"]["color_stats"]["bins"] == 8

    with pytest.raises(ProcessingError) as exc:
        engine.process_frame(
            _live_header(task_pack_id="calibration-check", seq=2),
            frame_bytes,
            event_seq=2,
        )
    assert exc.value.error_code == "LIVE_PACK_UNSUPPORTED"


def test_wire_codec_bounds_and_bounded_model_cache() -> None:
    hdr = _live_header(task_pack_id="baseline-inspection", seq=9)
    raw = _make_baseline_test_frame()
    pkt = encode_live_frame_packet(hdr, raw)
    dec_hdr, dec_bytes = decode_live_frame_packet(pkt)
    assert dec_hdr["seq"] == 9
    assert dec_bytes == raw

    with pytest.raises(ProcessingError) as exc:
        decode_live_frame_packet(b"\x00\x01")
    assert exc.value.error_code == "TRUNCATED_LIVE_PACKET"

    cache = BoundedModelCache(max_entries=2)
    cache.put(("sha1", "cpu"), "m1")
    cache.put(("sha2", "cpu"), "m2")
    assert cache.get(("sha1", "cpu")) == "m1"
    cache.put(("sha3", "cpu"), "m3")
    assert len(cache) == 2
    assert cache.get(("sha2", "cpu")) is None


def test_persistent_stream_runner_and_socket_server_poc06() -> None:
    frame_bytes = _make_baseline_test_frame()
    runner = LiveStreamRunner()
    runner.start()
    try:
        # Inject one bad/corrupt frame followed by valid frames — runner must stay alive
        runner.submit_frame(
            _live_header(task_pack_id="baseline-inspection", seq=1),
            b"not-a-valid-image",
        )
        time.sleep(0.05)
        runner.submit_frame(
            _live_header(task_pack_id="baseline-inspection", seq=2),
            frame_bytes,
        )
        deadline = time.monotonic() + 2.0
        collected: list[dict[str, object]] = []
        while time.monotonic() < deadline and len(collected) < 2:
            collected.extend(runner.drain_results())
            if len(collected) < 2:
                time.sleep(0.02)
        assert len(collected) == 2
        assert collected[0]["schema_version"] == "live.error.v1"
        assert collected[1]["schema_version"] == "live.result.v1"
    finally:
        runner.close()

    # Check 1-slot backpressure conservation
    slot = LatestFrameSlot()
    for i in range(10):
        slot.push(_live_header(task_pack_id="baseline-inspection", seq=i), frame_bytes)
    popped = slot.pop()
    assert popped is not None
    assert popped[0]["seq"] == 9
    assert slot.submitted == 10
    assert slot.dropped_superseded == 9
    slot.close()

    # End-to-end TCP loopback persistent socket stream test (POC-06)
    srv = LiveInferenceSocketServer()
    srv.start()
    try:
        with socket.create_connection(srv.address, timeout=2.0) as conn:
            for seq in range(1, 21):
                pack_id = "baseline-inspection" if seq <= 10 else "particle-inspection"
                pkt = encode_live_frame_packet(
                    _live_header(task_pack_id=pack_id, seq=seq),
                    frame_bytes,
                )
                conn.sendall(struct.pack(">I", len(pkt)) + pkt)
                raw_len = conn.recv(4)
                assert len(raw_len) == 4
                (resp_len,) = struct.unpack(">I", raw_len)
                chunks: list[bytes] = []
                rem = resp_len
                while rem > 0:
                    c = conn.recv(rem)
                    assert c
                    chunks.append(c)
                    rem -= len(c)
                resp = json.loads(b"".join(chunks).decode("utf-8"))
                assert resp["schema_version"] == "live.result.v1"
                assert resp["frame_seq"] == seq
                assert resp["event_seq"] == seq
                assert resp["worker_rss_mb"] > 0.0
    finally:
        srv.close()
