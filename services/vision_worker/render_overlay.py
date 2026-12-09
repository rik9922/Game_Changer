from __future__ import annotations

import io
import json
import sys
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

MAX_EXPORT_EDGE = 1600


def _clamp_box(
    box: dict[str, Any], sx: float, sy: float, w: int, h: int
) -> tuple[int, int, int, int]:
    x0 = max(0, min(w - 1, int(round(float(box.get("x", 0)) * sx))))
    y0 = max(0, min(h - 1, int(round(float(box.get("y", 0)) * sy))))
    bw = max(2, int(round(float(box.get("width", 10)) * sx)))
    bh = max(2, int(round(float(box.get("height", 10)) * sy)))
    x1 = max(x0 + 1, min(w - 1, x0 + bw))
    y1 = max(y0 + 1, min(h - 1, y0 + bh))
    return x0, y0, x1, y1


def render_overlay_png(payload: dict[str, Any]) -> bytes:
    image_path = payload.get("image_path")
    overlays = payload.get("overlays", [])
    banner = str(payload.get("banner", "Camera Intelligence Overlay"))

    if isinstance(image_path, str) and Path(image_path).is_file():
        with Image.open(image_path) as src:
            rgb = src.convert("RGB")
            orig_w, orig_h = rgb.size
            scale = min(1.0, MAX_EXPORT_EDGE / max(1, orig_w, orig_h))
            out_w = max(64, int(round(orig_w * scale)))
            out_h = max(64, int(round(orig_h * scale)))
            if scale < 1.0:
                rgb = rgb.resize((out_w, out_h), Image.Resampling.BILINEAR)
            sx = out_w / max(1, orig_w)
            sy = out_h / max(1, orig_h)
    else:
        out_w, out_h = 800, 520
        sx, sy = 1.0, 1.0
        rgb = Image.new("RGB", (out_w, out_h), (241, 245, 249))

    draw = ImageDraw.Draw(rgb)
    # Draw top provenance bar
    draw.rectangle([(0, 0), (out_w, 24)], fill=(15, 23, 42))
    draw.text((8, 6), banner[:110], fill=(248, 250, 252))

    tone_colors = {
        "foreign": (220, 38, 38),
        "particle": (2, 132, 199),
        "region": (16, 185, 129),
        "annotation": (217, 119, 6),
    }

    if isinstance(overlays, list):
        for item in overlays[:200]:
            if not isinstance(item, dict):
                continue
            bbox = item.get("bbox")
            if isinstance(bbox, dict):
                x0, y0, x1, y1 = _clamp_box(bbox, sx, sy, out_w, out_h)
                tone = str(item.get("tone", "region"))
                color = tone_colors.get(tone, (16, 185, 129))
                draw.rectangle([(x0, y0), (x1, y1)], outline=color, width=2)
                label = item.get("label")
                if isinstance(label, str) and label:
                    draw.text((x0 + 2, max(26, y0 - 11)), label[:32], fill=color)
            centroid = item.get("centroid")
            if isinstance(centroid, dict):
                cx = max(0, min(out_w - 1, int(round(float(centroid.get("x", 0)) * sx))))
                cy = max(0, min(out_h - 1, int(round(float(centroid.get("y", 0)) * sy))))
                draw.ellipse([(cx - 3, cy - 3), (cx + 3, cy + 3)], fill=(239, 68, 68))

    out = io.BytesIO()
    rgb.save(out, format="PNG", optimize=True)
    return out.getvalue()


def main() -> int:
    raw = sys.stdin.read()
    payload = json.loads(raw) if raw.strip() else {}
    png_bytes = render_overlay_png(payload)
    sys.stdout.buffer.write(png_bytes)
    sys.stdout.buffer.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
