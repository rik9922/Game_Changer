from __future__ import annotations

import argparse
import sys

from vision_worker.config import WorkerConfig
from vision_worker.worker import VisionWorker


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Camera Intelligence Local Vision Worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Poll for at most one job, process it if available, and exit",
    )
    args = parser.parse_args(argv)

    config = WorkerConfig.from_env()
    worker = VisionWorker(config)

    if args.once:
        outcome = worker.run_once()
        print(f"vision_worker outcome={outcome}")
        return 0

    worker.run_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())
