#!/usr/bin/env python3
"""Phase 69 — Capture Suitability & Version Advisor Benchmark + A/B Comparison Verification.

Evaluates the unsupervised, zero-GT-leakage physics advisor (`frame_advisor.py`) across:
- Tier 1 CC BY 4.0 datasets already on disk (`Zenodo SEM HC2/HC1`, `Optical MAHLI`,
  `VisA capsules/candle` deterministic samples)
- Tier 0 synthetic fixtures (vignetted brightfield, high-glare surface, blur, dark)
- Live read-only A/B version comparison (`compare_pack_versions`) for both
  `microscopy-materials-morphology` and `manufacturing-surface-inspection`.
"""

from __future__ import annotations

import csv
import hashlib
import json
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any

import cv2
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "services"))

from vision_worker.contracts import JobInputManifestItem  # noqa: E402
from vision_worker.frame_advisor import (  # noqa: E402
    ADVISOR_VERSION,
    compare_pack_versions,
    compute_frame_suitability,
)


def _make_vignetted_brightfield() -> bytes:
    h, w = 384, 512
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.sqrt(((xx - w * 0.5) / (w * 0.5)) ** 2 + ((yy - h * 0.5) / (h * 0.5)) ** 2)
    bg = np.clip(245.0 - 70.0 * (d**1.35), 145.0, 245.0).astype(np.uint8)
    canvas = np.dstack([bg, bg, bg])
    for cx, cy, r in [(72, 74, 18), (180, 82, 22), (330, 86, 20), (445, 76, 17)]:
        cv2.circle(canvas, (cx, cy), r, (58, 66, 72), -1)
    ok, enc = cv2.imencode(".png", canvas)
    assert ok
    return bytes(enc)


def _make_glare_surface() -> bytes:
    canvas = np.full((320, 400, 3), (95, 102, 110), dtype=np.uint8)
    cv2.circle(canvas, (200, 160), 75, (254, 254, 254), -1)
    cv2.circle(canvas, (140, 110), 28, (252, 252, 252), -1)
    # Add fine edges so sharpness passes
    for x in range(10, 390, 24):
        cv2.line(canvas, (x, 0), (x, 320), (70, 76, 84), 1)
    ok, enc = cv2.imencode(".png", canvas)
    assert ok
    return bytes(enc)


def _make_blur_frame() -> bytes:
    canvas = np.full((240, 320, 3), 128, dtype=np.uint8)
    cv2.circle(canvas, (160, 120), 40, (132, 132, 132), -1)
    canvas = cv2.GaussianBlur(canvas, (21, 21), 8.0)
    ok, enc = cv2.imencode(".png", canvas)
    assert ok
    return bytes(enc)


def _make_dark_frame() -> bytes:
    canvas = np.full((240, 320, 3), 2, dtype=np.uint8)
    ok, enc = cv2.imencode(".png", canvas)
    assert ok
    return bytes(enc)


def _eval_image_set(
    label: str,
    paths: list[Path],
    target_pack: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    rows: list[dict[str, Any]] = []
    rec_counts: Counter[str] = Counter()
    verdict_counts: Counter[str] = Counter()
    latencies: list[float] = []

    for p in paths:
        raw = p.read_bytes()
        t0 = time.perf_counter()
        adv = compute_frame_suitability(raw, task_pack_id=target_pack)
        ms = (time.perf_counter() - t0) * 1000.0
        latencies.append(ms)
        rec = adv["recommendations"][0]
        rec_counts[rec["recommended_version"]] += 1
        verdict_counts[adv["capture_quality_verdict"]] += 1
        m = adv["metrics"]
        rows.append(
            {
                "group": label,
                "file": p.name,
                "target_pack": target_pack,
                "verdict": adv["capture_quality_verdict"],
                "recommended_version": rec["recommended_version"],
                "advisory_confidence": rec["advisory_confidence"],
                "luminance": m["mean_luminance"],
                "sharpness": m["sharpness_laplacian_var"],
                "vignette_delta": m["radial_vignette_delta"],
                "glare_frac": m["specular_glare_fraction"],
                "fg_frac": m["estimated_foreground_fraction"],
                "dark_border_frac": m["dark_border_fraction"],
                "inferred_polarity": m["inferred_polarity"],
                "colorfulness": m["colorfulness_index"],
                "flags": "|".join(adv["quality_flags"]),
                "latency_ms": round(ms, 2),
            }
        )

    summary = {
        "group": label,
        "target_pack": target_pack,
        "image_count": len(paths),
        "recommended_versions": dict(sorted(rec_counts.items())),
        "verdicts": dict(sorted(verdict_counts.items())),
        "mean_fg_frac": round(float(np.mean([r["fg_frac"] for r in rows])), 4) if rows else 0.0,
        "mean_dark_border_frac": (
            round(float(np.mean([r["dark_border_frac"] for r in rows])), 4) if rows else 0.0
        ),
        "mean_vignette_delta": (
            round(float(np.mean([r["vignette_delta"] for r in rows])), 3) if rows else 0.0
        ),
        "mean_glare_frac": (
            round(float(np.mean([r["glare_frac"] for r in rows])), 4) if rows else 0.0
        ),
        "mean_colorfulness": (
            round(float(np.mean([r["colorfulness"] for r in rows])), 3) if rows else 0.0
        ),
        "latency_p50_ms": round(float(np.percentile(latencies, 50)), 2) if latencies else 0.0,
        "latency_p95_ms": round(float(np.percentile(latencies, 95)), 2) if latencies else 0.0,
    }
    return summary, rows


def _render_chart(rows: list[dict[str, Any]], out_path: Path) -> None:
    w, h = 1240, 500
    canvas = np.full((h, w, 3), (252, 248, 246), dtype=np.uint8)
    font = cv2.FONT_HERSHEY_SIMPLEX

    cv2.putText(
        canvas,
        "Phase 69 - Unsupervised Physics-Based Version Advisor (Zero GT Leakage)",
        (28, 36),
        font,
        0.72,
        (26, 20, 15),
        2,
        cv2.LINE_AA,
    )

    color_map = {
        "0.2.0": (144, 116, 14),  # BGR teal
        "0.1.0": (6, 119, 217),  # BGR amber
    }

    def draw_panel(
        x0: int,
        y0: int,
        pw: int,
        ph: int,
        title: str,
        xlabel: str,
        ylabel: str,
        pts: list[dict[str, Any]],
        fx: str,
        fy: str,
        xmax: float,
        ymax: float,
        vx: float,
        hy: float,
    ) -> None:
        cv2.rectangle(canvas, (x0, y0), (x0 + pw, y0 + ph), (255, 255, 255), -1)
        cv2.rectangle(canvas, (x0, y0), (x0 + pw, y0 + ph), (218, 212, 206), 1)
        cv2.putText(canvas, title, (x0, y0 - 12), font, 0.56, (30, 42, 37), 1, cv2.LINE_AA)

        def map_pt(xv: float, yv: float) -> tuple[int, int]:
            px = int(x0 + 18 + max(0.0, min(1.0, xv / xmax)) * (pw - 36))
            py = int(y0 + ph - 18 - max(0.0, min(1.0, yv / ymax)) * (ph - 36))
            return px, py

        # Grid lines
        for t in (0.25, 0.5, 0.75):
            gx = int(x0 + 18 + t * (pw - 36))
            gy = int(y0 + 18 + t * (ph - 36))
            cv2.line(canvas, (gx, y0 + 18), (gx, y0 + ph - 18), (235, 238, 240), 1)
            cv2.line(canvas, (x0 + 18, gy), (x0 + pw - 18, gy), (235, 238, 240), 1)

        # Threshold guides
        vx_px, _ = map_pt(vx, 0.0)
        _, hy_px = map_pt(0.0, hy)
        cv2.line(canvas, (vx_px, y0 + 18), (vx_px, y0 + ph - 18), (110, 120, 130), 1, cv2.LINE_AA)
        cv2.line(canvas, (x0 + 18, hy_px), (x0 + pw - 18, hy_px), (140, 150, 160), 1, cv2.LINE_AA)

        counts = Counter(p["recommended_version"] for p in pts)
        for p in pts:
            yv = float(p[fy]) * (100.0 if fy == "glare_frac" else 1.0)
            px, py = map_pt(float(p[fx]), yv)
            col = color_map.get(p["recommended_version"], (90, 90, 90))
            cv2.circle(canvas, (px, py), 6, col, -1, cv2.LINE_AA)
            cv2.circle(canvas, (px, py), 6, (25, 30, 35), 1, cv2.LINE_AA)

        cv2.putText(
            canvas,
            f"x: {xlabel} (0..{xmax:g}, ref={vx:g})",
            (x0 + 12, y0 + ph + 24),
            font,
            0.44,
            (85, 95, 105),
            1,
            cv2.LINE_AA,
        )
        cv2.putText(
            canvas,
            f"y: {ylabel} (0..{ymax:g}, ref={hy:g})",
            (x0 + 12, y0 + ph + 44),
            font,
            0.44,
            (85, 95, 105),
            1,
            cv2.LINE_AA,
        )
        # Legend strip
        lx = x0 + 14
        for ver in ("0.2.0", "0.1.0"):
            n = counts.get(ver, 0)
            cv2.circle(canvas, (lx, y0 + 26), 5, color_map[ver], -1, cv2.LINE_AA)
            lbl = f"Advised v{ver} (n={n})"
            cv2.putText(canvas, lbl, (lx + 11, y0 + 30), font, 0.43, (30, 40, 50), 1, cv2.LINE_AA)
            lx += 165

    micro_rows = [r for r in rows if r["target_pack"] == "microscopy-materials-morphology"]
    mfg_rows = [r for r in rows if r["target_pack"] == "manufacturing-surface-inspection"]
    draw_panel(
        40,
        88,
        550,
        340,
        "Microscopy Advisor Space (SEM HC2/HC1 + MAHLI)",
        "Foreground Fraction",
        "Dark Border Fraction",
        micro_rows,
        "fg_frac",
        "dark_border_frac",
        1.0,
        1.0,
        0.30,
        0.55,
    )
    draw_panel(
        650,
        88,
        550,
        340,
        "Manufacturing Advisor Space (VisA capsules + candle)",
        "Colorfulness Index",
        "Specular Glare (%)",
        mfg_rows,
        "colorfulness",
        "glare_frac",
        80.0,
        2.0,
        12.0,
        1.5,
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out_path), canvas)


def main() -> int:
    out_dir = REPO_ROOT / "implementation" / "evidence" / "phase-69"
    charts_dir = out_dir / "charts"
    charts_dir.mkdir(parents=True, exist_ok=True)

    sem_root = REPO_ROOT / "data/external/zenodo-sem-particles/extracted/Data_S2_data/micrographs"
    opt_root = (
        REPO_ROOT
        / "data/external/zenodo-optical-grains/extracted"
        / "Preston et al Stimson Grain Size Data/MAHLI images"
    )
    visa_root = REPO_ROOT / "data/external/visa/extracted_subset"

    hc2_paths = sorted(sem_root.glob("HC2/*n.jpg")) if sem_root.is_dir() else []
    hc1_paths = sorted(sem_root.glob("HC1/*n.jpg")) if sem_root.is_dir() else []
    mahli_paths = (
        sorted(
            p for p in opt_root.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".tif"}
        )
        if opt_root.is_dir()
        else []
    )
    capsules_paths = (
        sorted((visa_root / "capsules/Data/Images/Anomaly").glob("*.JPG"))[:15]
        + sorted((visa_root / "capsules/Data/Images/Normal").glob("*.JPG"))[:15]
        if (visa_root / "capsules/Data/Images").is_dir()
        else []
    )
    candle_paths = (
        sorted((visa_root / "candle/Data/Images/Anomaly").glob("*.JPG"))[:15]
        + sorted((visa_root / "candle/Data/Images/Normal").glob("*.JPG"))[:15]
        if (visa_root / "candle/Data/Images").is_dir()
        else []
    )

    summaries: list[dict[str, Any]] = []
    all_rows: list[dict[str, Any]] = []

    for label, paths, pack_id in [
        ("SEM_HC2", hc2_paths, "microscopy-materials-morphology"),
        ("SEM_HC1", hc1_paths, "microscopy-materials-morphology"),
        ("Optical_MAHLI", mahli_paths, "microscopy-materials-morphology"),
        ("VisA_capsules", capsules_paths, "manufacturing-surface-inspection"),
        ("VisA_candle", candle_paths, "manufacturing-surface-inspection"),
    ]:
        if paths:
            s, r = _eval_image_set(label, paths, pack_id)
            summaries.append(s)
            all_rows.extend(r)

    # Tier 0 synthetic checks
    vig_bytes = _make_vignetted_brightfield()
    glare_bytes = _make_glare_surface()
    blur_bytes = _make_blur_frame()
    dark_bytes = _make_dark_frame()

    vig_adv = compute_frame_suitability(vig_bytes, task_pack_id="microscopy-materials-morphology")
    glare_adv = compute_frame_suitability(
        glare_bytes, task_pack_id="manufacturing-surface-inspection"
    )
    blur_adv = compute_frame_suitability(blur_bytes, task_pack_id="microscopy-materials-morphology")
    dark_adv = compute_frame_suitability(dark_bytes, task_pack_id="particle-inspection")

    # Side-by-side A/B comparisons
    micro_cmp = compare_pack_versions(
        JobInputManifestItem(
            asset_id="tier0_vig_bf",
            mime_type="image/png",
            sha256=hashlib.sha256(vig_bytes).hexdigest(),
            byte_size=len(vig_bytes),
        ),
        vig_bytes,
        "microscopy-materials-morphology",
        "0.1.0",
        "0.2.0",
        {"background_polarity": "dark_on_bright"},
    )
    mfg_cmp = compare_pack_versions(
        JobInputManifestItem(
            asset_id="tier0_glare_sfc",
            mime_type="image/png",
            sha256=hashlib.sha256(glare_bytes).hexdigest(),
            byte_size=len(glare_bytes),
        ),
        glare_bytes,
        "manufacturing-surface-inspection",
        "0.1.0",
        "0.2.0",
        {},
    )

    chart_path = charts_dir / "p69_advisor_feature_space.png"
    _render_chart(all_rows, chart_path)

    csv_path = out_dir / "p69_advisor_per_image.csv"
    if all_rows:
        with csv_path.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.DictWriter(fh, fieldnames=list(all_rows[0].keys()))
            writer.writeheader()
            writer.writerows(all_rows)

    report = {
        "phase": "P69",
        "advisor_version": ADVISOR_VERSION,
        "evidence_type": "heuristic_capture_advisory_and_ab_comparison",
        "tier1_summaries": summaries,
        "tier0_synthetic_checks": {
            "vignetted_brightfield": {
                "verdict": vig_adv["capture_quality_verdict"],
                "vignette_delta": vig_adv["metrics"]["radial_vignette_delta"],
                "recommended_version": vig_adv["recommendations"][0]["recommended_version"],
            },
            "glare_surface": {
                "verdict": glare_adv["capture_quality_verdict"],
                "glare_fraction": glare_adv["metrics"]["specular_glare_fraction"],
                "recommended_version": glare_adv["recommendations"][0]["recommended_version"],
            },
            "blur_frame": {
                "verdict": blur_adv["capture_quality_verdict"],
                "flags": blur_adv["quality_flags"],
            },
            "dark_frame": {
                "verdict": dark_adv["capture_quality_verdict"],
                "flags": dark_adv["quality_flags"],
            },
        },
        "ab_comparisons": {
            "microscopy_vignetted_bf": micro_cmp,
            "manufacturing_glare_surface": mfg_cmp,
        },
        "artifacts": {
            "csv": "implementation/evidence/phase-69/p69_advisor_per_image.csv",
            "chart": "implementation/evidence/phase-69/charts/p69_advisor_feature_space.png",
        },
    }

    out_json = out_dir / "p69_advisor_benchmark.json"
    out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(
        json.dumps(
            {
                "tier1_summaries": summaries,
                "tier0_synthetic_checks": report["tier0_synthetic_checks"],
            },
            indent=2,
        )
    )
    print("Microscopy A/B delta:", json.dumps(micro_cmp["delta"]))
    print("Manufacturing A/B delta:", json.dumps(mfg_cmp["delta"]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
