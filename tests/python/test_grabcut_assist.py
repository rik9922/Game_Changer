from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from vision_worker.grabcut_assist import run_grabcut_polygon


def test_run_grabcut_polygon_extracts_foreground_contour(tmp_path: Path) -> None:
    img = np.full((120, 120, 3), 25, dtype=np.uint8)
    cv2.circle(img, (60, 60), 28, (240, 220, 40), -1)
    img_path = tmp_path / "grabcut-sample.png"
    assert cv2.imwrite(str(img_path), img)

    res = run_grabcut_polygon(
        img_path,
        {"x": 20.0, "y": 20.0, "width": 80.0, "height": 80.0},
        iterations=2,
    )
    assert res["ok"] is True
    assert res["method"] == "opencv_grabcut"
    poly = res["polygon"]
    assert isinstance(poly, list)
    assert len(poly) >= 3
    for pt in poly:
        assert 0.0 <= pt["x"] <= 120.0
        assert 0.0 <= pt["y"] <= 120.0


def test_run_grabcut_polygon_rejects_missing_file(tmp_path: Path) -> None:
    res = run_grabcut_polygon(
        tmp_path / "missing.png",
        {"x": 0.0, "y": 0.0, "width": 20.0, "height": 20.0},
    )
    assert res["ok"] is False
    assert res["error_code"] == "MEDIA_FILE_NOT_FOUND"
