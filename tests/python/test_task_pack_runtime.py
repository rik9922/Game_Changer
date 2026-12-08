from __future__ import annotations

import hashlib

import cv2
import numpy as np
import pytest
from vision_worker.adapters import (
    TRUSTED_ADAPTERS,
    execute_trusted_task_pack,
)
from vision_worker.contracts import JobInputManifestItem
from vision_worker.processors import ProcessingError, dispatch_task_pack


def _make_sample_png() -> tuple[JobInputManifestItem, bytes]:
    img = np.zeros((120, 160, 3), dtype=np.uint8)
    img[:, :80] = (200, 100, 40)
    img[:, 80:] = (30, 180, 220)
    ok, png = cv2.imencode(".png", img)
    assert ok
    raw = png.tobytes()
    manifest = JobInputManifestItem(
        asset_id="asset_sample_1",
        sha256=hashlib.sha256(raw).hexdigest(),
        mime_type="image/png",
        byte_size=len(raw),
    )
    return manifest, raw


def test_sample_color_stats_adapter_and_schema_validation() -> None:
    manifest, raw = _make_sample_png()
    result = execute_trusted_task_pack(
        "sample-color-stats",
        "0.1.0",
        [(manifest, raw)],
        {"bins": 8},
        max_pixels=25_000_000,
        worker_id="py-tp-test",
    )
    assert result.status == "complete"
    assert result.payload["coordinate_space"] == "pixel"
    assert result.payload["bins"] == 8
    assert result.payload["item_count"] == 1
    item = result.payload["items"][0]
    assert item["dimensions_px"] == {"width": 160, "height": 120}
    assert len(item["luminance_histogram"]) == 8
    assert abs(sum(item["luminance_histogram"]) - 1.0) < 0.01
    assert result.execution["algorithm_version"] == "sample-color-histogram-0.1"
    assert result.execution["adapter"] == "sample_color_histogram"
    assert set(TRUSTED_ADAPTERS.keys()) >= {
        "opencv_baseline",
        "opencv_calibration",
        "sample_color_histogram",
    }


def test_trusted_adapter_rejects_unknown_packs_and_invalid_parameters() -> None:
    manifest, raw = _make_sample_png()

    with pytest.raises(ProcessingError) as unknown_exc:
        dispatch_task_pack(
            "arbitrary-untrusted-pack",
            "0.1.0",
            [(manifest, raw)],
            {},
            max_pixels=25_000_000,
            worker_id="py-tp-test",
        )
    assert unknown_exc.value.error_code == "UNSUPPORTED_TASK_PACK"

    with pytest.raises(ProcessingError) as bad_param_exc:
        execute_trusted_task_pack(
            "sample-color-stats",
            "0.1.0",
            [(manifest, raw)],
            {"bins": 128},
            max_pixels=25_000_000,
            worker_id="py-tp-test",
        )
    assert bad_param_exc.value.error_code == "INVALID_TASK_PARAMETERS"

    tampered = JobInputManifestItem(
        asset_id="asset_sample_1",
        sha256="0" * 64,
        mime_type="image/png",
        byte_size=len(raw),
    )
    with pytest.raises(ProcessingError) as hash_exc:
        execute_trusted_task_pack(
            "sample-color-stats",
            "0.1.0",
            [(tampered, raw)],
            {"bins": 16},
            max_pixels=25_000_000,
            worker_id="py-tp-test",
        )
    assert hash_exc.value.error_code == "INPUT_HASH_MISMATCH"
