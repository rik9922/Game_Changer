"""P29 real-world pilot validation harness: physical caliper RMSE & holdout abstention sweep."""

from __future__ import annotations

import json
import math
from typing import Any


def compute_physical_caliper_benchmark(
    measurements: list[dict[str, float]],
) -> dict[str, Any]:
    """
    Compare predicted planar_mm measurements against physical caliper/ruler ground truth.
    Each item must provide: predicted_mm, sigma_mm, reference_mm.
    """
    if not measurements:
        return {
            "sample_count": 0,
            "rmse_mm": None,
            "mae_mm": None,
            "max_abs_error_mm": None,
            "within_2sigma_rate": None,
        }

    sq_errors: list[float] = []
    abs_errors: list[float] = []
    within_2sigma = 0

    for item in measurements:
        pred = float(item["predicted_mm"])
        ref = float(item["reference_mm"])
        sigma = max(0.0, float(item.get("sigma_mm", 0.0)))
        err = abs(pred - ref)
        abs_errors.append(err)
        sq_errors.append(err * err)
        if err <= 2.0 * sigma:
            within_2sigma += 1

    n = len(measurements)
    return {
        "sample_count": n,
        "rmse_mm": round(math.sqrt(sum(sq_errors) / n), 4),
        "mae_mm": round(sum(abs_errors) / n, 4),
        "max_abs_error_mm": round(max(abs_errors), 4),
        "within_2sigma_rate": round(within_2sigma / n, 4),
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
