"""Persistent local live inference engine and bounded stream loop (P49 / POC-06)."""

from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import signal
import socket
import struct
import sys
import threading
import time
from collections import OrderedDict
from typing import Any, cast

from vision_worker.adapters import AdapterContext, SampleColorHistogramAdapter
from vision_worker.calibration import validate_runtime_calibration_payload
from vision_worker.contracts import JobInputManifestItem
from vision_worker.live_metrics import (
    LiveSessionMetricsAggregator,
    QualityGateConfig,
    evaluate_live_quality_gate,
)
from vision_worker.live_tracker import (
    ByteTrackTracker,
    CountingSemantics,
    TrackerConfig,
)
from vision_worker.manufacturing_inspection import analyze_surface_image
from vision_worker.manufacturing_inspection_v2 import analyze_surface_image_v2
from vision_worker.microscopy_morphology import analyze_microscopy_image
from vision_worker.microscopy_morphology_v2 import analyze_microscopy_image_v2
from vision_worker.particle_inspection import analyze_particle_image
from vision_worker.processors import ProcessingError, _analyze_single_image, get_process_rss_mb

LIVE_FRAME_SCHEMA_VERSION = "live.frame.v1"
LIVE_RESULT_SCHEMA_VERSION = "live.result.v1"
LIVE_ERROR_SCHEMA_VERSION = "live.error.v1"

MAX_LIVE_FRAME_HEADER_BYTES = 8 * 1024
MAX_LIVE_FRAME_PACKET_BYTES = 2 * 1024 * 1024
ALLOWED_FRAME_MIME_TYPES = {"image/jpeg", "image/webp", "image/png"}


def encode_live_frame_packet(header: dict[str, Any], frame_bytes: bytes) -> bytes:
    """Encode a binary `live.frame.v1` packet matching TypeScript `encodeLiveFramePacket`."""
    if header.get("schema_version") != LIVE_FRAME_SCHEMA_VERSION:
        raise ProcessingError(
            "INVALID_FRAME_SCHEMA",
            f"Unsupported live frame schema_version: {header.get('schema_version')!r}",
            retryable=False,
        )
    mime = str(header.get("mime_type", ""))
    if mime not in ALLOWED_FRAME_MIME_TYPES:
        raise ProcessingError(
            "UNSUPPORTED_FRAME_MIME",
            f"Unsupported live frame mime_type: {mime!r}",
            retryable=False,
        )
    header_bytes = json.dumps(header, separators=(",", ":")).encode("utf-8")
    if len(header_bytes) == 0 or len(header_bytes) > MAX_LIVE_FRAME_HEADER_BYTES:
        raise ProcessingError(
            "FRAME_HEADER_TOO_LARGE",
            f"Header length {len(header_bytes)} exceeds {MAX_LIVE_FRAME_HEADER_BYTES} bytes",
            retryable=False,
        )
    total = 4 + len(header_bytes) + len(frame_bytes)
    if total > MAX_LIVE_FRAME_PACKET_BYTES:
        raise ProcessingError(
            "FRAME_PACKET_TOO_LARGE",
            f"Packet length {total} exceeds {MAX_LIVE_FRAME_PACKET_BYTES} bytes",
            retryable=False,
        )
    return struct.pack(">I", len(header_bytes)) + header_bytes + frame_bytes


def decode_live_frame_packet(packet: bytes) -> tuple[dict[str, Any], bytes]:
    """Decode and validate `[uint32BE header_len][UTF-8 JSON header][raw image bytes]`."""
    if len(packet) < 5:
        raise ProcessingError(
            "TRUNCATED_LIVE_PACKET",
            f"Truncated live frame packet ({len(packet)} bytes)",
            retryable=False,
        )
    if len(packet) > MAX_LIVE_FRAME_PACKET_BYTES:
        raise ProcessingError(
            "FRAME_PACKET_TOO_LARGE",
            f"Packet size {len(packet)} exceeds {MAX_LIVE_FRAME_PACKET_BYTES} bytes",
            retryable=False,
        )
    (header_len,) = struct.unpack(">I", packet[:4])
    if header_len == 0 or header_len > MAX_LIVE_FRAME_HEADER_BYTES:
        raise ProcessingError(
            "INVALID_FRAME_HEADER_LENGTH",
            f"Invalid header length: {header_len}",
            retryable=False,
        )
    if 4 + header_len >= len(packet):
        raise ProcessingError(
            "MALFORMED_LIVE_PACKET",
            "Missing binary frame payload after header",
            retryable=False,
        )
    try:
        parsed = json.loads(packet[4 : 4 + header_len].decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ProcessingError(
            "INVALID_FRAME_HEADER_JSON",
            f"Malformed UTF-8/JSON frame header: {exc}",
            retryable=False,
        ) from exc

    if not isinstance(parsed, dict):
        raise ProcessingError(
            "INVALID_FRAME_HEADER_JSON",
            "Frame header must decode to a JSON object",
            retryable=False,
        )
    if parsed.get("schema_version") != LIVE_FRAME_SCHEMA_VERSION:
        raise ProcessingError(
            "INVALID_FRAME_SCHEMA",
            f"Unsupported live frame schema_version: {parsed.get('schema_version')!r}",
            retryable=False,
        )
    mime = str(parsed.get("mime_type", ""))
    if mime not in ALLOWED_FRAME_MIME_TYPES:
        raise ProcessingError(
            "UNSUPPORTED_FRAME_MIME",
            f"Unsupported live frame mime_type: {mime!r}",
            retryable=False,
        )
    width = parsed.get("width")
    height = parsed.get("height")
    if (
        isinstance(width, bool)
        or isinstance(height, bool)
        or not isinstance(width, int)
        or not isinstance(height, int)
        or width <= 0
        or height <= 0
    ):
        raise ProcessingError(
            "INVALID_FRAME_DIMENSIONS",
            f"Frame dimensions must be positive integers (got {width!r}x{height!r})",
            retryable=False,
        )
    return parsed, packet[4 + header_len :]


class BoundedModelCache:
    """Bounded LRU cache (`max_entries=3`) keeping live model sessions inside 16 GB RAM."""

    def __init__(self, max_entries: int = 3) -> None:
        self._max_entries = max(1, max_entries)
        self._lock = threading.Lock()
        self._entries: OrderedDict[tuple[str, str], Any] = OrderedDict()

    def get(self, key: tuple[str, str]) -> Any | None:
        with self._lock:
            val = self._entries.get(key)
            if val is not None:
                self._entries.move_to_end(key)
            return val

    def put(self, key: tuple[str, str], session: Any) -> None:
        with self._lock:
            self._entries[key] = session
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_entries:
                self._entries.popitem(last=False)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)


def _clamp01(v: float) -> float:
    return round(max(0.0, min(1.0, v)), 4)


def _normalize_bbox(bbox_px: dict[str, Any], orig_w: int, orig_h: int) -> list[float]:
    bw = max(1, orig_w)
    bh = max(1, orig_h)
    x = float(bbox_px.get("x", 0)) / float(bw)
    y = float(bbox_px.get("y", 0)) / float(bh)
    w = float(bbox_px.get("width", 1)) / float(bw)
    h = float(bbox_px.get("height", 1)) / float(bh)
    return [_clamp01(x), _clamp01(y), _clamp01(w), _clamp01(h)]


def _resolve_pack_live_defaults(
    task_pack_id: str, params: dict[str, Any]
) -> tuple[TrackerConfig, QualityGateConfig]:
    """Build per-pack P50 TrackerConfig & QualityGateConfig matching Task Pack manifests."""
    raw_trk = params.get("live_tracking")
    trk_over: dict[str, Any] = raw_trk if isinstance(raw_trk, dict) else {}
    raw_qg = params.get("live_quality_gates")
    qg_over: dict[str, Any] = raw_qg if isinstance(raw_qg, dict) else {}

    if task_pack_id in (
        "microscopy-materials-morphology",
        "opencv_microscopy_morphology",
        "opencv_microscopy_morphology_v2",
    ):
        default_counting: CountingSemantics = "stationary_bench"
        default_enabled = True
        default_abstain_blur = True
        default_abstain_exp = True
        default_sharp = 8.0
        default_min_lum = 8.0
        default_max_lum = 247.5
    elif task_pack_id in (
        "particle-inspection",
        "opencv_particle_watershed",
        "manufacturing-surface-inspection",
        "opencv_surface_anomaly",
        "opencv_surface_coreset_v2",
    ):
        default_counting = "stationary_bench"
        default_enabled = True
        default_abstain_blur = True
        default_abstain_exp = True
        default_sharp = 20.0
        default_min_lum = 25.0
        default_max_lum = 240.0
    elif task_pack_id in ("sample-color-stats", "sample_color_histogram"):
        default_counting = "continuous_stream"
        default_enabled = False
        default_abstain_blur = False
        default_abstain_exp = False
        default_sharp = 0.0
        default_min_lum = 25.0
        default_max_lum = 240.0
    else:
        default_counting = "continuous_stream"
        default_enabled = True
        default_abstain_blur = False
        default_abstain_exp = False
        default_sharp = 25.0
        default_min_lum = 25.0
        default_max_lum = 240.0

    raw_sem = trk_over.get("counting_semantics", default_counting)
    sem: CountingSemantics = (
        cast(CountingSemantics, raw_sem)
        if raw_sem in ("stationary_bench", "continuous_stream", "flow_counting")
        else default_counting
    )
    enabled = bool(trk_over.get("enabled", default_enabled))
    algorithm = "bytetrack_iou_kalman" if enabled else "none"
    tracker_cfg = TrackerConfig(
        enabled=enabled,
        algorithm=algorithm,
        counting_semantics=sem,
        high_score_thresh=float(trk_over.get("high_score_thresh", 0.5)),
        low_score_thresh=float(trk_over.get("low_score_thresh", 0.15)),
        iou_match_thresh_high=float(trk_over.get("iou_match_thresh_high", 0.25)),
        iou_match_thresh_low=float(trk_over.get("iou_match_thresh_low", 0.15)),
        iou_match_thresh_unconfirmed=float(trk_over.get("iou_match_thresh_unconfirmed", 0.2)),
        confirm_hits=int(trk_over.get("confirm_hits", 2)),
        max_lost_ms=float(trk_over.get("max_lost_ms", 1000.0)),
        pan_shift_degraded_norm=float(trk_over.get("pan_shift_degraded_norm", 0.12)),
        drop_ratio_degraded=float(trk_over.get("drop_ratio_degraded", 0.5)),
    )
    qg_cfg = QualityGateConfig(
        abstain_on_blur=bool(qg_over.get("abstain_on_blur", default_abstain_blur)),
        abstain_on_exposure_fail=bool(qg_over.get("abstain_on_exposure_fail", default_abstain_exp)),
        min_sharpness_variance=float(qg_over.get("min_sharpness_variance", default_sharp)),
        min_mean_luminance=float(qg_over.get("min_mean_luminance", default_min_lum)),
        max_mean_luminance=float(qg_over.get("max_mean_luminance", default_max_lum)),
    )
    return tracker_cfg, qg_cfg


class _SessionState:
    def __init__(
        self,
        *,
        session_id: str,
        task_pack_id: str,
        task_pack_version: str,
        model_version: str,
        tracker: ByteTrackTracker,
        aggregator: LiveSessionMetricsAggregator,
    ) -> None:
        self.session_id = session_id
        self.task_pack_id = task_pack_id
        self.task_pack_version = task_pack_version
        self.model_version = model_version
        self.tracker = tracker
        self.aggregator = aggregator
        self.last_coordinate_space = "pixel"
        self.last_tracker_aggregate: dict[str, Any] = {
            "active_tracks": 0,
            "tentative_tracks": 0,
            "lost_tracks": 0,
            "expired_tracks": 0,
            "unique_session_count": 0,
            "total_confirmed_tracks": 0,
            "counting_semantics": tracker.config.counting_semantics,
            "repeated_observations": 0,
            "tracking_degraded": False,
            "degradation_reasons": [],
            "class_counts": {},
        }


class LiveInferenceEngine:
    """Zero-duplication persistent inference engine sharing batch CV/ONNX pipelines."""

    def __init__(
        self,
        *,
        max_pixels: int = 2_000_000,
        model_cache: BoundedModelCache | None = None,
        max_sessions: int = 8,
    ) -> None:
        self.max_pixels = max_pixels
        self.model_cache = model_cache or BoundedModelCache(max_entries=3)
        self._color_adapter = SampleColorHistogramAdapter()
        self._max_sessions = max(1, int(max_sessions))
        self._sessions: OrderedDict[tuple[str, str], _SessionState] = OrderedDict()
        self._sessions_lock = threading.Lock()

    def _get_or_create_session(
        self,
        *,
        session_id: str,
        task_pack_id: str,
        task_pack_version: str,
        model_version: str,
        tracker_cfg: TrackerConfig,
    ) -> _SessionState:
        key = (session_id, task_pack_id)
        with self._sessions_lock:
            existing = self._sessions.get(key)
            if existing is not None:
                self._sessions.move_to_end(key)
                if existing.tracker.config != tracker_cfg:
                    existing.tracker = ByteTrackTracker(tracker_cfg)
                existing.task_pack_version = task_pack_version
                existing.model_version = model_version
                return existing

            state = _SessionState(
                session_id=session_id,
                task_pack_id=task_pack_id,
                task_pack_version=task_pack_version,
                model_version=model_version,
                tracker=ByteTrackTracker(tracker_cfg),
                aggregator=LiveSessionMetricsAggregator(),
            )
            self._sessions[key] = state
            while len(self._sessions) > self._max_sessions:
                self._sessions.popitem(last=False)
            return state

    def reset_session(self, session_id: str) -> None:
        """Reset tracker & rolling session counts cleanly (Next Sample / Reset Count)."""
        with self._sessions_lock:
            for (sid, _pack_id), state in self._sessions.items():
                if sid == session_id:
                    state.tracker.reset()
                    state.aggregator.reset()
                    state.last_tracker_aggregate["active_tracks"] = 0
                    state.last_tracker_aggregate["unique_session_count"] = 0

    def resume_session(self, session_id: str, timestamp_ms: float) -> None:
        """Adjust tracker timestamps after pause/resume so active tracks do not falsely expire."""
        with self._sessions_lock:
            for (sid, _pack_id), state in self._sessions.items():
                if sid == session_id:
                    state.tracker.handle_resume_gap(timestamp_ms)

    def get_session_summary(self, session_id: str) -> dict[str, Any] | None:
        """Build `live.session_summary.v1` for the most recent active entry matching session_id."""
        with self._sessions_lock:
            matched: _SessionState | None = None
            for (sid, _pack_id), state in self._sessions.items():
                if sid == session_id:
                    matched = state
            if matched is None:
                return None
            return matched.aggregator.build_session_summary(
                session_id=matched.session_id,
                task_pack_id=matched.task_pack_id,
                task_pack_version=matched.task_pack_version,
                model_version=matched.model_version,
                coordinate_space=matched.last_coordinate_space,
                tracker_aggregate=matched.last_tracker_aggregate,
            )

    def close_session(self, session_id: str) -> None:
        with self._sessions_lock:
            keys = [k for k in self._sessions if k[0] == session_id]
            for key in keys:
                del self._sessions[key]

    def process_frame(
        self,
        header: dict[str, Any],
        frame_bytes: bytes,
        *,
        parameters: dict[str, Any] | None = None,
        calibration: dict[str, Any] | None = None,
        event_seq: int = 1,
    ) -> dict[str, Any]:
        t0 = time.perf_counter()
        raw_params: dict[str, Any] = dict(parameters) if parameters else {}
        tracker_cfg, quality_gate_cfg = _resolve_pack_live_defaults(
            str(header.get("task_pack_id", "baseline-inspection")),
            raw_params,
        )
        dropped_superseded_raw = raw_params.pop("dropped_superseded", None)
        raw_params.pop("live_tracking", None)
        raw_params.pop("live_quality_gates", None)

        raw_cal_param = raw_params.get("calibration")
        raw_cal_candidate: dict[str, Any] | None = (
            calibration
            if calibration is not None
            else (raw_cal_param if isinstance(raw_cal_param, dict) else None)
        )
        header_cal_profile_id = header.get("calibration_profile_id")
        if header_cal_profile_id is not None:
            header_cal_profile_id = str(header_cal_profile_id)

        cal_supplied = (
            calibration is not None
            or raw_cal_param is not None
            or header_cal_profile_id is not None
        )
        cal_to_validate: dict[str, Any] | None = raw_cal_candidate
        if (
            cal_to_validate is not None
            and "calibration_profile_id" not in cal_to_validate
            and header_cal_profile_id
        ):
            cal_to_validate = {
                **cal_to_validate,
                "calibration_profile_id": header_cal_profile_id,
            }

        cal_ok, cal_refusal_reason, validated_cal = validate_runtime_calibration_payload(
            cal_to_validate,
            require_server_flag=(calibration is None),
        )
        calibration_refused = False
        pre_quality_flags: list[str] = []
        cal_cfg: dict[str, Any] | None = None
        cal_profile_id: str | None = None
        params = dict(raw_params)

        if cal_ok and validated_cal is not None:
            cal_cfg = validated_cal
            params["calibration"] = validated_cal
            cal_profile_id = str(validated_cal["calibration_profile_id"])
        else:
            params.pop("calibration", None)
            if cal_supplied:
                calibration_refused = True
                reason = cal_refusal_reason or "unverified_calibration"
                pre_quality_flags.append(f"calibration_refused:{reason}")

        session_id = str(header.get("session_id", "lsn_unknown"))
        seq = int(header.get("seq", 0))
        task_pack_id = str(header.get("task_pack_id", "baseline-inspection"))
        task_pack_version = str(header.get("task_pack_version", "0.1.0"))
        mime_type = str(header.get("mime_type", "image/jpeg"))

        sha256_hex = hashlib.sha256(frame_bytes).hexdigest()
        manifest = JobInputManifestItem(
            asset_id=f"live:{session_id}:{seq}",
            mime_type=mime_type,
            sha256=sha256_hex,
            byte_size=len(frame_bytes),
        )

        detections: list[dict[str, Any]] = []
        quality_flags: list[str] = list(pre_quality_flags)
        abstained = False
        abstention_reasons: list[str] = []
        coord_space = "pixel"
        model_version = "opencv-baseline-algorithm@0.1.0"
        extra_summary: dict[str, Any] = {}
        mean_luminance_val: float | None = None
        sharpness_score_val: float | None = None

        if task_pack_id in ("calibration-check", "opencv_calibration"):
            raise ProcessingError(
                "LIVE_PACK_UNSUPPORTED",
                "calibration-check requires multi-view calibration views; live streaming disabled",
                retryable=False,
            )

        stage_timings: dict[str, float] = {}
        t_infer_start = time.perf_counter()
        if task_pack_id in ("baseline-inspection", "opencv_baseline"):
            min_area_px = int(params.get("minimum_object_area_px", 16))
            raw = _analyze_single_image(
                manifest,
                frame_bytes,
                max_pixels=self.max_pixels,
                min_region_area_px=min_area_px,
                calibration=cal_cfg,
                timings_out=stage_timings,
            )
            infer_ms = (time.perf_counter() - t_infer_start) * 1000.0
            dims = raw["original_dimensions_px"]
            orig_w, orig_h = int(dims["width"]), int(dims["height"])
            quality_flags.extend(list(raw.get("quality_flags", [])))
            mean_luminance_val = (
                float(raw["mean_luminance"]) if raw.get("mean_luminance") is not None else None
            )
            sharpness_score_val = (
                float(raw["sharpness_score"]) if raw.get("sharpness_score") is not None else None
            )
            for reg in raw.get("regions", []):
                raw_bbox_mm = reg.get("bbox_mm") if cal_cfg is not None else None
                bbox_mm: dict[str, Any] | None = (
                    raw_bbox_mm if isinstance(raw_bbox_mm, dict) else None
                )
                if bbox_mm is not None:
                    coord_space = "planar_mm"
                detections.append(
                    {
                        "track_id": None,
                        "track_state": "untracked",
                        "class_label": "foreground_region",
                        "confidence": 1.0,
                        "confidence_basis": "heuristic_score",
                        "bbox_norm": _normalize_bbox(reg["bbox_px"], orig_w, orig_h),
                        "measurements": {
                            "area_px": int(reg["area_px"]),
                            "area_mm2": (
                                round(
                                    float(bbox_mm["width_mm"]) * float(bbox_mm["height_mm"]),
                                    3,
                                )
                                if bbox_mm is not None
                                else None
                            ),
                            "diameter_mm": None,
                            "unit": "mm2" if bbox_mm is not None else "px2",
                            "uncertainty": (
                                float(bbox_mm["width_uncertainty_mm"])
                                if bbox_mm is not None
                                and bbox_mm.get("width_uncertainty_mm") is not None
                                else None
                            ),
                        },
                    }
                )
            extra_summary = {
                "detected_region_count": int(raw["detected_region_count"]),
                "foreground_area_px": int(raw["foreground_area_px"]),
                "mean_luminance": raw["mean_luminance"],
                "sharpness_score": raw["sharpness_score"],
            }

        elif task_pack_id in ("particle-inspection", "opencv_particle_watershed"):
            model_version = "opencv-particle-watershed-baseline@0.1.0"
            raw = analyze_particle_image(
                manifest,
                frame_bytes,
                max_pixels=self.max_pixels,
                parameters=params,
                timings_out=stage_timings,
            )
            infer_ms = (time.perf_counter() - t_infer_start) * 1000.0
            dims = raw["original_dimensions_px"]
            orig_w, orig_h = int(dims["width"]), int(dims["height"])
            quality_flags.extend(list(raw.get("quality_flags", [])))
            abstained = bool(raw.get("abstained", False))
            abstention_reasons = list(raw.get("abstention_reasons", []))
            coord_space = (
                str(raw.get("coordinate_space", "pixel")) if cal_cfg is not None else "pixel"
            )
            mean_luminance_val = (
                float(raw["mean_luminance"]) if raw.get("mean_luminance") is not None else None
            )
            sharpness_score_val = (
                float(raw["sharpness_score"]) if raw.get("sharpness_score") is not None else None
            )
            for inst in raw.get("instances", []):
                has_mm = coord_space == "planar_mm" and "equivalent_diameter_mm" in inst
                detections.append(
                    {
                        "track_id": None,
                        "track_state": "untracked",
                        "class_label": str(inst.get("class_label", "granular_particle")),
                        "confidence": 0.9,
                        "confidence_basis": "heuristic_score",
                        "bbox_norm": _normalize_bbox(inst["bbox_px"], orig_w, orig_h),
                        "measurements": {
                            "area_px": int(inst["area_px"]),
                            "area_mm2": (
                                float(inst["area_mm2"]) if has_mm and "area_mm2" in inst else None
                            ),
                            "diameter_mm": (
                                float(inst["equivalent_diameter_mm"]) if has_mm else None
                            ),
                            "unit": "mm2" if has_mm else "px2",
                            "uncertainty": (
                                float(inst["equivalent_diameter_uncertainty_mm"])
                                if has_mm
                                and inst.get("equivalent_diameter_uncertainty_mm") is not None
                                else None
                            ),
                        },
                    }
                )
            extra_summary = {
                "visible_particle_count": int(raw.get("visible_particle_count", 0)),
                "granular_particle_count": int(raw.get("granular_particle_count", 0)),
                "foreign_object_count": int(raw.get("foreign_object_count", 0)),
                "mean_luminance": raw.get("mean_luminance"),
                "sharpness_score": raw.get("sharpness_score"),
            }

        elif task_pack_id in (
            "manufacturing-surface-inspection",
            "opencv_surface_anomaly",
            "opencv_surface_coreset_v2",
        ):
            use_v2 = task_pack_id == "opencv_surface_coreset_v2" or task_pack_version == "0.2.0"
            if use_v2:
                model_version = "opencv-surface-coreset-v2@0.2.0"
                raw = analyze_surface_image_v2(
                    manifest,
                    frame_bytes,
                    max_pixels=self.max_pixels,
                    parameters=params,
                    timings_out=stage_timings,
                )
            else:
                model_version = "opencv-surface-anomaly-baseline@0.1.0"
                raw = analyze_surface_image(
                    manifest,
                    frame_bytes,
                    max_pixels=self.max_pixels,
                    parameters=params,
                    timings_out=stage_timings,
                )
            infer_ms = (time.perf_counter() - t_infer_start) * 1000.0
            dims = raw["original_dimensions_px"]
            orig_w, orig_h = int(dims["width"]), int(dims["height"])
            quality_flags.extend(list(raw.get("quality_flags", [])))
            abstained = bool(raw.get("abstained", False))
            abstention_reasons = list(raw.get("abstention_reasons", []))
            coord_space = (
                str(raw.get("coordinate_space", "pixel")) if cal_cfg is not None else "pixel"
            )
            mean_luminance_val = (
                float(raw["mean_luminance"]) if raw.get("mean_luminance") is not None else None
            )
            sharpness_score_val = (
                float(raw["sharpness_score"]) if raw.get("sharpness_score") is not None else None
            )
            for cand in raw.get("defect_candidates", []):
                has_mm = coord_space == "planar_mm" and "equivalent_diameter_mm" in cand
                detections.append(
                    {
                        "track_id": None,
                        "track_state": "untracked",
                        "class_label": str(cand.get("label", "surface_anomaly_candidate")),
                        "confidence": float(cand.get("confidence", 0.5)),
                        "confidence_basis": "heuristic_score",
                        "bbox_norm": _normalize_bbox(cand["bbox_px"], orig_w, orig_h),
                        "measurements": {
                            "area_px": int(cand["area_px"]),
                            "area_mm2": (
                                float(cand["area_mm2"]) if has_mm and "area_mm2" in cand else None
                            ),
                            "diameter_mm": (
                                float(cand["equivalent_diameter_mm"]) if has_mm else None
                            ),
                            "unit": "mm2" if has_mm else "px2",
                            "uncertainty": (
                                float(cand["uncertainty_mm"])
                                if has_mm and cand.get("uncertainty_mm") is not None
                                else None
                            ),
                        },
                    }
                )
            extra_summary = {
                "anomaly_score": float(raw.get("anomaly_score", 0.0)),
                "defect_candidate_count": int(raw.get("defect_candidate_count", 0)),
                "anomalous_image_count": 1 if raw.get("is_anomalous") else 0,
                "capture_quality_verdict": str(raw.get("capture_quality_verdict", "pass")),
                "human_review_required": bool(raw.get("human_review_required", False)),
                "benchmark_status": "tier1_public_visa_benchmark_not_factory_qualified",
                "mean_luminance": raw.get("mean_luminance"),
                "sharpness_score": raw.get("sharpness_score"),
                "glare_suppressed_fraction": raw.get("glare_suppressed_fraction"),
                "scoring_mode": raw.get("scoring_mode"),
            }

        elif task_pack_id in (
            "microscopy-materials-morphology",
            "opencv_microscopy_morphology",
            "opencv_microscopy_morphology_v2",
        ):
            use_v2_morph = (
                task_pack_id == "opencv_microscopy_morphology_v2" or task_pack_version == "0.2.0"
            )
            if use_v2_morph:
                model_version = "opencv-microscopy-morphology-v2@0.2.0"
                raw = analyze_microscopy_image_v2(
                    manifest,
                    frame_bytes,
                    params,
                    max_pixels=self.max_pixels,
                    timings_out=stage_timings,
                )
            else:
                model_version = "opencv-microscopy-morphology-baseline@0.1.0"
                raw = analyze_microscopy_image(
                    manifest,
                    frame_bytes,
                    params,
                    max_pixels=self.max_pixels,
                    timings_out=stage_timings,
                )
            infer_ms = (time.perf_counter() - t_infer_start) * 1000.0
            dims = raw["original_dimensions_px"]
            orig_w, orig_h = int(dims["width"]), int(dims["height"])
            quality_flags.extend(list(raw.get("quality_flags", [])))
            abstained = bool(raw.get("abstained", False))
            abstention_reasons = list(raw.get("abstention_reasons", []))
            coord_space = str(raw.get("coordinate_space", "pixel"))
            mean_luminance_val = (
                float(raw["mean_luminance"]) if raw.get("mean_luminance") is not None else None
            )
            sharpness_score_val = (
                float(raw["sharpness_score"]) if raw.get("sharpness_score") is not None else None
            )
            for feat in raw.get("features", []):
                has_um = coord_space == "calibrated_um" and "equivalent_diameter_um" in feat
                detections.append(
                    {
                        "track_id": None,
                        "track_state": "untracked",
                        "class_label": str(feat.get("label", "morphology_feature")),
                        "confidence": float(feat.get("confidence", 0.5)),
                        "confidence_basis": "heuristic_score",
                        "bbox_norm": _normalize_bbox(feat["bbox_px"], orig_w, orig_h),
                        "measurements": {
                            "area_px": float(feat["area_px"]),
                            "area_um2": (
                                float(feat["area_um2"]) if has_um and "area_um2" in feat else None
                            ),
                            "diameter_px": float(feat["equivalent_diameter_px"]),
                            "diameter_um": (
                                float(feat["equivalent_diameter_um"]) if has_um else None
                            ),
                            "circularity": float(feat["circularity"]),
                            "solidity": float(feat["solidity"]),
                            "unit": "um2" if has_um else "px2",
                            "uncertainty": (
                                float(feat["uncertainty_um"])
                                if has_um and feat.get("uncertainty_um") is not None
                                else None
                            ),
                        },
                    }
                )
            extra_summary = {
                "feature_count": int(raw.get("feature_count", 0)),
                "morphology_summary": raw.get("morphology_summary", {}),
                "polarity_used": raw.get("polarity_used"),
                "segmentation_mode": raw.get("segmentation_mode"),
                "calibration_verified": bool(raw.get("calibration_verified", False)),
                "capture_quality_verdict": str(raw.get("capture_quality_verdict", "pass")),
                "benchmark_status": "tier1_public_zenodo_benchmark_not_lab_qualified",
                "mean_luminance": raw.get("mean_luminance"),
                "sharpness_score": raw.get("sharpness_score"),
            }

        elif task_pack_id in ("sample-color-stats", "sample_color_histogram"):
            model_version = "sample-color-histogram-adapter@0.1.0"
            ctx = AdapterContext(
                worker_id=f"live:{session_id}",
                max_pixels=self.max_pixels,
            )
            env = self._color_adapter.execute(ctx, [(manifest, frame_bytes)], params)
            infer_ms = (time.perf_counter() - t_infer_start) * 1000.0
            extra_summary = {"color_stats": env.payload}

        else:
            raise ProcessingError(
                "LIVE_PACK_UNSUPPORTED",
                f"Task Pack {task_pack_id!r} is not supported in live stream runner",
                retryable=False,
            )

        if coord_space not in ("planar_mm", "calibrated_um"):
            cal_profile_id = None

        if any(f.startswith("calibration_refused:") for f in quality_flags):
            calibration_refused = True

        t_post_start = time.perf_counter()
        abstained, abstention_reasons, quality_flags = evaluate_live_quality_gate(
            config=quality_gate_cfg,
            upstream_abstained=abstained,
            upstream_reasons=abstention_reasons,
            quality_flags=quality_flags,
            mean_luminance=mean_luminance_val,
            sharpness_score=sharpness_score_val,
        )
        if abstained:
            detections = []
            if "capture_quality_verdict" in extra_summary:
                extra_summary["capture_quality_verdict"] = "abstained_quality_fail"
            if "visible_particle_count" in extra_summary:
                extra_summary["visible_particle_count"] = 0
                extra_summary["granular_particle_count"] = 0
                extra_summary["foreign_object_count"] = 0
            if "detected_region_count" in extra_summary:
                extra_summary["detected_region_count"] = 0
            if "feature_count" in extra_summary:
                extra_summary["feature_count"] = 0

        state = self._get_or_create_session(
            session_id=session_id,
            task_pack_id=task_pack_id,
            task_pack_version=task_pack_version,
            model_version=model_version,
            tracker_cfg=tracker_cfg,
        )
        state.last_coordinate_space = coord_space

        dropped_total = (
            int(dropped_superseded_raw)
            if isinstance(dropped_superseded_raw, (int, float))
            and not isinstance(dropped_superseded_raw, bool)
            else None
        )
        approx_drop_ratio = (
            float(dropped_total)
            / float(max(1, state.aggregator.frames_processed + 1 + dropped_total))
            if dropped_total is not None and dropped_total > 0
            else 0.0
        )

        capture_ts_ms = float(header.get("capture_ts_ms", time.time() * 1000.0))
        tracked_detections, tracker_agg = state.tracker.update(
            detections,
            timestamp_ms=capture_ts_ms,
            abstained=abstained,
            quality_flags=quality_flags,
            drop_ratio=approx_drop_ratio,
        )
        state.last_tracker_aggregate = tracker_agg

        completed_ts_ms = time.time() * 1000.0
        postprocess_ms = (time.perf_counter() - t_post_start) * 1000.0
        total_ms = (time.perf_counter() - t0) * 1000.0

        metrics_snap, milestone_events = state.aggregator.record_frame(
            completed_ts_ms=completed_ts_ms,
            worker_total_ms=total_ms,
            postprocess_ms=postprocess_ms,
            detection_count=len(tracked_detections),
            abstained=abstained,
            tracking_degraded=bool(tracker_agg.get("tracking_degraded", False)),
            degradation_reasons=list(tracker_agg.get("degradation_reasons", [])),
            quality_flags=quality_flags,
            calibration_refused=calibration_refused,
            dropped_superseded_total=dropped_total,
        )

        taxonomy = (
            "calibrated_physical"
            if coord_space in ("planar_mm", "calibrated_um")
            else "model_derived"
        )
        session_aggregate = {
            **tracker_agg,
            "rolling_inference_fps": metrics_snap["rolling_inference_fps"],
            "frames_processed": metrics_snap["frames_processed"],
            "frames_abstained": metrics_snap["frames_abstained"],
            "frames_dropped_superseded": metrics_snap["frames_dropped_superseded"],
            "latency_p50_ms": metrics_snap["latency_p50_ms"],
            "latency_p95_ms": metrics_snap["latency_p95_ms"],
            "drop_ratio": metrics_snap["drop_ratio"],
        }

        return {
            "schema_version": LIVE_RESULT_SCHEMA_VERSION,
            "session_id": session_id,
            "event_seq": event_seq,
            "frame_seq": seq,
            "capture_ts_ms": capture_ts_ms,
            "completed_ts_ms": round(completed_ts_ms, 2),
            "task_pack_id": task_pack_id,
            "task_pack_version": task_pack_version,
            "model_version": model_version,
            "coordinate_space": coord_space,
            "calibration_profile_id": cal_profile_id,
            "evidence_taxonomy": taxonomy,
            "quality_flags": quality_flags,
            "abstained": abstained,
            "abstention_reasons": abstention_reasons,
            "current_frame": {
                "detection_count": len(tracked_detections),
                "detections": tracked_detections,
                **extra_summary,
            },
            "session_aggregate": session_aggregate,
            "milestone_events": milestone_events,
            "timings_ms": {
                "decode": round(float(stage_timings.get("decode", 0.0)), 3),
                "preprocess": round(float(stage_timings.get("preprocess", 0.0)), 3),
                "inference": round(float(stage_timings.get("inference", infer_ms)), 3),
                "postprocess": round(postprocess_ms, 3),
                "worker_total": round(total_ms, 3),
            },
            "worker_rss_mb": get_process_rss_mb(),
        }


_PendingFrame = tuple[dict[str, Any], bytes, dict[str, Any] | None, dict[str, Any] | None]


class LatestFrameSlot:
    """Thread-safe single-slot latest-frame-wins queue matching browser `maxQueue=1`."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cond = threading.Condition(self._lock)
        self._pending: _PendingFrame | None = None
        self._closed = False
        self.submitted = 0
        self.dropped_superseded = 0

    def push(
        self,
        header: dict[str, Any],
        frame_bytes: bytes,
        *,
        parameters: dict[str, Any] | None = None,
        calibration: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            if self._closed:
                return
            self.submitted += 1
            if self._pending is not None:
                self.dropped_superseded += 1
            self._pending = (header, frame_bytes, parameters, calibration)
            self._cond.notify()

    def pop(
        self,
    ) -> tuple[dict[str, Any], bytes, dict[str, Any] | None, dict[str, Any] | None] | None:
        with self._lock:
            while self._pending is None and not self._closed:
                self._cond.wait(timeout=0.05)
            if self._pending is None:
                return None
            item = self._pending
            self._pending = None
            return item

    def stats(self) -> tuple[int, int]:
        with self._lock:
            return self.submitted, self.dropped_superseded

    def close(self) -> None:
        with self._lock:
            self._closed = True
            self._pending = None
            self._cond.notify_all()


class LiveStreamRunner:
    """Persistent worker thread processing latest frames continuously without reloading models."""

    def __init__(self, engine: LiveInferenceEngine | None = None) -> None:
        self.engine = engine or LiveInferenceEngine()
        self.slot = LatestFrameSlot()
        self._event_seq = 0
        self._completed = 0
        self._errors = 0
        self._results: list[dict[str, Any]] = []
        self._results_lock = threading.Lock()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._run_loop, name="cip-live-runner", daemon=True)
        self._thread.start()

    def submit_frame(
        self,
        header: dict[str, Any],
        frame_bytes: bytes,
        *,
        parameters: dict[str, Any] | None = None,
        calibration: dict[str, Any] | None = None,
    ) -> None:
        self.slot.push(header, frame_bytes, parameters=parameters, calibration=calibration)

    def _run_loop(self) -> None:
        while True:
            item = self.slot.pop()
            if item is None:
                break
            header, frame_bytes, parameters, calibration = item
            self._event_seq += 1
            seq_num = self._event_seq
            _submitted, dropped_total = self.slot.stats()
            eff_params = dict(parameters) if parameters else {}
            if "dropped_superseded" not in eff_params:
                eff_params["dropped_superseded"] = dropped_total
            try:
                res = self.engine.process_frame(
                    header,
                    frame_bytes,
                    parameters=eff_params,
                    calibration=calibration,
                    event_seq=seq_num,
                )
                with self._results_lock:
                    self._completed += 1
                    self._results.append(res)
            except ProcessingError as exc:
                err_payload = {
                    "schema_version": LIVE_ERROR_SCHEMA_VERSION,
                    "session_id": str(header.get("session_id", "lsn_unknown")),
                    "event_seq": seq_num,
                    "frame_seq": int(header.get("seq", 0)),
                    "error_code": exc.error_code,
                    "message": str(exc),
                    "retryable": exc.retryable,
                }
                with self._results_lock:
                    self._errors += 1
                    self._results.append(err_payload)

    def drain_results(self) -> list[dict[str, Any]]:
        with self._results_lock:
            out = list(self._results)
            self._results.clear()
            return out

    def stats(self) -> dict[str, int]:
        submitted, dropped = self.slot.stats()
        with self._results_lock:
            return {
                "submitted": submitted,
                "completed": self._completed,
                "errors": self._errors,
                "dropped_superseded": dropped,
            }

    def close(self) -> None:
        self.slot.close()
        if self._thread is not None:
            self._thread.join(timeout=2.0)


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


def _recv_packet_prefix(conn: socket.socket, stop_event: threading.Event) -> bytes | None:
    """Wait for the next 4-byte packet length prefix; idle timeouts retry until shutdown."""
    buf = bytearray()
    while len(buf) < 4:
        if stop_event.is_set():
            return None
        try:
            chunk = conn.recv(4 - len(buf))
        except TimeoutError:
            if len(buf) == 0:
                continue
            raise
        if not chunk:
            return None
        buf.extend(chunk)
    return bytes(buf)


class LiveInferenceSocketServer:
    """Loopback TCP server accepting length-prefixed `live.frame.v1` packets (`POC-06`)."""

    def __init__(
        self,
        *,
        host: str = "127.0.0.1",
        port: int = 0,
        engine: LiveInferenceEngine | None = None,
        conn_timeout_s: float = 0.5,
    ) -> None:
        self.engine = engine or LiveInferenceEngine()
        self._conn_timeout_s = max(0.05, float(conn_timeout_s))
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._sock.bind((host, port))
        self._sock.listen(4)
        self._sock.settimeout(0.2)
        self.address: tuple[str, int] = (host, int(self._sock.getsockname()[1]))
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._event_seq = 0

    def start(self) -> None:
        self._thread = threading.Thread(target=self._serve, name="cip-live-sock", daemon=True)
        self._thread.start()

    def _serve(self) -> None:
        while not self._stop_event.is_set():
            try:
                conn, _addr = self._sock.accept()
            except TimeoutError:
                continue
            except OSError:
                break
            with conn:
                try:
                    conn.settimeout(self._conn_timeout_s)
                    while not self._stop_event.is_set():
                        len_prefix = _recv_packet_prefix(conn, self._stop_event)
                        if len_prefix is None:
                            break
                        (pkt_len,) = struct.unpack(">I", len_prefix)
                        if pkt_len == 0 or pkt_len > MAX_LIVE_FRAME_PACKET_BYTES:
                            err = {
                                "schema_version": LIVE_ERROR_SCHEMA_VERSION,
                                "error_code": "FRAME_PACKET_TOO_LARGE",
                                "message": f"Invalid packet length {pkt_len}",
                            }
                            raw_err = json.dumps(err).encode("utf-8")
                            conn.sendall(struct.pack(">I", len(raw_err)) + raw_err)
                            break
                        packet = _recv_exact(conn, pkt_len)
                        if packet is None:
                            break
                        self._event_seq += 1
                        seq_num = self._event_seq
                        try:
                            header, frame_bytes = decode_live_frame_packet(packet)
                            srv_params = header.pop("_server_parameters", None)
                            srv_cal = header.pop("_server_calibration", None)
                            resp = self.engine.process_frame(
                                header,
                                frame_bytes,
                                parameters=srv_params if isinstance(srv_params, dict) else None,
                                calibration=srv_cal if isinstance(srv_cal, dict) else None,
                                event_seq=seq_num,
                            )
                        except ProcessingError as exc:
                            resp = {
                                "schema_version": LIVE_ERROR_SCHEMA_VERSION,
                                "event_seq": seq_num,
                                "error_code": exc.error_code,
                                "message": str(exc),
                                "retryable": exc.retryable,
                            }
                        raw_resp = json.dumps(resp).encode("utf-8")
                        conn.sendall(struct.pack(">I", len(raw_resp)) + raw_resp)
                except (TimeoutError, BrokenPipeError, ConnectionResetError, OSError):
                    continue

    def close(self) -> None:
        self._stop_event.set()
        with contextlib.suppress(OSError):
            self._sock.close()
        if self._thread is not None:
            self._thread.join(timeout=2.0)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="CIP persistent live inference socket server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args(argv)

    srv = LiveInferenceSocketServer(host=args.host, port=args.port)
    stop_event = threading.Event()

    def _on_signal(_signum: int, _frame: object) -> None:
        stop_event.set()

    signal.signal(signal.SIGINT, _on_signal)
    signal.signal(signal.SIGTERM, _on_signal)

    srv.start()
    print(
        json.dumps({"ready": True, "host": srv.address[0], "port": srv.address[1]}),
        flush=True,
    )
    try:
        while not stop_event.wait(0.2):
            pass
    finally:
        srv.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
