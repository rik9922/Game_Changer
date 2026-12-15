"""Pure-MIT ByteTrack-style multi-object tracker for Live Analysis (P50 / POC-07).

Uses only NumPy (BSD-3-Clause) and SciPy `linear_sum_assignment` (BSD-3-Clause)
with zero AGPL/GPL dependencies. Tracks maintain wall-clock aware Kalman state
and explicit tentative -> active -> lost -> expired lifecycle semantics.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Literal, cast

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import linear_sum_assignment

CountingSemantics = Literal["stationary_bench", "continuous_stream", "flow_counting"]
TrackLifecycleState = Literal["tentative", "active", "lost", "expired"]
TrackingAlgorithm = Literal["bytetrack_iou_kalman", "none"]

_UNMATCHABLE_COST = 1e6


@dataclass(frozen=True)
class TrackerConfig:
    enabled: bool = True
    algorithm: TrackingAlgorithm = "bytetrack_iou_kalman"
    counting_semantics: CountingSemantics = "stationary_bench"
    high_score_thresh: float = 0.5
    low_score_thresh: float = 0.15
    iou_match_thresh_high: float = 0.25
    iou_match_thresh_low: float = 0.15
    iou_match_thresh_unconfirmed: float = 0.2
    confirm_hits: int = 2
    max_lost_ms: float = 1000.0
    pan_shift_degraded_norm: float = 0.12
    drop_ratio_degraded: float = 0.5
    max_active_tracks: int = 512


def _clamp01(value: float) -> float:
    return max(0.0, min(1.0, float(value)))


def _bbox_to_cxcywh(bbox_norm: list[float]) -> NDArray[np.float64]:
    x = float(bbox_norm[0]) if len(bbox_norm) > 0 else 0.0
    y = float(bbox_norm[1]) if len(bbox_norm) > 1 else 0.0
    w = max(1e-4, float(bbox_norm[2]) if len(bbox_norm) > 2 else 1e-4)
    h = max(1e-4, float(bbox_norm[3]) if len(bbox_norm) > 3 else 1e-4)
    return np.array([x + 0.5 * w, y + 0.5 * h, w, h], dtype=np.float64)


def _cxcywh_to_bbox_norm(mean: NDArray[np.float64]) -> list[float]:
    w = max(1e-4, min(1.0, float(mean[2])))
    h = max(1e-4, min(1.0, float(mean[3])))
    x = _clamp01(float(mean[0]) - 0.5 * w)
    y = _clamp01(float(mean[1]) - 0.5 * h)
    w = min(w, 1.0 - x) if x < 1.0 else 1e-4
    h = min(h, 1.0 - y) if y < 1.0 else 1e-4
    return [round(x, 4), round(y, 4), round(max(1e-4, w), 4), round(max(1e-4, h), 4)]


class BoxKalmanFilter:
    """8-state constant-velocity Kalman filter [cx, cy, w, h, vx, vy, vw, vh]."""

    def __init__(self, bbox_norm: list[float]) -> None:
        z = _bbox_to_cxcywh(bbox_norm)
        self.mean = np.zeros(8, dtype=np.float64)
        self.mean[:4] = z
        self.cov = np.diag([1e-3, 1e-3, 1e-3, 1e-3, 5e-2, 5e-2, 2e-2, 2e-2]).astype(np.float64)

    def predict(self, dt_s: float) -> list[float]:
        clamped_dt = max(0.0, min(2.0, float(dt_s)))
        if clamped_dt > 0.0:
            f_mat = np.eye(8, dtype=np.float64)
            for idx in range(4):
                f_mat[idx, idx + 4] = clamped_dt
            # Gentle velocity damping across larger gaps keeps predicted boxes bounded.
            damping = math.exp(-0.35 * clamped_dt)
            for idx in range(4, 8):
                f_mat[idx, idx] = damping
            q_scale = max(1e-3, clamped_dt)
            q_diag = (
                np.array([1e-4, 1e-4, 1e-4, 1e-4, 4e-3, 4e-3, 1e-3, 1e-3], dtype=np.float64)
                * q_scale
            )
            self.mean = f_mat @ self.mean
            self.mean[0] = _clamp01(float(self.mean[0]))
            self.mean[1] = _clamp01(float(self.mean[1]))
            self.mean[2] = max(1e-4, min(1.0, float(self.mean[2])))
            self.mean[3] = max(1e-4, min(1.0, float(self.mean[3])))
            self.cov = f_mat @ self.cov @ f_mat.T + np.diag(q_diag)
        return _cxcywh_to_bbox_norm(self.mean)

    def update(self, bbox_norm: list[float]) -> list[float]:
        z = _bbox_to_cxcywh(bbox_norm)
        h_mat = np.zeros((4, 8), dtype=np.float64)
        h_mat[:4, :4] = np.eye(4, dtype=np.float64)
        r_mat = np.diag([2e-4, 2e-4, 3e-4, 3e-4]).astype(np.float64)
        proj_cov = h_mat @ self.cov @ h_mat.T + r_mat
        kalman_gain = np.linalg.solve(proj_cov.T, (self.cov @ h_mat.T).T).T
        innovation = z - (h_mat @ self.mean)
        self.mean = self.mean + kalman_gain @ innovation
        self.mean[0] = _clamp01(float(self.mean[0]))
        self.mean[1] = _clamp01(float(self.mean[1]))
        self.mean[2] = max(1e-4, min(1.0, float(self.mean[2])))
        self.mean[3] = max(1e-4, min(1.0, float(self.mean[3])))
        identity = np.eye(8, dtype=np.float64)
        self.cov = (identity - kalman_gain @ h_mat) @ self.cov
        return _cxcywh_to_bbox_norm(self.mean)

    def bbox_norm(self) -> list[float]:
        return _cxcywh_to_bbox_norm(self.mean)

    def centroid(self) -> tuple[float, float]:
        return (float(self.mean[0]), float(self.mean[1]))


@dataclass
class TrackedObject:
    track_id: int
    state: TrackLifecycleState
    class_label: str
    kalman: BoxKalmanFilter
    confidence_ema: float
    hits: int
    total_observations: int
    first_seen_ts_ms: float
    last_seen_ts_ms: float
    confirmed: bool
    last_observed_centroid: tuple[float, float] = field(default_factory=lambda: (0.0, 0.0))


def _compute_iou_matrix(
    track_boxes: NDArray[np.float64],
    det_boxes: NDArray[np.float64],
) -> NDArray[np.float64]:
    """Compute vectorized `[N_tracks, N_dets]` IoU matrix over normalized [x, y, w, h] boxes."""
    if track_boxes.shape[0] == 0 or det_boxes.shape[0] == 0:
        return np.zeros((track_boxes.shape[0], det_boxes.shape[0]), dtype=np.float64)

    tx1 = track_boxes[:, 0:1]
    ty1 = track_boxes[:, 1:2]
    tx2 = tx1 + np.maximum(1e-6, track_boxes[:, 2:3])
    ty2 = ty1 + np.maximum(1e-6, track_boxes[:, 3:4])

    dx1 = det_boxes[:, 0][None, :]
    dy1 = det_boxes[:, 1][None, :]
    dx2 = dx1 + np.maximum(1e-6, det_boxes[:, 2][None, :])
    dy2 = dy1 + np.maximum(1e-6, det_boxes[:, 3][None, :])

    ix1 = np.maximum(tx1, dx1)
    iy1 = np.maximum(ty1, dy1)
    ix2 = np.minimum(tx2, dx2)
    iy2 = np.minimum(ty2, dy2)

    inter_w = np.maximum(0.0, ix2 - ix1)
    inter_h = np.maximum(0.0, iy2 - iy1)
    inter_area = inter_w * inter_h

    t_area = (tx2 - tx1) * (ty2 - ty1)
    d_area = (dx2 - dx1) * (dy2 - dy1)
    union_area = np.maximum(1e-9, t_area + d_area - inter_area)
    return inter_area / union_area


def _match_iou_hungarian(
    tracks: list[TrackedObject],
    detections: list[tuple[int, dict[str, Any]]],
    iou_thresh: float,
) -> tuple[list[tuple[int, int]], list[int], list[int]]:
    """Return `(matches, unmatched_track_indices, unmatched_det_indices)`."""
    if not tracks or not detections:
        return [], list(range(len(tracks))), list(range(len(detections)))

    t_arr = np.array([t.kalman.bbox_norm() for t in tracks], dtype=np.float64)
    d_arr = np.array([d[1]["bbox_norm"] for d in detections], dtype=np.float64)
    iou = _compute_iou_matrix(t_arr, d_arr)

    cost = 1.0 - iou
    for ti, trk in enumerate(tracks):
        for di, (_orig_idx, det) in enumerate(detections):
            if trk.class_label != str(det.get("class_label", "foreground_region")):
                cost[ti, di] = _UNMATCHABLE_COST

    row_ind, col_ind = cast(
        tuple[NDArray[np.intp], NDArray[np.intp]],
        linear_sum_assignment(cost),
    )

    matched_t: set[int] = set()
    matched_d: set[int] = set()
    matches: list[tuple[int, int]] = []
    for r_val, c_val in zip(row_ind.tolist(), col_ind.tolist(), strict=True):
        if cost[r_val, c_val] >= _UNMATCHABLE_COST * 0.5:
            continue
        if iou[r_val, c_val] >= iou_thresh:
            matches.append((r_val, c_val))
            matched_t.add(r_val)
            matched_d.add(c_val)

    unmatched_tracks = [i for i in range(len(tracks)) if i not in matched_t]
    unmatched_dets = [i for i in range(len(detections)) if i not in matched_d]
    return matches, unmatched_tracks, unmatched_dets


def _det_centroid(det: dict[str, Any]) -> tuple[float, float]:
    bbox = det.get("bbox_norm") or [0.0, 0.0, 0.0, 0.0]
    cx = float(bbox[0]) + 0.5 * float(bbox[2])
    cy = float(bbox[1]) + 0.5 * float(bbox[3])
    return (cx, cy)


class ByteTrackTracker:
    """Stateful MIT ByteTrack-style tracker with stationary and flow counting modes."""

    def __init__(self, config: TrackerConfig | None = None) -> None:
        self.config = config or TrackerConfig()
        self._next_track_id = 1
        self._tracks: dict[int, TrackedObject] = {}
        self._total_confirmed_tracks = 0
        self._expired_tracks = 0
        self._repeated_observations = 0
        self._last_ts_ms: float | None = None

    def reset(self) -> None:
        """Clear all active/lost tracks and counts (Next Sample / Reset Count)."""
        self._tracks.clear()
        self._next_track_id = 1
        self._total_confirmed_tracks = 0
        self._expired_tracks = 0
        self._repeated_observations = 0
        self._last_ts_ms = None

    def handle_resume_gap(self, timestamp_ms: float) -> None:
        """Shift timestamps across paused periods so active tracks do not falsely expire."""
        if self._last_ts_ms is None:
            self._last_ts_ms = timestamp_ms
            return
        gap_ms = max(0.0, timestamp_ms - self._last_ts_ms)
        if gap_ms > 0.0:
            for trk in self._tracks.values():
                trk.last_seen_ts_ms += gap_ms
                trk.first_seen_ts_ms += gap_ms
        self._last_ts_ms = timestamp_ms

    def _expire_stale_tracks(self, timestamp_ms: float) -> None:
        to_remove: list[int] = []
        tentative_ttl = max(250.0, self.config.max_lost_ms * 0.5)
        for tid, trk in self._tracks.items():
            age_unseen = max(0.0, timestamp_ms - trk.last_seen_ts_ms)
            if trk.state == "lost" and age_unseen > self.config.max_lost_ms:
                trk.state = "expired"
                to_remove.append(tid)
                self._expired_tracks += 1
            elif trk.state == "tentative" and age_unseen > tentative_ttl:
                trk.state = "expired"
                to_remove.append(tid)
        for tid in to_remove:
            del self._tracks[tid]

    def update(
        self,
        detections: list[dict[str, Any]],
        *,
        timestamp_ms: float,
        abstained: bool = False,
        quality_flags: list[str] | None = None,
        drop_ratio: float = 0.0,
    ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        if not self.config.enabled or self.config.algorithm == "none":
            out_untracked = [
                {
                    **det,
                    "track_id": None,
                    "track_state": "untracked",
                }
                for det in detections
            ]
            return out_untracked, {
                "active_tracks": 0,
                "tentative_tracks": 0,
                "lost_tracks": 0,
                "expired_tracks": 0,
                "unique_session_count": len(out_untracked),
                "total_confirmed_tracks": 0,
                "counting_semantics": self.config.counting_semantics,
                "repeated_observations": 1 if out_untracked else 0,
                "tracking_degraded": False,
                "degradation_reasons": [],
                "class_counts": self._count_classes_raw(out_untracked),
            }

        dt_s = (
            max(0.0, (timestamp_ms - self._last_ts_ms) / 1000.0)
            if self._last_ts_ms is not None
            else 0.0
        )
        self._last_ts_ms = timestamp_ms

        for trk in self._tracks.values():
            trk.kalman.predict(dt_s)

        flags = list(quality_flags or [])
        degradation_reasons: list[str] = []
        if drop_ratio > self.config.drop_ratio_degraded:
            degradation_reasons.append("tracking_degraded:high_drop_ratio")

        has_quality_warn = abstained or any(
            flag.startswith("blur") or "underexposed" in flag or "overexposed" in flag
            for flag in flags
        )
        if abstained:
            degradation_reasons.append("tracking_degraded:quality_gate")
        elif has_quality_warn:
            degradation_reasons.append("tracking_degraded:capture_quality")

        if abstained or not detections:
            for trk in self._tracks.values():
                if trk.state == "active":
                    trk.state = "lost"
            self._expire_stale_tracks(timestamp_ms)
            return [], self._build_aggregate(degradation_reasons)

        prev_active_centroids = [
            trk.last_observed_centroid for trk in self._tracks.values() if trk.state == "active"
        ]

        high_dets: list[tuple[int, dict[str, Any]]] = []
        low_dets: list[tuple[int, dict[str, Any]]] = []
        for idx, det in enumerate(detections):
            conf = float(det.get("confidence", 0.0))
            if conf >= self.config.high_score_thresh:
                high_dets.append((idx, det))
            elif conf >= self.config.low_score_thresh:
                low_dets.append((idx, det))

        confirmed_pool = [t for t in self._tracks.values() if t.state in ("active", "lost")]
        tentative_pool = [t for t in self._tracks.values() if t.state == "tentative"]

        annotated: list[dict[str, Any]] = [
            {**det, "track_id": None, "track_state": "untracked"} for det in detections
        ]
        matched_shifts: list[float] = []

        # Stage 1: high-confidence detections <-> active & lost confirmed tracks
        m1, u1_trk_idx, u1_high_idx = _match_iou_hungarian(
            confirmed_pool, high_dets, self.config.iou_match_thresh_high
        )
        matched_confirmed_ids: set[int] = set()
        for t_idx, d_pos in m1:
            trk = confirmed_pool[t_idx]
            orig_idx, det = high_dets[d_pos]
            prev_cx, prev_cy = trk.last_observed_centroid
            det_cx, det_cy = _det_centroid(det)
            matched_shifts.append(math.hypot(det_cx - prev_cx, det_cy - prev_cy))
            self._apply_track_match(trk, det, timestamp_ms)
            matched_confirmed_ids.add(trk.track_id)
            annotated[orig_idx] = self._format_annotated_det(det, trk)

        # Stage 2: low-confidence detections rescue remaining active tracks (occlusion bridge)
        rem_active = [confirmed_pool[i] for i in u1_trk_idx if confirmed_pool[i].state == "active"]
        m2, u2_active_idx, _u2_low_idx = _match_iou_hungarian(
            rem_active, low_dets, self.config.iou_match_thresh_low
        )
        for t_idx, d_pos in m2:
            trk = rem_active[t_idx]
            orig_idx, det = low_dets[d_pos]
            prev_cx, prev_cy = trk.last_observed_centroid
            det_cx, det_cy = _det_centroid(det)
            matched_shifts.append(math.hypot(det_cx - prev_cx, det_cy - prev_cy))
            self._apply_track_match(trk, det, timestamp_ms)
            matched_confirmed_ids.add(trk.track_id)
            annotated[orig_idx] = self._format_annotated_det(det, trk)

        # Mark remaining unmatched active tracks as lost
        unmatched_active_from_u1 = {
            confirmed_pool[i].track_id for i in u1_trk_idx if confirmed_pool[i].state == "active"
        }
        for i in u2_active_idx:
            tid = rem_active[i].track_id
            if (
                tid in unmatched_active_from_u1
                and rem_active[i].track_id not in matched_confirmed_ids
            ):
                rem_active[i].state = "lost"

        # Stage 3: remaining high-confidence detections <-> tentative tracks
        rem_high = [high_dets[i] for i in u1_high_idx]
        m3, _u3_tent_idx, u3_high_idx = _match_iou_hungarian(
            tentative_pool, rem_high, self.config.iou_match_thresh_unconfirmed
        )
        for t_idx, d_pos in m3:
            trk = tentative_pool[t_idx]
            orig_idx, det = rem_high[d_pos]
            self._apply_track_match(trk, det, timestamp_ms)
            annotated[orig_idx] = self._format_annotated_det(det, trk)

        # Pan heuristic: check matched track jumps or large synchronized global centroid shift
        if len(matched_shifts) >= 2:
            med_shift = float(np.median(np.array(matched_shifts, dtype=np.float64)))
            if med_shift > self.config.pan_shift_degraded_norm:
                degradation_reasons.append("tracking_degraded:rapid_camera_pan")
        elif len(prev_active_centroids) >= 2 and len(high_dets) >= 2:
            prev_med = np.median(np.array(prev_active_centroids, dtype=np.float64), axis=0)
            curr_med = np.median(
                np.array([_det_centroid(d[1]) for d in high_dets], dtype=np.float64), axis=0
            )
            global_shift = float(math.hypot(curr_med[0] - prev_med[0], curr_med[1] - prev_med[1]))
            if global_shift > self.config.pan_shift_degraded_norm:
                degradation_reasons.append("tracking_degraded:rapid_camera_pan")

        # Expire tracks beyond wall-clock max_lost_ms BEFORE creating replacements
        self._expire_stale_tracks(timestamp_ms)

        # Spawn new tracks for leftover high-confidence detections
        for d_pos in u3_high_idx:
            if len(self._tracks) >= self.config.max_active_tracks:
                break
            orig_idx, det = rem_high[d_pos]
            new_trk = self._spawn_track(det, timestamp_ms)
            annotated[orig_idx] = self._format_annotated_det(det, new_trk)

        # Preserve order cleanly: dedupe degradation reasons
        dedup_reasons = list(dict.fromkeys(degradation_reasons))
        return annotated, self._build_aggregate(dedup_reasons)

    def _apply_track_match(
        self, trk: TrackedObject, det: dict[str, Any], timestamp_ms: float
    ) -> None:
        bbox = list(det.get("bbox_norm") or [0.0, 0.0, 0.1, 0.1])
        conf = float(det.get("confidence", 0.5))
        trk.kalman.update(bbox)
        trk.confidence_ema = 0.6 * trk.confidence_ema + 0.4 * conf
        trk.hits += 1
        trk.total_observations += 1
        trk.last_seen_ts_ms = timestamp_ms
        trk.last_observed_centroid = _det_centroid(det)

        if not trk.confirmed and trk.hits >= self.config.confirm_hits:
            trk.confirmed = True
            trk.state = "active"
            self._total_confirmed_tracks += 1
        elif trk.confirmed:
            trk.state = "active"
            self._repeated_observations += 1

    def _spawn_track(self, det: dict[str, Any], timestamp_ms: float) -> TrackedObject:
        bbox = list(det.get("bbox_norm") or [0.0, 0.0, 0.1, 0.1])
        conf = float(det.get("confidence", 0.5))
        tid = self._next_track_id
        self._next_track_id += 1
        is_confirmed = self.config.confirm_hits <= 1
        state: TrackLifecycleState = "active" if is_confirmed else "tentative"
        if is_confirmed:
            self._total_confirmed_tracks += 1
        trk = TrackedObject(
            track_id=tid,
            state=state,
            class_label=str(det.get("class_label", "foreground_region")),
            kalman=BoxKalmanFilter(bbox),
            confidence_ema=conf,
            hits=1,
            total_observations=1,
            first_seen_ts_ms=timestamp_ms,
            last_seen_ts_ms=timestamp_ms,
            confirmed=is_confirmed,
            last_observed_centroid=_det_centroid(det),
        )
        self._tracks[tid] = trk
        return trk

    def _format_annotated_det(self, det: dict[str, Any], trk: TrackedObject) -> dict[str, Any]:
        return {
            **det,
            "track_id": trk.track_id,
            "track_state": "tentative" if trk.state == "tentative" else "active",
            "bbox_norm_smoothed": trk.kalman.bbox_norm(),
        }

    def _count_classes_raw(self, detections: list[dict[str, Any]]) -> dict[str, int]:
        counts: dict[str, int] = {}
        for det in detections:
            lbl = str(det.get("class_label", "unknown"))
            counts[lbl] = counts.get(lbl, 0) + 1
        return counts

    def _build_aggregate(self, degradation_reasons: list[str]) -> dict[str, Any]:
        active_list = [t for t in self._tracks.values() if t.state == "active"]
        lost_list = [t for t in self._tracks.values() if t.state == "lost"]
        tentative_list = [t for t in self._tracks.values() if t.state == "tentative"]

        class_counts: dict[str, int] = {}
        for trk in active_list:
            class_counts[trk.class_label] = class_counts.get(trk.class_label, 0) + 1

        if self.config.counting_semantics == "stationary_bench":
            unique_count = len(active_list) + len(lost_list)
        else:
            unique_count = self._total_confirmed_tracks

        return {
            "active_tracks": len(active_list),
            "tentative_tracks": len(tentative_list),
            "lost_tracks": len(lost_list),
            "expired_tracks": self._expired_tracks,
            "unique_session_count": unique_count,
            "total_confirmed_tracks": self._total_confirmed_tracks,
            "counting_semantics": self.config.counting_semantics,
            "repeated_observations": self._repeated_observations,
            "tracking_degraded": len(degradation_reasons) > 0,
            "degradation_reasons": degradation_reasons,
            "class_counts": class_counts,
        }
