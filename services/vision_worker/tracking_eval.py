"""Strict ground-truth tracking, counting, occlusion, and zone-event evaluation (P61).

Implements standard multi-object tracking metrics (`IDF1`, `HOTA`, `DetA`, `AssA`,
`MOTA`, `MOTP`, `IDSW`, `Frag`, track precision/recall, detection+association errors,
count MAE/bias, occlusion count error, re-entry duplicate behavior, and counting-line
event accuracy) using only NumPy + SciPy.

Safety rule (`§10.4` / `§10.7`): Refuses to compute tracking metrics unless explicit
frame-level ground truth is supplied.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import linear_sum_assignment

_HOTA_ALPHAS: tuple[float, ...] = tuple(round(0.05 * k, 2) for k in range(1, 20))


def _bbox_iou_matrix(
    gt_boxes: NDArray[np.float64],
    pred_boxes: NDArray[np.float64],
) -> NDArray[np.float64]:
    if gt_boxes.shape[0] == 0 or pred_boxes.shape[0] == 0:
        return np.zeros((gt_boxes.shape[0], pred_boxes.shape[0]), dtype=np.float64)

    gx1 = gt_boxes[:, 0:1]
    gy1 = gt_boxes[:, 1:2]
    gx2 = gx1 + np.maximum(1e-6, gt_boxes[:, 2:3])
    gy2 = gy1 + np.maximum(1e-6, gt_boxes[:, 3:4])

    px1 = pred_boxes[:, 0][None, :]
    py1 = pred_boxes[:, 1][None, :]
    px2 = px1 + np.maximum(1e-6, pred_boxes[:, 2][None, :])
    py2 = py1 + np.maximum(1e-6, pred_boxes[:, 3][None, :])

    ix1 = np.maximum(gx1, px1)
    iy1 = np.maximum(gy1, py1)
    ix2 = np.minimum(gx2, px2)
    iy2 = np.minimum(gy2, py2)

    inter = np.maximum(0.0, ix2 - ix1) * np.maximum(0.0, iy2 - iy1)
    g_area = (gx2 - gx1) * (gy2 - gy1)
    p_area = (px2 - px1) * (py2 - py1)
    union = np.maximum(1e-9, g_area + p_area - inter)
    return inter / union


def _hungarian_match_frame(
    iou_mat: NDArray[np.float64],
    iou_thresh: float,
) -> list[tuple[int, int, float]]:
    n_g, n_p = iou_mat.shape
    if n_g == 0 or n_p == 0:
        return []
    cost = 1.0 - iou_mat
    cost[iou_mat < iou_thresh] = 1e6
    r_ind, c_ind = linear_sum_assignment(cost)
    matches: list[tuple[int, int, float]] = []
    for r_val, c_val in zip(r_ind.tolist(), c_ind.tolist(), strict=True):
        iou_val = float(iou_mat[r_val, c_val])
        if iou_val >= iou_thresh:
            matches.append((r_val, c_val, iou_val))
    return matches


def evaluate_zone_line_crossings(
    gt_frames: list[dict[str, Any]],
    pred_frames: list[list[dict[str, Any]]],
    *,
    counting_line_x_norm: float | None,
    hysteresis: float = 0.015,
    frame_tolerance: int = 2,
) -> dict[str, Any]:
    """Evaluate predicted track line crossings (`lr` / `rl`) against GT frame events."""
    gt_events: list[tuple[int, str]] = []
    for f_rec in gt_frames:
        f_idx = int(f_rec["frame_index"])
        for obj in f_rec.get("objects", []):
            for ev in obj.get("event_labels", []):
                if ev in ("zone_cross_lr", "zone_cross_rl"):
                    gt_events.append((f_idx, str(ev)))

    if counting_line_x_norm is None and not gt_events:
        return {
            "applicable": False,
            "gt_event_count": 0,
            "pred_event_count": 0,
            "tp": 0,
            "fp": 0,
            "fn": 0,
            "precision": None,
            "recall": None,
            "f1": None,
        }

    line_x = float(counting_line_x_norm if counting_line_x_norm is not None else 0.5)
    last_side_by_tid: dict[int, str] = {}
    pred_events: list[tuple[int, str]] = []

    for f_idx, dets in enumerate(pred_frames):
        for det in dets:
            raw_tid = det.get("track_id")
            if raw_tid is None or det.get("track_state") == "untracked":
                continue
            tid = int(raw_tid)
            bbox = det.get("bbox_norm") or [0.0, 0.0, 0.0, 0.0]
            cx = float(bbox[0]) + 0.5 * float(bbox[2])
            if cx < line_x - hysteresis:
                curr_side = "left"
            elif cx > line_x + hysteresis:
                curr_side = "right"
            else:
                continue
            prev_side = last_side_by_tid.get(tid)
            if prev_side == "left" and curr_side == "right":
                pred_events.append((f_idx, "zone_cross_lr"))
            elif prev_side == "right" and curr_side == "left":
                pred_events.append((f_idx, "zone_cross_rl"))
            last_side_by_tid[tid] = curr_side

    used_pred: set[int] = set()
    tp = 0
    for gf, gev in gt_events:
        best_p_idx: int | None = None
        best_dist = frame_tolerance + 1
        for p_idx, (pf, pev) in enumerate(pred_events):
            if p_idx in used_pred or pev != gev:
                continue
            dist = abs(pf - gf)
            if dist <= frame_tolerance and dist < best_dist:
                best_dist = dist
                best_p_idx = p_idx
        if best_p_idx is not None:
            used_pred.add(best_p_idx)
            tp += 1

    fp = len(pred_events) - tp
    fn = len(gt_events) - tp
    prec = tp / float(tp + fp) if (tp + fp) > 0 else (1.0 if tp == 0 and fn == 0 else 0.0)
    rec = tp / float(tp + fn) if (tp + fn) > 0 else 1.0
    f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) > 0 else 0.0

    return {
        "applicable": True,
        "counting_line_x_norm": round(line_x, 4),
        "gt_event_count": len(gt_events),
        "pred_event_count": len(pred_events),
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": round(prec, 4),
        "recall": round(rec, 4),
        "f1": round(f1, 4),
    }


def evaluate_tracking_sequence(
    gt_manifest: dict[str, Any],
    pred_frames: list[list[dict[str, Any]]],
    *,
    final_aggregate: dict[str, Any] | None = None,
    iou_thresh: float = 0.3,
) -> dict[str, Any]:
    """Compute IDF1, HOTA, MOTA, IDSW, Frag, count errors & zone accuracy vs explicit GT."""
    gt_frames: list[dict[str, Any]] = list(gt_manifest.get("frames") or [])
    if not gt_frames:
        raise ValueError(
            "Frame-level ground truth (`frames[]`) is required to compute tracking metrics."
        )
    if len(pred_frames) != len(gt_frames):
        raise ValueError(
            f"Prediction frame count ({len(pred_frames)}) != GT frame count ({len(gt_frames)})."
        )

    gt_visible_frames_per_id: dict[int, int] = {}
    pred_frames_per_id: dict[int, int] = {}
    gt_total_boxes = 0
    pred_total_boxes = 0

    idsw = 0
    frag = 0
    last_pred_by_gt: dict[int, int] = {}
    was_tracked_by_gt: dict[int, bool] = {}

    tp_clear = 0
    fp_clear = 0
    fn_clear = 0
    matched_ious: list[float] = []
    count_errors: list[float] = []
    signed_biases: list[float] = []
    occlusion_count_errors: list[float] = []

    pair_counts_clear: dict[tuple[int, int], int] = {}
    frame_iou_cache: list[tuple[list[int], list[int], NDArray[np.float64]]] = []

    for gt_f, raw_preds in zip(gt_frames, pred_frames, strict=True):
        all_gt_objs = list(gt_f.get("objects") or [])
        has_occlusion = any(
            str(o.get("visibility_state", "visible")) in ("partial", "occluded")
            for o in all_gt_objs
        )
        active_gt = [
            o for o in all_gt_objs if str(o.get("visibility_state", "visible")) != "occluded"
        ]
        gt_ids = [int(o["object_id"]) for o in active_gt]
        for gid in gt_ids:
            gt_visible_frames_per_id[gid] = gt_visible_frames_per_id.get(gid, 0) + 1
        gt_total_boxes += len(gt_ids)

        valid_preds = list(raw_preds)
        pred_ids: list[int] = []
        for idx, det in enumerate(valid_preds):
            raw_tid = det.get("track_id")
            if raw_tid is not None and det.get("track_state") != "untracked":
                pid = int(raw_tid)
            else:
                # Assign distinct negative IDs to untracked detections so det metrics count
                # without inflating cross-frame identity continuity.
                pid = -(len(pred_frames_per_id) + idx + 1)
            pred_ids.append(pid)
            if pid > 0:
                pred_frames_per_id[pid] = pred_frames_per_id.get(pid, 0) + 1
        pred_total_boxes += len(valid_preds)

        err = abs(len(valid_preds) - len(active_gt))
        bias = len(valid_preds) - len(active_gt)
        count_errors.append(float(err))
        signed_biases.append(float(bias))
        if has_occlusion:
            occlusion_count_errors.append(float(err))

        gt_arr = (
            np.array([o["bbox_norm"] for o in active_gt], dtype=np.float64)
            if active_gt
            else np.zeros((0, 4), dtype=np.float64)
        )
        pred_arr = (
            np.array([d["bbox_norm"] for d in valid_preds], dtype=np.float64)
            if valid_preds
            else np.zeros((0, 4), dtype=np.float64)
        )
        iou_mat = _bbox_iou_matrix(gt_arr, pred_arr)
        frame_iou_cache.append((gt_ids, pred_ids, iou_mat))

        matches = _hungarian_match_frame(iou_mat, iou_thresh)
        matched_gt_set: set[int] = set()
        tp_clear += len(matches)
        fp_clear += len(valid_preds) - len(matches)
        fn_clear += len(active_gt) - len(matches)

        for gi, pi, iou_val in matches:
            gid = gt_ids[gi]
            pid = pred_ids[pi]
            matched_gt_set.add(gid)
            matched_ious.append(iou_val)
            if pid > 0:
                pair_counts_clear[(gid, pid)] = pair_counts_clear.get((gid, pid), 0) + 1
                prev_pid = last_pred_by_gt.get(gid)
                if prev_pid is not None and prev_pid != pid:
                    idsw += 1
                if gid in last_pred_by_gt and not was_tracked_by_gt.get(gid, True):
                    frag += 1
                last_pred_by_gt[gid] = pid
                was_tracked_by_gt[gid] = True

        for gid in gt_ids:
            if gid not in matched_gt_set and gid in last_pred_by_gt:
                was_tracked_by_gt[gid] = False

    # CLEAR / IDF1
    uniq_gt = sorted(gt_visible_frames_per_id.keys())
    uniq_pred_tracked = sorted(pid for pid in pred_frames_per_id if pid > 0)
    idtp = 0
    if uniq_gt and uniq_pred_tracked:
        g_idx_map = {gid: i for i, gid in enumerate(uniq_gt)}
        p_idx_map = {pid: j for j, pid in enumerate(uniq_pred_tracked)}
        co_mat = np.zeros((len(uniq_gt), len(uniq_pred_tracked)), dtype=np.float64)
        for (gid, pid), cnt in pair_counts_clear.items():
            if gid in g_idx_map and pid in p_idx_map:
                co_mat[g_idx_map[gid], p_idx_map[pid]] = float(cnt)
        # Global ID matching maximizes 2*IDTP (equivalent to minimizing IDFP + IDFN).
        r_ind, c_ind = linear_sum_assignment(-co_mat)
        for ri, ci in zip(r_ind.tolist(), c_ind.tolist(), strict=True):
            idtp += int(co_mat[ri, ci])

    idfn = max(0, gt_total_boxes - idtp)
    idfp = max(0, pred_total_boxes - idtp)
    idf1 = (2.0 * idtp / float(2 * idtp + idfp + idfn)) if (2 * idtp + idfp + idfn) > 0 else 0.0
    idp = (idtp / float(idtp + idfp)) if (idtp + idfp) > 0 else 0.0
    idr = (idtp / float(idtp + idfn)) if (idtp + idfn) > 0 else 0.0

    mota = (
        1.0 - float(fn_clear + fp_clear + idsw) / float(gt_total_boxes)
        if gt_total_boxes > 0
        else 0.0
    )
    motp = (sum(matched_ious) / float(len(matched_ious))) if matched_ious else 0.0
    det_prec = (tp_clear / float(tp_clear + fp_clear)) if (tp_clear + fp_clear) > 0 else 0.0
    det_rec = (tp_clear / float(tp_clear + fn_clear)) if (tp_clear + fn_clear) > 0 else 0.0
    det_f1 = (2.0 * det_prec * det_rec / (det_prec + det_rec)) if (det_prec + det_rec) > 0 else 0.0

    # Track-level precision & recall (>= 50% temporal overlap with best partner)
    best_cov_gt = {gid: 0 for gid in uniq_gt}
    best_cov_pred = {pid: 0 for pid in uniq_pred_tracked}
    for (gid, pid), cnt in pair_counts_clear.items():
        if gid in best_cov_gt and cnt > best_cov_gt[gid]:
            best_cov_gt[gid] = cnt
        if pid in best_cov_pred and cnt > best_cov_pred[pid]:
            best_cov_pred[pid] = cnt

    recalled_gt_tracks = sum(
        1 for gid in uniq_gt if best_cov_gt[gid] >= 0.5 * gt_visible_frames_per_id[gid]
    )
    precise_pred_tracks = sum(
        1 for pid in uniq_pred_tracked if best_cov_pred[pid] >= 0.5 * pred_frames_per_id[pid]
    )
    track_recall = (recalled_gt_tracks / float(len(uniq_gt))) if uniq_gt else 0.0
    track_precision = (
        (precise_pred_tracks / float(len(uniq_pred_tracked))) if uniq_pred_tracked else 0.0
    )

    # Exact HOTA = mean_{alpha in 0.05..0.95} sqrt(DetA_alpha * AssA_alpha)
    det_a_list: list[float] = []
    ass_a_list: list[float] = []
    hota_list: list[float] = []
    for alpha in _HOTA_ALPHAS:
        tp_a = 0
        fp_a = 0
        fn_a = 0
        matches_a: list[tuple[int, int]] = []
        tpa_counts: dict[tuple[int, int], int] = {}

        for gt_ids, pred_ids, iou_mat in frame_iou_cache:
            f_matches = _hungarian_match_frame(iou_mat, alpha)
            tp_a += len(f_matches)
            fp_a += len(pred_ids) - len(f_matches)
            fn_a += len(gt_ids) - len(f_matches)
            for gi, pi, _ in f_matches:
                gid = gt_ids[gi]
                pid = pred_ids[pi]
                if pid > 0:
                    matches_a.append((gid, pid))
                    tpa_counts[(gid, pid)] = tpa_counts.get((gid, pid), 0) + 1

        det_a = (tp_a / float(tp_a + fp_a + fn_a)) if (tp_a + fp_a + fn_a) > 0 else 0.0
        if tp_a == 0 or not matches_a:
            ass_a = 0.0
        else:
            j_sum = 0.0
            for gid, pid in matches_a:
                tpa = tpa_counts[(gid, pid)]
                fpa = max(0, pred_frames_per_id.get(pid, tpa) - tpa)
                fna = max(0, gt_visible_frames_per_id.get(gid, tpa) - tpa)
                denom = tpa + fpa + fna
                j_sum += (tpa / float(denom)) if denom > 0 else 0.0
            ass_a = j_sum / float(tp_a)
        hota_a = math.sqrt(max(0.0, det_a * ass_a))
        det_a_list.append(det_a)
        ass_a_list.append(ass_a)
        hota_list.append(hota_a)

    pred_confirmed = (
        int(final_aggregate.get("total_confirmed_tracks", len(uniq_pred_tracked)))
        if final_aggregate is not None
        else len(uniq_pred_tracked)
    )
    gt_unique_count = len(uniq_gt)
    reentry_duplicate_delta = pred_confirmed - gt_unique_count

    zone_metrics = evaluate_zone_line_crossings(
        gt_frames,
        pred_frames,
        counting_line_x_norm=gt_manifest.get("counting_line_x_norm"),
    )

    return {
        "has_frame_level_gt": True,
        "frames_evaluated": len(gt_frames),
        "gt_unique_objects": gt_unique_count,
        "pred_unique_tracked_ids": len(uniq_pred_tracked),
        "pred_confirmed_tracks": pred_confirmed,
        "idf1": round(idf1, 4),
        "idp": round(idp, 4),
        "idr": round(idr, 4),
        "hota": round(float(np.mean(hota_list)), 4),
        "deta": round(float(np.mean(det_a_list)), 4),
        "assa": round(float(np.mean(ass_a_list)), 4),
        "mota": round(mota, 4),
        "motp": round(motp, 4),
        "det_precision": round(det_prec, 4),
        "det_recall": round(det_rec, 4),
        "det_f1": round(det_f1, 4),
        "tp": tp_clear,
        "fp": fp_clear,
        "fn": fn_clear,
        "id_switches": idsw,
        "track_fragmentations": frag,
        "track_precision": round(track_precision, 4),
        "track_recall": round(track_recall, 4),
        "detection_association_errors": fp_clear + fn_clear + idsw,
        "count_mae": round(float(np.mean(count_errors)) if count_errors else 0.0, 4),
        "count_signed_bias": round(float(np.mean(signed_biases)) if signed_biases else 0.0, 4),
        "occlusion_frame_count": len(occlusion_count_errors),
        "occlusion_count_mae": (
            round(float(np.mean(occlusion_count_errors)), 4) if occlusion_count_errors else None
        ),
        "reentry_duplicate_count_delta": reentry_duplicate_delta,
        "zone_events": zone_metrics,
    }
