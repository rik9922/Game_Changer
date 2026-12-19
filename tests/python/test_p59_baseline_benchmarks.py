"""Phase 59: Offline unit tests for baseline benchmark helpers and Track D smoke execution."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from typing import Any

import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts/benchmarks/run_p59_baseline_benchmarks.py"


def _load_mod() -> Any:
    spec = importlib.util.spec_from_file_location("run_p59_baseline_benchmarks", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_unpack_sam_npz_masks_and_imagej_csv_filter(tmp_path: Path) -> None:
    mod = _load_mod()
    # Synthetic bit-packed (2, 16, 16) mask
    m0 = np.zeros((16, 16), dtype=np.uint8)
    m0[2:6, 3:9] = 1
    m1 = np.zeros((16, 16), dtype=np.uint8)
    m1[8:13, 10:15] = 1
    stacked = np.stack([m0, m1], axis=0)
    packed = np.packbits(stacked, axis=-1)
    npz_p = tmp_path / "raw_masks.npz"
    np.savez(
        npz_p,
        p0_seg=packed,
        p0_shape=np.array([2, 16, 16], dtype=np.int64),
        p0_bbox=np.array([[3, 2, 6, 4], [10, 8, 5, 5]], dtype=np.int64),
    )
    union_mask, boxes, count = mod.unpack_sam_npz_masks(npz_p)
    assert count == 2
    assert union_mask.shape == (16, 16)
    assert int(np.count_nonzero(union_mask)) == (4 * 6 + 5 * 5)
    assert boxes[0] == (3.0, 2.0, 6.0, 4.0)

    # Synthetic ImageJ CSV with 1 full-frame boundary artifact row + 1 valid grain
    csv_p = tmp_path / "grainResults.csv"
    csv_p.write_text(
        " ,Area,Mean,Perim.,BX,BY,Width,Height,Major,Minor,Angle,Circ.\n"
        "1,1828,127.8,3695.0,27,27,1512,1121,55.2,42.0,179.8,0.002\n"
        "2,48,118.0,26.0,100,120,8,7,9.0,6.5,45.0,0.89\n",
        encoding="utf-8",
    )
    parsed = mod.load_imagej_grain_csv(csv_p)
    assert parsed["total_csv_rows"] == 2
    assert parsed["filtered_outer_boundary_rows"] == 1
    assert len(parsed["rows"]) == 1
    assert parsed["rows"][0]["area"] == 48.0


def test_greedy_iou_match_and_tracking_metrics() -> None:
    mod = _load_mod()
    gt = [(10.0, 10.0, 20.0, 20.0), (50.0, 50.0, 20.0, 20.0)]
    pred = [(11.0, 10.0, 20.0, 20.0), (90.0, 90.0, 15.0, 15.0)]
    res = mod.greedy_iou_match(gt, pred, iou_thresh=0.5)
    assert res["tp"] == 1
    assert res["fp"] == 1
    assert res["fn"] == 1
    assert res["f1"] == 0.5

    gt_seq = [
        [{"gt_id": 1, "bbox_xywh": (10.0, 10.0, 20.0, 20.0)}],
        [{"gt_id": 1, "bbox_xywh": (12.0, 10.0, 20.0, 20.0)}],
        [{"gt_id": 1, "bbox_xywh": (14.0, 10.0, 20.0, 20.0)}],
    ]
    pred_seq = [
        [{"pred_id": 5, "bbox_xywh": (10.0, 10.0, 20.0, 20.0)}],
        [{"pred_id": 5, "bbox_xywh": (12.0, 10.0, 20.0, 20.0)}],
        [{"pred_id": 8, "bbox_xywh": (14.0, 10.0, 20.0, 20.0)}],
    ]
    t_res = mod.compute_tracking_metrics(gt_seq, pred_seq, iou_thresh=0.5)
    assert t_res["id_switches"] == 1
    assert t_res["det_recall"] == 1.0


def test_p59_cli_track_d_smoke(tmp_path: Path) -> None:
    mod = _load_mod()
    out_dir = tmp_path / "p59_smoke"
    rc = mod.main(["--tracks", "d", "--output-dir", str(out_dir)])
    assert rc == 0
    metrics = json.loads((out_dir / "p59_baseline_metrics.json").read_text(encoding="utf-8"))
    assert metrics["tracks"]["track_d_live"]["status"] == "MEASURED"
    for pack_id in ("particle-inspection", "baseline-inspection"):
        nominal = metrics["tracks"]["track_d_live"]["packs"][pack_id]["nominal_flow"]
        assert nominal["abstained_frames"] == 0
        assert nominal["tracking"]["idf1"] > 0.5
        assert nominal["live_batch_count_diff_max"] == 0
    assert (out_dir / "p59_baseline_summary.csv").is_file()
    assert (out_dir / "overlays/track_d_tracking_overlay.png").is_file()
