"""CLI harness for P63 Physical Validation Readiness & Future Specimen Qualification."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from vision_worker.physical_validation import (  # noqa: E402
    evaluate_p63_readiness,
    run_bundle_evaluation,
)


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate P63-A readiness or run P63-B physical specimen bundle evaluation."
    )
    default_out = (
        REPO_ROOT / "implementation" / "evidence" / "phase-63" / "p63_readiness_report.json"
    )
    parser.add_argument(
        "--out",
        "--readiness-report",
        dest="out",
        type=Path,
        default=default_out,
        help="Output JSON report path.",
    )
    parser.add_argument(
        "--bundle-dir",
        type=Path,
        default=None,
        help="Optional captured physical specimen bundle directory to evaluate.",
    )
    parser.add_argument(
        "--allow-dry-run",
        action="store_true",
        help="Permit Tier 0 dry-run fixture bundles (explicitly labeled non-physical).",
    )
    args = parser.parse_args()

    if args.bundle_dir is not None:
        result = run_bundle_evaluation(args.bundle_dir, allow_dry_run=bool(args.allow_dry_run))
    else:
        result = evaluate_p63_readiness(REPO_ROOT)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
