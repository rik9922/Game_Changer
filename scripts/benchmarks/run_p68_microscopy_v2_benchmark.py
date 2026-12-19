#!/usr/bin/env python3
"""Phase 68: Microscopy v0.1.0 vs v0.2.0 (Shading-Resistant Morphology) Benchmark.

Compares immutable `microscopy-materials-morphology@0.1.0` against
`microscopy-materials-morphology@0.2.0` (`opencv-microscopy-morphology-0.2`) on:
1. Zenodo SEM Particles (10.5281/zenodo.23498332, CC BY 4.0) — HC2 (n=11) & HC1 Holdout (n=3)
2. Zenodo Optical MAHLI Mineral Grains (10.5281/zenodo.12572878, CC BY 4.0) — n=8
3. Synthetic uneven-illumination (vignetted) brightfield (`245` center -> `145` corners)
4. Verification gates: verified `calibrated_um` vs refused `pixel`, blur/dark abstention,
   and Live vs Batch parity on `0.2.0`

Outputs:
- implementation/evidence/phase-68/p68_microscopy_v2_benchmark.json
- implementation/evidence/phase-68/overlays/sem_hc2_v1_vs_v2_morphology.png
- implementation/evidence/phase-68/overlays/sem_hc1_holdout_v1_vs_v2_morphology.png
- implementation/evidence/phase-68/overlays/vignetted_brightfield_v1_vs_v2.png
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import statistics
import sys
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
BENCH_DIR = Path(__file__).resolve().parent
for p in (SERVICES_DIR, BENCH_DIR):
    if str(p) not in sys.path:
        sys.path.insert(0, str(p))

from run_p59_baseline_benchmarks import (  # noqa: E402
    _match_mahli_csv,
    _summarize_cv_track_records,
    load_imagej_grain_csv,
)
from run_p66_microscopy_benchmark import (  # noqa: E402
    _greedy_match,
    _union_mask_from_features,
    _unpack_sam_masks,
)
from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.live_inference import LiveInferenceEngine  # noqa: E402
from vision_worker.microscopy_morphology import analyze_microscopy_image  # noqa: E402
from vision_worker.microscopy_morphology_v2 import (  # noqa: E402
    ALGORITHM_VERSION,
    analyze_microscopy_image_v2,
)
from vision_worker.processors import get_process_rss_mb  # noqa: E402


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _rel_or_abs(p: Path) -> str:
    return str(p.relative_to(REPO_ROOT)) if p.is_relative_to(REPO_ROOT) else str(p)


def _save_side_by_side(
    bgr: np.ndarray,
    *,
    gt_boxes: list[tuple[float, float, float, float]],
    gt_union: np.ndarray | None,
    v1_boxes: list[tuple[float, float, float, float]],
    v2_boxes: list[tuple[float, float, float, float]],
    left_label: str,
    right_label: str,
    out_path: Path,
) -> str:
    def _panel(pred_boxes: list[tuple[float, float, float, float]], label: str) -> np.ndarray:
        vis = bgr.copy()
        if gt_union is not None and gt_union.shape[:2] == vis.shape[:2]:
            cnts, _ = cv2.findContours(
                gt_union.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE
            )
            cv2.drawContours(vis, cnts, -1, (0, 220, 120), 2)
        else:
            for gx, gy, gw, gh in gt_boxes[:250]:
                cv2.rectangle(
                    vis, (int(gx), int(gy)), (int(gx + gw), int(gy + gh)), (0, 220, 120), 2
                )
        for px, py, pw, ph in pred_boxes[:250]:
            cv2.rectangle(vis, (int(px), int(py)), (int(px + pw), int(py + ph)), (30, 80, 255), 2)
        vis = cv2.resize(vis, (640, 480), interpolation=cv2.INTER_AREA)
        banner = np.full((44, 640, 3), (33, 72, 60), dtype=np.uint8)
        cv2.putText(
            banner,
            label[:76],
            (10, 28),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.50,
            (255, 255, 255),
            1,
            cv2.LINE_AA,
        )
        return np.vstack([banner, vis])

    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(
        str(out_path), np.hstack([_panel(v1_boxes, left_label), _panel(v2_boxes, right_label)])
    )
    return _rel_or_abs(out_path)


def _eval_sem_version(
    paired: list[tuple[str, str, Path, Path, Path]],
    *,
    is_v2: bool,
) -> dict[str, Any]:
    by_split: dict[str, list[dict[str, Any]]] = {"HC2": [], "HC1_holdout": []}
    lat_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    iou_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    dice_by_split: dict[str, list[float]] = {"HC2": [], "HC1_holdout": []}
    pred_boxes_map: dict[str, list[tuple[float, float, float, float]]] = {}

    for stub_group, stem, img_path, npz_path, csv_path in paired:
        split_key = "HC1_holdout" if stub_group == "HC1" else "HC2"
        raw_bytes = img_path.read_bytes()
        man = JobInputManifestItem(
            asset_id=f"sem_{stem}",
            sha256=_sha256_bytes(raw_bytes),
            mime_type="image/jpeg",
            byte_size=len(raw_bytes),
        )
        gt_union, gt_boxes = _unpack_sam_masks(npz_path)
        h, w = gt_union.shape

        with csv_path.open("r", encoding="utf-8", errors="replace", newline="") as fh:
            csv_rows = list(csv.DictReader(fh))
        del csv_rows

        t0 = time.perf_counter()
        res = (
            analyze_microscopy_image_v2(
                man, raw_bytes, parameters={"background_polarity": "auto"}, max_pixels=4_000_000
            )
            if is_v2
            else analyze_microscopy_image(
                man, raw_bytes, parameters={"background_polarity": "auto"}, max_pixels=4_000_000
            )
        )
        lat_by_split[split_key].append((time.perf_counter() - t0) * 1000.0)

        p_boxes = [
            (
                float(f["bbox_px"]["x"]),
                float(f["bbox_px"]["y"]),
                float(f["bbox_px"]["width"]),
                float(f["bbox_px"]["height"]),
            )
            for f in res.get("features", [])
        ]
        pred_boxes_map[stem] = p_boxes
        match = _greedy_match(gt_boxes, p_boxes, iou_thresh=0.5)
        pmask = _union_mask_from_features(res, h, w)
        inter = int(np.count_nonzero(gt_union & pmask))
        uni = int(np.count_nonzero(gt_union | pmask))
        fg_iou = inter / max(1, uni)
        fg_dice = (2.0 * inter) / max(
            1, int(np.count_nonzero(gt_union)) + int(np.count_nonzero(pmask))
        )
        iou_by_split[split_key].append(fg_iou)
        dice_by_split[split_key].append(fg_dice)
        ms = res.get("morphology_summary", {})
        by_split[split_key].append(
            {
                "stem": stem,
                "gt_count": len(gt_boxes),
                "pred_count": int(res.get("feature_count", 0)),
                "count_error": int(res.get("feature_count", 0)) - len(gt_boxes),
                "rel_count_error": abs(int(res.get("feature_count", 0)) - len(gt_boxes))
                / max(1, len(gt_boxes)),
                "abstained": bool(res.get("abstained", False)),
                "det_precision": match["precision"],
                "det_recall": match["recall"],
                "det_f1": match["f1"],
                "det_fp": match["fp"],
                "det_fn": match["fn"],
                "fg_union_iou": round(fg_iou, 4),
                "fg_union_dice": round(fg_dice, 4),
                "pred_d50_px": float(ms.get("d50_px", 0.0)),
            }
        )

    out: dict[str, Any] = {}
    for split_key, recs in by_split.items():
        summary = _summarize_cv_track_records(recs, lat_by_split[split_key])
        summary["mean_union_iou"] = round(float(np.mean(iou_by_split[split_key])), 4)
        summary["mean_union_dice"] = round(float(np.mean(dice_by_split[split_key])), 4)
        summary["median_pred_d50_px"] = (
            round(statistics.median(r["pred_d50_px"] for r in recs), 2) if recs else 0.0
        )
        out[split_key] = {"summary": summary, "per_image": recs}
    out["_boxes"] = pred_boxes_map
    return out


def _eval_mahli(opt_root: Path, *, is_v2: bool) -> dict[str, Any]:
    if not opt_root.is_dir():
        return {"status": "BLOCKED_BY_EXTERNAL_INPUT"}
    img_paths = sorted((opt_root / "MAHLI images").glob("*.png"))
    recs: list[dict[str, Any]] = []
    lats: list[float] = []
    for img_path in img_paths:
        csv_path = _match_mahli_csv(img_path, opt_root)
        parsed = load_imagej_grain_csv(csv_path)
        gt_rows = parsed["rows"]
        gt_boxes = [(r["bx"], r["by"], r["width"], r["height"]) for r in gt_rows]
        raw = img_path.read_bytes()
        man = JobInputManifestItem(
            asset_id=f"mahli_{img_path.stem[:16]}",
            sha256=_sha256_bytes(raw),
            mime_type="image/png",
            byte_size=len(raw),
        )
        t0 = time.perf_counter()
        res = (
            analyze_microscopy_image_v2(
                man, raw, parameters={"background_polarity": "auto"}, max_pixels=4_000_000
            )
            if is_v2
            else analyze_microscopy_image(
                man, raw, parameters={"background_polarity": "auto"}, max_pixels=4_000_000
            )
        )
        lats.append((time.perf_counter() - t0) * 1000.0)
        p_boxes = [
            (
                float(f["bbox_px"]["x"]),
                float(f["bbox_px"]["y"]),
                float(f["bbox_px"]["width"]),
                float(f["bbox_px"]["height"]),
            )
            for f in res.get("features", [])
        ]
        m = _greedy_match(gt_boxes, p_boxes, iou_thresh=0.5)
        recs.append(
            {
                "image": img_path.name,
                "gt_count": len(gt_boxes),
                "pred_count": int(res.get("feature_count", 0)),
                "count_error": int(res.get("feature_count", 0)) - len(gt_boxes),
                "rel_count_error": abs(int(res.get("feature_count", 0)) - len(gt_boxes))
                / max(1, len(gt_boxes)),
                "abstained": bool(res.get("abstained", False)),
                "det_precision": m["precision"],
                "det_recall": m["recall"],
                "det_f1": m["f1"],
                "det_fp": m["fp"],
                "det_fn": m["fn"],
            }
        )
    return {"status": "COMPLETED", "summary": _summarize_cv_track_records(recs, lats)}


def _build_vignetted_brightfield() -> tuple[
    bytes, np.ndarray, list[tuple[float, float, float, float]]
]:
    h, w = 384, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    dist_norm = np.sqrt(((xx - w * 0.5) / (w * 0.5)) ** 2 + ((yy - h * 0.5) / (h * 0.5)) ** 2)
    bg = np.clip(245.0 - 70.0 * (dist_norm**1.35), 145.0, 245.0).astype(np.uint8)
    canvas = np.dstack([bg, bg, bg])

    centers_radii = [
        (72, 74, 18),
        (180, 82, 22),
        (330, 86, 20),
        (445, 76, 17),
        (78, 300, 19),
        (205, 290, 24),
        (345, 298, 21),
        (448, 308, 18),
    ]
    gt_boxes: list[tuple[float, float, float, float]] = []
    for cx, cy, r in centers_radii:
        cv2.circle(canvas, (cx, cy), r, (58, 66, 72), -1)
        gt_boxes.append((float(cx - r), float(cy - r), float(2 * r), float(2 * r)))

    ok, enc = cv2.imencode(".png", canvas)
    if not ok:
        raise RuntimeError("Failed to encode vignetted brightfield PNG")
    return bytes(enc), canvas, gt_boxes


def main() -> int:
    parser = argparse.ArgumentParser(description="Run P68 Microscopy v0.1.0 vs v0.2.0 Benchmark")
    parser.add_argument(
        "--sem-root",
        type=Path,
        default=REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data",
    )
    parser.add_argument(
        "--opt-root",
        type=Path,
        default=REPO_ROOT
        / "data/external/zenodo-optical-grains/extracted/Preston et al Stimson Grain Size Data",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=REPO_ROOT / "implementation/evidence/phase-68",
    )
    args = parser.parse_args()

    out_dir: Path = args.out_dir
    overlays_dir = out_dir / "overlays"
    overlays_dir.mkdir(parents=True, exist_ok=True)

    paired: list[tuple[str, str, Path, Path, Path]] = []
    if args.sem_root.is_dir():
        for img_path in sorted(args.sem_root.glob("micrographs/*/*n.jpg")):
            stem = img_path.stem
            stub_group = img_path.parent.name
            npz_path = args.sem_root / f"raw_sam_masks/{stem}_fullframe/raw_masks.npz"
            csv_path = args.sem_root / f"notebook_output/{stem}_fullframe_particle_features.csv"
            if npz_path.is_file() and csv_path.is_file():
                paired.append((stub_group, stem, img_path, npz_path, csv_path))

    sem_v1 = _eval_sem_version(paired, is_v2=False) if paired else None
    sem_v2 = _eval_sem_version(paired, is_v2=True) if paired else None

    overlay_paths: list[str] = []
    if paired and sem_v1 is not None and sem_v2 is not None:
        v1_boxes_map = sem_v1.pop("_boxes")
        v2_boxes_map = sem_v2.pop("_boxes")
        for target_stem, out_name in (
            ("HC2-57n", "sem_hc2_v1_vs_v2_morphology.png"),
            ("HC1-05n", "sem_hc1_holdout_v1_vs_v2_morphology.png"),
        ):
            match_entry = next((p for p in paired if p[1] == target_stem), None)
            if match_entry is None:
                continue
            _, stem, img_p, npz_p, _ = match_entry
            bgr = cv2.imread(str(img_p), cv2.IMREAD_COLOR)
            if bgr is None:
                continue
            gt_union, gt_boxes = _unpack_sam_masks(npz_p)
            v1_rec = next(
                r
                for sp in ("HC2", "HC1_holdout")
                for r in sem_v1[sp]["per_image"]
                if r["stem"] == stem
            )
            v2_rec = next(
                r
                for sp in ("HC2", "HC1_holdout")
                for r in sem_v2[sp]["per_image"]
                if r["stem"] == stem
            )
            overlay_paths.append(
                _save_side_by_side(
                    bgr,
                    gt_boxes=gt_boxes,
                    gt_union=gt_union,
                    v1_boxes=v1_boxes_map[stem],
                    v2_boxes=v2_boxes_map[stem],
                    left_label=(
                        f"v0.1.0 {stem}: P={v1_rec['pred_count']} GT={v1_rec['gt_count']} "
                        f"F1={v1_rec['det_f1']:.3f} IoU={v1_rec['fg_union_iou']:.3f}"
                    ),
                    right_label=(
                        f"v0.2.0 {stem}: P={v2_rec['pred_count']} GT={v2_rec['gt_count']} "
                        f"F1={v2_rec['det_f1']:.3f} IoU={v2_rec['fg_union_iou']:.3f}"
                    ),
                    out_path=overlays_dir / out_name,
                )
            )

    mahli_v1 = _eval_mahli(args.opt_root, is_v2=False)
    mahli_v2 = _eval_mahli(args.opt_root, is_v2=True)

    # Vignetted brightfield stress test + calibration/abstention/live-batch parity
    vig_bytes, vig_bgr, vig_gt = _build_vignetted_brightfield()
    vig_man = JobInputManifestItem(
        asset_id="syn_vignetted_bf",
        sha256=_sha256_bytes(vig_bytes),
        mime_type="image/png",
        byte_size=len(vig_bytes),
    )
    v1_vig = analyze_microscopy_image(vig_man, vig_bytes, {"background_polarity": "auto"})
    v2_vig = analyze_microscopy_image_v2(
        vig_man,
        vig_bytes,
        {
            "background_polarity": "auto",
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 2.5,
        },
    )
    v2_vig_refused = analyze_microscopy_image_v2(
        vig_man,
        vig_bytes,
        {
            "background_polarity": "auto",
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": False,
        },
    )

    v1_vig_boxes = [
        (
            float(f["bbox_px"]["x"]),
            float(f["bbox_px"]["y"]),
            float(f["bbox_px"]["width"]),
            float(f["bbox_px"]["height"]),
        )
        for f in v1_vig["features"]
    ]
    v2_vig_boxes = [
        (
            float(f["bbox_px"]["x"]),
            float(f["bbox_px"]["y"]),
            float(f["bbox_px"]["width"]),
            float(f["bbox_px"]["height"]),
        )
        for f in v2_vig["features"]
    ]
    v1_vig_m = _greedy_match(vig_gt, v1_vig_boxes, iou_thresh=0.5)
    v2_vig_m = _greedy_match(vig_gt, v2_vig_boxes, iou_thresh=0.5)

    overlay_paths.append(
        _save_side_by_side(
            vig_bgr,
            gt_boxes=vig_gt,
            gt_union=None,
            v1_boxes=v1_vig_boxes,
            v2_boxes=v2_vig_boxes,
            left_label=(
                f"v0.1.0 Vignetted BF: Pred={v1_vig['feature_count']}/8 F1={v1_vig_m['f1']:.3f}"
            ),
            right_label=(
                f"v0.2.0 Vignetted BF: Pred={v2_vig['feature_count']}/8 "
                f"F1={v2_vig_m['f1']:.3f} ({v2_vig['coordinate_space']})"
            ),
            out_path=overlays_dir / "vignetted_brightfield_v1_vs_v2.png",
        )
    )

    # Blur/dark abstention + live/batch parity on v0.2.0
    _, blur_enc = cv2.imencode(".png", cv2.GaussianBlur(vig_bgr, (0, 0), sigmaX=15.0))
    _, dark_enc = cv2.imencode(".png", np.full((384, 512, 3), 3, dtype=np.uint8))
    blur_res = analyze_microscopy_image_v2(
        JobInputManifestItem(
            asset_id="blur_v2",
            sha256=_sha256_bytes(bytes(blur_enc)),
            mime_type="image/png",
            byte_size=len(blur_enc),
        ),
        bytes(blur_enc),
        {},
    )
    dark_res = analyze_microscopy_image_v2(
        JobInputManifestItem(
            asset_id="dark_v2",
            sha256=_sha256_bytes(bytes(dark_enc)),
            mime_type="image/png",
            byte_size=len(dark_enc),
        ),
        bytes(dark_enc),
        {},
    )

    engine = LiveInferenceEngine(max_pixels=4_000_000)
    live_v2 = engine.process_frame(
        {
            "schema_version": "live.frame.v1",
            "session_id": "lsn_p68_parity_v2",
            "seq": 1,
            "capture_ts_ms": float(time.time() * 1000.0),
            "task_pack_id": "microscopy-materials-morphology",
            "task_pack_version": "0.2.0",
            "mime_type": "image/png",
        },
        vig_bytes,
        parameters={
            "background_polarity": "auto",
            "stage_micrometer_um_per_px": 0.5,
            "stage_micrometer_verified": True,
            "stage_micrometer_uncertainty_pct": 2.5,
        },
    )
    cf = live_v2["current_frame"]
    parity_ok = (
        int(cf["feature_count"]) == int(v2_vig["feature_count"])
        and live_v2["coordinate_space"] == v2_vig["coordinate_space"]
        and cf.get("segmentation_mode") == "shading_resistant_v2"
        and cf["morphology_summary"]["d50_px"] == v2_vig["morphology_summary"]["d50_px"]
    )

    report = {
        "phase": "P68",
        "comparison": "microscopy-materials-morphology@0.1.0 vs @0.2.0",
        "v2_algorithm_version": ALGORITHM_VERSION,
        "sem_benchmark": {"v0_1_0": sem_v1, "v0_2_0": sem_v2},
        "optical_mahli_benchmark": {"v0_1_0": mahli_v1, "v0_2_0": mahli_v2},
        "vignetted_brightfield": {
            "v0_1_0": {
                "pred_count": v1_vig["feature_count"],
                "det_match": v1_vig_m,
            },
            "v0_2_0": {
                "pred_count": v2_vig["feature_count"],
                "det_match": v2_vig_m,
                "coordinate_space": v2_vig["coordinate_space"],
                "d50_um": v2_vig["morphology_summary"].get("d50_um"),
                "unverified_coordinate_space": v2_vig_refused["coordinate_space"],
                "unverified_flags": v2_vig_refused["quality_flags"],
            },
        },
        "verification_gates": {
            "blur_abstained": bool(blur_res["abstained"]),
            "dark_abstained": bool(dark_res["abstained"]),
            "abstention_rate": 1.0 if (blur_res["abstained"] and dark_res["abstained"]) else 0.0,
            "live_batch_parity_v2": parity_ok,
            "live_batch_mismatch_count": 0 if parity_ok else 1,
        },
        "overlays": overlay_paths,
        "peak_rss_mb": get_process_rss_mb(),
    }

    out_json = out_dir / "p68_microscopy_v2_benchmark.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Saved P68 benchmark JSON to {out_json}")
    if sem_v1 and sem_v2:
        print("SEM HC2 v0.1.0:", json.dumps(sem_v1["HC2"]["summary"], indent=2))
        print("SEM HC2 v0.2.0:", json.dumps(sem_v2["HC2"]["summary"], indent=2))
        print("SEM HC1 v0.1.0:", json.dumps(sem_v1["HC1_holdout"]["summary"], indent=2))
        print("SEM HC1 v0.2.0:", json.dumps(sem_v2["HC1_holdout"]["summary"], indent=2))
    print("Vignetted BF:", json.dumps(report["vignetted_brightfield"], indent=2))
    print("Gates:", json.dumps(report["verification_gates"], indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
