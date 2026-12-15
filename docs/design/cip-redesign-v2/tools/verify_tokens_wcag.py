"""Verify WCAG 2.1 AA contrast ratios for all text and interactive token pairs."""

from __future__ import annotations

import json
from pathlib import Path

TOKENS_PATH = Path(__file__).resolve().parent.parent / "tokens" / "tokens.json"


def _srgb_channel(c: int) -> float:
    x = c / 255.0
    return x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4


def luminance(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return 0.2126 * _srgb_channel(r) + 0.7152 * _srgb_channel(g) + 0.0722 * _srgb_channel(b)


def contrast_ratio(fg: str, bg: str) -> float:
    l1, l2 = luminance(fg), luminance(bg)
    hi, lo = max(l1, l2), min(l1, l2)
    return round((hi + 0.05) / (lo + 0.05), 2)


def main() -> None:
    data = json.loads(TOKENS_PATH.read_text())
    failures: list[str] = []

    for theme_name in ("light", "dark"):
        t = data["themes"][theme_name]
        checks = [
            ("text.primary / bg.surface", t["text"]["primary"], t["bg"]["surface"], 4.5),
            ("text.primary / bg.canvas", t["text"]["primary"], t["bg"]["canvas"], 4.5),
            ("text.secondary / bg.surface", t["text"]["secondary"], t["bg"]["surface"], 4.5),
            ("text.secondary / bg.canvas", t["text"]["secondary"], t["bg"]["canvas"], 4.5),
            ("text.muted / bg.surface", t["text"]["muted"], t["bg"]["surface"], 4.5),
            ("text.muted / bg.canvas", t["text"]["muted"], t["bg"]["canvas"], 4.5),
            (
                "text.onPrimary / action.primary",
                t["text"]["onPrimary"],
                t["action"]["primary"],
                4.5,
            ),
            (
                "action.primaryInkOnTint / action.primaryTint",
                t["action"]["primaryInkOnTint"],
                t["action"]["primaryTint"],
                4.5,
            ),
            ("text.onNav / nav.bg", t["text"]["onNav"], t["nav"]["bg"], 4.5),
            ("text.onNavMuted / nav.bg", t["text"]["onNavMuted"], t["nav"]["bg"], 4.5),
            ("nav.activeText / nav.activeBg", t["nav"]["activeText"], t["nav"]["activeBg"], 4.5),
            (
                "status.success / status.successBg",
                t["status"]["success"],
                t["status"]["successBg"],
                4.5,
            ),
            ("status.info / status.infoBg", t["status"]["info"], t["status"]["infoBg"], 4.5),
            (
                "status.violet / status.violetBg",
                t["status"]["violet"],
                t["status"]["violetBg"],
                4.5,
            ),
            (
                "status.warning / status.warningBg",
                t["status"]["warning"],
                t["status"]["warningBg"],
                4.5,
            ),
            (
                "status.danger / status.dangerBg",
                t["status"]["danger"],
                t["status"]["dangerBg"],
                4.5,
            ),
        ]
        print(f"=== {theme_name.upper()} THEME ===")
        for label, fg, bg, req in checks:
            cr = contrast_ratio(fg, bg)
            ok = cr >= req
            print(
                f"  [{'PASS' if ok else 'FAIL'}] {label}: {fg} on {bg} -> {cr}:1 (req >= {req}:1)"
            )
            if not ok:
                failures.append(f"{theme_name} {label}: {cr}:1 < {req}:1")

    if failures:
        raise SystemExit(f"WCAG contrast failures: {failures}")
    print("ALL_WCAG_CONTRAST_CHECKS_PASSED")


if __name__ == "__main__":
    main()
