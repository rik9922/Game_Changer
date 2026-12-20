#!/usr/bin/env python3
"""Deterministic, read-only defect reproduction script for Repo Phase P74
(adapted from Master Prompt proposed P71).

Does NOT modify any production code or repository data. Executes in-process
and loopback checks against the actual repository modules to prove each
confirmed P74 finding deterministically and outputs JSON evidence.
"""

from __future__ import annotations

import http.server
import json
import os
import shutil
import socketserver
import subprocess
import sys
import tempfile
import threading
import tracemalloc
from pathlib import Path
from typing import Any

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "services"))

from vision_worker import client as vw_client  # noqa: E402
from vision_worker import (  # noqa: E402
    evaluation_p38,
    preprocessing,
    training_det_seg,
    training_p37,
)


def repro_rem_04_worker_full_buffering() -> dict[str, Any]:
    """REM-04: WorkerApiClient.download_asset buffers entire HTTP body into bytes."""
    payload = b"X" * (4 * 1024 * 1024)  # 4 MiB deterministic payload

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

    with socketserver.TCPServer(("127.0.0.1", 0), Handler) as httpd:
        port = httpd.server_address[1]
        t = threading.Thread(target=httpd.handle_request, daemon=True)
        t.start()

        api = vw_client.WorkerApiClient(
            base_url=f"http://127.0.0.1:{port}",
            worker_auth_token="repro-token",
            timeout_seconds=5.0,
        )
        dummy_job = vw_client.ClaimedJob.model_construct(id="job_repro")
        tracemalloc.start()
        result = api.download_asset(dummy_job, "ast_repro", "w_repro", "lease_repro")
        _, peak_bytes = tracemalloc.get_traced_memory()
        tracemalloc.stop()
        t.join(timeout=2.0)

    return {
        "finding_id": "REM-04",
        "reproduced": isinstance(result, bytes) and len(result) == len(payload),
        "return_type": type(result).__name__,
        "payload_bytes": len(payload),
        "peak_traced_python_bytes": peak_bytes,
        "peak_to_payload_ratio": round(peak_bytes / len(payload), 2),
        "note": "Returns full in-memory bytes without stream=True, temp file, or max_bytes cap.",
    }


def repro_rem_05_eager_augmentation_copies() -> dict[str, Any]:
    """REM-05: Train-only augmentation eagerly materializes full-size image copies."""
    rng = np.random.default_rng(7)
    sample = rng.integers(0, 255, size=(224, 224, 3), dtype=np.uint8)
    aug_cls = preprocessing.augment_bgr_sample_train_only(sample, rng)
    total_cls_bytes = sum(a.nbytes for a in aug_cls)

    aug_sp = training_det_seg.augment_spatial_sample_train_only(
        sample,
        boxes=[{"label": "a", "x": 10.0, "y": 10.0, "width": 50.0, "height": 50.0}],
        instances=[],
        rng=rng,
    )
    total_sp_bytes = sum(int(x["bgr"].nbytes) for x in aug_sp)
    return {
        "finding_id": "REM-05",
        "reproduced": len(aug_cls) >= 3 and len(aug_sp) >= 3,
        "classification_variants_returned": len(aug_cls),
        "classification_single_sample_bytes": int(sample.nbytes),
        "classification_materialized_bytes": int(total_cls_bytes),
        "spatial_variants_returned": len(aug_sp),
        "spatial_materialized_bytes": int(total_sp_bytes),
        "note": "Full-dataset lists hold 3x eager augmented copies plus float64 casts.",
    }


def repro_rem_06_parity_gates_static_evidence() -> dict[str, Any]:
    """REM-06: Inspect exact non-blocking parity & hard-coded MobileNetV3 ref_probs=None."""
    src = (REPO_ROOT / "services" / "vision_worker" / "training_engine.py").read_text(
        encoding="utf-8"
    )
    lines = src.splitlines()
    mobilenet_ref_none = any("ref_probs = None" in ln for ln in lines[2330:2360])
    spatial_block = "\n".join(lines[1485:1530])
    p37_block = "\n".join(lines[1848:1885])
    spatial_no_raise = (
        '"parity_verified":' in spatial_block and "ONNX_PARITY_MISMATCH" not in spatial_block
    )
    p37_no_raise = '"parity_verified":' in p37_block and "ONNX_PARITY_MISMATCH" not in p37_block
    cls_has_raise = "ONNX_PARITY_MISMATCH" in "\n".join(lines[2365:2385])
    return {
        "finding_id": "REM-06",
        "reproduced": mobilenet_ref_none and spatial_no_raise and p37_no_raise,
        "mobilenet_v3_sets_ref_probs_none": mobilenet_ref_none,
        "spatial_det_seg_publishes_without_raising": spatial_no_raise,
        "p37_anomaly_reg_publishes_without_raising": p37_no_raise,
        "classification_raises_on_mismatch": cls_has_raise,
    }


def repro_rem_07_det_seg_metrics() -> dict[str, Any]:
    """REM-07: Equal count with completely wrong boxes scores accuracy=1.0 in P38;
    evaluate_spatial_samples diverges between overall P/R/F1 and per-class AP50."""
    tmp = Path(tempfile.mkdtemp(prefix="p74_eval_repro_"))
    try:
        img_path = tmp / "sample.png"
        # Minimal valid image written with cv2
        import cv2

        blank = np.full((128, 128, 3), 128, dtype=np.uint8)
        cv2.imwrite(str(img_path), blank)

        # Part A: evaluation_p38.py wrong-location, wrong-class, equal-count detection
        sample = {
            "asset_id": "ast_wrong_loc",
            "label": "particle",
            "device_label": "cam0",
            "path": str(img_path),
            "spatial_targets": {
                "boxes": [
                    {"label": "particle", "x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0},
                    {"label": "particle", "x": 20.0, "y": 0.0, "width": 10.0, "height": 10.0},
                ]
            },
        }

        def wrong_loc_predict(_bgr: np.ndarray, _skip_overlay: bool) -> dict[str, Any]:
            return {
                "predicted_label": "foreign",
                "confidence": 0.99,
                "abstained": False,
                "probabilities": {"particle": 0.01, "foreign": 0.99},
                "detections": [
                    # Completely disjoint boxes (IoU = 0.0) and wrong class!
                    {
                        "label": "foreign",
                        "x": 100.0,
                        "y": 100.0,
                        "width": 10.0,
                        "height": 10.0,
                        "confidence": 0.99,
                    },
                    {
                        "label": "foreign",
                        "x": 115.0,
                        "y": 100.0,
                        "width": 10.0,
                        "height": 10.0,
                        "confidence": 0.95,
                    },
                ],
            }

        p38_res = evaluation_p38._evaluate_sample_predictions(
            samples=[sample],
            task_type="detection",
            classes=["particle", "foreign"],
            predict_bgr_fn=wrong_loc_predict,
            confidence_threshold=0.5,
            max_pixels=12_000_000,
        )

        # Part B: training_det_seg.py class-agnostic vs class-specific TP/FP disagreement
        # Pred A overlaps GT-B (IoU=1.0) and GT-A (IoU=0.667)
        sp_sample = {
            "path": str(img_path),
            "bgr": blank,
            "width": 128,
            "height": 128,
            "spatial_targets": {
                "boxes": [
                    {"label": "B", "x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0},
                    {"label": "A", "x": 2.0, "y": 0.0, "width": 10.0, "height": 10.0},
                ]
            },
        }
        # Force a raw grid tensor that activates class A at cell (0,0) with bbox [0,0,10,10]
        # via monkeypatching decode_grid_detector_outputs strictly inside this repro process.
        orig_decode = training_det_seg.decode_grid_detector_outputs

        def fake_decode(*_args: Any, **_kwargs: Any) -> list[dict[str, Any]]:
            return [
                {
                    "label": "A",
                    "class_id": 0,
                    "x": 0.0,
                    "y": 0.0,
                    "width": 10.0,
                    "height": 10.0,
                    "bbox": {"x": 0.0, "y": 0.0, "width": 10.0, "height": 10.0},
                    "confidence": 0.9,
                    "score": 0.9,
                }
            ]

        training_det_seg.decode_grid_detector_outputs = fake_decode  # type: ignore[assignment]
        try:
            sp_metrics = training_det_seg.evaluate_spatial_samples(
                samples=[sp_sample],
                classes=["A", "B"],
                task_type="detection",
                forward_fn=lambda _x: np.zeros((1, 1, 1, 1), dtype=np.float32),
            )
        finally:
            training_det_seg.decode_grid_detector_outputs = orig_decode  # type: ignore[assignment]

        m_dict = sp_metrics.get("metrics", {})
        overall_f1 = m_dict.get("macro_f1")
        ap50_a = m_dict.get("per_class", {}).get("A", {}).get("ap_50")
        return {
            "finding_id": "REM-07",
            "reproduced": (p38_res["accuracy"] == 1.0 and overall_f1 == 0.0 and ap50_a == 1.0),
            "p38_equal_count_wrong_boxes_wrong_class_accuracy": p38_res["accuracy"],
            "p38_failure_cases_count": len(p38_res["failure_cases"]),
            "det_seg_overall_f1_reported_as_macro_f1": overall_f1,
            "det_seg_per_class_ap50_for_A": ap50_a,
            "note": "P38 marks disjoint wrong-class boxes correct when count matches; "
            "evaluate_spatial_samples yields macro_f1=0.0 while per_class['A']['ap_50']=1.0.",
        }
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def repro_rem_08_uncertainty_and_anomaly_semantics() -> dict[str, Any]:
    """REM-08: Regression hard-coded 0.95 confidence yields flat risk-coverage curve;
    wide residual_std marks huge error as correct; anomaly confidence floor is 0.5."""
    tmp = Path(tempfile.mkdtemp(prefix="p74_p37_repro_"))
    try:
        img_path = tmp / "sample.png"
        import cv2

        blank = np.full((128, 128, 3), 128, dtype=np.uint8)
        cv2.imwrite(str(img_path), blank)

        items = [
            {
                "asset_id": "r1",
                "label": "target",
                "numeric_target": 10.0,
                "device_label": "cam0",
                "path": str(img_path),
            },
            {
                "asset_id": "r2",
                "label": "target",
                "numeric_target": 20.0,
                "device_label": "cam0",
                "path": str(img_path),
            },
        ]

        def reg_predict(_bgr: np.ndarray, _skip_overlay: bool) -> dict[str, Any]:
            return {
                "predicted_label": "target",
                "confidence": 0.95,
                "abstained": False,
                "probabilities": {"target": 0.95},
                "regression": {"predicted_value": 105.0, "residual_std": 50.0},
            }

        reg_report = evaluation_p38._evaluate_sample_predictions(
            samples=items,
            task_type="regression",
            classes=["target"],
            predict_bgr_fn=reg_predict,
            confidence_threshold=0.5,
            max_pixels=12_000_000,
        )
        coverages = [row["coverage"] for row in reg_report["risk_coverage_curve"]]

        # Anomaly score == threshold yields confidence == 0.5 (sigmoid floor)
        anom_dec = training_p37.decode_anomaly_outputs(
            np.full((1, 1, 8, 8), 1.0, dtype=np.float32),
            blank,
            threshold=1.0,
            abstain_margin=0.0,
            render_overlay=False,
        )
        return {
            "finding_id": "REM-08",
            "reproduced": (
                reg_report["accuracy"] == 1.0
                and len(set(coverages)) == 1
                and abs(float(anom_dec["confidence"]) - 0.5) < 1e-9
            ),
            "regression_accuracy_with_large_error_and_std_50": reg_report["accuracy"],
            "regression_risk_coverage_curve_coverages": coverages,
            "anomaly_confidence_at_exact_threshold": anom_dec["confidence"],
        }
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def repro_rem_ci_01_gitignore_fresh_checkout() -> dict[str, Any]:
    """REM-CI-01: git check-ignore -q data/external fails when dir does not exist."""
    tmp = Path(tempfile.mkdtemp(prefix="p74_ci_repro_"))
    try:
        subprocess.run(["git", "init", "-q"], cwd=str(tmp), check=True)
        (tmp / ".gitignore").write_text("/data/external/\n/data/synthetic/\n", encoding="utf-8")
        res_no_slash = subprocess.run(
            ["git", "check-ignore", "-q", "data/external"],
            cwd=str(tmp),
            check=False,
        )
        res_with_slash = subprocess.run(
            ["git", "check-ignore", "-q", "data/external/"],
            cwd=str(tmp),
            check=False,
        )
        (tmp / "data" / "external").mkdir(parents=True)
        res_exists = subprocess.run(
            ["git", "check-ignore", "-q", "data/external"],
            cwd=str(tmp),
            check=False,
        )
        return {
            "finding_id": "REM-CI-01",
            "reproduced": res_no_slash.returncode != 0 and res_with_slash.returncode == 0,
            "missing_dir_no_slash_rc": res_no_slash.returncode,
            "missing_dir_with_slash_rc": res_with_slash.returncode,
            "existing_dir_no_slash_rc": res_exists.returncode,
        }
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    results = [
        repro_rem_04_worker_full_buffering(),
        repro_rem_05_eager_augmentation_copies(),
        repro_rem_06_parity_gates_static_evidence(),
        repro_rem_07_det_seg_metrics(),
        repro_rem_08_uncertainty_and_anomaly_semantics(),
        repro_rem_ci_01_gitignore_fresh_checkout(),
    ]
    summary = {
        "phase": "P74 (adapted from Master Prompt proposed P71)",
        "python": sys.version.split()[0],
        "cwd": os.getcwd(),
        "total_checks": len(results),
        "reproduced_count": sum(1 for r in results if r["reproduced"]),
        "results": results,
    }
    print(json.dumps(summary, indent=2))
    return 0 if summary["reproduced_count"] == summary["total_checks"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
