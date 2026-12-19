"""Deterministic Tier 0 synthetic video & frame-level ground-truth generator (P61).

Produces H.264 `.mp4` videos via `ffmpeg` paired with exact frame-level JSON
ground truth (`p61.synthetic_video_gt.v1`) covering every `§10.1` tracking
stress scenario:
1. stationary_bench            - static bench particles with sub-pixel jitter
2. entry_exit_direction_change - entry, mid-frame turns, line cross, exit
3. similar_crossing_occlusion  - identical-appearance crossing + occlusion/partial
4. reentry_after_exit          - exit past max_lost_ms (1000ms) then re-entry
5. camera_pan_and_variable_fps - variable frame intervals + rapid camera pan step
6. lighting_blur_noise_shift   - luminance ramp, blur abstention, sensor noise
7. controlled_density_crowded  - 18-particle controlled density field
8. zone_counting_mixed_events  - bidirectional line crossings + stationary decoy

Tier 0 disclosure: Synthetic videos verify tracking logic, count semantics,
frame scheduling, and parity only -- NEVER real-world visual accuracy.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

import cv2
import numpy as np
from numpy.typing import NDArray

from vision_worker.media_probe import _resolve_tool, probe_video

SYNTHETIC_VIDEO_GT_SCHEMA = "p61.synthetic_video_gt.v1"
FRAME_WIDTH = 640
FRAME_HEIGHT = 480
BG_COLOR_BGR = (206, 209, 213)
PARTICLE_COLOR_BGR = (34, 42, 54)
TIER0_DISCLOSURE = (
    "Tier 0 engineering verification only: tests tracking logic, count semantics, "
    "sequence handling, and parity; NEVER claims real-world model accuracy."
)

VisibilityState = Literal["visible", "partial", "occluded"]
CountingSemantics = Literal["stationary_bench", "continuous_stream", "flow_counting"]

DEFAULT_SCENARIOS: tuple[str, ...] = (
    "stationary_bench",
    "entry_exit_direction_change",
    "similar_crossing_occlusion",
    "reentry_after_exit",
    "camera_pan_and_variable_fps",
    "lighting_blur_noise_shift",
    "controlled_density_crowded",
    "zone_counting_mixed_events",
)


@dataclass(frozen=True)
class _RenderedParticle:
    object_id: int
    cx: float
    cy: float
    radius: float
    class_label: str = "granular_particle"
    color_bgr: tuple[int, int, int] = PARTICLE_COLOR_BGR
    event_labels: tuple[str, ...] = ()
    occluded_by_bridge: bool = False


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def _encode_h264_mp4(frames_bgr: list[NDArray[np.uint8]], out_path: Path, fps: float) -> None:
    ffmpeg_bin = _resolve_tool("ffmpeg")
    if ffmpeg_bin is None:
        raise RuntimeError("ffmpeg binary is required to encode P61 synthetic MP4 videos")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        ffmpeg_bin,
        "-v",
        "error",
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr24",
        "-s",
        f"{FRAME_WIDTH}x{FRAME_HEIGHT}",
        "-r",
        f"{fps:.3f}",
        "-i",
        "-",
        "-an",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "18",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(out_path),
    ]
    raw_stream = b"".join(np.ascontiguousarray(f, dtype=np.uint8).tobytes() for f in frames_bgr)
    proc = subprocess.run(cmd, input=raw_stream, capture_output=True, timeout=60, check=False)
    if proc.returncode != 0 or not out_path.is_file():
        stderr_txt = proc.stderr.decode("utf-8", errors="replace")[:400]
        raise RuntimeError(f"ffmpeg failed encoding {out_path.name}: {stderr_txt}")


def _scenario_config(scenario_id: str) -> dict[str, Any]:
    if scenario_id == "stationary_bench":
        return {
            "total_frames": 30,
            "fps": 10.0,
            "counting_semantics": "stationary_bench",
            "counting_line_x_norm": None,
            "description": "6 static bench particles with +/-1 px deterministic jitter",
        }
    if scenario_id == "entry_exit_direction_change":
        return {
            "total_frames": 46,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": 0.5,
            "description": "6 objects entering, changing vertical direction mid-frame, and exiting",
        }
    if scenario_id == "similar_crossing_occlusion":
        return {
            "total_frames": 36,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": 0.5,
            "description": (
                "4 visually identical particles crossing paths with partial and full occlusion"
            ),
        }
    if scenario_id == "reentry_after_exit":
        return {
            "total_frames": 48,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": None,
            "description": "3 objects exit >1200ms past max_lost_ms=1000ms, then 2 re-enter",
        }
    if scenario_id == "camera_pan_and_variable_fps":
        return {
            "total_frames": 32,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": None,
            "description": (
                "5 particles with simulated dropped frames (variable dt) and rapid camera pan"
            ),
        }
    if scenario_id == "lighting_blur_noise_shift":
        return {
            "total_frames": 36,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": None,
            "description": (
                "4 moving particles across illumination ramp, defocus blur burst, and noise"
            ),
        }
    if scenario_id == "controlled_density_crowded":
        return {
            "total_frames": 30,
            "fps": 10.0,
            "counting_semantics": "stationary_bench",
            "counting_line_x_norm": None,
            "description": "18 non-overlapping particles in controlled dense tray slow drift",
        }
    if scenario_id == "zone_counting_mixed_events":
        return {
            "total_frames": 40,
            "fps": 10.0,
            "counting_semantics": "flow_counting",
            "counting_line_x_norm": 0.5,
            "description": "3 L->R and 2 R->L crossings of x=0.50 plus 1 stationary decoy object",
        }
    raise ValueError(f"Unknown P61 synthetic video scenario: {scenario_id!r}")


def _evaluate_frame_spec(
    scenario_id: str,
    frame_idx: int,
    rng: np.random.Generator,
) -> dict[str, Any]:
    """Return deterministic frame timestamp, perturbations, and particle specs."""
    particles: list[_RenderedParticle] = []
    timestamp_ms = round(1000.0 + frame_idx * 100.0, 2)
    dropped_before = 0
    pan_dx = 0.0
    pan_dy = 0.0
    lighting_delta = 0.0
    blur_sigma = 0.0
    noise_sigma = 0.0
    expected_quality_degraded = False
    bridge_x_range: tuple[int, int] | None = None

    if scenario_id == "stationary_bench":
        centers = [
            (120.0, 140.0, 22.0),
            (280.0, 140.0, 20.0),
            (460.0, 150.0, 24.0),
            (150.0, 330.0, 21.0),
            (330.0, 340.0, 19.0),
            (500.0, 320.0, 23.0),
        ]
        for pid, (bx, by, rad) in enumerate(centers, start=1):
            jx = float(rng.integers(-1, 2))
            jy = float(rng.integers(-1, 2))
            particles.append(_RenderedParticle(pid, bx + jx, by + jy, rad))

    elif scenario_id == "entry_exit_direction_change":
        # 6 objects enter from left, turn at age==17, cross x=320, and exit right
        starts = [0, 2, 4, 6, 8, 10]
        base_ys = [95.0, 160.0, 225.0, 290.0, 355.0, 405.0]
        turns = [22.0, -24.0, 20.0, -22.0, 24.0, -20.0]
        for pid, (st, by, turn_dy) in enumerate(zip(starts, base_ys, turns, strict=True), start=1):
            age = frame_idx - st
            if 0 <= age <= 34:
                cx = 38.0 + age * 16.5
                prev_cx = 38.0 + (age - 1) * 16.5
                cy = by + (0.0 if age < 17 else ((age - 16) / 18.0) * turn_dy)
                events: list[str] = []
                if age == 0:
                    events.append("entry")
                if age == 17:
                    events.append("direction_change")
                if prev_cx < 320.0 <= cx:
                    events.append("zone_cross_lr")
                if age == 34:
                    events.append("exit")
                particles.append(_RenderedParticle(pid, cx, cy, 21.0, event_labels=tuple(events)))

    elif scenario_id == "similar_crossing_occlusion":
        # Identical radius & BGR color; pair A crosses at y=180; pair B crosses behind center
        bridge_x_range = (302, 338)
        for pid in (1, 2):
            cx = 90.0 + frame_idx * 13.0
            cy = (110.0 + frame_idx * 4.5) if pid == 1 else (270.0 - frame_idx * 4.5)
            prev_cx = 90.0 + (frame_idx - 1) * 13.0
            events_a: list[str] = []
            if 15 <= frame_idx <= 20:
                events_a.append("crossing")
            if frame_idx > 0 and prev_cx < 320.0 <= cx:
                events_a.append("zone_cross_lr")
            particles.append(_RenderedParticle(pid, cx, cy, 21.0, event_labels=tuple(events_a)))

        for pid, (base_y, speed_x) in ((3, (335.0, 12.0)), (4, (405.0, -12.0))):
            cx = (95.0 + frame_idx * speed_x) if speed_x > 0 else (545.0 + frame_idx * speed_x)
            prev_cx = (
                (95.0 + (frame_idx - 1) * speed_x)
                if speed_x > 0
                else (545.0 + (frame_idx - 1) * speed_x)
            )
            in_bridge = 302.0 <= cx <= 338.0
            events_b: list[str] = ["occluded_by_barrier"] if in_bridge else []
            if frame_idx > 0 and speed_x > 0 and prev_cx < 320.0 <= cx:
                events_b.append("zone_cross_lr")
            if frame_idx > 0 and speed_x < 0 and prev_cx > 320.0 >= cx:
                events_b.append("zone_cross_rl")
            particles.append(
                _RenderedParticle(
                    pid,
                    cx,
                    base_y,
                    21.0,
                    event_labels=tuple(events_b),
                    occluded_by_bridge=in_bridge,
                )
            )

    elif scenario_id == "reentry_after_exit":
        # Object 1: visible 0..10, absent 11..25 (1500ms > max_lost_ms=1000ms), re-enters 26..44
        # Object 2: visible 2..12, absent 13..28 (1600ms > 1000ms), re-enters 29..45
        # Object 3: visible 4..20, exits permanently (no re-entry)
        if 0 <= frame_idx <= 10:
            ev1 = ("entry",) if frame_idx == 0 else (("exit",) if frame_idx == 10 else ())
            particles.append(
                _RenderedParticle(1, 120.0 + frame_idx * 18.0, 135.0, 22.0, event_labels=ev1)
            )
        elif 26 <= frame_idx <= 44:
            age = frame_idx - 26
            particles.append(
                _RenderedParticle(
                    1,
                    130.0 + age * 16.0,
                    135.0,
                    22.0,
                    event_labels=("re_entry",) if frame_idx == 26 else (),
                )
            )

        if 2 <= frame_idx <= 12:
            age = frame_idx - 2
            ev2 = ("entry",) if frame_idx == 2 else (("exit",) if frame_idx == 12 else ())
            particles.append(
                _RenderedParticle(2, 110.0 + age * 18.0, 255.0, 21.0, event_labels=ev2)
            )
        elif 29 <= frame_idx <= 45:
            age = frame_idx - 29
            particles.append(
                _RenderedParticle(
                    2,
                    120.0 + age * 16.0,
                    255.0,
                    21.0,
                    event_labels=("re_entry",) if frame_idx == 29 else (),
                )
            )

        if 4 <= frame_idx <= 20:
            age = frame_idx - 4
            ev3 = ("entry",) if frame_idx == 4 else (("exit",) if frame_idx == 20 else ())
            particles.append(
                _RenderedParticle(3, 120.0 + age * 16.0, 375.0, 22.0, event_labels=ev3)
            )

    elif scenario_id == "camera_pan_and_variable_fps":
        # Simulated frame drops produce variable timestamps (100ms, 200ms, 350ms steps)
        # and deliberate rapid horizontal camera pan (> 0.12*640 = 76.8 px) at frames 14..15
        drop_schedule = {5: 1, 10: 2, 19: 1, 25: 2}
        ts_accum = 1000.0
        for step in range(1, frame_idx + 1):
            d_cnt = drop_schedule.get(step, 0)
            ts_accum += 100.0 * (1 + d_cnt)
        timestamp_ms = round(ts_accum, 2)
        dropped_before = drop_schedule.get(frame_idx, 0)
        if frame_idx >= 15:
            pan_dx = 88.0  # +0.1375 normalized x jump -> triggers rapid_camera_pan
        elif frame_idx >= 14:
            pan_dx = 12.0
        if dropped_before > 0 or pan_dx >= 80.0:
            expected_quality_degraded = frame_idx == 15

        base_pts = [
            (130.0, 120.0, 21.0),
            (250.0, 175.0, 20.0),
            (180.0, 280.0, 22.0),
            (320.0, 340.0, 20.0),
            (410.0, 215.0, 23.0),
        ]
        for pid, (bx, by, rad) in enumerate(base_pts, start=1):
            px = bx + pan_dx + frame_idx * 1.8
            py = by + pan_dy
            ev: tuple[str, ...] = (
                ("rapid_pan_step",)
                if frame_idx == 15
                else (("frame_drop_gap",) if dropped_before > 0 else ())
            )
            particles.append(_RenderedParticle(pid, px, py, rad, event_labels=ev))

    elif scenario_id == "lighting_blur_noise_shift":
        if 4 <= frame_idx <= 9:
            lighting_delta = -45.0 + (frame_idx - 4) * 14.0
        elif 14 <= frame_idx <= 18:
            blur_sigma = 5.0
            expected_quality_degraded = True
        elif 24 <= frame_idx <= 28:
            noise_sigma = 16.0
        base_ys = [120.0, 205.0, 290.0, 375.0]
        for pid, by in enumerate(base_ys, start=1):
            cx = 95.0 + frame_idx * 12.5
            particles.append(_RenderedParticle(pid, cx, by, 21.0))

    elif scenario_id == "controlled_density_crowded":
        # 6x3 non-overlapping grid slowly drifting across the tray (minimum spacing > 70 px)
        for idx in range(18):
            row = idx // 6
            col = idx % 6
            cx = 75.0 + col * 86.0 + frame_idx * 1.8
            cy = 105.0 + row * 130.0 + ((idx % 2) * 10.0 - 5.0)
            particles.append(_RenderedParticle(idx + 1, cx, cy, 17.0))

    elif scenario_id == "zone_counting_mixed_events":
        # Particles 1..3 move L->R across x=320; 4..5 move R->L across x=320; 6 stationary
        for pid, by in ((1, 100.0), (2, 175.0), (3, 250.0)):
            cx = 110.0 + frame_idx * 10.5
            prev_cx = 110.0 + (frame_idx - 1) * 10.5
            ev = ("zone_cross_lr",) if frame_idx > 0 and prev_cx < 320.0 <= cx else ()
            particles.append(_RenderedParticle(pid, cx, by, 20.0, event_labels=ev))
        for pid, by in ((4, 325.0), (5, 400.0)):
            cx = 530.0 - frame_idx * 10.5
            prev_cx = 530.0 - (frame_idx - 1) * 10.5
            ev = ("zone_cross_rl",) if frame_idx > 0 and prev_cx > 320.0 >= cx else ()
            particles.append(_RenderedParticle(pid, cx, by, 20.0, event_labels=ev))
        # Stationary decoy near the line (never crosses)
        particles.append(
            _RenderedParticle(
                6, 265.0 + (frame_idx % 2), 235.0, 21.0, event_labels=("stationary_decoy",)
            )
        )

    return {
        "frame_index": frame_idx,
        "timestamp_ms": timestamp_ms,
        "dropped_before_frame": dropped_before,
        "pan_dx_px": round(pan_dx, 2),
        "pan_dy_px": round(pan_dy, 2),
        "lighting_delta": round(lighting_delta, 2),
        "blur_sigma": round(blur_sigma, 2),
        "noise_sigma": round(noise_sigma, 2),
        "expected_quality_degraded": expected_quality_degraded,
        "bridge_x_range": bridge_x_range,
        "particles": particles,
    }


_MATTE_TRAY_TEXTURE: NDArray[np.uint8] | None = None


def _get_matte_tray_canvas() -> NDArray[np.uint8]:
    """Deterministic matte paper texture keeping clean sharp scenes above min_sharpness."""
    global _MATTE_TRAY_TEXTURE
    if _MATTE_TRAY_TEXTURE is None:
        tex_rng = np.random.default_rng(1337)
        grain = tex_rng.integers(-5, 6, size=(FRAME_HEIGHT, FRAME_WIDTH, 1), dtype=np.int16)
        base = np.empty((FRAME_HEIGHT, FRAME_WIDTH, 3), dtype=np.int16)
        base[:, :] = np.array(BG_COLOR_BGR, dtype=np.int16)
        _MATTE_TRAY_TEXTURE = np.clip(base + grain, 0, 255).astype(np.uint8)
    return _MATTE_TRAY_TEXTURE.copy()


def _render_frame_and_gt(
    frame_spec: dict[str, Any],
    rng: np.random.Generator,
) -> tuple[NDArray[np.uint8], list[dict[str, Any]]]:
    canvas = _get_matte_tray_canvas()

    id_buffer = np.zeros((FRAME_HEIGHT, FRAME_WIDTH), dtype=np.int32)
    full_masks: dict[int, NDArray[np.uint8]] = {}

    particles: list[_RenderedParticle] = frame_spec["particles"]
    for part in particles:
        cx_i = int(round(part.cx))
        cy_i = int(round(part.cy))
        rad_i = max(4, int(round(part.radius)))
        single_mask = np.zeros((FRAME_HEIGHT, FRAME_WIDTH), dtype=np.uint8)
        cv2.circle(single_mask, (cx_i, cy_i), rad_i, 255, -1)
        full_masks[part.object_id] = single_mask
        cv2.circle(canvas, (cx_i, cy_i), rad_i, part.color_bgr, -1)
        cv2.circle(id_buffer, (cx_i, cy_i), rad_i, int(part.object_id), -1)

    bridge_x_range = frame_spec.get("bridge_x_range")
    if bridge_x_range is not None:
        bx0, bx1 = int(bridge_x_range[0]), int(bridge_x_range[1])
        tray_bg = _get_matte_tray_canvas()
        canvas[295:445, bx0:bx1] = tray_bg[295:445, bx0:bx1]
        cv2.rectangle(id_buffer, (bx0, 295), (bx1, 445), 0, -1)

    gt_objects: list[dict[str, Any]] = []
    for part in particles:
        full_m = full_masks[part.object_id]
        full_area = int(np.count_nonzero(full_m))
        visible_m = (id_buffer == part.object_id) & (full_m > 0)
        vis_area = int(np.count_nonzero(visible_m))
        ratio = (float(vis_area) / float(max(1, full_area))) if full_area > 0 else 0.0

        if vis_area == 0 or (part.occluded_by_bridge and ratio < 0.15):
            vis_state: VisibilityState = "occluded"
        elif ratio < 0.85:
            vis_state = "partial"
        else:
            vis_state = "visible"

        if vis_area > 0:
            ys, xs = np.nonzero(visible_m)
            x0, x1 = int(xs.min()), int(xs.max()) + 1
            y0, y1 = int(ys.min()), int(ys.max()) + 1
            bw, bh = max(1, x1 - x0), max(1, y1 - y0)
            cx_px = float(np.mean(xs))
            cy_px = float(np.mean(ys))
        else:
            rad_i = max(4, int(round(part.radius)))
            x0 = max(0, int(round(part.cx - rad_i)))
            y0 = max(0, int(round(part.cy - rad_i)))
            bw = min(FRAME_WIDTH - x0, 2 * rad_i)
            bh = min(FRAME_HEIGHT - y0, 2 * rad_i)
            cx_px = float(part.cx)
            cy_px = float(part.cy)

        gt_objects.append(
            {
                "object_id": int(part.object_id),
                "class_label": part.class_label,
                "bbox_px": {"x": x0, "y": y0, "width": bw, "height": bh},
                "bbox_norm": [
                    round(x0 / float(FRAME_WIDTH), 4),
                    round(y0 / float(FRAME_HEIGHT), 4),
                    round(bw / float(FRAME_WIDTH), 4),
                    round(bh / float(FRAME_HEIGHT), 4),
                ],
                "centroid_px": {"x": round(cx_px, 2), "y": round(cy_px, 2)},
                "area_px": vis_area,
                "visibility_ratio": round(ratio, 4),
                "visibility_state": vis_state,
                "event_labels": list(part.event_labels),
            }
        )

    # Apply photometric / sensor perturbations cleanly after recording geometry GT
    lighting_delta = float(frame_spec["lighting_delta"])
    if abs(lighting_delta) > 1e-6:
        shifted = np.clip(canvas.astype(np.float32) + lighting_delta, 0.0, 255.0)
        canvas = shifted.astype(np.uint8)

    blur_sigma = float(frame_spec["blur_sigma"])
    if blur_sigma > 0.0:
        ksize = int(round(blur_sigma * 3.0)) * 2 + 1
        canvas = np.asarray(cv2.GaussianBlur(canvas, (ksize, ksize), blur_sigma), dtype=np.uint8)

    noise_sigma = float(frame_spec["noise_sigma"])
    if noise_sigma > 0.0:
        noise = rng.normal(0.0, noise_sigma, size=canvas.shape).astype(np.float32)
        canvas = np.clip(canvas.astype(np.float32) + noise, 0.0, 255.0).astype(np.uint8)

    return canvas, gt_objects


def generate_synthetic_video_scenario(
    scenario_id: str,
    output_dir: Path,
    *,
    seed: int = 20261218,
) -> dict[str, Any]:
    """Generate deterministic H.264 `.mp4` + exact `.gt.json` manifest for one scenario."""
    cfg = _scenario_config(scenario_id)
    total_frames = int(cfg["total_frames"])
    fps = float(cfg["fps"])
    rng = np.random.default_rng(seed + sum(ord(ch) for ch in scenario_id))

    frames_bgr: list[NDArray[np.uint8]] = []
    frame_records: list[dict[str, Any]] = []
    unique_ids: set[int] = set()
    event_counts: dict[str, int] = {}

    for frame_idx in range(total_frames):
        spec = _evaluate_frame_spec(scenario_id, frame_idx, rng)
        canvas, gt_objects = _render_frame_and_gt(spec, rng)
        frames_bgr.append(canvas)
        for obj in gt_objects:
            unique_ids.add(int(obj["object_id"]))
            for ev in obj["event_labels"]:
                event_counts[ev] = event_counts.get(ev, 0) + 1
        frame_records.append(
            {
                "frame_index": frame_idx,
                "timestamp_ms": spec["timestamp_ms"],
                "dropped_before_frame": spec["dropped_before_frame"],
                "pan_dx_px": spec["pan_dx_px"],
                "pan_dy_px": spec["pan_dy_px"],
                "lighting_delta": spec["lighting_delta"],
                "blur_sigma": spec["blur_sigma"],
                "noise_sigma": spec["noise_sigma"],
                "expected_quality_degraded": spec["expected_quality_degraded"],
                "objects": gt_objects,
            }
        )

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    mp4_path = out_dir / f"{scenario_id}.mp4"
    _encode_h264_mp4(frames_bgr, mp4_path, fps)
    probe = probe_video(mp4_path, "video/mp4")
    if not probe.get("ok"):
        raise RuntimeError(f"Generated synthetic MP4 failed media_probe: {probe}")

    gt_body = {
        "schema_version": SYNTHETIC_VIDEO_GT_SCHEMA,
        "evidence_tier": "Tier 0 — Engineering Verification",
        "disclosure": TIER0_DISCLOSURE,
        "scenario_id": scenario_id,
        "description": cfg["description"],
        "seed": seed,
        "width": FRAME_WIDTH,
        "height": FRAME_HEIGHT,
        "nominal_fps": fps,
        "counting_semantics": cfg["counting_semantics"],
        "counting_line_x_norm": cfg["counting_line_x_norm"],
        "total_frames": total_frames,
        "gt_unique_object_ids": sorted(unique_ids),
        "gt_event_counts": event_counts,
        "video_file": str(mp4_path),
        "video_sha256": _sha256_file(mp4_path),
        "media_probe": probe,
        "frames": frame_records,
    }
    raw_frames = json.dumps(frame_records, sort_keys=True, separators=(",", ":")).encode("utf-8")
    gt_hash = _sha256_bytes(raw_frames)
    gt_body["gt_sha256"] = gt_hash

    gt_path = out_dir / f"{scenario_id}.gt.json"
    gt_path.write_text(json.dumps(gt_body, indent=2) + "\n", encoding="utf-8")
    return {
        "scenario_id": scenario_id,
        "video_path": str(mp4_path),
        "gt_path": str(gt_path),
        "manifest": gt_body,
    }


def generate_all_p61_synthetic_videos(
    output_dir: Path,
    *,
    scenarios: tuple[str, ...] = DEFAULT_SCENARIOS,
    seed: int = 20261218,
) -> list[dict[str, Any]]:
    """Generate the full P61 Tier 0 synthetic video benchmark suite."""
    return [generate_synthetic_video_scenario(sc, output_dir, seed=seed) for sc in scenarios]


def decode_mp4_frames_png(video_path: Path) -> list[bytes]:
    """Decode every frame sequentially from an MP4 file as lossless PNG bytes."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise RuntimeError(f"OpenCV failed to open video file: {video_path}")
    frames_png: list[bytes] = []
    try:
        while True:
            ok, frame_bgr = cap.read()
            if not ok:
                break
            enc_ok, buf = cv2.imencode(".png", frame_bgr)
            if not enc_ok:
                raise RuntimeError(f"Failed encoding decoded frame to PNG for {video_path.name}")
            frames_png.append(buf.tobytes())
    finally:
        cap.release()
    return frames_png
