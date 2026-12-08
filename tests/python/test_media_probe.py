from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from PIL import Image
from vision_worker.media_probe import generate_derivative, probe_media


def _make_sample_image(path: Path, size: tuple[int, int] = (480, 360), fmt: str = "PNG") -> None:
    img = Image.new("RGB", size, color=(32, 128, 196))
    img.save(path, format=fmt)


def test_probe_valid_png_jpeg_and_webp(tmp_path: Path) -> None:
    png_path = tmp_path / "sample.png"
    jpg_path = tmp_path / "sample.jpg"
    webp_path = tmp_path / "sample.webp"
    _make_sample_image(png_path, (640, 480), "PNG")
    _make_sample_image(jpg_path, (800, 600), "JPEG")
    _make_sample_image(webp_path, (320, 240), "WEBP")

    png_res = probe_media(png_path, "image/png")
    assert png_res["ok"] is True
    assert png_res["media_kind"] == "image"
    assert png_res["width"] == 640
    assert png_res["height"] == 480
    assert png_res["format"] == "PNG"

    jpg_res = probe_media(jpg_path, "image/jpeg")
    assert jpg_res["ok"] is True
    assert jpg_res["width"] == 800
    assert jpg_res["height"] == 600

    webp_res = probe_media(webp_path, "image/webp")
    assert webp_res["ok"] is True
    assert webp_res["width"] == 320
    assert webp_res["height"] == 240


def test_probe_rejects_corrupt_png_and_mime_mismatch(tmp_path: Path) -> None:
    corrupt_path = tmp_path / "corrupt.png"
    corrupt_path.write_bytes(b"\x89PNG\r\n\x1a\n" + b"NOT_A_VALID_PNG_STREAM")
    corrupt_res = probe_media(corrupt_path, "image/png")
    assert corrupt_res["ok"] is False
    assert corrupt_res["error_code"] == "CORRUPT_IMAGE_DATA"

    real_png = tmp_path / "real.png"
    _make_sample_image(real_png, (100, 100), "PNG")
    mismatch_res = probe_media(real_png, "image/jpeg")
    assert mismatch_res["ok"] is False
    assert mismatch_res["error_code"] == "MIME_FORMAT_MISMATCH"


def test_probe_rejects_decompression_bomb_over_pixel_cap(tmp_path: Path) -> None:
    # Craft minimal PNG header with 6000x5000 IHDR (30 MP > 25 MP cap) using Pillow or raw PNG
    import struct
    import zlib

    ihdr = struct.pack(">IIBBBBB", 6000, 5000, 8, 2, 0, 0, 0)
    ihdr_chunk = (
        struct.pack(">I", len(ihdr))
        + b"IHDR"
        + ihdr
        + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr) & 0xFFFFFFFF)
    )
    iend_chunk = (
        struct.pack(">I", 0) + b"IEND" + struct.pack(">I", zlib.crc32(b"IEND") & 0xFFFFFFFF)
    )
    bomb_path = tmp_path / "bomb.png"
    bomb_path.write_bytes(b"\x89PNG\r\n\x1a\n" + ihdr_chunk + iend_chunk)

    res = probe_media(bomb_path, "image/png")
    assert res["ok"] is False
    assert res["error_code"] in {"DECOMPRESSION_BOMB", "IMAGE_DIMENSIONS_EXCEED_LIMIT"}


def test_probe_valid_and_truncated_video_and_generate_derivatives(tmp_path: Path) -> None:
    ffmpeg_bin = shutil.which("ffmpeg") or (
        "/opt/homebrew/bin/ffmpeg" if os.path.isfile("/opt/homebrew/bin/ffmpeg") else None
    )
    assert ffmpeg_bin is not None, "ffmpeg must be installed in local dev environment"

    mp4_path = tmp_path / "tiny.mp4"
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=blue:s=320x240:d=1",
            "-c:v",
            "mpeg4",
            "-pix_fmt",
            "yuv420p",
            str(mp4_path),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr

    video_res = probe_media(mp4_path, "video/mp4")
    assert video_res["ok"] is True
    assert video_res["media_kind"] == "video"
    assert video_res["width"] == 320
    assert video_res["height"] == 240
    assert video_res["duration_ms"] >= 900

    truncated_mp4 = tmp_path / "truncated.mp4"
    truncated_mp4.write_bytes(mp4_path.read_bytes()[:64])
    bad_video = probe_media(truncated_mp4, "video/mp4")
    assert bad_video["ok"] is False

    # Image derivatives: thumbnail (<=320) & preview (<=1280)
    large_png = tmp_path / "large.png"
    _make_sample_image(large_png, (1600, 900), "PNG")

    thumb_out = tmp_path / "thumb.webp"
    thumb_res = generate_derivative(
        large_png, thumb_out, kind="thumbnail", src_mime_type="image/png"
    )
    assert thumb_res["ok"] is True
    assert thumb_res["width"] <= 320
    assert thumb_res["height"] <= 320
    assert thumb_res["byte_size"] > 0

    preview_out = tmp_path / "preview.webp"
    preview_res = generate_derivative(
        large_png, preview_out, kind="preview", src_mime_type="image/png"
    )
    assert preview_res["ok"] is True
    assert preview_res["width"] <= 1280
    assert preview_res["height"] <= 1280

    # Video thumbnail extraction
    video_thumb = tmp_path / "vthumb.webp"
    vthumb_res = generate_derivative(
        mp4_path, video_thumb, kind="thumbnail", src_mime_type="video/mp4"
    )
    assert vthumb_res["ok"] is True
    assert vthumb_res["width"] == 320
    assert vthumb_res["height"] == 240
