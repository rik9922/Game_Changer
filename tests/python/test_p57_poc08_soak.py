"""Phase 16 (P57 / POC-08) live soak harness smoke verification."""

from __future__ import annotations

import importlib.util
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any, cast

REPO_ROOT = Path(__file__).resolve().parents[2]
SOAK_PATH = REPO_ROOT / "scripts/poc/live-analysis/poc08_soak_benchmark.py"


def _load_run_soak() -> Callable[..., dict[str, Any]]:
    spec = importlib.util.spec_from_file_location("poc08_soak_benchmark", SOAK_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return cast("Callable[..., dict[str, Any]]", mod.run_soak)


def test_poc08_live_soak_harness_short_run(tmp_path: Path) -> None:
    run_soak = _load_run_soak()
    out_file = tmp_path / "poc08-smoke.json"
    report = run_soak(
        duration_seconds=2.4,
        fps=10.0,
        bucket_seconds=1.2,
        output_path=out_file,
    )
    assert out_file.exists()
    assert report["passed"] is True
    assert report["clean_shutdown"] is True
    assert report["errors"] == 0
    assert report["frames_processed"] > 0
    assert report["frame_accounting_exact"] is True
    assert report["peak_rss_mb"] > 0.0
    assert report["peak_rss_mb"] < 2048.0
    assert len(report["buckets"]) >= 2
