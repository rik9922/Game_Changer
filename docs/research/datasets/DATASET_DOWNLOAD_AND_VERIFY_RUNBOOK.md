# P58 Dataset Download, Verification & Ingestion Runbook

This runbook reproduces local acquisition, cryptographic verification, quarantine checking, and perceptual duplicate inspection for all approved `P58` public research datasets.

Raw datasets are written exclusively under `/data/external/` (git-ignored) and never committed to source control. Tracked SHA-256 reference manifests live under [`data/manifests/datasets/`](../../../data/manifests/datasets/).

---

## 1. Automated Verification (No Anti-Bot Challenges)

Run the default acquisition script from the repository root using the locked Python 3.12 virtual environment:

```bash
.venv/bin/python scripts/datasets/acquire_public_datasets.py
```

What this performs automatically:
1. Queries Mendeley FAIR metadata + linkset APIs for **GRAIN V1.0** (`10.17632/b935grbkxm.1`) and **Barchan Dune Videos v1 & v2** (`10.17632/8gs2jy37sf.1`, `10.17632/2pv85njwpw.2`), recording official SHA-256 reference catalogs without triggering Cloudflare binary blocks.
2. Queries DataCite metadata for **Strathclyde PVM Sample** (`10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0`).
3. Downloads (resumably via `Range: bytes=`) and verifies **Amazon VisA (`VisA_20220922.tar`, `1,929,840,640` bytes)** from AWS Open Data (or reports exact cached `.part` progress when `--skip-visa` is set), safely extracts the tar archive with traversal/symlink/executable/size guards, spot-checks image magic headers & decoding, and runs `p17.perceptual.v1` near-duplicate checks.
4. Downloads and MD5/SHA-256 verifies **Zenodo SEM Particles (`10.5281/zenodo.23498332`, `Data_S2_data.zip`, `61,354,520` bytes, `md5:f3beb50d67f3567010d5b4050e5d1adb`)** and **Zenodo Optical Grain Size (`10.5281/zenodo.12572878`, `Preston_et_al_Stimson_Grain_Size_Data.zip`, `33,206,343` bytes, `md5:d927bae6b6c92d13d19f97bb8e48c4a0`)**, safely extracts, inventories file extensions, validates all image headers/dimensions, parses CSV/XLSX descriptors, and runs `p17.perceptual.v1` near-duplicate checks.
5. Writes per-dataset manifests under `data/manifests/datasets/*.json` and the compact summary manifest [`DATASET_ACQUISITION_MANIFEST.json`](DATASET_ACQUISITION_MANIFEST.json).

Flags for fast re-runs or resuming the `1.80 GiB` Amazon VisA transfer:

```bash
# Fast run (skip large VisA download; verifies both Zenodo datasets + Mendeley/DataCite catalogs + reports VisA .part cache)
.venv/bin/python scripts/datasets/acquire_public_datasets.py --skip-visa

# Resume Amazon VisA download seamlessly from existing .tar.part cache
.venv/bin/python scripts/datasets/acquire_public_datasets.py --skip-zenodo --skip-zenodo-optical
```

---

## 2. Optional Local Archive Ingestion for Cloudflare-Gated Sources

`data.mendeley.com/public-files/` and `pureportal.strath.ac.uk` enforce interactive Cloudflare anti-bot challenges (`HTTP 403 cf-mitigated: challenge`) on automated HTTP clients. **Never attempt to automate or bypass these challenges.**

Instead, an operator may optionally download any of the four archives manually in a regular desktop web browser:

| Dataset | Direct Browser Dataset Page | Safety Scope Note | Local Flag to Verify & Ingest |
|---|---|---|---|
| **GRAIN V1.0** | `https://data.mendeley.com/datasets/b935grbkxm/1` | Download full dataset ZIP or folder archive (`CC BY 4.0`) | `--grain-local-zip ~/Downloads/b935grbkxm-1.zip` |
| **Barchan Obstacles v1** | `https://data.mendeley.com/datasets/8gs2jy37sf/1` | Download dataset archive (`CC BY 4.0`) | `--barchan1-local-zip ~/Downloads/8gs2jy37sf-1.zip` |
| **Barchan Porous Barriers v2** | `https://data.mendeley.com/datasets/2pv85njwpw/2` | Download dataset archive (`CC BY 4.0`) | `--barchan2-local-zip ~/Downloads/2pv85njwpw-2.zip` |
| **Strathclyde PVM Sample** | `https://pureportal.strath.ac.uk/en/datasets/data-for-image-analysis-framework-with-focus-evaluation-for-in-si/` | Download **ONLY** the `~1.93 GB` sample ZIP (**never** the 28 TB full collection) | `--strathclyde-local-zip ~/Downloads/strathclyde_pvm_sample.zip` |

Example combined verification command (already-cached VisA & Zenodo archives are hash-verified without re-downloading):

```bash
.venv/bin/python scripts/datasets/acquire_public_datasets.py \
  --grain-local-zip ~/Downloads/b935grbkxm-1.zip \
  --barchan1-local-zip ~/Downloads/8gs2jy37sf-1.zip \
  --barchan2-local-zip ~/Downloads/2pv85njwpw-2.zip \
  --strathclyde-local-zip ~/Downloads/strathclyde_pvm_sample.zip
```

When supplied, the script enforces:
- Safe archive extraction (`safe_extract_zip`: rejects `..`, absolute paths, symlinks, forbidden executables, decompression limits).
- Image validation (`PNG`/`JPEG`/`TIFF` magic headers + `PIL.Image.verify()` + bounded OpenCV decode) or `ffprobe` MP4 validation.
- SHA-256 verification of every extracted file against Mendeley's official `/public-api/` checksums where present.

---

## 3. Unit Tests & Static Checks

Verify the acquisition & integrity tooling offline at any time:

```bash
.venv/bin/ruff format --check scripts/datasets/acquire_public_datasets.py tests/python/test_p58_dataset_acquisition.py
.venv/bin/ruff check scripts/datasets/acquire_public_datasets.py tests/python/test_p58_dataset_acquisition.py
.venv/bin/pyright scripts/datasets/acquire_public_datasets.py tests/python/test_p58_dataset_acquisition.py
.venv/bin/pytest tests/python/test_p58_dataset_acquisition.py -v
```
