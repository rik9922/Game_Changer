"""Phase 58: Offline unit tests for safe archive extraction, xlsx parsing, and image validation."""

from __future__ import annotations

import hashlib
import importlib.util
import io
import sys
import tarfile
import zipfile
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
SCRIPT_PATH = REPO_ROOT / "scripts/datasets/acquire_public_datasets.py"


def _load_mod() -> Any:
    spec = importlib.util.spec_from_file_location("acquire_public_datasets", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    return mod


def test_safe_extract_tar_blocks_traversal_symlink_and_executable(tmp_path: Path) -> None:
    mod = _load_mod()

    # 1. Path traversal attempt
    trav_tar = tmp_path / "trav.tar"
    with tarfile.open(trav_tar, "w") as tf:
        info = tarfile.TarInfo("../evil.txt")
        data = b"pwn"
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
    with pytest.raises(mod.DatasetSafetyError):
        mod.safe_extract_tar(trav_tar, tmp_path / "out_trav")

    # 2. Symlink escape attempt
    sym_tar = tmp_path / "sym.tar"
    with tarfile.open(sym_tar, "w") as tf:
        info = tarfile.TarInfo("link.txt")
        info.type = tarfile.SYMTYPE
        info.linkname = "/etc/passwd"
        tf.addfile(info)
    with pytest.raises(mod.DatasetSafetyError):
        mod.safe_extract_tar(sym_tar, tmp_path / "out_sym")

    # 3. Executable suffix attempt
    exe_tar = tmp_path / "exe.tar"
    with tarfile.open(exe_tar, "w") as tf:
        info = tarfile.TarInfo("payload.sh")
        data = b"#!/bin/sh\necho hi\n"
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
    with pytest.raises(mod.DatasetSafetyError):
        mod.safe_extract_tar(exe_tar, tmp_path / "out_exe")

    # 4. Decompression bomb limit
    bomb_tar = tmp_path / "bomb.tar"
    with tarfile.open(bomb_tar, "w") as tf:
        info = tarfile.TarInfo("big.png")
        data = b"x" * 128
        info.size = len(data)
        tf.addfile(info, io.BytesIO(data))
    with pytest.raises(mod.DatasetSafetyError):
        mod.safe_extract_tar(bomb_tar, tmp_path / "out_bomb", max_total_bytes=64)


def test_safe_extract_zip_allows_clean_and_blocks_traversal(tmp_path: Path) -> None:
    mod = _load_mod()
    bad_zip = tmp_path / "bad.zip"
    with zipfile.ZipFile(bad_zip, "w") as zf:
        zf.writestr("../../outside.txt", "oops")
    with pytest.raises(mod.DatasetSafetyError):
        mod.safe_extract_zip(bad_zip, tmp_path / "zip_bad")

    good_zip = tmp_path / "good.zip"
    with zipfile.ZipFile(good_zip, "w") as zf:
        zf.writestr("sub/hello.txt", "safe content")
    summary = mod.safe_extract_zip(good_zip, tmp_path / "zip_good")
    assert summary.extracted_files == 1
    assert (tmp_path / "zip_good/sub/hello.txt").read_text(encoding="utf-8") == "safe content"


def test_validate_image_file_accepts_valid_png_and_quarantines_corrupt(tmp_path: Path) -> None:
    mod = _load_mod()
    valid_png = tmp_path / "valid.png"
    img = np.zeros((32, 48, 3), dtype=np.uint8)
    ok_enc, buf = cv2.imencode(".png", img)
    assert ok_enc
    valid_png.write_bytes(buf.tobytes())

    ok, info = mod.validate_image_file(valid_png)
    assert ok is True
    assert info["width"] == 48 and info["height"] == 32

    bad_png = tmp_path / "corrupt.png"
    bad_png.write_bytes(b"\x89PNG\r\n\x1a\nCORRUPT")
    ok_bad, bad_info = mod.validate_image_file(bad_png)
    assert ok_bad is False
    assert "image_decode_error" in bad_info["reason"] or "opencv_decode_empty" in bad_info["reason"]


def test_parse_xlsx_summary_and_sha256_helper(tmp_path: Path) -> None:
    mod = _load_mod()
    xlsx_path = tmp_path / "sample.xlsx"
    with zipfile.ZipFile(xlsx_path, "w") as zf:
        zf.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheets><sheet name="Particles" sheetId="1" r:id="rId1" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>'
            "</sheets></workbook>",
        )
        zf.writestr(
            "xl/sharedStrings.xml",
            '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            "<si><t>EQPC</t></si><si><t>Sphericity</t></si></sst>",
        )
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
            '<row r="2"><c r="A2"><v>0.42</v></c><c r="B2"><v>0.89</v></c></row>'
            "</sheetData></worksheet>",
        )

    summary = mod.parse_xlsx_summary(xlsx_path)
    assert summary.sheets == ["Particles"]
    assert summary.headers == ["EQPC", "Sphericity"]
    assert summary.data_row_count == 1
    assert summary.sample_row == {"EQPC": "0.42", "Sphericity": "0.89"}
    assert mod.sha256_file(xlsx_path) == hashlib.sha256(xlsx_path.read_bytes()).hexdigest()
    assert mod.md5_file(xlsx_path) == hashlib.md5(xlsx_path.read_bytes()).hexdigest()


def test_validate_image_file_accepts_tiff_magic_and_decode(tmp_path: Path) -> None:
    mod = _load_mod()
    valid_tif = tmp_path / "sample.tif"
    img = np.full((24, 36, 3), 180, dtype=np.uint8)
    ok_enc, buf = cv2.imencode(".tiff", img)
    assert ok_enc
    valid_tif.write_bytes(buf.tobytes())

    assert mod.detect_magic_format(valid_tif) == "tiff"
    ok, info = mod.validate_image_file(valid_tif)
    assert ok is True
    assert info["format"] == "tiff"
    assert info["width"] == 36
    assert info["height"] == 24


def test_acquire_grain_local_zip_and_cloudflare_fallback(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    mod = _load_mod()

    img = np.full((20, 24), 255, dtype=np.uint8)
    ok_enc, png_buf = cv2.imencode(".png", img)
    assert ok_enc
    png_bytes = png_buf.tobytes()
    png_sha = hashlib.sha256(png_bytes).hexdigest()

    xlsx_buf = io.BytesIO()
    with zipfile.ZipFile(xlsx_buf, "w") as xz:
        xz.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheets><sheet name="Sand" sheetId="1" r:id="rId1" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>'
            "</sheets></workbook>",
        )
        xz.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
            '<row r="1"><c r="A1" t="inlineStr"><is><t>EQPC</t></is></c></row>'
            '<row r="2"><c r="A2"><v>0.55</v></c></row>'
            "</sheetData></worksheet>",
        )
    xlsx_bytes = xlsx_buf.getvalue()
    xlsx_sha = hashlib.sha256(xlsx_bytes).hexdigest()

    def _fake_fetch(url: str) -> Any:
        if "linkset" in url:
            return {
                "linkset": [
                    {
                        "item": [
                            {
                                "href": "https://data.mendeley.com/datasets/b935grbkxm/1/files/x1",
                                "type": (
                                    "application/vnd.openxmlformats-officedocument."
                                    "spreadsheetml.sheet"
                                ),
                            },
                            {
                                "href": "https://data.mendeley.com/datasets/b935grbkxm/1/files/p1",
                                "type": "image/png",
                            },
                        ]
                    }
                ]
            }
        if "/files/x1" in url:
            return {
                "filename": "capecod.xlsx",
                "content_details": {"sha256_hash": xlsx_sha, "size": len(xlsx_bytes)},
            }
        if "/files/p1" in url:
            return {
                "folder_id": "folder-uuid-1234",
                "filename": "grain_001.png",
                "content_details": {"sha256_hash": png_sha, "size": len(png_bytes)},
            }
        if "folder_id=" in url:
            return [
                {
                    "filename": "grain_001.png",
                    "content_details": {"sha256_hash": png_sha, "size": len(png_bytes)},
                }
            ]
        return {
            "name": "GRAIN Synthetic Test",
            "data_licence": {
                "short_name": "CC BY 4.0",
                "url": "https://creativecommons.org/licenses/by/4.0/",
            },
        }

    monkeypatch.setattr(mod, "_fetch_json", _fake_fetch)

    blocked = mod.acquire_grain(tmp_path / "blocked", local_zip=None)
    assert blocked["acquisition_status"] == "BLOCKED_BY_EXTERNAL_INPUT"
    assert len(blocked["sha256_manifest_entries"]) == 2

    local_zip = tmp_path / "grain_local.zip"
    with zipfile.ZipFile(local_zip, "w") as zf:
        zf.writestr("capecod.xlsx", xlsx_bytes)
        zf.writestr("capecod/grain_001.png", png_bytes)
        zf.writestr("capecod/grain_002_dup.png", png_bytes)

    verified = mod.acquire_grain(tmp_path / "verified", local_zip=local_zip)
    assert verified["acquisition_status"] == "ACQUIRED_AND_VERIFIED"
    subset = verified["acquired_subset"]
    assert subset["xlsx_verified"] == 1
    assert subset["png_verified"] == 2
    assert subset["exact_duplicate_pairs"] == 1
    assert subset["near_duplicate_pairs_in_first_60_check"] == 1
    assert subset["quarantined_count"] == 0
    assert subset["official_mendeley_sha256_matches"] == 2


def test_inspect_visa_resumable_cache(tmp_path: Path) -> None:
    mod = _load_mod()

    skipped = mod.inspect_visa_resumable_cache(tmp_path)
    assert skipped["acquisition_status"] == "SKIPPED_BY_FLAG"

    arch_dir = tmp_path / "archives"
    arch_dir.mkdir(parents=True, exist_ok=True)
    part = arch_dir / "VisA_20220922.tar.part"
    part.write_bytes(b"0" * 4096)
    partial = mod.inspect_visa_resumable_cache(tmp_path)
    assert partial["acquisition_status"] == "PARTIAL_RESUMABLE_CACHED"
    assert partial["partial_cached_bytes"] == 4096


def test_is_macos_archive_sidecar() -> None:
    mod = _load_mod()
    assert mod._is_macos_archive_sidecar(Path("extracted/__MACOSX/foo/._img.png")) is True
    assert mod._is_macos_archive_sidecar(Path("extracted/sub/.DS_Store")) is True
    assert mod._is_macos_archive_sidecar(Path("extracted/MAHLI images/._test.png")) is True
    assert mod._is_macos_archive_sidecar(Path("extracted/MAHLI images/Devon.png")) is False
