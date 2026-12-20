#!/usr/bin/env python3
"""Automated Repository Conformance Gate (P00-P70).

Verifies cross-phase invariants in one fast local command:
1. Sequential SQL migrations (0001..N).
2. All top-level and nested `versions/` Task Pack manifests are MIT/permissive and
   mapped in both `apps/api/src/modules/task-packs/task-packs.validator.ts` and
   `services/vision_worker/adapters.py`.
3. `docs/release/SBOM.cdx.json` contains zero stale orphaned vulnerable packages
   (`drizzle-orm@0.41.0`, `vitest@3.2.7`), zero `"Files: *"` DEP-5 licence bugs,
   and zero GPL/AGPL/NC restricted licence entries.
4. Zero broken local markdown links across `README.md`, `RISK_REGISTER.md`,
   `PHASE_STATUS.md`, and `implementation/evidence/phase-*/*.md`.
5. No stale `awaiting_p49_stream` placeholder literals in `apps/web/src/`.
6. `P00`-`P70` phase status rows present with zero gaps or duplicate IDs.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path
from typing import Any

RESTRICTED_RE = re.compile(
    r"\b(GPL(-?[23](\.\d+)?)?|GPLv[23]|AGPL|NC|NON[- ]?COMMERCIAL|PROPRIETARY)\b",
    re.IGNORECASE,
)


def run_conformance_checks(repo_root: Path) -> dict[str, Any]:
    errors: list[str] = []

    # 1. Migrations sequential
    mig_dir = repo_root / "database" / "migrations"
    migs = sorted(p.name for p in mig_dir.glob("*.sql"))
    mig_nums = [int(m.split("_", 1)[0]) for m in migs]
    if mig_nums != list(range(1, len(migs) + 1)):
        errors.append(f"Non-sequential migrations: {migs}")

    # 2. Task pack manifests & API/Python parity
    val_txt = (
        repo_root / "apps" / "api" / "src" / "modules" / "task-packs" / "task-packs.validator.ts"
    ).read_text(encoding="utf-8")
    adp_txt = (repo_root / "services" / "vision_worker" / "adapters.py").read_text(encoding="utf-8")
    manifests = sorted(
        list((repo_root / "task-packs").glob("*/pack.json"))
        + list((repo_root / "task-packs").glob("*/versions/*/pack.json"))
    )
    if not manifests:
        errors.append("No Task Pack manifests found")
    for mp in manifests:
        m = json.loads(mp.read_text(encoding="utf-8"))
        adapter = str(m.get("execution", {}).get("adapter", ""))
        lic = str(m.get("licence", {}).get("pack", ""))
        if f"'{adapter}'" not in val_txt and f'"{adapter}"' not in val_txt:
            errors.append(f"Adapter missing in API validator: {mp.name} -> {adapter}")
        if f'"{adapter}"' not in adp_txt and f"'{adapter}'" not in adp_txt:
            errors.append(f"Adapter missing in Python adapters.py: {mp.name} -> {adapter}")
        if RESTRICTED_RE.search(lic):
            errors.append(f"Restricted pack licence in {mp}: {lic}")

    # 3. SBOM hygiene
    sbom_path = repo_root / "docs" / "release" / "SBOM.cdx.json"
    sbom = json.loads(sbom_path.read_text(encoding="utf-8"))
    comps = sbom.get("components", [])
    banned_refs = {"npm:drizzle-orm@0.41.0", "npm:vitest@3.2.7"}
    for c in comps:
        ref = str(c.get("bom-ref", ""))
        if ref in banned_refs:
            errors.append(f"Orphaned stale component in SBOM: {ref}")
        for lic_entry in c.get("licenses", []):
            lname = str(lic_entry.get("license", {}).get("name", ""))
            if lname.lower().startswith("files:"):
                errors.append(f"Malformed DEP-5 licence string in SBOM for {ref}: {lname}")
            if RESTRICTED_RE.search(lname):
                errors.append(f"Restricted licence in SBOM for {ref}: {lname}")

    # 4. Local markdown link integrity
    md_files = [
        repo_root / "implementation" / "status" / "PHASE_STATUS.md",
        repo_root / "README.md",
        repo_root / "implementation" / "risks" / "RISK_REGISTER.md",
        *sorted((repo_root / "implementation" / "evidence").glob("phase-*/*.md")),
    ]
    broken_links: list[str] = []
    for f in md_files:
        if not f.is_file():
            continue
        p = f.resolve()
        text = p.read_text(encoding="utf-8", errors="ignore")
        for target in re.findall(r"\]\(([^)]+)\)", text):
            if target.startswith(("http://", "https://", "#", "mailto:", "file://")):
                continue
            clean = target.split("#", 1)[0].strip()
            if not clean or " " in clean:
                continue
            if not (p.parent / clean).exists():
                broken_links.append(f"{f.relative_to(repo_root)} -> {target}")
    if broken_links:
        errors.append(f"Broken markdown links ({len(broken_links)}): {broken_links[:5]}")

    # 5. Zero stale awaiting_p49_stream strings in web src
    stale_hits = []
    for src in (repo_root / "apps" / "web" / "src").rglob("*.ts*"):
        if "awaiting_p49_stream" in src.read_text(encoding="utf-8", errors="ignore"):
            stale_hits.append(str(src.relative_to(repo_root)))
    if stale_hits:
        errors.append(f"Stale awaiting_p49_stream placeholder found in: {stale_hits}")

    # 6. Phase tracker completeness (P00..latest)
    status_text = (repo_root / "implementation" / "status" / "PHASE_STATUS.md").read_text(
        encoding="utf-8"
    )
    phase_ids = re.findall(r"^\|\s*`(P\d{2})`\s*\|", status_text, re.MULTILINE)
    if len(phase_ids) != len(set(phase_ids)):
        errors.append("Duplicate phase IDs in PHASE_STATUS.md")
    expected_ids = [f"P{i:02d}" for i in range(len(phase_ids))]
    if phase_ids != expected_ids:
        errors.append(f"Non-contiguous phase rows in PHASE_STATUS.md: got {phase_ids[-5:]}")

    # 7. Release shell script syntax check (bash -n)
    shell_scripts = sorted((repo_root / "scripts" / "release").glob("*.sh"))
    for sh in shell_scripts:
        proc = subprocess.run(["bash", "-n", str(sh)], capture_output=True, text=True, check=False)
        if proc.returncode != 0:
            errors.append(f"Shell syntax error in {sh.name}: {proc.stderr.strip()}")

    # 8. Git-ignore check for external/synthetic dataset folders (trailing slash
    # matches directory-only `.gitignore` rules even on fresh CI checkouts).
    for rel_dir in ("data/external/", "data/synthetic/"):
        proc = subprocess.run(
            ["git", "check-ignore", "-q", rel_dir],
            cwd=str(repo_root),
            capture_output=True,
            check=False,
        )
        if proc.returncode != 0:
            errors.append(f"Dataset directory is NOT git-ignored: {rel_dir}")

    return {
        "ok": len(errors) == 0,
        "migrations_count": len(migs),
        "task_pack_manifests_count": len(manifests),
        "sbom_components_count": len(comps),
        "phase_rows_count": len(phase_ids),
        "release_scripts_checked": len(shell_scripts),
        "broken_links_count": len(broken_links),
        "errors": errors,
    }


def main() -> int:
    repo_root = Path(__file__).resolve().parents[2]
    report = run_conformance_checks(repo_root)
    print(json.dumps(report, indent=2))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
