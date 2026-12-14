"""Independent evaluation, statistical reporting, robustness suite & acceptance gate (P38)."""

from __future__ import annotations

import math
import time
from collections.abc import Callable
from typing import Any

import cv2
import numpy as np

from vision_worker.preprocessing import decode_bounded_bgr_file
from vision_worker.quality_restoration import evaluate_bgr_quality_gate
from vision_worker.training_p37 import classify_quality_vs_defect_separation

PredictBgrFn = Callable[[np.ndarray, bool], dict[str, Any]]
EvaluateFrozenFn = Callable[[list[dict[str, Any]]], dict[str, Any]]


def _wilson_ci_95(successes: int, total: int) -> list[float]:
    """Closed-form 95% Wilson score interval for a binomial proportion."""
    if total <= 0:
        return [0.0, 0.0]
    z = 1.959963984540054
    n = float(total)
    p = float(successes) / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)) / denom
    return [round(max(0.0, center - half), 6), round(min(1.0, center + half), 6)]


def _apply_robustness_perturbation(
    bgr: np.ndarray,
    condition: str,
    rng: np.random.Generator,
) -> np.ndarray:
    """Apply deterministic controlled imaging condition perturbation in-memory (`§6.8.2`)."""
    h, w = int(bgr.shape[0]), int(bgr.shape[1])
    if condition == "lighting_bright":
        return np.clip(bgr.astype(np.float32) * 1.25 + 24.0, 0, 255).astype(np.uint8)
    if condition == "lighting_dark":
        return np.clip(bgr.astype(np.float32) * 0.65, 0, 255).astype(np.uint8)
    if condition == "defocus_blur":
        return cv2.GaussianBlur(bgr, (5, 5), 1.2)
    if condition == "camera_noise":
        noise = rng.normal(0.0, 12.0, size=bgr.shape).astype(np.float32)
        return np.clip(bgr.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    if condition == "jpeg_compression":
        ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 45])
        if not ok:
            return bgr.copy()
        dec = cv2.imdecode(enc, cv2.IMREAD_COLOR)
        return dec if dec is not None else bgr.copy()
    if condition == "distance_scale":
        half_w, half_h = max(16, w // 2), max(16, h // 2)
        small = cv2.resize(bgr, (half_w, half_h), interpolation=cv2.INTER_AREA)
        return cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)
    if condition == "perspective_tilt":
        src = np.array([[0, 0], [w - 1, 0], [w - 1, h - 1], [0, h - 1]], dtype=np.float32)
        dx = max(1.0, float(w) * 0.05)
        dy = max(1.0, float(h) * 0.04)
        dst = np.array(
            [[dx, 0.0], [w - 1 - dx, dy], [w - 1, h - 1 - dy], [0.0, h - 1]], dtype=np.float32
        )
        mat = cv2.getPerspectiveTransform(src, dst)
        return cv2.warpPerspective(bgr, mat, (w, h), borderMode=cv2.BORDER_REFLECT_101)
    raise ValueError(f"Unsupported robustness condition: {condition}")


def _is_binary_positive_label(label: str, classes: list[str]) -> bool:
    norm = label.strip().lower()
    if norm in {"anomalous", "anomaly", "defect", "defective", "fail", "positive", "abnormal"}:
        return True
    if len(classes) == 2:
        return label == classes[1]
    return False


def _evaluate_sample_predictions(
    samples: list[dict[str, Any]],
    *,
    task_type: str,
    classes: list[str],
    predict_bgr_fn: PredictBgrFn,
    confidence_threshold: float,
    max_pixels: int,
    condition: str = "clean",
    perturb_rng: np.random.Generator | None = None,
) -> dict[str, Any]:
    records: list[dict[str, Any]] = []
    latencies: list[float] = []
    failure_cases: list[dict[str, Any]] = []

    for item in samples:
        bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
        if condition != "clean" and perturb_rng is not None:
            bgr = _apply_robustness_perturbation(bgr, condition, perturb_rng)
        t0 = time.perf_counter()
        pred = predict_bgr_fn(bgr, False)
        latencies.append((time.perf_counter() - t0) * 1000.0)

        gt_label = str(item.get("label", ""))
        conf = float(pred.get("confidence", 0.0))
        model_abstained = bool(pred.get("abstained", False))
        abstained = model_abstained or (conf < confidence_threshold)
        pred_label = None if abstained else str(pred.get("predicted_label", ""))
        device_label = str(item.get("device_label") or "unknown_device")
        raw_probs = pred.get("probabilities")
        probs: dict[str, Any] = raw_probs if isinstance(raw_probs, dict) else {}

        is_correct = False
        failure_kind: str | None = None
        reg_err: float | None = None

        if task_type == "regression":
            gt_val = float(item.get("numeric_target", 0.0))
            raw_reg = pred.get("regression")
            reg_info: dict[str, Any] = raw_reg if isinstance(raw_reg, dict) else {}
            pred_val = float(reg_info.get("predicted_value", 0.0))
            res_std = float(reg_info.get("residual_std", 1.0))
            reg_err = abs(pred_val - gt_val)
            tol = max(1e-6, 2.0 * res_std)
            is_correct = (not abstained) and (reg_err <= tol)
            if not abstained and not is_correct:
                failure_kind = "high_error_regression"
        elif task_type in {"detection", "segmentation"}:
            gt_objs = item.get("spatial_targets", {}).get(
                "boxes" if task_type == "detection" else "instances", []
            )
            gt_cnt = len(gt_objs) if isinstance(gt_objs, list) else 0
            seg_obj = pred.get("segmentation")
            pred_objs = (
                pred.get("detections", [])
                if task_type == "detection"
                else (seg_obj.get("instances", []) if isinstance(seg_obj, dict) else [])
            )
            pred_cnt = len(pred_objs) if isinstance(pred_objs, list) else 0
            is_correct = (not abstained) and (pred_label == gt_label or pred_cnt == gt_cnt)
            if not abstained and not is_correct:
                failure_kind = "spatial_mismatch"
        else:
            is_correct = (not abstained) and (pred_label == gt_label)
            if not abstained and not is_correct:
                if _is_binary_positive_label(str(pred_label or ""), classes):
                    failure_kind = "false_positive"
                elif _is_binary_positive_label(gt_label, classes):
                    failure_kind = "false_negative"
                else:
                    failure_kind = "misclassification"

        rec = {
            "asset_id": str(item.get("asset_id", "")),
            "device_label": device_label,
            "ground_truth": gt_label,
            "predicted_label": pred_label,
            "confidence": round(conf, 6),
            "abstained": abstained,
            "model_abstained": model_abstained,
            "correct": is_correct,
            "probs": probs,
            "numeric_target": float(item["numeric_target"])
            if item.get("numeric_target") is not None
            else None,
            "pred_numeric": float(pred["regression"]["predicted_value"])
            if isinstance(pred.get("regression"), dict)
            else None,
            "reg_abs_error": round(reg_err, 6) if reg_err is not None else None,
        }
        records.append(rec)

        if failure_kind is not None:
            failure_cases.append(
                {
                    "asset_id": str(item.get("asset_id", "")),
                    "split": str(item.get("split", "external")),
                    "condition": condition,
                    "device_label": device_label,
                    "ground_truth": (
                        f"{item.get('numeric_target')} {item.get('target_unit', '')}".strip()
                        if task_type == "regression"
                        else gt_label
                    ),
                    "predicted_label": (
                        str(rec["pred_numeric"]) if task_type == "regression" else pred_label
                    ),
                    "confidence": round(conf, 6),
                    "abstained": abstained,
                    "failure_kind": failure_kind,
                }
            )

    total = len(records)
    abstained_cnt = sum(1 for r in records if r["abstained"])
    accepted = [r for r in records if not r["abstained"]]
    correct_all = sum(1 for r in records if r["correct"])
    correct_accepted = sum(1 for r in accepted if r["correct"])

    overall_acc = (correct_all / float(total)) if total > 0 else 0.0
    coverage = (len(accepted) / float(total)) if total > 0 else 0.0
    selective_acc = (correct_accepted / float(len(accepted))) if accepted else 0.0
    abstention_rate = (abstained_cnt / float(total)) if total > 0 else 0.0

    # FPR & FNR computed on binary or one-vs-rest macro averages
    fpr: float | None = None
    fnr: float | None = None
    brier: float | None = None
    if task_type in {"classification", "anomaly"} and total > 0:
        if task_type == "anomaly" or len(classes) == 2:
            fp = sum(
                1
                for r in accepted
                if _is_binary_positive_label(str(r["predicted_label"] or ""), classes)
                and not _is_binary_positive_label(str(r["ground_truth"]), classes)
            )
            tn = sum(
                1
                for r in accepted
                if not _is_binary_positive_label(str(r["predicted_label"] or ""), classes)
                and not _is_binary_positive_label(str(r["ground_truth"]), classes)
            )
            fn = sum(
                1
                for r in accepted
                if not _is_binary_positive_label(str(r["predicted_label"] or ""), classes)
                and _is_binary_positive_label(str(r["ground_truth"]), classes)
            )
            tp = sum(
                1
                for r in accepted
                if _is_binary_positive_label(str(r["predicted_label"] or ""), classes)
                and _is_binary_positive_label(str(r["ground_truth"]), classes)
            )
            fpr = round(fp / float(fp + tn), 6) if (fp + tn) > 0 else 0.0
            fnr = round(fn / float(fn + tp), 6) if (fn + tp) > 0 else 0.0
        else:
            cls_fprs: list[float] = []
            cls_fnrs: list[float] = []
            for c in classes:
                fp = sum(
                    1 for r in accepted if r["predicted_label"] == c and r["ground_truth"] != c
                )
                tn = sum(
                    1 for r in accepted if r["predicted_label"] != c and r["ground_truth"] != c
                )
                fn = sum(
                    1 for r in accepted if r["predicted_label"] != c and r["ground_truth"] == c
                )
                tp = sum(
                    1 for r in accepted if r["predicted_label"] == c and r["ground_truth"] == c
                )
                if fp + tn > 0:
                    cls_fprs.append(fp / float(fp + tn))
                if fn + tp > 0:
                    cls_fnrs.append(fn / float(fn + tp))
            fpr = round(float(np.mean(cls_fprs)), 6) if cls_fprs else 0.0
            fnr = round(float(np.mean(cls_fnrs)), 6) if cls_fnrs else 0.0

        # Multi-class Brier score
        b_terms: list[float] = []
        for r in records:
            p_map = r["probs"]
            sq = 0.0
            for c in classes:
                y_c = 1.0 if r["ground_truth"] == c else 0.0
                p_c = float(p_map.get(c, 0.0))
                sq += (p_c - y_c) ** 2
            b_terms.append(sq / max(1, len(classes)))
        brier = round(float(np.mean(b_terms)), 6) if b_terms else 0.0

    # Selective risk-coverage sweep across candidate operating thresholds
    risk_coverage: list[dict[str, Any]] = []
    for tau in (0.5, 0.7, 0.85, 0.9):
        kept = [
            r
            for r in records
            if (not r.get("model_abstained", r["abstained"])) and r["confidence"] >= tau
        ]
        cov = round(len(kept) / float(total), 6) if total > 0 else 0.0
        sel_a = round(sum(1 for r in kept if r["correct"]) / float(len(kept)), 6) if kept else None
        risk_coverage.append(
            {
                "confidence_threshold": tau,
                "accepted_count": len(kept),
                "coverage": cov,
                "selective_accuracy": sel_a,
                "selective_ci_95": _wilson_ci_95(sum(1 for r in kept if r["correct"]), len(kept))
                if kept
                else None,
            }
        )

    # Device-stratified summary
    by_device: dict[str, list[dict[str, Any]]] = {}
    for r in records:
        by_device.setdefault(str(r["device_label"]), []).append(r)

    device_stratified: dict[str, dict[str, Any]] = {}
    for dev, items in sorted(by_device.items()):
        dn = len(items)
        dc = sum(1 for x in items if x["correct"])
        da = sum(1 for x in items if x["abstained"])
        dev_entry: dict[str, Any] = {
            "sample_count": dn,
            "accuracy": round(dc / float(dn), 6) if dn > 0 else 0.0,
            "wilson_ci_95": _wilson_ci_95(dc, dn),
            "abstention_rate": round(da / float(dn), 6) if dn > 0 else 0.0,
        }
        if (
            task_type == "regression"
            and items
            and all(x["numeric_target"] is not None for x in items)
        ):
            y_d = np.array([float(x["numeric_target"]) for x in items], dtype=np.float64)
            p_d = np.array([float(x["pred_numeric"] or 0.0) for x in items], dtype=np.float64)
            dev_entry["mae"] = round(float(np.mean(np.abs(p_d - y_d))), 6)
        device_stratified[dev] = dev_entry

    lat_arr = (
        np.asarray(latencies, dtype=np.float64) if latencies else np.zeros((1,), dtype=np.float64)
    )
    return {
        "sample_count": total,
        "accuracy": round(overall_acc, 6),
        "wilson_ci_95": _wilson_ci_95(correct_all, total),
        "selective_accuracy": round(selective_acc, 6),
        "selective_ci_95": _wilson_ci_95(correct_accepted, len(accepted)),
        "coverage": round(coverage, 6),
        "abstention_rate": round(abstention_rate, 6),
        "false_positive_rate": fpr,
        "false_negative_rate": fnr,
        "brier_score": brier,
        "risk_coverage_curve": risk_coverage,
        "device_stratified": device_stratified,
        "failure_cases": failure_cases,
        "latency_benchmark": {
            "sample_count": total,
            "mean_ms": round(float(np.mean(lat_arr)), 4),
            "p50_ms": round(float(np.percentile(lat_arr, 50)), 4),
            "p95_ms": round(float(np.percentile(lat_arr, 95)), 4),
        },
    }


def evaluate_independent_qualification(
    *,
    samples: list[dict[str, Any]],
    negative_oos_samples: list[dict[str, Any]],
    quality_failure_samples: list[dict[str, Any]],
    task_type: str,
    classes: list[str],
    predict_bgr_fn: PredictBgrFn,
    evaluate_frozen_fn: EvaluateFrozenFn,
    thresholds: dict[str, Any],
    confidence_threshold: float = 0.5,
    run_robustness_suite: bool = True,
    max_pixels: int = 12_000_000,
) -> dict[str, Any]:
    """
    Execute §6.8 independent qualification on frozen model weights without retraining.
    """
    if not samples:
        raise ValueError("INDEPENDENT_EVAL_EMPTY_SAMPLES: qualification requires at least 1 sample")

    # 1. Core frozen metric evaluation using task-native evaluator (classification/det/seg/anom/reg)
    base_eval = evaluate_frozen_fn(samples)
    base_metrics = dict(base_eval.get("metrics", {}))

    # 2. Sample-level stats, Wilson CIs, FP/FN, selective risk-coverage & device breakdown
    clean_stats = _evaluate_sample_predictions(
        samples,
        task_type=task_type,
        classes=classes,
        predict_bgr_fn=predict_bgr_fn,
        confidence_threshold=confidence_threshold,
        max_pixels=max_pixels,
        condition="clean",
    )

    ece_val = base_metrics.get("ece")
    n_samples = len(samples)
    ece_note = (
        f"ECE={ece_val} over n={n_samples} sample(s): ECE alone does NOT establish reliability; "
        "always verify stratified selective accuracy, FP/FN rates, robustness retention, "
        "and external holdout checks."
    )

    failure_cases: list[dict[str, Any]] = list(clean_stats["failure_cases"])

    # 3. Negative / out-of-scope examples (§6.8.1)
    oos_report: dict[str, Any] | None = None
    if negative_oos_samples:
        oos_abstained = 0
        oos_fp = 0
        for item in negative_oos_samples:
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            pred = predict_bgr_fn(bgr, False)
            conf = float(pred.get("confidence", 0.0))
            abstained = bool(pred.get("abstained", False)) or (conf < confidence_threshold)
            pred_lbl = None if abstained else str(pred.get("predicted_label", ""))
            is_fp = (not abstained) and (
                task_type != "anomaly" or _is_binary_positive_label(str(pred_lbl or ""), classes)
            )
            if abstained:
                oos_abstained += 1
            if is_fp:
                oos_fp += 1
                failure_cases.append(
                    {
                        "asset_id": str(item.get("asset_id", "")),
                        "split": "negative_oos",
                        "condition": "out_of_scope",
                        "device_label": str(item.get("device_label") or "unknown_device"),
                        "ground_truth": "out_of_scope_abstain",
                        "predicted_label": pred_lbl,
                        "confidence": round(conf, 6),
                        "abstained": abstained,
                        "failure_kind": "oos_overconfidence",
                    }
                )
        n_oos = len(negative_oos_samples)
        oos_report = {
            "sample_count": n_oos,
            "abstained_count": oos_abstained,
            "abstention_rate": round(oos_abstained / float(n_oos), 6),
            "false_positive_rate": round(oos_fp / float(n_oos), 6),
        }

    # 4. Explicit capture-quality failure abstention check (§6.8.2 & §6.7.2)
    quality_fail_report: dict[str, Any] | None = None
    if quality_failure_samples:
        q_abstained = 0
        for item in quality_failure_samples:
            bgr = decode_bounded_bgr_file(item["path"], max_pixels=max_pixels)
            qa = evaluate_bgr_quality_gate(bgr)
            sep = classify_quality_vs_defect_separation(bgr)
            pred = predict_bgr_fn(bgr, False)
            did_abstain = bool(pred.get("abstained", False)) or bool(
                sep.get("is_capture_quality_failure", False)
            )
            if did_abstain:
                q_abstained += 1
            else:
                failure_cases.append(
                    {
                        "asset_id": str(item.get("asset_id", "")),
                        "split": "quality_failure",
                        "condition": f"capture_quality_{qa.get('verdict', 'unknown')}",
                        "device_label": str(item.get("device_label") or "unknown_device"),
                        "ground_truth": "abstain_capture_quality_failure",
                        "predicted_label": str(pred.get("predicted_label")),
                        "confidence": round(float(pred.get("confidence", 0.0)), 6),
                        "abstained": False,
                        "failure_kind": "missed_quality_abstention",
                    }
                )
        n_qf = len(quality_failure_samples)
        quality_fail_report = {
            "sample_count": n_qf,
            "abstained_count": q_abstained,
            "capture_quality_abstention_rate": round(q_abstained / float(n_qf), 6),
        }

    # 5. Deterministic robustness perturbations (§6.8.2)
    robustness_conditions = [
        "lighting_bright",
        "lighting_dark",
        "defocus_blur",
        "camera_noise",
        "jpeg_compression",
        "distance_scale",
        "perspective_tilt",
    ]
    condition_reports: dict[str, Any] = {}
    min_retention = 1.0
    if run_robustness_suite:
        rng = np.random.default_rng(42)
        baseline_acc = float(clean_stats["accuracy"])
        for cond in robustness_conditions:
            c_stat = _evaluate_sample_predictions(
                samples,
                task_type=task_type,
                classes=classes,
                predict_bgr_fn=predict_bgr_fn,
                confidence_threshold=confidence_threshold,
                max_pixels=max_pixels,
                condition=cond,
                perturb_rng=rng,
            )
            ret = round(c_stat["accuracy"] / baseline_acc, 6) if baseline_acc > 1e-6 else 1.0
            min_retention = min(min_retention, ret)
            cond_entry: dict[str, Any] = {
                "sample_count": c_stat["sample_count"],
                "accuracy": c_stat["accuracy"],
                "wilson_ci_95": c_stat["wilson_ci_95"],
                "abstention_rate": c_stat["abstention_rate"],
                "retention_vs_clean": ret,
            }
            if task_type == "regression":
                base_mae = float(clean_stats.get("regression_mae", 0.0) or 0.0)
                c_mae = c_stat.get("regression_mae")
                cond_entry["mae"] = c_mae
                cond_entry["mae_ratio_vs_clean"] = (
                    round(float(c_mae) / base_mae, 6)
                    if c_mae is not None and base_mae > 1e-9
                    else None
                )
            condition_reports[cond] = cond_entry
            for fc in c_stat["failure_cases"][:5]:
                if len(failure_cases) < 50:
                    failure_cases.append(fc)

    robustness_report = {
        "evaluated": run_robustness_suite,
        "conditions": condition_reports,
        "min_robustness_retention": round(min_retention, 6) if condition_reports else None,
        "capture_quality_failure_check": quality_fail_report,
    }

    # Sort & cap failure gallery (confident errors first)
    failure_cases.sort(key=lambda c: float(c.get("confidence", 0.0)), reverse=True)
    failure_cases = failure_cases[:50]

    # 6. Predeclared acceptance threshold gate (§6.8.6)
    blocking_reasons: list[str] = []
    acc_val = float(base_metrics.get("accuracy", clean_stats["accuracy"]))
    f1_val = float(base_metrics.get("macro_f1", base_metrics.get("f1", acc_val)))
    fpr_val = clean_stats["false_positive_rate"]
    fnr_val = clean_stats["false_negative_rate"]
    sel_acc_val = float(clean_stats["selective_accuracy"])

    if thresholds.get("min_accuracy") is not None and acc_val < float(thresholds["min_accuracy"]):
        blocking_reasons.append(
            f"ACCURACY_BELOW_THRESHOLD: {acc_val:.4f} < {float(thresholds['min_accuracy']):.4f}"
        )
    if thresholds.get("min_macro_f1") is not None and f1_val < float(thresholds["min_macro_f1"]):
        blocking_reasons.append(
            f"MACRO_F1_BELOW_THRESHOLD: {f1_val:.4f} < {float(thresholds['min_macro_f1']):.4f}"
        )
    if (
        thresholds.get("max_false_positive_rate") is not None
        and fpr_val is not None
        and fpr_val > float(thresholds["max_false_positive_rate"])
    ):
        max_fpr_t = float(thresholds["max_false_positive_rate"])
        blocking_reasons.append(f"FPR_ABOVE_THRESHOLD: {fpr_val:.4f} > {max_fpr_t:.4f}")
    if (
        thresholds.get("max_false_negative_rate") is not None
        and fnr_val is not None
        and fnr_val > float(thresholds["max_false_negative_rate"])
    ):
        max_fnr_t = float(thresholds["max_false_negative_rate"])
        blocking_reasons.append(f"FNR_ABOVE_THRESHOLD: {fnr_val:.4f} > {max_fnr_t:.4f}")
    if (
        thresholds.get("min_selective_accuracy") is not None
        and clean_stats["coverage"] > 0
        and sel_acc_val < float(thresholds["min_selective_accuracy"])
    ):
        min_sel_t = float(thresholds["min_selective_accuracy"])
        blocking_reasons.append(
            f"SELECTIVE_ACCURACY_BELOW_THRESHOLD: {sel_acc_val:.4f} < {min_sel_t:.4f}"
        )
    if (
        thresholds.get("min_robustness_retention") is not None
        and robustness_report["min_robustness_retention"] is not None
        and float(robustness_report["min_robustness_retention"])
        < float(thresholds["min_robustness_retention"])
    ):
        obs_ret = float(robustness_report["min_robustness_retention"])
        req_ret = float(thresholds["min_robustness_retention"])
        blocking_reasons.append(
            f"ROBUSTNESS_RETENTION_BELOW_THRESHOLD: {obs_ret:.4f} < {req_ret:.4f}"
        )
    if (
        thresholds.get("max_oos_false_positive_rate") is not None
        and oos_report is not None
        and float(oos_report["false_positive_rate"])
        > float(thresholds["max_oos_false_positive_rate"])
    ):
        obs_oos = float(oos_report["false_positive_rate"])
        max_oos = float(thresholds["max_oos_false_positive_rate"])
        blocking_reasons.append(f"OOS_FALSE_POSITIVE_RATE_EXCEEDED: {obs_oos:.4f} > {max_oos:.4f}")
    if (
        thresholds.get("min_capture_quality_abstention_rate") is not None
        and quality_fail_report is not None
        and float(quality_fail_report["capture_quality_abstention_rate"])
        < float(thresholds["min_capture_quality_abstention_rate"])
    ):
        obs_qa = float(quality_fail_report["capture_quality_abstention_rate"])
        req_qa = float(thresholds["min_capture_quality_abstention_rate"])
        blocking_reasons.append(
            f"CAPTURE_QUALITY_ABSTENTION_BELOW_THRESHOLD: {obs_qa:.4f} < {req_qa:.4f}"
        )
    if (
        thresholds.get("max_mae") is not None
        and base_metrics.get("mae") is not None
        and float(base_metrics["mae"]) > float(thresholds["max_mae"])
    ):
        obs_mae = float(base_metrics["mae"])
        max_mae = float(thresholds["max_mae"])
        blocking_reasons.append(f"REGRESSION_MAE_ABOVE_THRESHOLD: {obs_mae:.4f} > {max_mae:.4f}")
    if (
        thresholds.get("min_r2") is not None
        and base_metrics.get("r2") is not None
        and float(base_metrics["r2"]) < float(thresholds["min_r2"])
    ):
        obs_r2 = float(base_metrics["r2"])
        min_r2 = float(thresholds["min_r2"])
        blocking_reasons.append(f"REGRESSION_R2_BELOW_THRESHOLD: {obs_r2:.4f} < {min_r2:.4f}")
    if (
        thresholds.get("min_auroc") is not None
        and base_metrics.get("auroc") is not None
        and float(base_metrics["auroc"]) < float(thresholds["min_auroc"])
    ):
        obs_auc = float(base_metrics["auroc"])
        min_auc = float(thresholds["min_auroc"])
        blocking_reasons.append(f"ANOMALY_AUROC_BELOW_THRESHOLD: {obs_auc:.4f} < {min_auc:.4f}")

    statistical_report = {
        "sample_count": n_samples,
        "accuracy": clean_stats["accuracy"],
        "wilson_ci_95": clean_stats["wilson_ci_95"],
        "selective_accuracy": clean_stats["selective_accuracy"],
        "selective_ci_95": clean_stats["selective_ci_95"],
        "coverage": clean_stats["coverage"],
        "abstention_rate": clean_stats["abstention_rate"],
        "false_positive_rate": fpr_val,
        "false_negative_rate": fnr_val,
        "brier_score": clean_stats["brier_score"],
        "ece": ece_val,
        "ece_sufficiency_note": ece_note,
        "risk_coverage_curve": clean_stats["risk_coverage_curve"],
        "device_stratified": clean_stats["device_stratified"],
        "negative_oos_report": oos_report,
    }

    return {
        "ok": True,
        "sample_count": n_samples,
        "metrics": base_metrics,
        "confusion_or_error": base_eval.get("confusion_or_error", {}),
        "latency_benchmark": clean_stats["latency_benchmark"],
        "statistical_report": statistical_report,
        "robustness_report": robustness_report,
        "failure_cases": failure_cases,
        "threshold_gate_passed": len(blocking_reasons) == 0,
        "blocking_reasons": blocking_reasons,
    }
