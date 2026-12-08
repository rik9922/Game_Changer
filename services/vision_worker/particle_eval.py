from __future__ import annotations

import hashlib
import math
import statistics
import time
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

from vision_worker.contracts import JobInputManifestItem
from vision_worker.particle_inspection import analyze_particle_image


def generate_synthetic_particle_scene(
    *,
    seed: int,
    scenario: str,
    width: int = 640,
    height: int = 480,
) -> tuple[NDArray[np.uint8], dict[str, Any]]:
    """Generate a deterministic synthetic particle tray scene with ground-truth instances.

    NOTE: Synthetic data is strictly for algorithm debugging and CI verification,
    never a substitute for independent real-world holdout captures.
    """
    rng = np.random.default_rng(seed)

    if scenario == "dense_pile":
        img = np.full((height, width, 3), 210, dtype=np.uint8)
        cv2.circle(img, (width // 2, height // 2), int(min(width, height) * 0.45), (50, 55, 60), -1)
        noise = rng.integers(-8, 9, size=img.shape, dtype=np.int16)
        img = np.clip(img.astype(np.int16) + noise, 0, 255).astype(np.uint8)
        return img, {
            "scenario": scenario,
            "expect_abstain": True,
            "true_total_count": 0,
            "true_foreign_count": 0,
            "gt_masks": [],
            "gt_foreign_indices": [],
        }

    # Matte light tray with subtle uneven lighting gradient (205..230 luminance)
    yy, xx = np.mgrid[0:height, 0:width]
    bg_luma = 212.0 + (0.015 if scenario != "varied_lighting" else 0.03) * (xx - width * 0.5)
    img_f = np.stack([bg_luma, bg_luma + 2.0, bg_luma + 4.0], axis=-1)
    if scenario == "varied_lighting":
        img_f *= 0.72  # dimmer ambient illumination still within qualified envelope
    img = np.clip(img_f, 0, 255).astype(np.uint8)

    gt_masks: list[NDArray[np.uint8]] = []
    gt_foreign_indices: list[int] = []
    placed_centers: list[tuple[float, float, float]] = []

    if scenario == "touching_watershed":
        # Explicit touching pairs with clean necks + separated grains + foreign grain
        pairs = [
            ((150, 140), (174, 140), 14),
            ((360, 150), (385, 162), 14),
            ((220, 320), (245, 320), 14),
        ]
        for p1, p2, rad in pairs:
            for cx, cy in (p1, p2):
                col = (55, 58, 65)
                cv2.circle(img, (cx, cy), rad, col, -1)
                m = np.zeros((height, width), dtype=np.uint8)
                cv2.circle(m, (cx, cy), rad, 255, -1)
                gt_masks.append(m)
                placed_centers.append((float(cx), float(cy), float(rad + 4)))

        singles = [(100, 340), (490, 130), (500, 310), (340, 370), (140, 240)]
        for cx, cy in singles:
            cv2.circle(img, (cx, cy), 13, (58, 60, 66), -1)
            m = np.zeros((height, width), dtype=np.uint8)
            cv2.circle(m, (cx, cy), 13, 255, -1)
            gt_masks.append(m)
            placed_centers.append((float(cx), float(cy), 18.0))
    else:
        target_granular = int(rng.integers(14, 21))
        for _ in range(target_granular * 8):
            if len(gt_masks) >= target_granular:
                break
            rad = int(rng.integers(11, 15))
            cx = int(rng.integers(45, width - 45))
            cy = int(rng.integers(45, height - 45))
            if any(math.hypot(cx - px, cy - py) < (rad + pr + 8) for px, py, pr in placed_centers):
                continue
            tone = int(rng.integers(48, 72))
            cv2.ellipse(
                img,
                (cx, cy),
                (rad, max(9, int(rad * 0.88))),
                float(rng.uniform(0, 180)),
                0,
                360,
                (tone, tone + 4, tone + 8),
                -1,
            )
            m = np.zeros((height, width), dtype=np.uint8)
            cv2.circle(m, (cx, cy), rad, 255, -1)
            gt_masks.append(m)
            placed_centers.append((float(cx), float(cy), float(rad + 4)))

    # Place 1 visually distinguishable high-contrast foreign grain
    foreign_count = 1 if (seed % 5 != 0 or scenario == "touching_watershed") else 0
    for _ in range(40):
        if len(gt_foreign_indices) >= foreign_count:
            break
        fx = int(rng.integers(70, width - 70))
        fy = int(rng.integers(70, height - 70))
        if any(math.hypot(fx - px, fy - py) < (32.0 + pr) for px, py, pr in placed_centers):
            continue
        angle = float(rng.uniform(0, 180))
        cv2.ellipse(img, (fx, fy), (22, 7), angle, 0, 360, (25, 110, 195), -1)
        m = np.zeros((height, width), dtype=np.uint8)
        cv2.ellipse(m, (fx, fy), (22, 7), angle, 0, 360, 255, -1)
        gt_foreign_indices.append(len(gt_masks))
        gt_masks.append(m)

    if scenario == "blur_out_of_scope":
        img = np.asarray(cv2.GaussianBlur(img, (35, 35), 11.0), dtype=np.uint8)
        return img, {
            "scenario": scenario,
            "expect_abstain": True,
            "true_total_count": 0,
            "true_foreign_count": 0,
            "gt_masks": [],
            "gt_foreign_indices": [],
        }

    return img, {
        "scenario": scenario,
        "expect_abstain": False,
        "true_total_count": len(gt_masks),
        "true_foreign_count": len(gt_foreign_indices),
        "gt_masks": gt_masks,
        "gt_foreign_indices": gt_foreign_indices,
    }


def evaluate_synthetic_particle_batches() -> dict[str, Any]:
    """Run stratified batch-level evaluation across controlled and out-of-scope scenes."""
    batches: list[tuple[str, str, list[int]]] = [
        ("batch_01_clean", "clean_separated", [101, 102, 103, 104]),
        ("batch_02_touching", "touching_watershed", [201, 202, 203, 204]),
        ("batch_03_lighting", "varied_lighting", [301, 302, 303, 304]),
        ("batch_04_abstention", "blur_out_of_scope", [401, 402]),
        ("batch_04_abstention", "dense_pile", [403, 404]),
    ]

    qualified_abs_rel_errors_pct: list[float] = []
    qualified_abs_errors: list[int] = []
    iou_scores: list[float] = []
    tp = 0
    fp = 0
    fn = 0
    valid_or_abstained = 0
    total_images = 0
    abstained_negative_correct = 0
    negative_total = 0
    latencies_ms: list[float] = []
    stratified: dict[str, dict[str, Any]] = {}

    for batch_id, scenario, seeds in batches:
        batch_rel_errs: list[float] = []
        batch_abstains = 0
        for seed in seeds:
            total_images += 1
            img, gt = generate_synthetic_particle_scene(seed=seed, scenario=scenario)
            ok, png = cv2.imencode(".png", img)
            assert ok
            raw = png.tobytes()
            manifest = JobInputManifestItem(
                asset_id=f"syn_{scenario}_{seed}",
                sha256=hashlib.sha256(raw).hexdigest(),
                mime_type="image/png",
                byte_size=len(raw),
            )

            t0 = time.perf_counter()
            res = analyze_particle_image(manifest, raw, max_pixels=25_000_000, parameters={})
            latencies_ms.append((time.perf_counter() - t0) * 1000.0)

            if gt["expect_abstain"]:
                negative_total += 1
                if res["abstained"]:
                    abstained_negative_correct += 1
                    valid_or_abstained += 1
                    batch_abstains += 1
                continue

            if res["abstained"]:
                continue

            valid_or_abstained += 1
            pred_count = int(res["visible_particle_count"])
            true_count = int(gt["true_total_count"])
            abs_err = abs(pred_count - true_count)
            rel_err_pct = (abs_err / max(1, true_count)) * 100.0
            qualified_abs_errors.append(abs_err)
            qualified_abs_rel_errors_pct.append(rel_err_pct)
            batch_rel_errs.append(rel_err_pct)

            # Match predicted instances against ground truth masks by centroid distance & bbox IoU
            gt_masks: list[NDArray[np.uint8]] = gt["gt_masks"]
            gt_foreign_set = set(int(i) for i in gt["gt_foreign_indices"])
            pred_instances: list[dict[str, Any]] = res["instances"]

            matched_preds: set[int] = set()
            for gt_idx, gt_mask in enumerate(gt_masks):
                gy, gx = np.nonzero(gt_mask)
                if len(gx) == 0:
                    continue
                gx_c, gy_c = float(np.mean(gx)), float(np.mean(gy))
                best_pred_idx = -1
                best_dist = 20.0
                for p_idx, p_inst in enumerate(pred_instances):
                    if p_idx in matched_preds:
                        continue
                    d = math.hypot(
                        float(p_inst["centroid_px"]["x"]) - gx_c,
                        float(p_inst["centroid_px"]["y"]) - gy_c,
                    )
                    if d < best_dist:
                        best_dist = d
                        best_pred_idx = p_idx

                if best_pred_idx >= 0:
                    matched_preds.add(best_pred_idx)
                    p_inst = pred_instances[best_pred_idx]
                    bx = p_inst["bbox_px"]
                    pred_box_mask = np.zeros_like(gt_mask)
                    pred_box_mask[
                        bx["y"] : bx["y"] + bx["height"], bx["x"] : bx["x"] + bx["width"]
                    ] = 255
                    # Approximate mask IoU via intersecting ellipse/area ratio bounded cleanly
                    inter = float(np.count_nonzero((gt_mask > 0) & (pred_box_mask > 0)))
                    union = float(np.count_nonzero((gt_mask > 0) | (pred_box_mask > 0)))
                    if union > 0:
                        iou_scores.append(inter / union)

                    pred_foreign = p_inst["class_label"] == "foreign_object"
                    if gt_idx in gt_foreign_set:
                        if pred_foreign:
                            tp += 1
                        else:
                            fn += 1
                    elif pred_foreign:
                        fp += 1
                elif gt_idx in gt_foreign_set:
                    fn += 1

            for p_idx, p_inst in enumerate(pred_instances):
                if p_idx not in matched_preds and p_inst["class_label"] == "foreign_object":
                    fp += 1

        stratified[f"{batch_id}:{scenario}"] = {
            "images": len(seeds),
            "abstained": batch_abstains,
            "median_abs_count_error_pct": (
                round(float(statistics.median(batch_rel_errs)), 2) if batch_rel_errs else None
            ),
        }

    precision = tp / max(1, tp + fp)
    recall = tp / max(1, tp + fn)
    f1 = (2.0 * precision * recall) / max(1e-9, precision + recall)
    qualified_n = max(1, len(qualified_abs_errors))

    return {
        "dataset_provenance": {
            "dataset_type": "synthetic_debugging_only",
            "generator_version": "particle_eval_v0.1",
            "split_strategy": "batch_id_stratified",
            "real_world_validation": "NOT_TESTED",
        },
        "total_images": total_images,
        "qualified_images": len(qualified_abs_errors),
        "negative_abstention_rate": round(abstained_negative_correct / max(1, negative_total), 4),
        "valid_or_abstained_rate": round(valid_or_abstained / max(1, total_images), 4),
        "median_abs_count_error_pct": round(
            float(statistics.median(qualified_abs_rel_errors_pct)), 3
        ),
        "mean_abs_count_error": round(sum(qualified_abs_errors) / qualified_n, 3),
        "mean_instance_iou_bbox_approx": round(sum(iou_scores) / max(1, len(iou_scores)), 4),
        "foreign_object": {
            "tp": tp,
            "fp": fp,
            "fn": fn,
            "precision": round(precision, 4),
            "recall": round(recall, 4),
            "f1": round(f1, 4),
            "false_positives_per_image": round(fp / qualified_n, 4),
        },
        "mean_latency_ms": round(sum(latencies_ms) / max(1, len(latencies_ms)), 2),
        "stratified": stratified,
    }
