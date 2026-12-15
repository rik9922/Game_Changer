"""Build SCREEN_INDEX.md and completion_register.json from catalogue.txt.

Frame name: <ID>-<VIEWPORT>-<THEME>, e.g. LIVE-03-DESKTOP-DARK.
Target viewports: DESKTOP (1440x1000 / 1280x900), TABLET (1024x768), MOBILE (390x844 / 360x800).
Status is derived strictly from files on disk; DRAFT jpgs never report as DONE/accepted.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VP = {"D": "DESKTOP", "T": "TABLET", "M": "MOBILE"}
DIMS = {
    "DESKTOP": "1440x1000 (compact 1280x900)",
    "TABLET": "1024x768",
    "MOBILE": "390x844 (compact 360x800)",
}
THEMES = ("LIGHT", "DARK")


def main() -> None:
    frames: list[dict[str, object]] = []
    screens = 0
    by_area: dict[str, int] = {}
    for lineno, raw in enumerate((ROOT / "tools" / "catalogue.txt").read_text().splitlines(), 1):
        if not raw.strip() or raw.startswith("#"):
            continue
        parts = raw.split("|")
        if len(parts) != 10:
            raise ValueError(f"catalogue.txt line {lineno}: expected 10 columns, got {len(parts)}")
        sid, name, area, route, status, role, vps, states, components_raw, journey = parts
        components = [c.strip() for c in components_raw.split(",") if c.strip()]
        screens += 1
        area_slug = area.lower().replace(" ", "-")
        for v in vps:
            vp_name = VP[v]
            for t in THEMES:
                fid = f"{sid}-{vp_name}-{t}"
                png = ROOT / "screens" / area_slug / f"{fid}.png"
                jpg = ROOT / "screens" / area_slug / f"{fid}.jpg"
                if png.exists():
                    file_path = png
                    frame_status = "DRAFT_PNG"
                elif jpg.exists():
                    file_path = jpg
                    frame_status = "DRAFT_NEEDS_FIXES"
                else:
                    file_path = png
                    frame_status = "NOT_STARTED"
                frames.append(
                    {
                        "frame": fid,
                        "screen": sid,
                        "name": name,
                        "area": area,
                        "route": route,
                        "route_status": "existing" if status == "E" else "proposed",
                        "role": role,
                        "viewport": vp_name,
                        "target_dimensions": DIMS[vp_name],
                        "theme": t,
                        "states": states,
                        "components_used": components,
                        "user_journey": journey,
                        "file": str(file_path.relative_to(ROOT)),
                        "status": frame_status,
                    }
                )
                by_area[area] = by_area.get(area, 0) + 1

    (ROOT / "completion_register.json").write_text(json.dumps(frames, indent=2) + "\n")
    drafts = sum(1 for f in frames if f["status"] != "NOT_STARTED")
    lines = [
        "# CIP Redesign v2 — Screen Index & Completion Register",
        "",
        f"**Screens:** {screens}  |  **Frames (screen x viewport x theme):** {len(frames)}  |  "
        f"**Draft images on disk (none accepted):** {drafts}  |  **Not started:** {len(frames) - drafts}",
        "",
        "Target sizes: Desktop `1440x1000` (compact `1280x900`), Tablet `1024x768`, Mobile `390x844` (compact `360x800`).  ",
        "Route status `existing` = route present in `apps/web/src/router.tsx`; "
        "`proposed` = new product surface, not yet implemented. Frame status is derived from files on disk.",
        "",
        "## Frames by product area",
        "",
        "| Area | Frames |",
        "|---|---:|",
    ]
    for a, n in by_area.items():
        lines.append(f"| {a} | {n} |")
    lines += [
        "",
        "## Screen index",
        "",
        "| Screen | Name | Area | Route | Route status | Role | Viewports | States | Components used | User journey |",
        "|---|---|---|---|---|---|---|---|---|---|",
    ]
    seen: set[str] = set()
    for f in frames:
        sid = str(f["screen"])
        if sid in seen:
            continue
        seen.add(sid)
        vps = sorted({str(x["viewport"]) for x in frames if x["screen"] == sid})
        comps = ", ".join(f["components_used"])  # type: ignore[arg-type]
        lines.append(
            f"| {sid} | {f['name']} | {f['area']} | `{f['route']}` | {f['route_status']} | "
            f"{f['role']} | {', '.join(vps)} | {f['states']} | {comps} | {f['user_journey']} |"
        )
    (ROOT / "SCREEN_INDEX.md").write_text("\n".join(lines) + "\n")
    print(
        f"screens={screens} frames={len(frames)} drafts={drafts} not_started={len(frames) - drafts}"
    )


if __name__ == "__main__":
    main()
