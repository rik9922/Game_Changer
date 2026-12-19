"""Phase 70 automated conformance, SBOM hygiene & cross-phase integrity tests."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]


def _load_conformance_module() -> Any:
    script_path = REPO_ROOT / "scripts" / "qa" / "verify_repo_conformance.py"
    spec = importlib.util.spec_from_file_location("verify_repo_conformance", script_path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_p70_full_repo_conformance_gate() -> None:
    mod = _load_conformance_module()
    report = mod.run_conformance_checks(REPO_ROOT)
    assert report["ok"] is True, f"Conformance errors: {report['errors']}"
    assert report["migrations_count"] == 22
    assert report["task_pack_manifests_count"] >= 8
    assert report["broken_links_count"] == 0
    assert report["phase_rows_count"] >= 71


def test_p70_sbom_matches_lockfile_and_metadata_version() -> None:
    sbom = json.loads((REPO_ROOT / "docs/release/SBOM.cdx.json").read_text(encoding="utf-8"))
    assert sbom["bomFormat"] == "CycloneDX"
    assert sbom["specVersion"] == "1.5"
    assert sbom["metadata"]["component"]["version"] == "0.3.0"
    refs = {c["bom-ref"] for c in sbom["components"]}
    assert "npm:drizzle-orm@0.45.4" in refs
    assert "npm:drizzle-orm@0.41.0" not in refs
    assert "npm:vitest@4.1.12" in refs
    assert "npm:vitest@3.2.7" not in refs
    ski = next(c for c in sbom["components"] if c["bom-ref"] == "pypi:scikit-image@0.26.0")
    assert ski["licenses"][0]["license"]["name"] == "BSD License"
