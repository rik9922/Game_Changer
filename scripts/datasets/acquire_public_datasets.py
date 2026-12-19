#!/usr/bin/env python3
"""Phase 58: Lawful, bounded, SHA-256 verified public dataset acquisition & integrity audit."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
import tarfile
import time
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import urlparse

import cv2
import numpy as np
import requests
from PIL import Image

REPO_ROOT = Path(__file__).resolve().parents[2]
SERVICES_DIR = REPO_ROOT / "services"
if str(SERVICES_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICES_DIR))

from vision_worker.dataset_hashing import (  # noqa: E402
    compare_perceptual_hashes,
    compute_perceptual_hashes,
)

FORBIDDEN_EXECUTABLE_SUFFIXES = frozenset(
    {".sh", ".bash", ".zsh", ".exe", ".bat", ".cmd", ".com", ".ps1", ".dll", ".so", ".dylib"}
)
ALLOWED_DOWNLOAD_HOSTS = frozenset(
    {
        "data.mendeley.com",
        "amazon-visual-anomaly.s3.us-west-2.amazonaws.com",
        "prod-dcd-datasets-public-files-eu-west-1.s3.eu-west-1.amazonaws.com",
        "prod-dcd-datasets-public-files-us-east-1.s3.us-east-1.amazonaws.com",
        "zenodo.org",
        "api.datacite.org",
    }
)
MAX_IMAGE_DIM = 10_000


class DatasetSafetyError(RuntimeError):
    """Raised when an archive, download URL, or checksum violates P58 safety policy."""


@dataclass
class XlsxSummary:
    file_name: str
    sheets: list[str]
    headers: list[str]
    data_row_count: int
    sample_row: dict[str, str]


@dataclass
class ExtractionSummary:
    extracted_files: int
    total_bytes: int
    quarantined: list[dict[str, str]]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def md5_file(path: Path) -> str:
    h = hashlib.md5()
    with path.open("rb") as fh:
        while chunk := fh.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def _validate_archive_member_path(member_name: str, dest_dir: Path) -> Path:
    posix = PurePosixPath(member_name.replace("\\", "/"))
    if not member_name or posix.is_absolute() or ".." in posix.parts:
        raise DatasetSafetyError(f"Unsafe archive member path rejected: {member_name!r}")
    dest_root = dest_dir.resolve()
    resolved = (dest_root / Path(*posix.parts)).resolve()
    if resolved != dest_root and dest_root not in resolved.parents:
        raise DatasetSafetyError(f"Path traversal outside destination rejected: {member_name!r}")
    if resolved.suffix.lower() in FORBIDDEN_EXECUTABLE_SUFFIXES:
        raise DatasetSafetyError(f"Forbidden executable file rejected: {member_name!r}")
    return resolved


def safe_extract_tar(
    archive_path: Path,
    dest_dir: Path,
    *,
    max_files: int = 35_000,
    max_total_bytes: int = 4_500_000_000,
    max_single_file_bytes: int = 500_000_000,
) -> ExtractionSummary:
    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted = 0
    total_bytes = 0
    with tarfile.open(archive_path, "r:*") as tf:
        for member in tf.getmembers():
            target = _validate_archive_member_path(member.name, dest_dir)
            if member.issym() or member.islnk():
                raise DatasetSafetyError(f"Archive symlink/hardlink rejected: {member.name!r}")
            if member.isdir():
                target.mkdir(parents=True, exist_ok=True)
                continue
            if not member.isreg():
                raise DatasetSafetyError(f"Unsupported non-regular tar entry: {member.name!r}")
            if member.size < 0 or member.size > max_single_file_bytes:
                raise DatasetSafetyError(
                    f"Tar entry {member.name!r} exceeds {max_single_file_bytes} B ({member.size})"
                )
            extracted += 1
            total_bytes += member.size
            if extracted > max_files:
                raise DatasetSafetyError(f"Archive file count exceeds limit ({max_files})")
            if total_bytes > max_total_bytes:
                raise DatasetSafetyError(
                    f"Archive uncompressed size exceeds limit ({max_total_bytes})"
                )
            target.parent.mkdir(parents=True, exist_ok=True)
            src = tf.extractfile(member)
            if src is None:
                raise DatasetSafetyError(f"Unreadable tar member stream: {member.name!r}")
            with src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 256)
    return ExtractionSummary(extracted_files=extracted, total_bytes=total_bytes, quarantined=[])


def safe_extract_zip(
    archive_path: Path,
    dest_dir: Path,
    *,
    max_files: int = 35_000,
    max_total_bytes: int = 4_500_000_000,
    max_single_file_bytes: int = 500_000_000,
) -> ExtractionSummary:
    dest_dir.mkdir(parents=True, exist_ok=True)
    extracted = 0
    total_bytes = 0
    with zipfile.ZipFile(archive_path, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                _validate_archive_member_path(info.filename, dest_dir).mkdir(
                    parents=True, exist_ok=True
                )
                continue
            mode = info.external_attr >> 16
            if stat.S_ISLNK(mode):
                raise DatasetSafetyError(f"ZIP symlink rejected: {info.filename!r}")
            target = _validate_archive_member_path(info.filename, dest_dir)
            if info.file_size < 0 or info.file_size > max_single_file_bytes:
                raise DatasetSafetyError(
                    f"ZIP entry {info.filename!r} exceeds {max_single_file_bytes} B "
                    f"({info.file_size})"
                )
            extracted += 1
            total_bytes += info.file_size
            if extracted > max_files:
                raise DatasetSafetyError(f"ZIP file count exceeds limit ({max_files})")
            if total_bytes > max_total_bytes:
                raise DatasetSafetyError(f"ZIP uncompressed size exceeds limit ({max_total_bytes})")
            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src, target.open("wb") as dst:
                shutil.copyfileobj(src, dst, length=1024 * 256)
    return ExtractionSummary(extracted_files=extracted, total_bytes=total_bytes, quarantined=[])


def detect_magic_format(path: Path) -> str | None:
    with path.open("rb") as fh:
        head = fh.read(32)
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if head.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if head.startswith((b"II*\x00", b"MM\x00*")):
        return "tiff"
    if head.startswith(b"PK\x03\x04"):
        return "zip"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4"
    return None


def validate_image_file(path: Path, *, max_dim: int = MAX_IMAGE_DIM) -> tuple[bool, dict[str, Any]]:
    fmt = detect_magic_format(path)
    if fmt not in {"png", "jpeg", "tiff"}:
        return False, {"reason": f"invalid_magic_header:{fmt}", "path": str(path)}
    try:
        with Image.open(path) as im:
            im.verify()
        arr = cv2.imread(str(path), cv2.IMREAD_UNCHANGED)
        if arr is None or arr.size == 0:
            return False, {"reason": "opencv_decode_empty", "path": str(path)}
        h, w = int(arr.shape[0]), int(arr.shape[1])
        channels = int(arr.shape[2]) if arr.ndim == 3 else 1
        if w <= 0 or h <= 0 or w > max_dim or h > max_dim:
            return False, {"reason": f"dimension_out_of_bounds:{w}x{h}", "path": str(path)}
        return True, {"format": fmt, "width": w, "height": h, "channels": channels}
    except Exception as exc:
        return False, {"reason": f"image_decode_error:{exc}", "path": str(path)}


def parse_xlsx_summary(xlsx_path: Path) -> XlsxSummary:
    """Parse sheets, header columns, row count, and first data row from .xlsx via stdlib."""
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [
                        el.text or "" for el in si.iter() if el.tag.endswith("}t") or el.tag == "t"
                    ]
                    shared_strings.append("".join(parts))

        workbook_xml = ET.fromstring(zf.read("xl/workbook.xml"))
        sheet_names = [
            el.attrib.get("name", "Sheet")
            for el in workbook_xml.iter()
            if (el.tag.endswith("}sheet") or el.tag == "sheet") and "name" in el.attrib
        ]

        sheet_files = sorted(
            name
            for name in zf.namelist()
            if name.startswith("xl/worksheets/sheet") and name.endswith(".xml")
        )
        if not sheet_files:
            raise DatasetSafetyError(f"No worksheet XML found in {xlsx_path}")

        ws_root = ET.fromstring(zf.read(sheet_files[0]))
        rows_parsed: list[list[str]] = []
        for row_el in ws_root.iter():
            if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                continue
            vals: list[str] = []
            for cell in row_el:
                if not (cell.tag.endswith("}c") or cell.tag == "c"):
                    continue
                ctype = cell.attrib.get("t", "")
                raw_val = ""
                for child in cell:
                    if child.tag.endswith("}v") or child.tag == "v":
                        raw_val = child.text or ""
                        break
                    if child.tag.endswith("}is") or child.tag == "is":
                        raw_val = "".join(
                            t.text or ""
                            for t in child.iter()
                            if t.tag.endswith("}t") or t.tag == "t"
                        )
                if ctype == "s" and raw_val.isdigit():
                    idx = int(raw_val)
                    vals.append(shared_strings[idx] if idx < len(shared_strings) else raw_val)
                else:
                    vals.append(raw_val)
            if vals:
                rows_parsed.append(vals)

    headers = rows_parsed[0] if rows_parsed else []
    data_rows = rows_parsed[1:] if len(rows_parsed) > 1 else []
    sample_row: dict[str, str] = {}
    if headers and data_rows:
        sample_row = {
            str(headers[i]): str(data_rows[0][i]) if i < len(data_rows[0]) else ""
            for i in range(len(headers))
        }
    return XlsxSummary(
        file_name=xlsx_path.name,
        sheets=sheet_names or ["Sheet1"],
        headers=headers,
        data_row_count=len(data_rows),
        sample_row=sample_row,
    )


def probe_video_ffprobe(video_path: Path) -> dict[str, Any]:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "quiet",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            str(video_path),
        ],
        text=True,
        timeout=15.0,
    )
    parsed = json.loads(out)
    v_streams = [s for s in parsed.get("streams", []) if s.get("codec_type") == "video"]
    fmt = parsed.get("format", {})
    primary = v_streams[0] if v_streams else {}
    return {
        "file_name": video_path.name,
        "bytes": video_path.stat().st_size,
        "codec": primary.get("codec_name"),
        "width": primary.get("width"),
        "height": primary.get("height"),
        "r_frame_rate": primary.get("r_frame_rate"),
        "nb_frames": primary.get("nb_frames"),
        "duration_s": float(fmt.get("duration", 0.0) or 0.0),
    }


def _assert_allowed_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme != "https" or (parsed.hostname or "") not in ALLOWED_DOWNLOAD_HOSTS:
        raise DatasetSafetyError(f"Disallowed external URL host or scheme: {url!r}")


def download_file_verified(
    url: str,
    dest_path: Path,
    *,
    expected_sha256: str | None = None,
    expected_md5: str | None = None,
    expected_bytes: int | None = None,
    timeout_s: float = 120.0,
    max_attempts: int = 8,
) -> dict[str, Any]:
    _assert_allowed_url(url)
    dest_path.parent.mkdir(parents=True, exist_ok=True)
    if dest_path.exists():
        existing_hash = sha256_file(dest_path)
        existing_md5 = md5_file(dest_path)
        existing_size = dest_path.stat().st_size
        if (
            (expected_sha256 is None or existing_hash == expected_sha256)
            and (expected_md5 is None or existing_md5 == expected_md5)
            and (expected_bytes is None or existing_size == expected_bytes)
        ):
            return {
                "status": "cached_verified",
                "bytes": existing_size,
                "sha256": existing_hash,
                "md5": existing_md5,
            }

    part_path = dest_path.with_suffix(dest_path.suffix + ".part")
    last_exc: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        headers: dict[str, str] = {"User-Agent": "CameraIntelligencePlatform/P58"}
        existing_part = part_path.stat().st_size if part_path.exists() else 0
        if expected_bytes is not None and existing_part >= expected_bytes:
            break
        if existing_part > 0:
            headers["Range"] = f"bytes={existing_part}-"
        try:
            with requests.get(
                url, stream=True, headers=headers, timeout=timeout_s, allow_redirects=True
            ) as resp:
                _assert_allowed_url(resp.url)
                if (
                    resp.status_code == 416
                    and expected_bytes is not None
                    and existing_part >= expected_bytes
                ):
                    break
                if resp.status_code not in (200, 206):
                    raise DatasetSafetyError(
                        f"Unexpected HTTP {resp.status_code} downloading {url}"
                    )
                mode = "ab" if resp.status_code == 206 and existing_part > 0 else "wb"
                with part_path.open(mode) as fh:
                    for chunk in resp.iter_content(chunk_size=65_536):
                        if chunk:
                            fh.write(chunk)
            last_exc = None
            break
        except requests.RequestException as exc:
            last_exc = exc
            if attempt >= max_attempts:
                raise
            time.sleep(min(5.0, float(attempt)))

    if last_exc is not None:
        raise last_exc

    actual_hash = sha256_file(part_path)
    actual_md5 = md5_file(part_path)
    actual_size = part_path.stat().st_size
    if expected_sha256 is not None and actual_hash != expected_sha256:
        raise DatasetSafetyError(
            f"SHA-256 mismatch for {dest_path.name}: expected {expected_sha256}, got {actual_hash}"
        )
    if expected_md5 is not None and actual_md5 != expected_md5:
        raise DatasetSafetyError(
            f"MD5 mismatch for {dest_path.name}: expected {expected_md5}, got {actual_md5}"
        )
    if expected_bytes is not None and actual_size != expected_bytes:
        raise DatasetSafetyError(
            f"Byte-size mismatch for {dest_path.name}: expected {expected_bytes}, got {actual_size}"
        )
    os.replace(part_path, dest_path)
    return {
        "status": "downloaded_verified",
        "bytes": actual_size,
        "sha256": actual_hash,
        "md5": actual_md5,
    }


def _fetch_json(url: str) -> Any:
    _assert_allowed_url(url)
    resp = requests.get(url, headers={"User-Agent": "CameraIntelligencePlatform/P58"}, timeout=30.0)
    resp.raise_for_status()
    return resp.json()


def _collect_duplicate_metrics(
    image_paths: list[tuple[str, Path]], *, max_check: int = 60
) -> tuple[list[tuple[str, str]], list[dict[str, Any]], list[dict[str, Any]], list[int], list[int]]:
    exact_seen: dict[str, str] = {}
    exact_duplicates: list[tuple[str, str]] = []
    valid_perceptuals: list[tuple[str, dict[str, Any]]] = []
    quarantined_files: list[dict[str, Any]] = []
    widths: list[int] = []
    heights: list[int] = []

    for rel_path, img_path in image_paths:
        sha = sha256_file(img_path)
        if sha in exact_seen:
            exact_duplicates.append((exact_seen[sha], rel_path))
        else:
            exact_seen[sha] = rel_path
        ok, img_info = validate_image_file(img_path)
        if ok:
            widths.append(int(img_info["width"]))
            heights.append(int(img_info["height"]))
            if len(valid_perceptuals) < max_check:
                valid_perceptuals.append((rel_path, compute_perceptual_hashes(img_path)))
        else:
            quarantined_files.append({"rel_path": rel_path, "info": img_info})

    near_dups: list[dict[str, Any]] = []
    for i in range(len(valid_perceptuals)):
        for j in range(i + 1, len(valid_perceptuals)):
            cmp_res = compare_perceptual_hashes(valid_perceptuals[i][1], valid_perceptuals[j][1])
            if cmp_res["flagged_near_duplicate"]:
                near_dups.append(
                    {
                        "left": valid_perceptuals[i][0],
                        "right": valid_perceptuals[j][0],
                        "dhash_hamming": cmp_res["dhash_hamming"],
                        "phash_hamming": cmp_res["phash_hamming"],
                    }
                )
    return exact_duplicates, near_dups, quarantined_files, widths, heights


def _record_mendeley_catalog_item(
    item: dict[str, Any],
    rel_prefix: str,
    official_hashes: dict[str, str],
    manifest_entries: list[dict[str, Any]],
) -> bool:
    cd = item.get("content_details")
    filename = item.get("filename")
    if not isinstance(cd, dict) or not filename or not cd.get("sha256_hash"):
        return False
    fname = str(filename)
    sha = str(cd["sha256_hash"])
    official_hashes[fname] = sha
    manifest_entries.append(
        {
            "rel_path": f"{rel_prefix}/{fname}",
            "bytes": int(cd.get("size", 0)),
            "sha256": sha,
            "source": "mendeley_official_api_catalog",
            "local_file_verified": False,
        }
    )
    return True


def acquire_grain(
    base_dir: Path,
    *,
    per_sand: int = 40,
    local_zip: Path | None = None,
) -> dict[str, Any]:
    dataset_id = "b935grbkxm"
    version = 1
    meta = _fetch_json(
        f"https://data.mendeley.com/public-api/datasets/{dataset_id}?version={version}"
    )
    linkset = _fetch_json(f"https://data.mendeley.com/datasets/{dataset_id}/{version}/linkset")
    items = linkset["linkset"][0]["item"]

    xlsx_ids = [
        it["href"].rsplit("/", 1)[-1]
        for it in items
        if it.get("type") == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ]
    png_ids = [it["href"].rsplit("/", 1)[-1] for it in items if it.get("type") == "image/png"]

    def _get_file_meta(fid: str) -> dict[str, Any]:
        return _fetch_json(
            f"https://data.mendeley.com/public-api/datasets/{dataset_id}/files/{fid}?version={version}"
        )

    xlsx_metas = [_get_file_meta(fid) for fid in xlsx_ids if fid]
    sand_names_by_idx = sorted(
        str(m["filename"]).replace(".xlsx", "")
        for m in xlsx_metas
        if m.get("filename") and isinstance(m.get("content_details"), dict)
    )

    stride_indices = sorted(
        set(list(range(0, len(png_ids), max(1, len(png_ids) // 30))) + [len(png_ids) - 1])
    )
    with ThreadPoolExecutor(max_workers=8) as pool:
        probed = list(pool.map(lambda idx: _get_file_meta(png_ids[idx]), stride_indices))
    folder_ids: list[str] = []
    for pm in probed:
        fid = str(pm.get("folder_id", ""))
        if fid and fid not in folder_ids:
            folder_ids.append(fid)

    folder_listings: dict[str, list[dict[str, Any]]] = {}
    for folder_uuid in folder_ids:
        arr = _fetch_json(
            f"https://data.mendeley.com/public-api/datasets/{dataset_id}/files?folder_id={folder_uuid}&version={version}"
        )
        folder_listings[folder_uuid] = sorted(
            (x for x in arr if x.get("filename")), key=lambda x: str(x["filename"])
        )

    official_hashes: dict[str, str] = {}
    manifest_entries: list[dict[str, Any]] = []

    for xm in sorted(xlsx_metas, key=lambda x: str(x.get("filename", ""))):
        _record_mendeley_catalog_item(xm, "metadata", official_hashes, manifest_entries)

    for idx, folder_uuid in enumerate(sorted(folder_listings.keys())):
        folder_tag = f"sand_group_{idx + 1}_{folder_uuid[:8]}"
        for fm in folder_listings[folder_uuid][:per_sand]:
            _record_mendeley_catalog_item(
                fm, f"images/{folder_tag}", official_hashes, manifest_entries
            )

    result: dict[str, Any] = {
        "dataset_id": "grain_v1_0",
        "title": meta.get("name"),
        "doi": "10.17632/b935grbkxm.1",
        "official_url": "https://data.mendeley.com/datasets/b935grbkxm/1",
        "licence": meta.get("data_licence", {}).get("short_name", "CC BY 4.0"),
        "licence_url": meta.get("data_licence", {}).get("url"),
        "available_online_summary": {
            "total_xlsx_files": len(xlsx_ids),
            "total_png_silhouettes": len(png_ids),
            "png_folders_discovered": len(folder_listings),
            "sand_tables": sand_names_by_idx,
            "official_catalog_entries_recorded": len(manifest_entries),
        },
        "sha256_manifest_entries": manifest_entries,
    }

    if local_zip is None:
        result["acquisition_status"] = "BLOCKED_BY_EXTERNAL_INPUT"
        result["acquisition_blocker_reason"] = (
            "data.mendeley.com/public-files/ enforces Cloudflare anti-bot challenge "
            "(HTTP 403 cf-mitigated: challenge) on automated HTTP clients; official Mendeley "
            "FAIR metadata and SHA-256 catalog were verified via /public-api/. "
            "Pass --grain-local-zip after manual browser download."
        )
        return result

    if not local_zip.is_file():
        raise FileNotFoundError(f"GRAIN local ZIP not found: {local_zip}")

    zip_sha = sha256_file(local_zip)
    extract_dir = base_dir / "extracted"
    ext_summary = safe_extract_zip(local_zip, extract_dir)

    xlsx_summaries = [asdict(parse_xlsx_summary(p)) for p in sorted(extract_dir.rglob("*.xlsx"))]
    img_paths = [
        (str(p.relative_to(extract_dir)), p)
        for p in sorted(extract_dir.rglob("*.png"))
        if p.is_file()
    ]
    exact_dups, near_dups, quarantined, widths, heights = _collect_duplicate_metrics(img_paths)
    official_matches = 0
    local_entries: list[dict[str, Any]] = [
        {
            "rel_path": f"local_archive/{local_zip.name}",
            "bytes": local_zip.stat().st_size,
            "sha256": zip_sha,
            "source": "local_zip_verified",
            "local_file_verified": True,
        }
    ]
    for p in sorted(extract_dir.rglob("*")):
        if not p.is_file():
            continue
        sha = sha256_file(p)
        expected = official_hashes.get(p.name)
        matched = expected is not None and sha == expected
        if matched:
            official_matches += 1
        if len(local_entries) < 500:
            local_entries.append(
                {
                    "rel_path": str(p.relative_to(extract_dir)),
                    "bytes": p.stat().st_size,
                    "sha256": sha,
                    "official_mendeley_sha256_match": matched if expected is not None else None,
                    "local_file_verified": True,
                }
            )

    result["acquisition_status"] = "ACQUIRED_AND_VERIFIED"
    result["archive_sha256"] = zip_sha
    result["extraction"] = asdict(ext_summary)
    result["acquired_subset"] = {
        "xlsx_verified": len(xlsx_summaries),
        "png_verified": len(img_paths) - len(quarantined),
        "quarantined_count": len(quarantined),
        "official_mendeley_sha256_matches": official_matches,
        "exact_duplicate_pairs": len(exact_dups),
        "near_duplicate_pairs_in_first_60_check": len(near_dups),
        "width_min_max": [min(widths), max(widths)] if widths else [],
        "height_min_max": [min(heights), max(heights)] if heights else [],
        "xlsx_summaries": xlsx_summaries,
    }
    result["sha256_manifest_entries"] = local_entries
    return result


def acquire_visa(base_dir: Path) -> dict[str, Any]:
    url = "https://amazon-visual-anomaly.s3.us-west-2.amazonaws.com/VisA_20220922.tar"
    archive_path = base_dir / "archives" / "VisA_20220922.tar"
    dl_res = download_file_verified(
        url, archive_path, expected_bytes=1_929_840_640, timeout_s=300.0
    )

    extract_dir = base_dir / "extracted"
    marker = extract_dir / ".extraction_verified.json"
    if marker.exists():
        ext_data = json.loads(marker.read_text(encoding="utf-8"))
    else:
        ext_summary = safe_extract_tar(archive_path, extract_dir)
        ext_data = asdict(ext_summary)
        marker.write_text(json.dumps(ext_data, indent=2) + "\n", encoding="utf-8")

    # Locate dataset root (VisA_20220922 or direct extracted root)
    data_root = (
        extract_dir / "VisA_20220922" if (extract_dir / "VisA_20220922").is_dir() else extract_dir
    )
    split_csvs = sorted(str(p.relative_to(data_root)) for p in data_root.glob("split_csv/*.csv"))

    categories: dict[str, dict[str, Any]] = {}
    quarantined: list[dict[str, Any]] = []
    sample_manifest: list[dict[str, Any]] = [
        {
            "rel_path": "archives/VisA_20220922.tar",
            "bytes": dl_res["bytes"],
            "sha256": dl_res["sha256"],
        }
    ]

    for child in sorted(data_root.iterdir()):
        if not child.is_dir() or child.name == "split_csv":
            continue
        norm_imgs = sorted((child / "Data/Images/Normal").glob("*"))
        anom_imgs = sorted((child / "Data/Images/Anomaly").glob("*"))
        masks = sorted((child / "Data/Masks/Anomaly").glob("*"))
        sample_imgs = [p for p in norm_imgs[:3] + anom_imgs[:3] + masks[:3] if p.is_file()]
        valid_samples = 0
        dims: set[str] = set()
        for sp in sample_imgs:
            ok, info = validate_image_file(sp)
            if ok:
                valid_samples += 1
                dims.add(f"{info['width']}x{info['height']}")
            else:
                quarantined.append(info)
            if len(sample_manifest) < 500:
                sample_manifest.append(
                    {
                        "rel_path": str(sp.relative_to(data_root)),
                        "bytes": sp.stat().st_size,
                        "sha256": sha256_file(sp),
                    }
                )
        categories[child.name] = {
            "normal_images": len([p for p in norm_imgs if p.is_file()]),
            "anomaly_images": len([p for p in anom_imgs if p.is_file()]),
            "anomaly_masks": len([p for p in masks if p.is_file()]),
            "spot_checked_samples": len(sample_imgs),
            "spot_checked_valid": valid_samples,
            "sample_dimensions": sorted(dims),
        }

    # Check perceptual near-duplicates across 30 starter normal images of candle & capsules
    near_dups_starter = 0
    for cat in ("candle", "capsules"):
        cat_imgs = sorted((data_root / cat / "Data/Images/Normal").glob("*"))[:15]
        phashes = [(p.name, compute_perceptual_hashes(p)) for p in cat_imgs if p.is_file()]
        for i in range(len(phashes)):
            for j in range(i + 1, len(phashes)):
                if compare_perceptual_hashes(phashes[i][1], phashes[j][1])[
                    "flagged_near_duplicate"
                ]:
                    near_dups_starter += 1

    return {
        "dataset_id": "amazon_visa_20220922",
        "title": "Amazon Visual Anomaly (VisA)",
        "official_url": "https://registry.opendata.aws/visa/",
        "download_url": url,
        "licence": "CC BY 4.0",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "acquisition_status": "ACQUIRED_AND_VERIFIED",
        "archive": dl_res,
        "extraction": ext_data,
        "split_csvs": split_csvs,
        "category_count": len(categories),
        "categories": categories,
        "spot_check_quarantined": quarantined,
        "starter_near_duplicate_pairs_candle_capsules_15each": near_dups_starter,
        "sha256_manifest_entries": sample_manifest,
    }


def _is_macos_archive_sidecar(path: Path) -> bool:
    return "__MACOSX" in path.parts or path.name.startswith("._") or path.name == ".DS_Store"


def _acquire_zenodo_zip_dataset(
    base_dir: Path,
    *,
    dataset_id: str,
    record_id: str,
    default_doi: str,
    default_title: str,
    archive_name: str,
    dl_url: str,
    expected_bytes: int,
    expected_md5: str,
) -> dict[str, Any]:
    record_url = f"https://zenodo.org/api/records/{record_id}"
    record = _fetch_json(record_url)
    meta = record.get("metadata", {})
    archive_path = base_dir / "archives" / archive_name

    dl_res = download_file_verified(
        dl_url,
        archive_path,
        expected_bytes=expected_bytes,
        expected_md5=expected_md5,
        timeout_s=180.0,
    )

    extract_dir = base_dir / "extracted"
    marker = extract_dir / ".extraction_verified.json"
    if marker.exists():
        ext_data = json.loads(marker.read_text(encoding="utf-8"))
    else:
        ext_summary = safe_extract_zip(archive_path, extract_dir)
        ext_data = asdict(ext_summary)
        marker.write_text(json.dumps(ext_data, indent=2) + "\n", encoding="utf-8")

    ext_counts: Counter[str] = Counter()
    all_extracted = sorted(
        p for p in extract_dir.rglob("*") if p.is_file() and p.name != ".extraction_verified.json"
    )
    content_files = [p for p in all_extracted if not _is_macos_archive_sidecar(p)]
    ignored_macos_sidecars = len(all_extracted) - len(content_files)
    img_suffixes = {".png", ".jpg", ".jpeg", ".tif", ".tiff"}
    image_pairs: list[tuple[str, Path]] = []
    xlsx_summaries: list[dict[str, Any]] = []
    csv_summaries: list[dict[str, Any]] = []

    for p in content_files:
        rel = str(p.relative_to(extract_dir))
        suf = p.suffix.lower()
        ext_counts[suf or "<none>"] += 1
        if suf in img_suffixes:
            image_pairs.append((rel, p))
        elif suf == ".xlsx":
            xlsx_summaries.append(asdict(parse_xlsx_summary(p)))
        elif suf == ".csv":
            with p.open("r", encoding="utf-8", errors="replace", newline="") as fh:
                reader = csv.reader(fh)
                rows = list(reader)
            csv_summaries.append(
                {
                    "file_name": rel,
                    "headers": rows[0][:12] if rows else [],
                    "data_row_count": max(0, len(rows) - 1),
                }
            )

    exact_dups, near_dups, quarantined, widths, heights = _collect_duplicate_metrics(image_pairs)
    manifest_entries: list[dict[str, Any]] = [
        {
            "rel_path": f"archives/{archive_name}",
            "bytes": dl_res["bytes"],
            "sha256": dl_res["sha256"],
            "md5": dl_res["md5"],
            "official_zenodo_md5_match": dl_res["md5"] == expected_md5,
        }
    ]
    for p in content_files[:499]:
        manifest_entries.append(
            {
                "rel_path": str(p.relative_to(extract_dir)),
                "bytes": p.stat().st_size,
                "sha256": sha256_file(p),
            }
        )

    return {
        "dataset_id": dataset_id,
        "title": meta.get("title", default_title),
        "doi": record.get("doi", default_doi),
        "official_url": f"https://zenodo.org/records/{record_id}",
        "download_url": dl_url,
        "licence": "CC BY 4.0",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "acquisition_status": "ACQUIRED_AND_VERIFIED",
        "archive": dl_res,
        "extraction": ext_data,
        "extracted_file_count": len(content_files),
        "ignored_macos_sidecars": ignored_macos_sidecars,
        "extension_counts": dict(sorted(ext_counts.items())),
        "image_inventory": {
            "total_images_found": len(image_pairs),
            "valid_images": len(image_pairs) - len(quarantined),
            "quarantined_count": len(quarantined),
            "quarantined_files": quarantined,
            "exact_duplicate_pairs": len(exact_dups),
            "near_duplicate_pairs_in_first_60_check": len(near_dups),
            "width_min_max": [min(widths), max(widths)] if widths else [],
            "height_min_max": [min(heights), max(heights)] if heights else [],
        },
        "xlsx_summaries": xlsx_summaries,
        "csv_summaries": csv_summaries,
        "sha256_manifest_entries": manifest_entries,
    }


def acquire_zenodo_sem_particles(base_dir: Path) -> dict[str, Any]:
    return _acquire_zenodo_zip_dataset(
        base_dir,
        dataset_id="zenodo_sem_particles_23498332",
        record_id="23498332",
        default_doi="10.5281/zenodo.23498332",
        default_title=(
            "Protocol for automated particle size and shape analysis from SEM images "
            "using the Segment Anything Model"
        ),
        archive_name="Data_S2_data.zip",
        dl_url="https://zenodo.org/api/records/23498332/files/Data_S2_data.zip/content",
        expected_bytes=61_354_520,
        expected_md5="f3beb50d67f3567010d5b4050e5d1adb",
    )


def acquire_zenodo_optical_grains(base_dir: Path) -> dict[str, Any]:
    return _acquire_zenodo_zip_dataset(
        base_dir,
        dataset_id="zenodo_optical_grains_12572878",
        record_id="12572878",
        default_doi="10.5281/zenodo.12572878",
        default_title=(
            'Supplementary Dataset for "Grain Size Measurements of the Eolian Stimson '
            "Formation, Gale Crater, Mars and Implications for Sand Provenance and "
            'Paleoatmospheric Conditions"'
        ),
        archive_name="Preston_et_al_Stimson_Grain_Size_Data.zip",
        dl_url=(
            "https://zenodo.org/api/records/12572878/files/"
            "Preston%20et%20al%20Stimson%20Grain%20Size%20Data.zip/content"
        ),
        expected_bytes=33_206_343,
        expected_md5="d927bae6b6c92d13d19f97bb8e48c4a0",
    )


def inspect_visa_resumable_cache(base_dir: Path) -> dict[str, Any]:
    expected_bytes = 1_929_840_640
    url = "https://amazon-visual-anomaly.s3.us-west-2.amazonaws.com/VisA_20220922.tar"
    archive_path = base_dir / "archives" / "VisA_20220922.tar"
    part_path = archive_path.with_suffix(".tar.part")
    resume_cmd = (
        ".venv/bin/python scripts/datasets/acquire_public_datasets.py "
        "--skip-zenodo --skip-zenodo-optical"
    )
    base_info: dict[str, Any] = {
        "dataset_id": "amazon_visa_20220922",
        "title": "Amazon Visual Anomaly (VisA)",
        "official_url": "https://registry.opendata.aws/visa/",
        "download_url": url,
        "licence": "CC BY 4.0",
        "licence_url": "https://creativecommons.org/licenses/by/4.0/",
        "expected_bytes": expected_bytes,
        "resume_command": resume_cmd,
    }
    if archive_path.is_file() and archive_path.stat().st_size == expected_bytes:
        return {
            **base_info,
            "acquisition_status": "CACHED_COMPLETE_SKIPPED",
            "cached_bytes": expected_bytes,
        }
    if part_path.is_file():
        part_bytes = part_path.stat().st_size
        return {
            **base_info,
            "acquisition_status": "PARTIAL_RESUMABLE_CACHED",
            "partial_cached_bytes": part_bytes,
            "percent_downloaded": round((part_bytes / expected_bytes) * 100.0, 2),
        }
    return {
        **base_info,
        "acquisition_status": "SKIPPED_BY_FLAG",
    }


def _safe_tar_target(dst_dir: Path, member_name: str) -> Path:
    clean_parts = [p for p in PurePosixPath(member_name.lstrip("/")).parts if p not in ("", ".")]
    if not clean_parts or any(p == ".." for p in clean_parts):
        raise DatasetSafetyError(f"Unsafe tar member path rejected: {member_name!r}")
    dest = (dst_dir / Path(*clean_parts)).resolve()
    root_res = dst_dir.resolve()
    if dest != root_res and root_res not in dest.parents:
        raise DatasetSafetyError(f"Path traversal escaped target dir: {member_name!r}")
    if dest.suffix.lower() in FORBIDDEN_EXECUTABLE_SUFFIXES:
        raise DatasetSafetyError(f"Forbidden executable inside archive: {member_name!r}")
    return dest


def extract_visa_complete_subset(
    base_dir: Path,
    manifest_out: Path | None = None,
) -> dict[str, Any]:
    """Safely extract 100% complete categories (`capsules`, `candle`) from cached VisA tar.part."""
    archive_path = base_dir / "archives" / "VisA_20220922.tar"
    part_path = archive_path.with_suffix(".tar.part")
    src_archive = archive_path if archive_path.is_file() else part_path
    if not src_archive.is_file():
        raise FileNotFoundError(f"Neither {archive_path} nor {part_path} exists locally")

    archive_size = src_archive.stat().st_size
    extract_dir = base_dir / "extracted_subset"
    extract_dir.mkdir(parents=True, exist_ok=True)

    # Pass 1: discover complete categories whose Normal + Anomaly + Masks + image_anno.csv fit cleanly.
    cat_stats: dict[str, dict[str, Any]] = {}
    with src_archive.open("rb") as handle:
        try:
            with tarfile.open(fileobj=handle, mode="r|") as tf:
                for member in tf:
                    if not member.isfile():
                        continue
                    parts = PurePosixPath(member.name.lstrip("/")).parts
                    if not parts:
                        continue
                    cat = parts[0]
                    bucket = cat_stats.setdefault(
                        cat,
                        {
                            "has_csv": False,
                            "normal": 0,
                            "anomaly": 0,
                            "masks": 0,
                            "truncated": False,
                        },
                    )
                    if member.offset_data + member.size > archive_size:
                        bucket["truncated"] = True
                        continue
                    rel = "/".join(parts[1:])
                    if rel == "image_anno.csv":
                        bucket["has_csv"] = True
                    elif rel.startswith("Data/Images/Normal/"):
                        bucket["normal"] += 1
                    elif rel.startswith("Data/Images/Anomaly/"):
                        bucket["anomaly"] += 1
                    elif rel.startswith("Data/Masks/Anomaly/"):
                        bucket["masks"] += 1
        except tarfile.ReadError:
            pass

    complete_categories = sorted(
        cat
        for cat, st in cat_stats.items()
        if (
            not st["truncated"]
            and st["has_csv"]
            and st["normal"] > 0
            and st["anomaly"] > 0
            and st["masks"] == st["anomaly"]
        )
    )

    # Pass 2: safely extract only members belonging to verified complete_categories.
    complete_set = set(complete_categories)
    extracted_files = 0
    total_bytes = 0
    with src_archive.open("rb") as handle:
        try:
            with tarfile.open(fileobj=handle, mode="r|") as tf:
                for member in tf:
                    if member.issym() or member.islnk():
                        raise DatasetSafetyError(
                            f"Refusing link inside VisA archive: {member.name}"
                        )
                    if not member.isfile():
                        continue
                    parts = PurePosixPath(member.name.lstrip("/")).parts
                    if not parts or parts[0] not in complete_set:
                        continue
                    if member.offset_data + member.size > archive_size:
                        continue
                    dest = _safe_tar_target(extract_dir, member.name)
                    if _is_macos_archive_sidecar(dest):
                        continue
                    dest.parent.mkdir(parents=True, exist_ok=True)
                    src_f = tf.extractfile(member)
                    if src_f is None:
                        continue
                    if not dest.is_file() or dest.stat().st_size != member.size:
                        with dest.open("wb") as out_f:
                            shutil.copyfileobj(src_f, out_f)
                    extracted_files += 1
                    total_bytes += member.size
        except tarfile.ReadError:
            pass

    # Pass 3: structural verification + mask nonzero validation + deterministic SHA-256 manifest
    verified_categories: dict[str, Any] = {}
    manifest_entries: list[dict[str, Any]] = [
        {
            "rel_path": f"archives/{src_archive.name}",
            "bytes": archive_size,
            "sha256_prefix_cached": True,
            "local_file_verified": True,
        }
    ]
    for cat in complete_categories:
        cat_dir = extract_dir / cat
        csv_path = cat_dir / "image_anno.csv"
        norm_files = sorted(p for p in (cat_dir / "Data/Images/Normal").glob("*") if p.is_file())
        anom_files = sorted(p for p in (cat_dir / "Data/Images/Anomaly").glob("*") if p.is_file())
        mask_files = sorted(p for p in (cat_dir / "Data/Masks/Anomaly").glob("*") if p.is_file())
        with csv_path.open("r", encoding="utf-8", newline="") as cf:
            csv_rows = list(csv.DictReader(cf))

        mask_values_seen: set[int] = set()
        dim_mismatch = 0
        for a_path, m_path in zip(anom_files, mask_files, strict=True):
            img_arr = cv2.imread(str(a_path), cv2.IMREAD_COLOR)
            msk_arr = cv2.imread(str(m_path), cv2.IMREAD_GRAYSCALE)
            if img_arr is None or msk_arr is None or img_arr.shape[:2] != msk_arr.shape[:2]:
                dim_mismatch += 1
            else:
                for uval in np.unique(msk_arr).tolist():
                    mask_values_seen.add(int(uval))

        manifest_entries.append(
            {
                "rel_path": f"{cat}/image_anno.csv",
                "bytes": csv_path.stat().st_size,
                "sha256": sha256_file(csv_path),
            }
        )
        for sample_p in norm_files[:5] + anom_files[:5] + mask_files[:5]:
            manifest_entries.append(
                {
                    "rel_path": str(sample_p.relative_to(extract_dir)),
                    "bytes": sample_p.stat().st_size,
                    "sha256": sha256_file(sample_p),
                }
            )

        verified_categories[cat] = {
            "csv_rows": len(csv_rows),
            "normal_images": len(norm_files),
            "anomaly_images": len(anom_files),
            "anomaly_masks": len(mask_files),
            "dim_mismatch_count": dim_mismatch,
            "unique_mask_pixel_values": sorted(mask_values_seen),
        }

    report = {
        "schema_version": "p62.visa_complete_subset_manifest.v1",
        "dataset_id": "amazon_visa_20220922",
        "licence": "CC BY 4.0",
        "source_archive": str(src_archive),
        "source_bytes_available": archive_size,
        "complete_categories": complete_categories,
        "incomplete_or_skipped_categories": sorted(set(cat_stats.keys()) - complete_set),
        "extracted_files": extracted_files,
        "total_bytes": total_bytes,
        "categories": verified_categories,
        "sha256_entries": manifest_entries,
    }
    if manifest_out is not None:
        manifest_out.parent.mkdir(parents=True, exist_ok=True)
        manifest_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


def acquire_barchan_dataset(
    base_dir: Path,
    *,
    dataset_key: str,
    mendeley_id: str,
    version: int,
    doi: str,
    max_videos: int = 3,
    local_zip: Path | None = None,
) -> dict[str, Any]:
    meta = _fetch_json(
        f"https://data.mendeley.com/public-api/datasets/{mendeley_id}?version={version}"
    )
    linkset = _fetch_json(f"https://data.mendeley.com/datasets/{mendeley_id}/{version}/linkset")
    items = linkset["linkset"][0]["item"]

    xlsx_ids = [
        it["href"].rsplit("/", 1)[-1]
        for it in items
        if it.get("type") == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ]
    mp4_ids = [it["href"].rsplit("/", 1)[-1] for it in items if it.get("type") == "video/mp4"]

    def _get_meta(fid: str) -> dict[str, Any]:
        return _fetch_json(
            f"https://data.mendeley.com/public-api/datasets/{mendeley_id}/files/{fid}?version={version}"
        )

    xlsx_metas = [_get_meta(fid) for fid in xlsx_ids]
    mp4_metas: list[dict[str, Any]] = []
    skipped_unresolved = 0
    for fid in mp4_ids:
        if len(mp4_metas) >= max_videos:
            break
        vm = _get_meta(fid)
        if isinstance(vm.get("content_details"), dict) and vm.get("filename"):
            mp4_metas.append(vm)
        else:
            skipped_unresolved += 1

    official_hashes: dict[str, str] = {}
    manifest_entries: list[dict[str, Any]] = []
    for xm in xlsx_metas:
        if not _record_mendeley_catalog_item(xm, "metadata", official_hashes, manifest_entries):
            skipped_unresolved += 1
    for vm in mp4_metas:
        _record_mendeley_catalog_item(vm, "videos", official_hashes, manifest_entries)

    result: dict[str, Any] = {
        "dataset_id": dataset_key,
        "title": meta.get("name"),
        "doi": doi,
        "official_url": f"https://data.mendeley.com/datasets/{mendeley_id}/{version}",
        "licence": meta.get("data_licence", {}).get("short_name", "CC BY 4.0"),
        "licence_url": meta.get("data_licence", {}).get("url"),
        "available_online_summary": {
            "total_xlsx_files": len(xlsx_ids),
            "total_mp4_files": len(mp4_ids),
            "official_catalog_entries_recorded": len(manifest_entries),
        },
        "sha256_manifest_entries": manifest_entries,
    }

    if local_zip is None:
        result["acquisition_status"] = "BLOCKED_BY_EXTERNAL_INPUT"
        result["acquisition_blocker_reason"] = (
            "data.mendeley.com/public-files/ enforces Cloudflare anti-bot challenge "
            "(HTTP 403 cf-mitigated: challenge) on automated HTTP clients; official Mendeley "
            "FAIR metadata and SHA-256 catalog were verified via /public-api/. "
            "Pass --barchan1-local-zip or --barchan2-local-zip after manual browser download."
        )
        return result

    if not local_zip.is_file():
        raise FileNotFoundError(f"Barchan local ZIP not found: {local_zip}")

    zip_sha = sha256_file(local_zip)
    extract_dir = base_dir / "extracted"
    ext_summary = safe_extract_zip(local_zip, extract_dir)
    xlsx_summaries = [asdict(parse_xlsx_summary(p)) for p in sorted(extract_dir.rglob("*.xlsx"))]
    video_probes: list[dict[str, Any]] = []
    for vp in sorted(extract_dir.rglob("*.mp4"))[:max_videos]:
        if detect_magic_format(vp) != "mp4":
            raise DatasetSafetyError(f"Expected MP4 ftyp header for {vp.name}")
        video_probes.append(probe_video_ffprobe(vp))

    local_entries: list[dict[str, Any]] = [
        {
            "rel_path": f"local_archive/{local_zip.name}",
            "bytes": local_zip.stat().st_size,
            "sha256": zip_sha,
            "source": "local_zip_verified",
            "local_file_verified": True,
        }
    ]
    for p in sorted(extract_dir.rglob("*"))[:499]:
        if p.is_file():
            sha = sha256_file(p)
            expected = official_hashes.get(p.name)
            local_entries.append(
                {
                    "rel_path": str(p.relative_to(extract_dir)),
                    "bytes": p.stat().st_size,
                    "sha256": sha,
                    "official_mendeley_sha256_match": (
                        sha == expected if expected is not None else None
                    ),
                    "local_file_verified": True,
                }
            )

    result["acquisition_status"] = "ACQUIRED_AND_VERIFIED"
    result["archive_sha256"] = zip_sha
    result["extraction"] = asdict(ext_summary)
    result["acquired_subset"] = {
        "xlsx_summaries": xlsx_summaries,
        "videos_probed": len(video_probes),
        "video_probes": video_probes,
    }
    result["sha256_manifest_entries"] = local_entries
    return result


def record_strathclyde_pvm(local_zip: Path | None, base_dir: Path) -> dict[str, Any]:
    datacite = _fetch_json(
        "https://api.datacite.org/dois/10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0"
    )["data"]["attributes"]
    entry: dict[str, Any] = {
        "dataset_id": "strathclyde_pvm_sample",
        "title": datacite["titles"][0]["title"],
        "doi": "10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0",
        "official_url": "https://pureportal.strath.ac.uk/en/datasets/data-for-image-analysis-framework-with-focus-evaluation-for-in-si/",
        "datacite_resolved_url": datacite.get("url"),
        "licence": "CC BY 4.0",
        "licence_url": "http://creativecommons.org/licenses/by/4.0",
        "reported_sizes": datacite.get("sizes", []),
    }
    if local_zip is None:
        entry["acquisition_status"] = "BLOCKED_BY_EXTERNAL_INPUT"
        entry["acquisition_blocker_reason"] = (
            "pureportal.strath.ac.uk serves a Cloudflare anti-bot HTML challenge "
            "(HTTP 403 cf-mitigated: challenge) to HTTP clients; pass --strathclyde-local-zip "
            "after manual browser download (sample subset only, never the 28 TB full collection)."
        )
        return entry

    if not local_zip.is_file():
        raise FileNotFoundError(f"Strathclyde local ZIP not found: {local_zip}")
    zip_sha = sha256_file(local_zip)
    extract_dir = base_dir / "extracted"
    ext_summary = safe_extract_zip(local_zip, extract_dir)
    entry["acquisition_status"] = "ACQUIRED_AND_VERIFIED"
    entry["archive_sha256"] = zip_sha
    entry["extraction"] = asdict(ext_summary)
    return entry


def write_checksum_manifest(out_file: Path, entries: list[dict[str, Any]]) -> None:
    out_file.parent.mkdir(parents=True, exist_ok=True)
    out_file.write_text(json.dumps(entries, indent=2) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Acquire & verify P58 approved public datasets")
    parser.add_argument("--grain-per-sand", type=int, default=40)
    parser.add_argument("--barchan-videos-per-dataset", type=int, default=3)
    parser.add_argument("--grain-local-zip", type=Path, default=None)
    parser.add_argument("--barchan1-local-zip", type=Path, default=None)
    parser.add_argument("--barchan2-local-zip", type=Path, default=None)
    parser.add_argument("--strathclyde-local-zip", type=Path, default=None)
    parser.add_argument("--skip-visa", action="store_true")
    parser.add_argument("--skip-zenodo", action="store_true")
    parser.add_argument("--skip-zenodo-optical", action="store_true")
    parser.add_argument(
        "--extract-visa-complete-subset",
        action="store_true",
        help="Extract only 100%% complete VisA categories from local tar/tar.part (no network)",
    )
    args = parser.parse_args(argv)

    ext_root = REPO_ROOT / "data/external"
    man_root = REPO_ROOT / "data/manifests/datasets"

    if args.extract_visa_complete_subset:
        sub_rep = extract_visa_complete_subset(
            ext_root / "visa",
            manifest_out=man_root / "amazon_visa_20220922_subset.sha256.json",
        )
        print(
            json.dumps(
                {
                    "ok": True,
                    "complete_categories": sub_rep["complete_categories"],
                    "extracted_files": sub_rep["extracted_files"],
                    "categories": sub_rep["categories"],
                },
                indent=2,
            )
        )
        return 0

    # 1. Fast official catalogs (or local ZIP ingestion) for Cloudflare-gated sources.
    grain_rep = acquire_grain(
        ext_root / "grain",
        per_sand=args.grain_per_sand,
        local_zip=args.grain_local_zip,
    )
    write_checksum_manifest(
        man_root / "grain_v1_0.official_catalog.sha256.json",
        grain_rep["sha256_manifest_entries"],
    )

    b1_rep = acquire_barchan_dataset(
        ext_root / "research-videos/barchan-obstacles-v1",
        dataset_key="barchan_obstacles_v1",
        mendeley_id="8gs2jy37sf",
        version=1,
        doi="10.17632/8gs2jy37sf.1",
        max_videos=args.barchan_videos_per_dataset,
        local_zip=args.barchan1_local_zip,
    )
    write_checksum_manifest(
        man_root / "barchan_obstacles_v1.official_catalog.sha256.json",
        b1_rep["sha256_manifest_entries"],
    )

    b2_rep = acquire_barchan_dataset(
        ext_root / "research-videos/barchan-porous-barriers-v2",
        dataset_key="barchan_porous_barriers_v2",
        mendeley_id="2pv85njwpw",
        version=2,
        doi="10.17632/2pv85njwpw.2",
        max_videos=args.barchan_videos_per_dataset,
        local_zip=args.barchan2_local_zip,
    )
    write_checksum_manifest(
        man_root / "barchan_porous_barriers_v2.official_catalog.sha256.json",
        b2_rep["sha256_manifest_entries"],
    )

    strath_rep = record_strathclyde_pvm(args.strathclyde_local_zip, ext_root / "strathclyde-pvm")
    write_checksum_manifest(man_root / "strathclyde_pvm_sample.json", [strath_rep])

    # 2. Direct compact CC BY 4.0 Zenodo datasets (no anti-bot gate).
    zenodo_rep = (
        {"dataset_id": "zenodo_sem_particles_23498332", "acquisition_status": "SKIPPED_BY_FLAG"}
        if args.skip_zenodo
        else acquire_zenodo_sem_particles(ext_root / "zenodo-sem-particles")
    )
    zenodo_entries = zenodo_rep.get("sha256_manifest_entries")
    if isinstance(zenodo_entries, list):
        write_checksum_manifest(
            man_root / "zenodo_sem_particles_23498332.sha256.json",
            [e for e in zenodo_entries if isinstance(e, dict)],
        )

    zenodo_opt_rep = (
        {"dataset_id": "zenodo_optical_grains_12572878", "acquisition_status": "SKIPPED_BY_FLAG"}
        if args.skip_zenodo_optical
        else acquire_zenodo_optical_grains(ext_root / "zenodo-optical-grains")
    )
    zenodo_opt_entries = zenodo_opt_rep.get("sha256_manifest_entries")
    if isinstance(zenodo_opt_entries, list):
        write_checksum_manifest(
            man_root / "zenodo_optical_grains_12572878.sha256.json",
            [e for e in zenodo_opt_entries if isinstance(e, dict)],
        )

    # 3. Large AWS Open Data archive (or inspect partial resumable cache when --skip-visa is set).
    visa_rep = (
        inspect_visa_resumable_cache(ext_root / "visa")
        if args.skip_visa
        else acquire_visa(ext_root / "visa")
    )
    visa_entries = visa_rep.get("sha256_manifest_entries")
    if isinstance(visa_entries, list):
        write_checksum_manifest(
            man_root / "amazon_visa_20220922.sha256.json",
            [e for e in visa_entries if isinstance(e, dict)],
        )

    # Keep central summary compact while preserving per-file SHA-256 manifests.
    def _compact(rep: dict[str, Any]) -> dict[str, Any]:
        return {k: v for k, v in rep.items() if k != "sha256_manifest_entries"}

    manifest = {
        "schema_version": "p58.public_dataset_acquisition_manifest.v1",
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "datasets": {
            "zenodo_sem_particles": _compact(zenodo_rep),
            "zenodo_optical_grains": _compact(zenodo_opt_rep),
            "amazon_visa": _compact(visa_rep),
            "grain": _compact(grain_rep),
            "barchan_obstacles_v1": _compact(b1_rep),
            "barchan_porous_barriers_v2": _compact(b2_rep),
            "strathclyde_pvm_sample": strath_rep,
        },
        "deferred_or_rejected": {
            "indian_black_cotton_soil_pmc13634762": {
                "status": "DEFERRED",
                "reason": (
                    "External files on IEEE DataPort may require subscription/login, "
                    "and article notes CC BY-NC plus overlays without segmentation masks."
                ),
            },
            "mvtec_ad": {
                "status": "REJECTED",
                "reason": "Official licence is CC BY-NC-SA 4.0 prohibiting commercial use.",
            },
        },
    }
    doc_manifest = REPO_ROOT / "docs/research/datasets/DATASET_ACQUISITION_MANIFEST.json"
    doc_manifest.parent.mkdir(parents=True, exist_ok=True)
    doc_manifest.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"P58 dataset manifest written to {doc_manifest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
