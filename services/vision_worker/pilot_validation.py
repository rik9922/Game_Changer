"""P29 real-world pilot validation harness: physical caliper RMSE & holdout abstention sweep."""

from __future__ import annotations

import json
import math
from typing import Any


def compute_physical_caliper_benchmark(
    measurements: list[dict[str, Any]],
    *,
    synthetic_only: bool = True,
    tolerance_abs_mm: float = 0.5,
    tolerance_rel_pct: float = 3.0,
) -> dict[str, Any]:
    """
    Compare predicted planar_mm measurements against physical caliper/ruler ground truth.
    Supports both legacy {predicted_mm, sigma_mm, reference_mm} and P34 benchmark samples
    with condition strata, repeat_group repeatability, and invalid calibration rejection tracking.
    """
    if not measurements:
        return {
            "sample_count": 0,
            "valid_measurement_count": 0,
            "invalid_calibration_cases": 0,
            "invalid_calibration_rejected_count": 0,
            "invalid_calibration_rejection_rate": None,
            "rmse_mm": None,
            "mae_mm": None,
            "relative_error_pct": None,
            "max_abs_error_mm": None,
            "repeatability_sd_mm": None,
            "within_2sigma_rate": None,
            "within_tolerance": False,
            "synthetic_only": synthetic_only,
            "qualifies_p34_physical_gate": False,
            "by_condition": {},
        }

    sq_errors: list[float] = []
    abs_errors: list[float] = []
    rel_pcts: list[float] = []
    coverage_flags: list[bool] = []
    invalid_cases = 0
    invalid_rejected = 0
    repeat_groups: dict[str, list[float]] = {}
    condition_buckets: dict[str, dict[str, Any]] = {}

    for item in measurements:
        cond = str(item.get("condition") or "unspecified")
        bucket = condition_buckets.setdefault(
            cond, {"sample_count": 0, "abs_errors": [], "sq_errors": [], "rel_pcts": [], "cov": []}
        )
        bucket["sample_count"] += 1

        if item.get("invalid_calibration_expected") is True:
            invalid_cases += 1
            if item.get("invalid_calibration_rejected") is True:
                invalid_rejected += 1
            continue

        raw_pred = item.get("measured_mm", item.get("predicted_mm"))
        raw_ref = item.get("ground_truth_caliper_mm", item.get("reference_mm"))
        if raw_pred is None or raw_ref is None or float(raw_ref) <= 0:
            continue

        pred = float(raw_pred)
        ref = float(raw_ref)
        sigma_raw = item.get("uncertainty_mm", item.get("sigma_mm"))
        sigma = max(0.0, float(sigma_raw)) if sigma_raw is not None else None
        err = abs(pred - ref)
        rel_pct = (err / ref) * 100.0

        abs_errors.append(err)
        sq_errors.append(err * err)
        rel_pcts.append(rel_pct)
        bucket["abs_errors"].append(err)
        bucket["sq_errors"].append(err * err)
        bucket["rel_pcts"].append(rel_pct)

        if sigma is not None:
            covered = err <= 2.0 * sigma
            coverage_flags.append(covered)
            bucket["cov"].append(covered)

        repeat_group = item.get("repeat_group")
        if isinstance(repeat_group, str) and repeat_group:
            repeat_groups.setdefault(repeat_group, []).append(pred)

    n_valid = len(abs_errors)
    mae_mm = round(sum(abs_errors) / n_valid, 4) if n_valid > 0 else None
    rmse_mm = round(math.sqrt(sum(sq_errors) / n_valid), 4) if n_valid > 0 else None
    rel_error_pct = round(sum(rel_pcts) / n_valid, 3) if n_valid > 0 else None
    max_abs_err = round(max(abs_errors), 4) if n_valid > 0 else None
    within_2sigma_rate = (
        round(sum(1 for x in coverage_flags if x) / len(coverage_flags), 4)
        if coverage_flags
        else None
    )

    group_variances: list[float] = []
    for vals in repeat_groups.values():
        if len(vals) >= 2:
            mean_v = sum(vals) / len(vals)
            var_v = sum((v - mean_v) ** 2 for v in vals) / (len(vals) - 1)
            group_variances.append(var_v)
    repeatability_sd_mm = (
        round(math.sqrt(sum(group_variances) / len(group_variances)), 4)
        if group_variances
        else None
    )

    invalid_rej_rate = round(invalid_rejected / invalid_cases, 4) if invalid_cases > 0 else None
    rejection_ok = invalid_cases == 0 or invalid_rejected == invalid_cases
    within_tolerance = (
        n_valid > 0
        and mae_mm is not None
        and rel_error_pct is not None
        and mae_mm <= tolerance_abs_mm
        and rel_error_pct <= tolerance_rel_pct
        and rejection_ok
    )
    qualifies_physical_gate = (not synthetic_only) and within_tolerance

    by_condition: dict[str, dict[str, Any]] = {}
    for cond, b in condition_buckets.items():
        b_n = len(b["abs_errors"])
        by_condition[cond] = {
            "sample_count": b["sample_count"],
            "valid_measurement_count": b_n,
            "mae_mm": round(sum(b["abs_errors"]) / b_n, 4) if b_n > 0 else None,
            "rmse_mm": round(math.sqrt(sum(b["sq_errors"]) / b_n), 4) if b_n > 0 else None,
            "relative_error_pct": round(sum(b["rel_pcts"]) / b_n, 3) if b_n > 0 else None,
            "max_abs_error_mm": round(max(b["abs_errors"]), 4) if b_n > 0 else None,
            "within_2sigma_rate": (
                round(sum(1 for x in b["cov"] if x) / len(b["cov"]), 4) if b["cov"] else None
            ),
        }

    return {
        "sample_count": len(measurements),
        "valid_measurement_count": n_valid,
        "invalid_calibration_cases": invalid_cases,
        "invalid_calibration_rejected_count": invalid_rejected,
        "invalid_calibration_rejection_rate": invalid_rej_rate,
        "rmse_mm": rmse_mm,
        "mae_mm": mae_mm,
        "relative_error_pct": rel_error_pct,
        "max_abs_error_mm": max_abs_err,
        "repeatability_sd_mm": repeatability_sd_mm,
        "within_2sigma_rate": within_2sigma_rate,
        "within_tolerance": within_tolerance,
        "synthetic_only": synthetic_only,
        "qualifies_p34_physical_gate": qualifies_physical_gate,
        "by_condition": by_condition,
    }


def evaluate_holdout_with_abstention(
    predictions: list[dict[str, Any]],
    *,
    abstention_threshold: float,
) -> dict[str, Any]:
    """
    Compute false-positive rate, false-negative / abstention rate, and selective accuracy
    on an independent holdout split for a candidate confidence abstention threshold.
    Each item must provide: true_label, predicted_label, confidence.
    """
    if not predictions:
        return {
            "total": 0,
            "accepted": 0,
            "abstained": 0,
            "coverage": 0.0,
            "selective_accuracy": 0.0,
            "overall_non_abstained_error_rate": 0.0,
        }

    total = len(predictions)
    accepted = 0
    abstained = 0
    correct_accepted = 0

    for row in predictions:
        conf = float(row["confidence"])
        if conf < abstention_threshold:
            abstained += 1
            continue
        accepted += 1
        if str(row["predicted_label"]) == str(row["true_label"]):
            correct_accepted += 1

    selective_acc = (correct_accepted / accepted) if accepted > 0 else 0.0
    error_rate = ((accepted - correct_accepted) / total) if total > 0 else 0.0
    return {
        "total": total,
        "accepted": accepted,
        "abstained": abstained,
        "coverage": round(accepted / total, 4),
        "selective_accuracy": round(selective_acc, 4),
        "overall_non_abstained_error_rate": round(error_rate, 4),
    }


def sweep_abstention_thresholds(
    predictions: list[dict[str, Any]],
    thresholds: list[float] | None = None,
) -> list[dict[str, Any]]:
    grid = thresholds if thresholds is not None else [0.5, 0.6, 0.7, 0.8, 0.9]
    out: list[dict[str, Any]] = []
    for t in grid:
        res = evaluate_holdout_with_abstention(predictions, abstention_threshold=float(t))
        out.append({"threshold": float(t), **res})
    return out


if __name__ == "__main__":
    import sys

    payload = json.loads(sys.stdin.read() or "{}")
    print(
        json.dumps(
            {
                "caliper_benchmark": compute_physical_caliper_benchmark(
                    payload.get("measurements", [])
                ),
                "abstention_sweep": sweep_abstention_thresholds(payload.get("predictions", [])),
            }
        )
    )
