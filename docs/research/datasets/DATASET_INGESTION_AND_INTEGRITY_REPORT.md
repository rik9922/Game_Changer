# P58 Dataset Ingestion, Security & Integrity Report

**Verification Timestamp:** `2026-12-17T16:01:04Z`  
**Acquisition Tooling:** [`scripts/datasets/acquire_public_datasets.py`](../../../scripts/datasets/acquire_public_datasets.py)  
**Offline Unit Tests:** [`tests/python/test_p58_dataset_acquisition.py`](../../../tests/python/test_p58_dataset_acquisition.py) (`8 / 8` passed)

---

## 1. Archive & Media Security Controls Implemented

1. **Host Allowlist Enforcement (`_assert_allowed_url`):** Only HTTPS requests to explicitly approved research hosts (`data.mendeley.com`, `amazon-visual-anomaly.s3.us-west-2.amazonaws.com`, `prod-dcd-datasets-public-files-*.amazonaws.com`, `zenodo.org`, `api.datacite.org`) are permitted, checked both before request and after redirects.
2. **Traversal, Link & Bomb Defenses (`safe_extract_tar` / `safe_extract_zip`):**
   - Rejects `..`, empty paths, and absolute archive member paths.
   - Rejects tar/zip symlinks and hardlinks (`issym`, `islnk`, `S_ISLNK`).
   - Rejects forbidden executable suffixes (`.sh`, `.bash`, `.zsh`, `.exe`, `.bat`, `.cmd`, `.com`, `.ps1`, `.dll`, `.so`, `.dylib`).
   - Enforces file count caps (`35,000`), per-file byte limit (`500 MB`), and total uncompressed byte ceiling (`4.5 GB`).
3. **Resumable Verification (`download_file_verified`):** Supports HTTP `206 Partial Content` resume with bounded retries (`max_attempts=8`), strict archive byte-size checks, official MD5 matching, and SHA-256 computation before atomic `os.replace(part_path, dest_path)`.
4. **Magic-Byte & Bounded Media Validation (`validate_image_file`, `probe_video_ffprobe`):** Verifies PNG/JPEG/TIFF magic headers, runs `PIL.Image.verify()`, runs full `cv2.imread(..., cv2.IMREAD_UNCHANGED)`, and rejects dimensions exceeding `10,000` px.
5. **Perceptual Duplicate Detection (`vision_worker.dataset_hashing`):** Reuses the existing `p17.perceptual.v1` dHash/pHash/HSV comparator directly across acquired image cohorts.

---

## 2. Live Ingestion & Quarantine Outcomes

| Dataset | Archive Checksum Verification | Extracted Items | Valid Images | Quarantined Images | Duplicate Analysis (`p17.perceptual.v1`) |
|---|---|---|---|---|---|
| **`zenodo_sem_particles_23498332`** | Archive `61,354,520` B; MD5 `f3beb50d67f3567010d5b4050e5d1adb` **EXACT MATCH**; SHA-256 `514ccc0c8b42f7c4a7ec65ce447780f6e7e58b8a816692d7eb33581cb2d8a80c` | `187` files (`67,625,863` B) | `32 / 32` (`30` `.jpg`, `2` `.tif`; `2048x1347`–`2048x1536`) | `0` | `0` exact duplicates; `13` near-duplicate pairs (sequential/same-stub SEM views — mapped to stub-level `acquisition_group_key`) |
| **`zenodo_optical_grains_12572878`** | Archive `33,206,343` B; MD5 `d927bae6b6c92d13d19f97bb8e48c4a0` **EXACT MATCH**; SHA-256 `5b198675834ab555223bc46a2e79abf160b8336756444511181deb8efedc451d` | `33` content files (`37` `__MACOSX`/`._*`/`.DS_Store` sidecars excluded cleanly via `_is_macos_archive_sidecar`) | `8 / 8` `MAHLI images/*.png` valid (`1584x1184`) | `0` (`37` macOS archive sidecars filtered pre-ingestion) | `0` exact duplicates; `0` near-duplicate pairs |
| **`amazon_visa_20220922`** | HTTP `206` verified; `478,674,944 / 1,929,840,640` B cached (`24.8%`) | Not yet extracted (`PARTIAL_RESUMABLE_CACHED`) | Not tested | Not tested | Not tested |
| **`grain_v1_0`, `barchan_*`, `strathclyde_*`** | Official Mendeley `/public-api/` SHA-256 catalogs & DataCite metadata recorded | Not downloaded (`BLOCKED_BY_EXTERNAL_INPUT`: Cloudflare `cf-mitigated: challenge`) | Ready for offline `--*-local-zip` validation | Ready | Ready |

---

## 3. Repository Hygiene & Git Exclusion

- Verified via `git status --ignored -s data/` that `/data/external/` is completely ignored (`!! data/external/`) and zero binary dataset archives or images appear in `git status --short`.
- Tracked manifests under `data/manifests/datasets/` contain compact JSON checksum records only (`~121 KB` total).
