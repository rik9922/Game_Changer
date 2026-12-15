"""Live image-quality abstention gates & rolling telemetry metrics aggregator (P50 / POC-07)."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from typing import Any

import numpy as np


@dataclass(frozen=True)
class QualityGateConfig:
    abstain_on_blur: bool = False
    abstain_on_exposure_fail: bool = False
    min_sharpness_variance: float = 20.0
    min_mean_luminance: float = 25.0
    max_mean_luminance: float = 240.0


def evaluate_live_quality_gate(
    *,
    config: QualityGateConfig,
    upstream_abstained: bool,
    upstream_reasons: list[str],
    quality_flags: list[str],
    mean_luminance: float | None,
    sharpness_score: float | None,
) -> tuple[bool, list[str], list[str]]:
    """Evaluate live sharpness/luminance quality thresholds alongside adapter abstentions.

    Returns `(abstained, merged_abstention_reasons, merged_quality_flags)`.
    """
    flags = list(quality_flags)
    reasons = list(upstream_reasons)
    abstained = bool(upstream_abstained)

    blur_detected = any(f.startswith("blur") for f in flags)
    if sharpness_score is not None and float(sharpness_score) < config.min_sharpness_variance:
        blur_detected = True
        if "blur_variance_below_threshold" not in flags:
            flags.append("blur_variance_below_threshold")

    exposure_fail = any("underexposed" in f or "overexposed" in f for f in flags)
    if mean_luminance is not None:
        lum = float(mean_luminance)
        if lum < config.min_mean_luminance:
            exposure_fail = True
            if "low_illuminance" not in flags:
                flags.append("low_illuminance")
        elif lum > config.max_mean_luminance:
            exposure_fail = True
            if "overexposed_saturation" not in flags:
                flags.append("overexposed_saturation")

    if blur_detected and config.abstain_on_blur:
        abstained = True
        if "live_blur_quality_gate" not in reasons:
            reasons.append("live_blur_quality_gate")

    if exposure_fail and config.abstain_on_exposure_fail:
        abstained = True
        if "live_exposure_quality_gate" not in reasons:
            reasons.append("live_exposure_quality_gate")

    return abstained, list(dict.fromkeys(reasons)), list(dict.fromkeys(flags))


@dataclass(frozen=True)
class _MetricSample:
    completed_ts_ms: float
    worker_total_ms: float
    postprocess_ms: float
    detection_count: int
    abstained: bool


class LiveSessionMetricsAggregator:
    """Bounded rolling metrics window + debounced milestone alert emitter."""

    def __init__(
        self,
        *,
        window_ms: float = 5000.0,
        alert_cooldown_ms: float = 2000.0,
        max_samples: int = 300,
    ) -> None:
        self._window_ms = max(250.0, float(window_ms))
        self._alert_cooldown_ms = max(0.0, float(alert_cooldown_ms))
        self._samples: deque[_MetricSample] = deque(maxlen=max_samples)
        self.frames_processed = 0
        self.frames_abstained = 0
        self.frames_dropped_superseded = 0
        self.tracking_degraded_frames = 0
        self.milestone_events_count = 0
        self._last_alert_ts_by_kind: dict[str, float] = {}
        self._active_alert_states: set[str] = set()
        self._last_worker_total_samples: deque[float] = deque(maxlen=max_samples)
        self._last_postprocess_samples: deque[float] = deque(maxlen=max_samples)

    def reset(self) -> None:
        self._samples.clear()
        self._last_worker_total_samples.clear()
        self._last_postprocess_samples.clear()
        self.frames_processed = 0
        self.frames_abstained = 0
        self.frames_dropped_superseded = 0
        self.tracking_degraded_frames = 0
        self.milestone_events_count = 0
        self._last_alert_ts_by_kind.clear()
        self._active_alert_states.clear()

    def record_frame(
        self,
        *,
        completed_ts_ms: float,
        worker_total_ms: float,
        postprocess_ms: float,
        detection_count: int,
        abstained: bool,
        tracking_degraded: bool,
        degradation_reasons: list[str],
        quality_flags: list[str],
        calibration_refused: bool,
        dropped_superseded_total: int | None = None,
        dropped_superseded_delta: int = 0,
    ) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        self.frames_processed += 1
        if abstained:
            self.frames_abstained += 1
        if tracking_degraded:
            self.tracking_degraded_frames += 1

        if dropped_superseded_total is not None:
            self.frames_dropped_superseded = max(
                self.frames_dropped_superseded, int(dropped_superseded_total)
            )
        elif dropped_superseded_delta > 0:
            self.frames_dropped_superseded += int(dropped_superseded_delta)

        sample = _MetricSample(
            completed_ts_ms=float(completed_ts_ms),
            worker_total_ms=max(0.0, float(worker_total_ms)),
            postprocess_ms=max(0.0, float(postprocess_ms)),
            detection_count=max(0, int(detection_count)),
            abstained=abstained,
        )
        self._samples.append(sample)
        self._last_worker_total_samples.append(sample.worker_total_ms)
        self._last_postprocess_samples.append(sample.postprocess_ms)

        # Prune expired timestamps outside rolling window while keeping at least 1 sample
        cutoff = sample.completed_ts_ms - self._window_ms
        while len(self._samples) > 1 and self._samples[0].completed_ts_ms < cutoff:
            self._samples.popleft()

        milestones: list[dict[str, Any]] = []
        milestones.extend(
            self._maybe_emit_alert(
                kind="quality_gate_triggered",
                active=abstained,
                ts_ms=sample.completed_ts_ms,
                severity="warning",
                title="Live Quality Gate Abstention",
                detail=", ".join(quality_flags) if quality_flags else "Quality threshold failed",
            )
        )
        milestones.extend(
            self._maybe_emit_alert(
                kind="tracking_degraded",
                active=tracking_degraded,
                ts_ms=sample.completed_ts_ms,
                severity="warning",
                title="Tracking Stability Degraded",
                detail=", ".join(degradation_reasons)
                if degradation_reasons
                else "Tracker degradation detected",
            )
        )
        milestones.extend(
            self._maybe_emit_alert(
                kind="calibration_fallback",
                active=calibration_refused,
                ts_ms=sample.completed_ts_ms,
                severity="warning",
                title="Calibration Unverified — Pixel Fallback Active",
                detail=", ".join(f for f in quality_flags if f.startswith("calibration_refused:"))
                or "Fell back to pixel geometry",
            )
        )
        self.milestone_events_count += len(milestones)

        return self.current_snapshot(), milestones

    def _maybe_emit_alert(
        self,
        *,
        kind: str,
        active: bool,
        ts_ms: float,
        severity: str,
        title: str,
        detail: str,
    ) -> list[dict[str, Any]]:
        if not active:
            self._active_alert_states.discard(kind)
            return []

        was_active = kind in self._active_alert_states
        last_ts = self._last_alert_ts_by_kind.get(kind)
        cooldown_elapsed = last_ts is None or (ts_ms - last_ts) >= self._alert_cooldown_ms
        if not was_active or cooldown_elapsed:
            self._active_alert_states.add(kind)
            self._last_alert_ts_by_kind[kind] = ts_ms
            return [
                {
                    "kind": kind,
                    "severity": severity,
                    "title": title,
                    "detail": detail,
                    "ts_ms": round(ts_ms, 2),
                }
            ]
        return []

    def current_snapshot(self) -> dict[str, Any]:
        window_list = list(self._samples)
        if len(window_list) >= 2:
            span_s = (window_list[-1].completed_ts_ms - window_list[0].completed_ts_ms) / 1000.0
            fps = round((len(window_list) - 1) / span_s, 2) if span_s > 0.001 else 0.0
        else:
            fps = 0.0

        total_arr = (
            np.array([s.worker_total_ms for s in window_list], dtype=np.float64)
            if window_list
            else np.array([0.0], dtype=np.float64)
        )
        post_arr = (
            np.array([s.postprocess_ms for s in window_list], dtype=np.float64)
            if window_list
            else np.array([0.0], dtype=np.float64)
        )
        det_mean = (
            float(np.mean(np.array([s.detection_count for s in window_list], dtype=np.float64)))
            if window_list
            else 0.0
        )

        total_arrived = self.frames_processed + self.frames_dropped_superseded
        drop_ratio = (
            round(self.frames_dropped_superseded / float(total_arrived), 4)
            if total_arrived > 0
            else 0.0
        )

        return {
            "rolling_inference_fps": fps,
            "latency_p50_ms": round(float(np.percentile(total_arr, 50)), 3),
            "latency_p95_ms": round(float(np.percentile(total_arr, 95)), 3),
            "postprocess_p50_ms": round(float(np.percentile(post_arr, 50)), 3),
            "postprocess_p95_ms": round(float(np.percentile(post_arr, 95)), 3),
            "drop_ratio": drop_ratio,
            "frames_processed": self.frames_processed,
            "frames_abstained": self.frames_abstained,
            "frames_dropped_superseded": self.frames_dropped_superseded,
            "rolling_detection_mean": round(det_mean, 3),
        }

    def build_session_summary(
        self,
        *,
        session_id: str,
        task_pack_id: str,
        task_pack_version: str,
        model_version: str,
        coordinate_space: str,
        tracker_aggregate: dict[str, Any],
    ) -> dict[str, Any]:
        snap = self.current_snapshot()
        all_tot = (
            np.array(list(self._last_worker_total_samples), dtype=np.float64)
            if self._last_worker_total_samples
            else np.array([0.0], dtype=np.float64)
        )
        all_post = (
            np.array(list(self._last_postprocess_samples), dtype=np.float64)
            if self._last_postprocess_samples
            else np.array([0.0], dtype=np.float64)
        )
        return {
            "schema_version": "live.session_summary.v1",
            "session_id": session_id,
            "task_pack_id": task_pack_id,
            "task_pack_version": task_pack_version,
            "model_version": model_version,
            "counting_semantics": str(
                tracker_aggregate.get("counting_semantics", "stationary_bench")
            ),
            "coordinate_space": coordinate_space,
            "frames_processed": self.frames_processed,
            "frames_abstained": self.frames_abstained,
            "frames_dropped_superseded": self.frames_dropped_superseded,
            "drop_ratio": snap["drop_ratio"],
            "unique_session_count": int(tracker_aggregate.get("unique_session_count", 0)),
            "total_confirmed_tracks": int(tracker_aggregate.get("total_confirmed_tracks", 0)),
            "active_tracks": int(tracker_aggregate.get("active_tracks", 0)),
            "expired_tracks": int(tracker_aggregate.get("expired_tracks", 0)),
            "repeated_observations": int(tracker_aggregate.get("repeated_observations", 0)),
            "latency_p50_ms": round(float(np.percentile(all_tot, 50)), 3),
            "latency_p95_ms": round(float(np.percentile(all_tot, 95)), 3),
            "postprocess_p95_ms": round(float(np.percentile(all_post, 95)), 3),
            "rolling_inference_fps": snap["rolling_inference_fps"],
            "tracking_degraded_frames": self.tracking_degraded_frames,
            "milestone_events_count": self.milestone_events_count,
        }
