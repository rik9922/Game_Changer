from __future__ import annotations

import hashlib
import math
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray
from scipy import ndimage

from vision_worker.calibration import (
    measure_planar_distance,
    validate_runtime_calibration_payload,
)
from vision_worker.contracts import AnalysisResultEnvelope, JobInputManifestItem
from vision_worker.processors import ProcessingError, get_process_rss_mb
from vision_worker.runtime_providers import detect_runtime_capabilities


def _estimate_border_background_lab(lab_img: NDArray[Any]) -> NDArray[np.float64]:
    h, w = int(lab_img.shape[0]), int(lab_img.shape[1])
    strip = max(4, min(16, min(h, w) // 20))
    top = lab_img[:strip, :, :].reshape(-1, 3)
    bottom = lab_img[h - strip :, :, :].reshape(-1, 3)
    left = lab_img[:, :strip, :].reshape(-1, 3)
    right = lab_img[:, w - strip :, :].reshape(-1, 3)
    border = np.vstack([top, bottom, left, right]).astype(np.float64)
    return np.median(border, axis=0)


def _merge_watershed_peaks(
    dist_map: NDArray[np.float32],
    comp_mask: NDArray[np.uint8],
    peak_ratio: float,
) -> list[tuple[int, int]]:
    max_val = float(np.max(dist_map))
    if max_val < 3.0:
        return []

    smoothed = cv2.GaussianBlur(dist_map, (5, 5), 0.8)
    dilated = cv2.dilate(smoothed, np.ones((7, 7), dtype=np.uint8))
    peak_thresh = max(2.5, peak_ratio * max_val)
    raw_peaks = ((smoothed >= dilated - 1e-5) & (smoothed >= peak_thresh) & (comp_mask > 0)).astype(
        np.uint8
    )

    num_p, _lbl, _stats, centroids = cv2.connectedComponentsWithStats(raw_peaks)
    candidates: list[tuple[float, int, int]] = []
    h, w = int(dist_map.shape[0]), int(dist_map.shape[1])
    for idx in range(1, int(num_p)):
        cx = max(0, min(w - 1, int(round(float(centroids[idx, 0])))))
        cy = max(0, min(h - 1, int(round(float(centroids[idx, 1])))))
        candidates.append((float(dist_map[cy, cx]), cx, cy))

    candidates.sort(reverse=True, key=lambda item: item[0])
    accepted: list[tuple[int, int]] = []
    for val_c, cx, cy in candidates:
        should_accept = True
        for ax, ay in accepted:
            line_len = max(2, int(math.ceil(math.hypot(cx - ax, cy - ay))))
            xs = np.linspace(ax, cx, num=line_len).astype(np.int32)
            ys = np.linspace(ay, cy, num=line_len).astype(np.int32)
            valley_min = float(np.min(dist_map[ys, xs]))
            min_peak = min(val_c, float(dist_map[ay, ax]))
            # Only keep distinct watershed seed if a clear neck/valley exists between centers
            if valley_min >= 0.82 * min_peak:
                should_accept = False
                break
        if should_accept:
            accepted.append((cx, cy))

    return accepted


def _merge_watershed_peaks_adaptive(
    dist_map: NDArray[np.float32],
    comp_mask: NDArray[np.uint8],
    peak_ratio: float,
    *,
    smooth_scale: float = 0.0,
    valley_ratio: float = 0.82,
    min_sep_factor: float = 0.0,
) -> list[tuple[int, int]]:
    max_val = float(np.max(dist_map))
    if max_val < 3.0:
        return []

    if smooth_scale > 0.0:
        sigma = max(1.2, min(4.0, max_val * smooth_scale))
        ksize = int(round(sigma * 3.0)) * 2 + 1
        smoothed = cv2.GaussianBlur(dist_map, (ksize, ksize), sigma)
        win = max(7, min(25, (int(round(max_val * 0.55)) | 1)))
        dilated = cv2.dilate(smoothed, np.ones((win, win), dtype=np.uint8))
        peak_thresh = max(3.5, peak_ratio * max_val)
    else:
        smoothed = cv2.GaussianBlur(dist_map, (5, 5), 0.8)
        dilated = cv2.dilate(smoothed, np.ones((7, 7), dtype=np.uint8))
        peak_thresh = max(2.5, peak_ratio * max_val)

    raw_peaks = ((smoothed >= dilated - 1e-5) & (smoothed >= peak_thresh) & (comp_mask > 0)).astype(
        np.uint8
    )

    num_p, _lbl, _stats, centroids = cv2.connectedComponentsWithStats(raw_peaks)
    candidates: list[tuple[float, int, int]] = []
    h, w = int(dist_map.shape[0]), int(dist_map.shape[1])
    score_map = smoothed if smooth_scale > 0.0 else dist_map
    for idx in range(1, int(num_p)):
        cx = max(0, min(w - 1, int(round(float(centroids[idx, 0])))))
        cy = max(0, min(h - 1, int(round(float(centroids[idx, 1])))))
        candidates.append((float(score_map[cy, cx]), cx, cy))

    candidates.sort(reverse=True, key=lambda item: item[0])
    accepted: list[tuple[int, int]] = []
    for val_c, cx, cy in candidates:
        should_accept = True
        for ax, ay in accepted:
            dist_eu = math.hypot(cx - ax, cy - ay)
            min_peak = min(val_c, float(score_map[ay, ax]))
            if min_sep_factor > 0.0 and dist_eu < max(6.0, min_sep_factor * min_peak):
                should_accept = False
                break
            line_len = max(2, int(math.ceil(dist_eu)))
            xs = np.linspace(ax, cx, num=line_len).astype(np.int32)
            ys = np.linspace(ay, cy, num=line_len).astype(np.int32)
            valley_min = float(np.min(score_map[ys, xs]))
            # Only keep distinct watershed seed if a clear neck/valley exists between centers
            if valley_min >= valley_ratio * min_peak:
                should_accept = False
                break
        if should_accept:
            accepted.append((cx, cy))

    return accepted


def analyze_particle_image(
    manifest: JobInputManifestItem,
    raw_bytes: bytes,
    *,
    max_pixels: int,
    parameters: dict[str, Any],
    timings_out: dict[str, float] | None = None,
) -> dict[str, Any]:
    actual_sha = hashlib.sha256(raw_bytes).hexdigest()
    if actual_sha.lower() != manifest.sha256.lower():
        raise ProcessingError(
            "INPUT_HASH_MISMATCH",
            f"Asset {manifest.asset_id} SHA-256 mismatch against job manifest",
            retryable=False,
        )

    t_dec0 = time.perf_counter()
    decoded = cv2.imdecode(np.frombuffer(raw_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    t_dec1 = time.perf_counter()
    if decoded is None or decoded.size == 0:
        raise ProcessingError(
            "INVALID_IMAGE_DECODE",
            f"Asset {manifest.asset_id} could not be decoded as a valid image",
            retryable=False,
        )

    orig_h, orig_w = int(decoded.shape[0]), int(decoded.shape[1])
    working = np.asarray(decoded, dtype=np.uint8)
    scale_factor = 1.0
    downscaled = False
    if orig_w * orig_h > max_pixels:
        scale_factor = (max_pixels / float(orig_w * orig_h)) ** 0.5
        new_w = max(1, int(round(orig_w * scale_factor)))
        new_h = max(1, int(round(orig_h * scale_factor)))
        working = np.asarray(
            cv2.resize(decoded, (new_w, new_h), interpolation=cv2.INTER_AREA),
            dtype=np.uint8,
        )
        downscaled = True

    work_h, work_w = int(working.shape[0]), int(working.shape[1])
    gray = cv2.cvtColor(working, cv2.COLOR_BGR2GRAY)
    mean_luminance = float(np.mean(gray))
    sharpness_score = float(np.var(cv2.Laplacian(gray, cv2.CV_64F)))
    t_prep1 = time.perf_counter()

    min_area = int(parameters.get("min_particle_area_px", 25))
    max_area = int(parameters.get("max_particle_area_px", 150000))
    peak_ratio = float(parameters.get("watershed_peak_ratio", 0.45))
    min_sharpness = float(parameters.get("min_sharpness_variance", 25.0))
    max_fg_fraction = float(parameters.get("max_foreground_fraction", 0.72))
    foreign_delta_e = float(parameters.get("foreign_min_color_delta_e", 22.0))
    foreign_aspect = float(parameters.get("foreign_min_aspect_ratio", 2.1))
    foreign_area_ratio = float(parameters.get("foreign_min_area_ratio", 1.5))
    raw_cal = parameters.get("calibration")
    calibration_cfg = raw_cal if isinstance(raw_cal, dict) else None

    quality_flags: list[str] = []
    abstention_reasons: list[str] = []

    if orig_w < 320 or orig_h < 240:
        quality_flags.append("low_resolution")
        abstention_reasons.append(
            f"Resolution {orig_w}x{orig_h} below 320x240 minimum for particle separation"
        )
    if mean_luminance < 35.0:
        quality_flags.append("underexposed")
        abstention_reasons.append(
            f"Mean luminance ({mean_luminance:.1f}) is severely underexposed (< 35.0)"
        )
    elif mean_luminance > 235.0:
        quality_flags.append("overexposed")
        abstention_reasons.append(
            f"Mean luminance ({mean_luminance:.1f}) is clipped/overexposed (> 235.0)"
        )
    if sharpness_score < min_sharpness:
        quality_flags.append("blur_warning")
        abstention_reasons.append(
            f"Sharpness variance ({sharpness_score:.1f}) below threshold ({min_sharpness:.1f})"
        )
    if downscaled:
        quality_flags.append("downscaled_for_memory_budget")

    blurred_bgr = cv2.GaussianBlur(working, (3, 3), 0.6)
    lab_img = cv2.cvtColor(blurred_bgr, cv2.COLOR_BGR2Lab).astype(np.float64)
    bg_lab = _estimate_border_background_lab(lab_img)
    delta_e_map = np.sqrt(np.sum((lab_img - bg_lab[None, None, :]) ** 2, axis=2))

    # P60 reversible segmentation strategy: preserve border_lab_v1 for uniform studio trays
    # and switch to bimodal smoothed Otsu when objects occupy frame borders or image is monochrome.
    requested_mode = str(parameters.get("_segmentation_mode", "adaptive_bimodal_v2"))
    strip = max(4, min(16, min(work_h, work_w) // 20))
    border_l = np.concatenate(
        [
            lab_img[:strip, :, 0].ravel(),
            lab_img[work_h - strip :, :, 0].ravel(),
            lab_img[:, :strip, 0].ravel(),
            lab_img[:, work_w - strip :, 0].ravel(),
        ]
    )
    border_l_std = float(np.std(border_l))
    use_bimodal_fg = requested_mode == "adaptive_bimodal_v2" and border_l_std >= 12.0
    strategy_used = "border_lab_v1"

    fg_fraction = 0.0
    fg_mask = np.zeros((work_h, work_w), dtype=np.uint8)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    if use_bimodal_fg:
        strategy_used = "adaptive_bimodal_v2"
        gray_smooth = cv2.GaussianBlur(gray, (5, 5), 1.0)
        _otsu_gray, bin_mask = cv2.threshold(
            gray_smooth, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU
        )
        if float(np.count_nonzero(bin_mask)) / float(work_w * work_h) > 0.60:
            bin_mask = cv2.bitwise_not(bin_mask)
        fg_open = cv2.morphologyEx(bin_mask, cv2.MORPH_OPEN, kernel)
        fg_mask = np.asarray(cv2.morphologyEx(fg_open, cv2.MORPH_CLOSE, kernel), dtype=np.uint8)
        fg_fraction = float(np.count_nonzero(fg_mask)) / float(work_w * work_h)
    else:
        # Avoid segmenting background noise when tray contains no high-contrast objects;
        # require >= min_area foreground pixels so sparse trays (<2% area) still run.
        if int(np.count_nonzero(delta_e_map >= 10.0)) >= min_area:
            u8_delta = np.clip(delta_e_map * 2.5, 0, 255).astype(np.uint8)
            otsu_t, _ = cv2.threshold(u8_delta, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            eff_t = max(28, int(otsu_t))
            raw_fg = ((u8_delta >= eff_t) & (delta_e_map >= 10.0)).astype(np.uint8) * 255
            fg_open = cv2.morphologyEx(raw_fg, cv2.MORPH_OPEN, kernel)
            fg_mask = np.asarray(cv2.morphologyEx(fg_open, cv2.MORPH_CLOSE, kernel), dtype=np.uint8)
            fg_fraction = float(np.count_nonzero(fg_mask)) / float(work_w * work_h)

    if fg_fraction > max_fg_fraction:
        quality_flags.append("dense_occluded_pile")
        abstention_reasons.append(
            f"Foreground coverage ({fg_fraction:.2f}) exceeds limit ({max_fg_fraction:.2f})"
        )

    num_cc_check, _l_chk, cc_stats_chk, _c_chk = cv2.connectedComponentsWithStats(fg_mask)
    if num_cc_check > 1:
        largest_cc = max(
            int(cc_stats_chk[i, cv2.CC_STAT_AREA]) for i in range(1, int(num_cc_check))
        )
        if float(largest_cc) / float(work_w * work_h) > 0.15:
            quality_flags.append("dense_occluded_pile")
            abstention_reasons.append(
                "Contiguous foreground heap (>15% of frame) cannot be reliably separated"
            )

    if abstention_reasons:
        t_inf_abstain = time.perf_counter()
        if timings_out is not None:
            timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
            timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
            timings_out["inference"] = round(max(0.0, (t_inf_abstain - t_prep1) * 1000.0), 3)
        return {
            "asset_id": manifest.asset_id,
            "sha256": actual_sha,
            "original_dimensions_px": {"width": orig_w, "height": orig_h},
            "mean_luminance": round(mean_luminance, 2),
            "sharpness_score": round(sharpness_score, 2),
            "foreground_fraction": round(fg_fraction, 4),
            "quality_flags": sorted(set(quality_flags)),
            "abstained": True,
            "abstention_reasons": abstention_reasons,
            "visible_particle_count": 0,
            "granular_particle_count": 0,
            "foreign_object_count": 0,
            "watershed_split_count": 0,
            "border_touching_count": 0,
            "coordinate_space": "pixel",
            "segmentation_strategy": strategy_used,
            "instances": [],
        }

    # Build instance labels from foreground connected components & valley-checked distance peaks
    num_cc, cc_labels, cc_stats, _cc_centroids = cv2.connectedComponentsWithStats(fg_mask)
    next_marker = 2
    watershed_split_count = 0

    if use_bimodal_fg:
        # P60 zero-leakage Euclidean Voronoi split inside large touching foreground components only
        valid_areas = [
            int(cc_stats[i, cv2.CC_STAT_AREA])
            for i in range(1, int(num_cc))
            if int(cc_stats[i, cv2.CC_STAT_AREA]) >= min_area
        ]
        median_cc_area = float(np.median(valid_areas)) if valid_areas else float(min_area)
        ws_labels = np.zeros((work_h, work_w), dtype=np.int32)
        for cc_idx in range(1, int(num_cc)):
            comp_area = int(cc_stats[cc_idx, cv2.CC_STAT_AREA])
            if comp_area < min_area or comp_area > max_area:
                continue
            x = int(cc_stats[cc_idx, cv2.CC_STAT_LEFT])
            y = int(cc_stats[cc_idx, cv2.CC_STAT_TOP])
            w = int(cc_stats[cc_idx, cv2.CC_STAT_WIDTH])
            h = int(cc_stats[cc_idx, cv2.CC_STAT_HEIGHT])
            sub_bool = cc_labels[y : y + h, x : x + w] == cc_idx
            if comp_area <= 1.5 * median_cc_area:
                ws_labels[y : y + h, x : x + w][sub_bool] = next_marker
                next_marker += 1
                continue

            sub_mask = sub_bool.astype(np.uint8) * 255
            dist_sub = cv2.distanceTransform(sub_mask, cv2.DIST_L2, 5)
            peaks = _merge_watershed_peaks_adaptive(
                dist_sub,
                sub_mask,
                peak_ratio,
                smooth_scale=0.14,
                valley_ratio=0.72,
                min_sep_factor=0.80,
            )
            if len(peaks) <= 1:
                ws_labels[y : y + h, x : x + w][sub_bool] = next_marker
                next_marker += 1
            else:
                watershed_split_count += 1
                yy, xx = np.nonzero(sub_bool)
                pts = np.stack([xx, yy], axis=1).astype(np.float32)
                pks = np.asarray(peaks, dtype=np.float32)
                d2 = np.sum((pts[:, None, :] - pks[None, :, :]) ** 2, axis=2)
                assign = np.argmin(d2, axis=1)
                for p_i in range(len(peaks)):
                    sel = assign == p_i
                    if not np.any(sel):
                        continue
                    ws_labels[y + yy[sel], x + xx[sel]] = next_marker
                    next_marker += 1
    else:
        markers = np.zeros((work_h, work_w), dtype=np.int32)
        sure_bg = cv2.dilate(fg_mask, np.ones((5, 5), dtype=np.uint8), iterations=1) == 0
        markers[sure_bg] = 1
        for cc_idx in range(1, int(num_cc)):
            comp_area = int(cc_stats[cc_idx, cv2.CC_STAT_AREA])
            if comp_area < max(8, min_area // 2):
                continue
            x = int(cc_stats[cc_idx, cv2.CC_STAT_LEFT])
            y = int(cc_stats[cc_idx, cv2.CC_STAT_TOP])
            w = int(cc_stats[cc_idx, cv2.CC_STAT_WIDTH])
            h = int(cc_stats[cc_idx, cv2.CC_STAT_HEIGHT])

            sub_mask = (cc_labels[y : y + h, x : x + w] == cc_idx).astype(np.uint8) * 255
            dist_sub = cv2.distanceTransform(sub_mask, cv2.DIST_L2, 5)
            peaks = _merge_watershed_peaks(dist_sub, sub_mask, peak_ratio)

            if len(peaks) <= 1:
                # Single seed placed inside eroded core or peak
                eroded = (dist_sub >= max(1.0, 0.45 * float(np.max(dist_sub)))) & (sub_mask > 0)
                if not np.any(eroded):
                    eroded = sub_mask > 0
                markers[y : y + h, x : x + w][eroded] = next_marker
                next_marker += 1
            else:
                watershed_split_count += 1
                for px, py in peaks:
                    cv2.circle(markers[y : y + h, x : x + w], (px, py), 2, next_marker, -1)
                    next_marker += 1

        ws_labels = cv2.watershed(blurred_bgr.copy(), markers.copy())

    raw_instances: list[dict[str, Any]] = []
    border_touching_count = 0

    inv_scale = (1.0 / scale_factor) if downscaled and scale_factor > 0 else 1.0
    min_area_work = (
        max(4, int(round(float(min_area) * (scale_factor**2)))) if downscaled else min_area
    )
    max_area_work = (
        max(min_area_work + 1, int(round(float(max_area) * (scale_factor**2))))
        if downscaled
        else max_area
    )

    label_slices = ndimage.find_objects(ws_labels)
    for label_id in range(2, next_marker):
        slice_idx = label_id - 1
        if slice_idx < 0 or slice_idx >= len(label_slices):
            continue
        sl = label_slices[slice_idx]
        if sl is None:
            continue
        sl_y, sl_x = sl[0], sl[1]
        off_y, off_x = int(sl_y.start), int(sl_x.start)
        inst_mask = (ws_labels[sl_y, sl_x] == label_id).astype(np.uint8) * 255
        area_px = int(cv2.countNonZero(inst_mask))
        if area_px < min_area_work or area_px > max_area_work:
            continue

        contours, _ = cv2.findContours(inst_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        cnt = max(contours, key=cv2.contourArea)
        perim_px = max(1.0, float(cv2.arcLength(cnt, True)))
        bx_s, by_s, bw, bh = cv2.boundingRect(cnt)
        bx, by = bx_s + off_x, by_s + off_y
        border_touch = bx <= 1 or by <= 1 or (bx + bw) >= work_w - 1 or (by + bh) >= work_h - 1
        if border_touch:
            border_touching_count += 1

        rect = cv2.minAreaRect(cnt)
        side_a, side_b = float(rect[1][0]), float(rect[1][1])
        major_px = max(side_a, side_b, 1.0)
        minor_px = max(min(side_a, side_b), 1.0)
        aspect_ratio = major_px / minor_px
        hull = cv2.convexHull(cnt)
        hull_area = max(1.0, float(cv2.contourArea(hull)))
        solidity = min(1.0, float(area_px) / hull_area)
        circularity = min(1.0, (4.0 * math.pi * float(area_px)) / (perim_px * perim_px))
        eq_diam_px = 2.0 * math.sqrt(float(area_px) / math.pi)

        moments = cv2.moments(cnt)
        if moments["m00"] > 0:
            cx = float(moments["m10"] / moments["m00"]) + off_x
            cy = float(moments["m01"] / moments["m00"]) + off_y
        else:
            cx = bx + bw * 0.5
            cy = by + bh * 0.5

        inst_pixels_bgr = working[sl_y, sl_x][inst_mask > 0]
        inst_pixels_lab = lab_img[sl_y, sl_x][inst_mask > 0]
        mean_bgr = np.mean(inst_pixels_bgr, axis=0)
        mean_lab = np.mean(inst_pixels_lab, axis=0)

        approx = cv2.approxPolyDP(cnt, max(1.0, 0.015 * perim_px), True)
        pts = approx.reshape(-1, 2)
        if len(pts) > 16:
            step = max(1, len(pts) // 16)
            pts = pts[::step][:16]
        contour_polygon = [
            [
                int(round(float(pt[0] + off_x) * inv_scale)),
                int(round(float(pt[1] + off_y) * inv_scale)),
            ]
            for pt in pts
        ]

        orig_area_px = max(1, int(round(float(area_px) * (inv_scale**2))))
        orig_perim_px = perim_px * inv_scale
        orig_eq_diam_px = eq_diam_px * inv_scale
        orig_major_px = major_px * inv_scale
        orig_minor_px = minor_px * inv_scale
        orig_cx = cx * inv_scale
        orig_cy = cy * inv_scale

        entry: dict[str, Any] = {
            "instance_id": f"pt_{len(raw_instances) + 1}",
            "area_px": orig_area_px,
            "perimeter_px": round(orig_perim_px, 2),
            "equivalent_diameter_px": round(orig_eq_diam_px, 2),
            "major_axis_px": round(orig_major_px, 2),
            "minor_axis_px": round(orig_minor_px, 2),
            "aspect_ratio": round(aspect_ratio, 3),
            "circularity": round(circularity, 3),
            "solidity": round(solidity, 3),
            "border_touching": border_touch,
            "bbox_px": {
                "x": int(round(bx * inv_scale)),
                "y": int(round(by * inv_scale)),
                "width": max(1, int(round(bw * inv_scale))),
                "height": max(1, int(round(bh * inv_scale))),
            },
            "centroid_px": {"x": round(orig_cx, 2), "y": round(orig_cy, 2)},
            "contour_polygon_px": contour_polygon,
            "mean_rgb": {
                "r": round(float(mean_bgr[2]), 1),
                "g": round(float(mean_bgr[1]), 1),
                "b": round(float(mean_bgr[0]), 1),
            },
            "_mean_lab": [float(mean_lab[0]), float(mean_lab[1]), float(mean_lab[2])],
        }
        raw_instances.append(entry)

    coordinate_space = "pixel"
    foreign_count = 0
    granular_count = 0

    if raw_instances:
        labs = np.array([inst["_mean_lab"] for inst in raw_instances], dtype=np.float64)
        median_lab = np.median(labs, axis=0)
        median_area = float(np.median([float(inst["area_px"]) for inst in raw_instances]))
    else:
        median_lab = np.zeros(3, dtype=np.float64)
        median_area = 1.0

    has_planar_cal, cal_refusal_reason, valid_calibration_cfg = (
        validate_runtime_calibration_payload(calibration_cfg)
    )
    active_calibration = valid_calibration_cfg if has_planar_cal else None
    if calibration_cfg is not None and not has_planar_cal and cal_refusal_reason:
        quality_flags.append(f"calibration_refused:{cal_refusal_reason}")

    clean_instances: list[dict[str, Any]] = []
    for inst in raw_instances:
        lab_vec = np.array(inst.pop("_mean_lab"), dtype=np.float64)
        delta_e = float(np.linalg.norm(lab_vec - median_lab))
        area_ratio = float(inst["area_px"]) / max(1.0, median_area)
        is_foreign = delta_e >= foreign_delta_e or (
            float(inst["aspect_ratio"]) >= foreign_aspect and area_ratio >= foreign_area_ratio
        )
        inst["class_label"] = "foreign_object" if is_foreign else "granular_particle"
        inst["foreign_score_features"] = {
            "lab_delta_e_from_median": round(delta_e, 2),
            "area_ratio_to_median": round(area_ratio, 3),
            "aspect_ratio": inst["aspect_ratio"],
        }
        if is_foreign:
            foreign_count += 1
        else:
            granular_count += 1

        if has_planar_cal and active_calibration is not None:
            cx_f = float(inst["centroid_px"]["x"])
            cy_f = float(inst["centroid_px"]["y"])
            eq_d = float(inst["equivalent_diameter_px"])
            meas_d = measure_planar_distance(
                (cx_f - eq_d * 0.5, cy_f),
                (cx_f + eq_d * 0.5, cy_f),
                calibration=active_calibration,
            )
            if meas_d["coordinate_space"] == "planar_mm":
                coordinate_space = "planar_mm"
                d_mm = float(meas_d["value"])
                inst["equivalent_diameter_mm"] = round(d_mm, 3)
                inst["equivalent_diameter_uncertainty_mm"] = meas_d["uncertainty"][
                    "abs_uncertainty"
                ]
                inst["area_mm2"] = round(math.pi * (d_mm * 0.5) ** 2, 3)

        clean_instances.append(inst)

    if raw_instances and (float(border_touching_count) / float(len(raw_instances))) > 0.25:
        quality_flags.append("high_border_touching_fraction")
    if watershed_split_count > 0:
        quality_flags.append("touching_particles_separated_via_watershed")

    t_inf1 = time.perf_counter()
    if timings_out is not None:
        timings_out["decode"] = round(max(0.0, (t_dec1 - t_dec0) * 1000.0), 3)
        timings_out["preprocess"] = round(max(0.0, (t_prep1 - t_dec1) * 1000.0), 3)
        timings_out["inference"] = round(max(0.0, (t_inf1 - t_prep1) * 1000.0), 3)

    return {
        "asset_id": manifest.asset_id,
        "sha256": actual_sha,
        "original_dimensions_px": {"width": orig_w, "height": orig_h},
        "mean_luminance": round(mean_luminance, 2),
        "sharpness_score": round(sharpness_score, 2),
        "foreground_fraction": round(fg_fraction, 4),
        "quality_flags": sorted(set(quality_flags)),
        "abstained": False,
        "abstention_reasons": [],
        "visible_particle_count": len(clean_instances),
        "granular_particle_count": granular_count,
        "foreign_object_count": foreign_count,
        "watershed_split_count": watershed_split_count,
        "border_touching_count": border_touching_count,
        "coordinate_space": coordinate_space,
        "segmentation_strategy": strategy_used,
        "instances": clean_instances[:200],
    }


def run_particle_inspection(
    inputs: list[tuple[JobInputManifestItem, bytes]],
    parameters: dict[str, Any],
    *,
    max_pixels: int,
    worker_id: str,
    progress_cb: Callable[[str, int], None] | None = None,
) -> AnalysisResultEnvelope:
    if not inputs:
        raise ProcessingError(
            "MISSING_JOB_INPUTS",
            "particle-inspection requires at least one image input",
            retryable=False,
        )

    started = time.perf_counter()
    items: list[dict[str, Any]] = []
    all_flags: set[str] = set()
    all_diams_px: list[float] = []
    all_diams_mm: list[float] = []
    all_circularity: list[float] = []
    all_aspect_ratios: list[float] = []
    all_solidity: list[float] = []
    all_abstention_reasons: list[str] = []
    detections_summary: list[dict[str, Any]] = []
    instance_masks_summary: list[dict[str, Any]] = []
    total = len(inputs)

    for idx, (manifest, raw_bytes) in enumerate(inputs):
        if progress_cb is not None:
            pct = min(90, max(15, int(((idx + 0.5) / total) * 80)))
            progress_cb(f"inspecting_particles_{idx + 1}_of_{total}", pct)

        if not manifest.mime_type.startswith("image/"):
            raise ProcessingError(
                "UNSUPPORTED_INPUT_MIME",
                f"particle-inspection supports image/* inputs only (got {manifest.mime_type})",
                retryable=False,
            )

        res = analyze_particle_image(
            manifest,
            raw_bytes,
            max_pixels=max_pixels,
            parameters=parameters,
        )
        items.append(res)
        all_flags.update(res["quality_flags"])
        for reason in res.get("abstention_reasons", []):
            if reason not in all_abstention_reasons:
                all_abstention_reasons.append(str(reason))
        for inst in res["instances"]:
            all_diams_px.append(float(inst["equivalent_diameter_px"]))
            if "equivalent_diameter_mm" in inst:
                all_diams_mm.append(float(inst["equivalent_diameter_mm"]))
            all_circularity.append(float(inst["circularity"]))
            all_aspect_ratios.append(float(inst["aspect_ratio"]))
            all_solidity.append(float(inst["solidity"]))
            if len(detections_summary) < 100:
                det_entry: dict[str, Any] = {
                    "asset_id": res["asset_id"],
                    "instance_id": inst["instance_id"],
                    "class_label": inst["class_label"],
                    "bbox_px": inst["bbox_px"],
                    "centroid_px": inst["centroid_px"],
                    "area_px": inst["area_px"],
                    "equivalent_diameter_px": inst["equivalent_diameter_px"],
                    "confidence_basis": {
                        "method": "classical_watershed_lab_delta_e",
                        "is_calibrated_probability": False,
                        "foreign_score_features": inst.get("foreign_score_features"),
                    },
                }
                if "equivalent_diameter_mm" in inst:
                    det_entry["equivalent_diameter_mm"] = inst["equivalent_diameter_mm"]
                    det_entry["equivalent_diameter_uncertainty_mm"] = inst.get(
                        "equivalent_diameter_uncertainty_mm"
                    )
                    det_entry["area_mm2"] = inst.get("area_mm2")
                detections_summary.append(det_entry)
            if len(instance_masks_summary) < 100:
                instance_masks_summary.append(
                    {
                        "asset_id": res["asset_id"],
                        "instance_id": inst["instance_id"],
                        "class_label": inst["class_label"],
                        "bbox_px": inst["bbox_px"],
                        "area_px": inst["area_px"],
                        "contour_polygon_px": inst.get("contour_polygon_px", []),
                    }
                )

    any_abstained = any(bool(item["abstained"]) for item in items)
    all_abstained = all(bool(item["abstained"]) for item in items)
    total_particles = sum(int(item["visible_particle_count"]) for item in items)
    total_foreign = sum(int(item["foreign_object_count"]) for item in items)
    total_granular = sum(int(item["granular_particle_count"]) for item in items)
    total_border_touching = sum(int(item["border_touching_count"]) for item in items)
    total_watershed_splits = sum(int(item["watershed_split_count"]) for item in items)

    if all_abstained:
        overall_status = "insufficient_evidence"
    elif any_abstained or "high_border_touching_fraction" in all_flags:
        overall_status = "partial"
    else:
        overall_status = "complete"

    all_planar = bool(items) and all(item["coordinate_space"] == "planar_mm" for item in items)
    coord_space = "planar_mm" if all_planar and not all_abstained else "pixel"

    size_distribution: dict[str, Any] = {
        "unit": "mm" if coord_space == "planar_mm" and all_diams_mm else "px",
        "count": len(all_diams_px),
        "equivalent_diameter_px": (
            {
                "median": round(float(np.median(all_diams_px)), 2),
                "p10": round(float(np.percentile(all_diams_px, 10)), 2),
                "p90": round(float(np.percentile(all_diams_px, 90)), 2),
                "mean": round(float(np.mean(all_diams_px)), 2),
                "std": round(float(np.std(all_diams_px)), 2),
            }
            if all_diams_px
            else None
        ),
        "equivalent_diameter_mm": (
            {
                "median": round(float(np.median(all_diams_mm)), 3),
                "p10": round(float(np.percentile(all_diams_mm, 10)), 3),
                "p90": round(float(np.percentile(all_diams_mm, 90)), 3),
                "mean": round(float(np.mean(all_diams_mm)), 3),
                "std": round(float(np.std(all_diams_mm)), 3),
            }
            if all_diams_mm and coord_space == "planar_mm"
            else None
        ),
    }

    shape_statistics: dict[str, Any] = {
        "count": len(all_circularity),
        "granular_particle_count": total_granular,
        "foreign_object_count": total_foreign,
        "border_touching_count": total_border_touching,
        "watershed_split_count": total_watershed_splits,
        "circularity": (
            {
                "mean": round(float(np.mean(all_circularity)), 3),
                "median": round(float(np.median(all_circularity)), 3),
                "min": round(float(np.min(all_circularity)), 3),
                "max": round(float(np.max(all_circularity)), 3),
                "std": round(float(np.std(all_circularity)), 3),
            }
            if all_circularity
            else None
        ),
        "aspect_ratio": (
            {
                "mean": round(float(np.mean(all_aspect_ratios)), 3),
                "median": round(float(np.median(all_aspect_ratios)), 3),
                "p90": round(float(np.percentile(all_aspect_ratios, 90)), 3),
                "max": round(float(np.max(all_aspect_ratios)), 3),
            }
            if all_aspect_ratios
            else None
        ),
        "solidity": (
            {
                "mean": round(float(np.mean(all_solidity)), 3),
                "median": round(float(np.median(all_solidity)), 3),
                "min": round(float(np.min(all_solidity)), 3),
            }
            if all_solidity
            else None
        ),
    }

    elapsed_ms = round((time.perf_counter() - started) * 1000.0, 2)
    caps = detect_runtime_capabilities()

    limitations = [
        (
            "Visible 2D surface grains only; occluded or stacked beneath-surface particles "
            "cannot be counted."
        ),
        "No chemical composition, mineral identity, weight, mass, or purity by mass is inferred.",
    ]
    if coord_space == "pixel":
        limitations.append(
            "No active planar calibration applied; dimensions are strictly pixel-space estimates."
        )
    else:
        limitations.append(
            "Calibrated planar dimensions assume single-layer co-planarity with the ref plane."
        )

    raw_cal_cfg = parameters.get("calibration")
    has_planar_header, cal_refusal, valid_cal_header = validate_runtime_calibration_payload(
        raw_cal_cfg if isinstance(raw_cal_cfg, dict) else None
    )

    sample_meta_raw = parameters.get("sample_metadata")
    sample_ident = sample_meta_raw if isinstance(sample_meta_raw, dict) else None

    observed_evidence = [
        {
            "asset_id": item["asset_id"],
            "sha256": item["sha256"],
            "original_dimensions_px": item["original_dimensions_px"],
            "mean_luminance": item["mean_luminance"],
            "sharpness_score": item["sharpness_score"],
            "quality_flags": item["quality_flags"],
        }
        for item in items
    ]

    calibrated_physical_summary: dict[str, Any]
    if coord_space == "planar_mm" and valid_cal_header is not None:
        calibrated_physical_summary = {
            "is_calibrated_physical": True,
            "measurement_unit": "mm",
            "calibration_profile_id": valid_cal_header.get("calibration_profile_id"),
            "calibration_version": valid_cal_header.get("calibration_version"),
            "size_distribution_mm": size_distribution["equivalent_diameter_mm"],
            "uncertainty": valid_cal_header.get("uncertainty"),
            "note": "Co-planar physical scale verified against registered calibration profile.",
        }
    else:
        calibrated_physical_summary = {
            "is_calibrated_physical": False,
            "measurement_unit": "px_uncalibrated",
            "calibration_profile_id": None,
            "reason": cal_refusal or "No active planar calibration profile attached",
            "note": "Pixel-space estimates only; never treat uncalibrated pixels as physical mm.",
        }

    return AnalysisResultEnvelope(
        schema_version="1.0",
        status=overall_status,  # type: ignore[arg-type]
        payload={
            "coordinate_space": coord_space,
            "evidence_category": "detected_segmented",
            "abstained": all_abstained,
            "abstention_reasons": all_abstention_reasons,
            "visible_particle_count": total_particles,
            "granular_particle_count": total_granular,
            "foreign_object_count": total_foreign,
            "size_distribution": size_distribution,
            "shape_statistics": shape_statistics,
            "detections": detections_summary,
            "instance_masks": instance_masks_summary,
            "confidence_summary": {
                "method": "classical_watershed_lab_delta_e",
                "is_calibrated_probability": False,
                "calibration_applied": coord_space == "planar_mm",
                "uncertainty_note": (
                    "Deterministic watershed + Delta-E heuristic; human review required "
                    "for foreign objects and touching clusters."
                ),
            },
            "evidence_taxonomy": {
                "observed": observed_evidence,
                "model_derived": {
                    "visible_particle_count": total_particles,
                    "granular_particle_count": total_granular,
                    "foreign_object_count": total_foreign,
                    "size_distribution_px": size_distribution["equivalent_diameter_px"],
                    "shape_statistics": shape_statistics,
                    "abstained": all_abstained,
                    "abstention_reasons": all_abstention_reasons,
                },
                "calibrated_physical": calibrated_physical_summary,
            },
            "sample_identification": sample_ident,
            "calibration_provenance": {
                "measurement_coordinate_system": (
                    "calibrated_planar" if coord_space == "planar_mm" else "pixel_space"
                ),
                "calibration_profile_id": (
                    valid_cal_header.get("calibration_profile_id")
                    if has_planar_header and valid_cal_header is not None
                    else None
                ),
                "unsupported_coordinate_systems": ["reconstructed_3d"],
            },
            "items": items,
        },
        quality={
            "flags": sorted(all_flags),
            "input_count": len(items),
            "abstained_input_count": sum(1 for item in items if bool(item["abstained"])),
        },
        limitations=limitations,
        execution={
            "algorithm_version": "opencv-particle-watershed-0.1",
            "adapter": "opencv_particle_watershed",
            "runtime": "python",
            "python_version": caps.python_version,
            "opencv_version": caps.opencv_version,
            "active_provider": "CPUExecutionProvider",
            "worker_id": worker_id,
            "elapsed_ms": elapsed_ms,
            "peak_rss_mb": get_process_rss_mb(),
        },
    )
