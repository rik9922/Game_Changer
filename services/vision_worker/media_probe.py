"""Structural media probing and bounded derivative generation for P15 Media Asset Manager."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys
import warnings
from pathlib import Path
from typing import Any

import cv2
from PIL import Image, ImageOps, UnidentifiedImageError

MAX_IMAGE_PIXELS = 25_000_000
MAX_IMAGE_DIM = 8192
MAX_VIDEO_DIM = 4096
MAX_VIDEO_DURATION_SECONDS = 600.0
ALLOWED_VIDEO_CODECS = frozenset({"h264", "hevc", "vp8", "vp9", "av1", "mpeg4", "mjpeg"})

MIME_TO_PIL_FORMATS: dict[str, frozenset[str]] = {
    "image/jpeg": frozenset({"JPEG", "MPO"}),
    "image/png": frozenset({"PNG"}),
    "image/webp": frozenset({"WEBP"}),
}


def _sha256_file(file_path: Path) -> tuple[str, int]:
    hasher = hashlib.sha256()
    total = 0
    with file_path.open("rb") as handle:
        while True:
            chunk = handle.read(65536)
            if not chunk:
                break
            hasher.update(chunk)
            total += len(chunk)
    return hasher.hexdigest(), total


def _resolve_tool(name: str) -> str | None:
    for candidate_dir in ("/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"):
        candidate = Path(candidate_dir) / name
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return shutil.which(name)


def probe_image(file_path: str | Path, declared_mime: str | None = None) -> dict[str, Any]:
    """Decode and structurally verify an image with Pillow and OpenCV."""
    path = Path(file_path)
    if not path.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Image file not found: {path}",
        }

    previous_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(path) as verify_img:
                verify_img.verify()

            with Image.open(path) as img:
                actual_format = (img.format or "").upper()
                width, height = img.size
                color_mode = img.mode
                exif = img.getexif()
                exif_orientation = int(exif.get(274, 1)) if exif else 1

                if width <= 0 or height <= 0:
                    return {
                        "ok": False,
                        "error_code": "INVALID_IMAGE_DIMENSIONS",
                        "error_message": f"Image has invalid dimensions {width}x{height}",
                    }

                if (
                    width > MAX_IMAGE_DIM
                    or height > MAX_IMAGE_DIM
                    or (width * height) > MAX_IMAGE_PIXELS
                ):
                    return {
                        "ok": False,
                        "error_code": "IMAGE_DIMENSIONS_EXCEED_LIMIT",
                        "error_message": f"Image dimensions {width}x{height} exceed runtime limit",
                    }

                if declared_mime is not None:
                    normalized_mime = declared_mime.strip().lower().split(";", 1)[0]
                    expected_formats = MIME_TO_PIL_FORMATS.get(normalized_mime)
                    if expected_formats is not None and actual_format not in expected_formats:
                        return {
                            "ok": False,
                            "error_code": "MIME_FORMAT_MISMATCH",
                            "error_message": (
                                f"Declared MIME {normalized_mime} does not match decoded format "
                                f"{actual_format or 'unknown'}"
                            ),
                        }

                img.load()

        mat = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
        if mat is None or mat.size == 0:
            return {
                "ok": False,
                "error_code": "CORRUPT_IMAGE_DATA",
                "error_message": "OpenCV failed to decode full image raster",
            }

        cv_height, cv_width = int(mat.shape[0]), int(mat.shape[1])
        channels = int(mat.shape[2]) if len(mat.shape) > 2 else 1
        if cv_width != width or cv_height != height:
            return {
                "ok": False,
                "error_code": "IMAGE_HEADER_RASTER_MISMATCH",
                "error_message": (
                    f"Pillow size {width}x{height} disagrees with OpenCV raster "
                    f"{cv_width}x{cv_height}"
                ),
            }

        has_alpha = color_mode in {"RGBA", "LA", "PA"} or channels == 4
        return {
            "ok": True,
            "media_kind": "image",
            "width": int(width),
            "height": int(height),
            "duration_ms": None,
            "format": actual_format,
            "color_mode": color_mode,
            "channels": channels,
            "has_alpha": has_alpha,
            "exif_orientation": exif_orientation,
            "megapixels": round((width * height) / 1_000_000, 4),
        }
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        return {
            "ok": False,
            "error_code": "DECOMPRESSION_BOMB",
            "error_message": str(exc),
        }
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError) as exc:
        return {
            "ok": False,
            "error_code": "CORRUPT_IMAGE_DATA",
            "error_message": f"Failed structural image verification: {exc}",
        }
    finally:
        Image.MAX_IMAGE_PIXELS = previous_limit


def _parse_frame_rate(raw_rate: str | None) -> float | None:
    if not raw_rate or "/" not in raw_rate:
        return None
    parts = raw_rate.split("/", 1)
    try:
        num = float(parts[0])
        den = float(parts[1])
    except ValueError:
        return None
    if den <= 0:
        return None
    return round(num / den, 3)


def probe_video(file_path: str | Path, declared_mime: str | None = None) -> dict[str, Any]:
    """Structurally verify video streams and decode first frame via ffprobe/ffmpeg."""
    path = Path(file_path)
    if not path.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Video file not found: {path}",
        }

    ffprobe_bin = _resolve_tool("ffprobe")
    ffmpeg_bin = _resolve_tool("ffmpeg")
    if ffprobe_bin is None or ffmpeg_bin is None:
        return {
            "ok": False,
            "error_code": "VIDEO_PROBE_UNAVAILABLE",
            "error_message": "ffprobe/ffmpeg tools are required for video verification",
        }

    try:
        probe_proc = subprocess.run(
            [
                ffprobe_bin,
                "-v",
                "error",
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "error_code": "VIDEO_PROBE_TIMEOUT",
            "error_message": "ffprobe timed out while inspecting video container",
        }

    if probe_proc.returncode != 0:
        stderr_snippet = (probe_proc.stderr or "").strip()[:300]
        return {
            "ok": False,
            "error_code": "CORRUPT_VIDEO_CONTAINER",
            "error_message": stderr_snippet or "ffprobe failed to inspect video container",
        }

    try:
        payload = json.loads(probe_proc.stdout)
    except json.JSONDecodeError:
        return {
            "ok": False,
            "error_code": "CORRUPT_VIDEO_CONTAINER",
            "error_message": "ffprobe emitted invalid JSON metadata",
        }

    streams = payload.get("streams") if isinstance(payload, dict) else None
    fmt = payload.get("format") if isinstance(payload, dict) else None
    if not isinstance(streams, list) or not isinstance(fmt, dict):
        return {
            "ok": False,
            "error_code": "CORRUPT_VIDEO_CONTAINER",
            "error_message": "Video metadata lacks streams or format container",
        }

    video_streams = [s for s in streams if isinstance(s, dict) and s.get("codec_type") == "video"]
    if not video_streams:
        return {
            "ok": False,
            "error_code": "MISSING_VIDEO_STREAM",
            "error_message": "Media container contains no video stream",
        }

    vstream = video_streams[0]
    codec_name = str(vstream.get("codec_name") or "").lower()
    if codec_name not in ALLOWED_VIDEO_CODECS:
        return {
            "ok": False,
            "error_code": "UNSUPPORTED_VIDEO_CODEC",
            "error_message": f"Unsupported video codec: {codec_name or 'unknown'}",
        }

    width = int(vstream.get("width") or 0)
    height = int(vstream.get("height") or 0)
    if width <= 0 or height <= 0 or width > MAX_VIDEO_DIM or height > MAX_VIDEO_DIM:
        return {
            "ok": False,
            "error_code": "INVALID_VIDEO_DIMENSIONS",
            "error_message": f"Video dimensions {width}x{height} outside allowed bounds",
        }

    raw_duration = vstream.get("duration") or fmt.get("duration")
    try:
        duration_sec = float(raw_duration) if raw_duration is not None else 0.0
    except (TypeError, ValueError):
        duration_sec = 0.0

    if duration_sec <= 0 or duration_sec > MAX_VIDEO_DURATION_SECONDS:
        return {
            "ok": False,
            "error_code": "INVALID_VIDEO_DURATION",
            "error_message": f"Video duration {duration_sec}s outside allowed range",
        }

    # Verify at least 1 video frame decodes cleanly without container truncation errors
    try:
        decode_proc = subprocess.run(
            [
                ffmpeg_bin,
                "-v",
                "error",
                "-i",
                str(path),
                "-frames:v",
                "1",
                "-f",
                "null",
                "-",
            ],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {
            "ok": False,
            "error_code": "VIDEO_DECODE_TIMEOUT",
            "error_message": "ffmpeg timed out while decoding initial video frame",
        }

    if decode_proc.returncode != 0:
        stderr_snippet = (decode_proc.stderr or "").strip()[:300]
        return {
            "ok": False,
            "error_code": "CORRUPT_VIDEO_STREAM",
            "error_message": stderr_snippet or "ffmpeg failed decoding first video frame",
        }

    duration_ms = max(1, round(duration_sec * 1000))
    return {
        "ok": True,
        "media_kind": "video",
        "width": width,
        "height": height,
        "duration_ms": duration_ms,
        "codec_name": codec_name,
        "pixel_format": str(vstream.get("pix_fmt") or "unknown"),
        "frame_rate": _parse_frame_rate(
            vstream.get("avg_frame_rate") or vstream.get("r_frame_rate")
        ),
        "stream_count": len(streams),
        "declared_mime": declared_mime,
    }


def probe_media(file_path: str | Path, mime_type: str) -> dict[str, Any]:
    """Dispatch structural probe based on declared MIME family."""
    normalized = mime_type.strip().lower().split(";", 1)[0]
    if normalized.startswith("video/"):
        return probe_video(file_path, normalized)
    if normalized.startswith("image/"):
        return probe_image(file_path, normalized)
    return {
        "ok": False,
        "error_code": "UNSUPPORTED_MEDIA_TYPE",
        "error_message": f"Unsupported media MIME type: {mime_type}",
    }


def generate_derivative(
    src_path: str | Path,
    dst_path: str | Path,
    *,
    kind: str,
    src_mime_type: str,
    max_dim: int | None = None,
) -> dict[str, Any]:
    """Generate a bounded thumbnail or preview image derivative without mutating the source."""
    source = Path(src_path)
    target = Path(dst_path)
    if not source.is_file():
        return {
            "ok": False,
            "error_code": "MEDIA_FILE_NOT_FOUND",
            "error_message": f"Source asset file not found: {source}",
        }

    if kind not in {"thumbnail", "preview"}:
        return {
            "ok": False,
            "error_code": "UNSUPPORTED_DERIVATIVE_KIND",
            "error_message": f"Python derivative generator does not support kind={kind}",
        }

    target_max_dim = max_dim if max_dim and max_dim > 0 else (320 if kind == "thumbnail" else 1280)
    target.parent.mkdir(parents=True, exist_ok=True)
    normalized_mime = src_mime_type.strip().lower().split(";", 1)[0]
    output_ext = target.suffix.lower().lstrip(".") or "webp"
    output_format = "PNG" if output_ext == "png" else "WEBP"
    output_mime = "image/png" if output_format == "PNG" else "image/webp"

    if normalized_mime.startswith("video/"):
        ffmpeg_bin = _resolve_tool("ffmpeg")
        if ffmpeg_bin is None:
            return {
                "ok": False,
                "error_code": "VIDEO_PROBE_UNAVAILABLE",
                "error_message": "ffmpeg is required to extract video derivative frames",
            }
        tmp_frame = target.with_name(f".{target.stem}.frame.png")
        try:
            proc = subprocess.run(
                [
                    ffmpeg_bin,
                    "-v",
                    "error",
                    "-y",
                    "-i",
                    str(source),
                    "-frames:v",
                    "1",
                    str(tmp_frame),
                ],
                capture_output=True,
                text=True,
                timeout=15,
                check=False,
            )
            if proc.returncode != 0 or not tmp_frame.is_file():
                return {
                    "ok": False,
                    "error_code": "DERIVATIVE_VIDEO_EXTRACT_FAILED",
                    "error_message": (proc.stderr or "").strip()[:300]
                    or "Failed to extract representative video frame",
                }
            previous_limit = Image.MAX_IMAGE_PIXELS
            Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
            try:
                with Image.open(tmp_frame) as frame_img:
                    converted = frame_img.convert("RGB")
                    converted.thumbnail((target_max_dim, target_max_dim), Image.Resampling.LANCZOS)
                    converted.save(target, format=output_format, quality=85)
                    width, height = converted.size
            finally:
                Image.MAX_IMAGE_PIXELS = previous_limit
        finally:
            tmp_frame.unlink(missing_ok=True)
    else:
        previous_limit = Image.MAX_IMAGE_PIXELS
        Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS
        try:
            with Image.open(source) as img:
                transposed = ImageOps.exif_transpose(img)
                if transposed is None:
                    transposed = img
                mode = "RGBA" if transposed.mode in {"RGBA", "LA", "PA"} else "RGB"
                working = transposed.convert(mode)
                working.thumbnail((target_max_dim, target_max_dim), Image.Resampling.LANCZOS)
                working.save(target, format=output_format, quality=85)
                width, height = working.size
        except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as exc:
            target.unlink(missing_ok=True)
            return {
                "ok": False,
                "error_code": "DERIVATIVE_GENERATION_FAILED",
                "error_message": f"Failed to generate {kind}: {exc}",
            }
        finally:
            Image.MAX_IMAGE_PIXELS = previous_limit

    sha256, byte_size = _sha256_file(target)
    return {
        "ok": True,
        "kind": kind,
        "width": int(width),
        "height": int(height),
        "byte_size": byte_size,
        "sha256": sha256,
        "mime_type": output_mime,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Camera Intelligence structural media prober")
    subparsers = parser.add_subparsers(dest="command", required=True)

    probe_parser = subparsers.add_parser("probe", help="Structurally probe a media file")
    probe_parser.add_argument("file_path")
    probe_parser.add_argument("--mime", required=True)

    deriv_parser = subparsers.add_parser(
        "derivative", help="Generate bounded image/video derivative"
    )
    deriv_parser.add_argument("src_path")
    deriv_parser.add_argument("dst_path")
    deriv_parser.add_argument("--kind", required=True, choices=["thumbnail", "preview"])
    deriv_parser.add_argument("--mime", required=True)
    deriv_parser.add_argument("--max-dim", type=int, default=0)

    args = parser.parse_args(argv)
    if args.command == "probe":
        result = probe_media(args.file_path, args.mime)
    else:
        result = generate_derivative(
            args.src_path,
            args.dst_path,
            kind=args.kind,
            src_mime_type=args.mime,
            max_dim=args.max_dim if args.max_dim > 0 else None,
        )

    sys.stdout.write(json.dumps(result) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
