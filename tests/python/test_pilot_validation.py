from __future__ import annotations

from vision_worker.pilot_validation import (
    compute_physical_caliper_benchmark,
    evaluate_holdout_with_abstention,
    sweep_abstention_thresholds,
)


def test_caliper_benchmark_computes_rmse_and_propagated_sigma_coverage() -> None:
    res = compute_physical_caliper_benchmark(
        [
            {"predicted_mm": 25.1, "sigma_mm": 0.15, "reference_mm": 25.0},
            {"predicted_mm": 49.8, "sigma_mm": 0.2, "reference_mm": 50.0},
            {"predicted_mm": 10.0, "sigma_mm": 0.1, "reference_mm": 10.0},
        ]
    )
    assert res["sample_count"] == 3
    assert res["rmse_mm"] is not None and res["rmse_mm"] < 0.2
    assert res["within_2sigma_rate"] == 1.0


def test_holdout_abstention_sweep_trades_coverage_for_selective_accuracy() -> None:
    preds = [
        {"true_label": "quartz", "predicted_label": "quartz", "confidence": 0.95},
        {"true_label": "mica", "predicted_label": "mica", "confidence": 0.85},
        {"true_label": "quartz", "predicted_label": "mica", "confidence": 0.55},
    ]
    strict = evaluate_holdout_with_abstention(preds, abstention_threshold=0.7)
    assert strict["abstained"] == 1
    assert strict["accepted"] == 2
    assert strict["selective_accuracy"] == 1.0

    sweep = sweep_abstention_thresholds(preds, [0.5, 0.8])
    assert len(sweep) == 2
    assert sweep[1]["selective_accuracy"] >= sweep[0]["selective_accuracy"]
