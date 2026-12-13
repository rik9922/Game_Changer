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


def test_p34_physical_calibration_benchmark_and_synthetic_gate() -> None:
    samples = [
        {
            "sample_id": "s1",
            "condition": "center",
            "repeat_group": "rep_center",
            "measured_mm": 25.1,
            "ground_truth_caliper_mm": 25.0,
            "uncertainty_mm": 0.15,
        },
        {
            "sample_id": "s2",
            "condition": "center",
            "repeat_group": "rep_center",
            "measured_mm": 25.0,
            "ground_truth_caliper_mm": 25.0,
            "uncertainty_mm": 0.15,
        },
        {
            "sample_id": "s3",
            "condition": "edge",
            "measured_mm": 19.8,
            "ground_truth_caliper_mm": 20.0,
            "uncertainty_mm": 0.25,
        },
        {
            "sample_id": "s4",
            "condition": "out_of_plane",
            "invalid_calibration_expected": True,
            "invalid_calibration_rejected": True,
        },
    ]

    syn_report = compute_physical_caliper_benchmark(samples, synthetic_only=True)
    assert syn_report["valid_measurement_count"] == 3
    assert syn_report["invalid_calibration_rejection_rate"] == 1.0
    assert syn_report["repeatability_sd_mm"] is not None
    assert syn_report["within_tolerance"] is True
    assert syn_report["qualifies_p34_physical_gate"] is False

    real_report = compute_physical_caliper_benchmark(samples, synthetic_only=False)
    assert real_report["qualifies_p34_physical_gate"] is True
    assert "center" in real_report["by_condition"]
