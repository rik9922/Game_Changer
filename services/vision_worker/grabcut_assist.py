from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import cv2
import numpy as np

MAX_GRABCUT_PIXELS = 25_000_000
MAX_WORK_DIM = 1024


def run_grabcut_polygon(
    file_path: str | Path,
    bbox: dict[str, float],
    *,
    iterations: int = 3,
) -> dict[str, Any]:
    """Run bounded OpenCV GrabCut inside user-drawn ROI rectangle and return simplified polygon."""
    path = Path(file_path)
    if not path.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Image file not found: {path}",
        }

    mat = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if mat is None or mat.size == 0:
        return {
            "ok": False,
            "error_code": "CORRUPT_IMAGE_DATA",
            "error_message": "OpenCV failed to decode image for GrabCut assist",
        }

    h, w = int(mat.shape[0]), int(mat.shape[1])
    if (h * w) > MAX_GRABCUT_PIXELS:
        return {
            "ok": False,
            "error_code": "IMAGE_DIMENSIONS_EXCEED_LIMIT",
            "error_message": f"Image dimensions {w}x{h} exceed GrabCut 25 MP cap",
        }

    x0 = max(0, min(w - 2, int(round(float(bbox["x"])))))
    y0 = max(0, min(h - 2, int(round(float(bbox["y"])))))
    bw = max(4, min(w - x0 - 1, int(round(float(bbox["width"])))))
    bh = max(4, min(h - y0 - 1, int(round(float(bbox["height"])))))
    if bw < 4 or bh < 4:
        return {
            "ok": False,
            "error_code": "INVALID_GRABCUT_ROI",
            "error_message": "ROI bounding box must be at least 4x4 pixels inside image",
        }

    scale = min(1.0, float(MAX_WORK_DIM) / float(max(w, h)))
    if scale < 1.0:
        work_w = max(8, int(round(w * scale)))
        work_h = max(8, int(round(h * scale)))
        work = cv2.resize(mat, (work_w, work_h), interpolation=cv2.INTER_AREA)
    else:
        scale = 1.0
        work = mat
        work_h, work_w = h, w

    rx = max(0, min(work_w - 3, int(round(x0 * scale))))
    ry = max(0, min(work_h - 3, int(round(y0 * scale))))
    rw = max(2, min(work_w - rx - 1, int(round(bw * scale))))
    rh = max(2, min(work_h - ry - 1, int(round(bh * scale))))

    mask = np.zeros((work_h, work_w), dtype=np.uint8)
    bgd_model = np.zeros((1, 65), dtype=np.float64)
    fgd_model = np.zeros((1, 65), dtype=np.float64)
    iters = max(1, min(10, int(iterations)))

    try:
        cv2.grabCut(
            work,
            mask,
            (rx, ry, rw, rh),
            bgd_model,
            fgd_model,
            iters,
            cv2.GC_INIT_WITH_RECT,
        )
        fg_mask = np.where((mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
        contours, _ = cv2.findContours(fg_mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    except cv2.error:
        contours = []

    polygon: list[dict[str, float]] = []
    if contours:
        largest = max(contours, key=cv2.contourArea)
        peri = cv2.arcLength(largest, True)
        epsilon = max(1.0, 0.015 * peri)
        approx = cv2.approxPolyDP(largest, epsilon, True)
        if len(approx) >= 3:
            step = max(1, len(approx) // 48)
            for pt in approx[::step][:48]:
                px = round(float(pt[0][0]) / scale, 1)
                py = round(float(pt[0][1]) / scale, 1)
                polygon.append(
                    {
                        "x": max(0.0, min(float(w), px)),
                        "y": max(0.0, min(float(h), py)),
                    }
                )

    if len(polygon) < 3:
        polygon = [
            {"x": float(x0), "y": float(y0)},
            {"x": float(x0 + bw), "y": float(y0)},
            {"x": float(x0 + bw), "y": float(y0 + bh)},
            {"x": float(x0), "y": float(y0 + bh)},
        ]

    return {
        "ok": True,
        "method": "opencv_grabcut",
        "polygon": polygon,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Bounded OpenCV GrabCut annotation assist")
    parser.add_argument("--input", required=True)
    parser.add_argument("--x", type=float, required=True)
    parser.add_argument("--y", type=float, required=True)
    parser.add_argument("--width", type=float, required=True)
    parser.add_argument("--height", type=float, required=True)
    parser.add_argument("--iterations", type=int, default=3)
    args = parser.parse_args(argv)

    result = run_grabcut_polygon(
        args.input,
        {"x": args.x, "y": args.y, "width": args.width, "height": args.height},
        iterations=args.iterations,
    )
    sys.stdout.write(json.dumps(result) + "\n")
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
