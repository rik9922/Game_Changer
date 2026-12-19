# P58 Public Dataset Acquisition Research Log

**Research & verification access date:** `2026-12-17`  
**Budget constraint:** `₹0 / $0` mandatory spend, zero paid subscriptions, zero credit-card-required portals  
**Policy constraint:** Lawful automated downloads only; never bypass or circumvent anti-bot challenges (`cf-mitigated: challenge`)

---

## 1. Evidence-Tier Governance

All public datasets evaluated in `P58` strictly uphold the three non-conflatable evidence tiers:

- **Tier 0 (Engineering Verification):** Deterministic synthetic fixtures with exact known geometry/trajectories. Proves code contracts, frame scheduling, tracking math, and state machines only.
- **Tier 1 (Public Benchmark Evaluation):** Lawfully acquired open-licence (`CC BY 4.0`) public datasets evaluated in `P58`–`P62` for reproducible baseline measurement and comparative regression testing. Proves performance only on the named benchmark and modality.
- **Tier 2 (Physical / Product Qualification):** Real camera captures under target lens, lighting, co-planar calibration, and physical ground-truth measurements. Currently **`BLOCKED_BY_EXTERNAL_INPUT`** pending physical specimens.

---

## 2. Primary-Source Verification Results (`2026-12-17`)

Every candidate dataset was queried directly from its authoritative API or official S3/DOI endpoint (`curl -sSI` / Python `urllib` / [`scripts/datasets/acquire_public_datasets.py`](../../../scripts/datasets/acquire_public_datasets.py)):

| Dataset | Official Identifier / URL | Modality & Contents | Verified Licence | HTTP / Anti-Bot Access Finding (`2026-12-17`) | P58 Outcome |
|---|---|---|---|---|---|
| **Zenodo SEM Particle Size & Shape (`23498332`)** | `https://doi.org/10.5281/zenodo.23498332` / `https://zenodo.org/api/records/23498332` | `Data_S2_data.zip` (`61,354,520` bytes): SEM particle microscopy imagery & SAM-based size/shape protocol benchmark data (`Data_S1`/`S3` companion code/notebooks excluded from data download) | `CC BY 4.0` | **Direct HTTP 200 OK** via open Zenodo REST API (`md5:f3beb50d67f3567010d5b4050e5d1adb`), no anti-bot challenge | **`APPROVED_WITH_CONDITIONS`** — Automatically downloaded & verified |
| **Zenodo Optical Grain Size (`12572878`)** | `https://doi.org/10.5281/zenodo.12572878` / `https://zenodo.org/api/records/12572878` | `Preston et al Stimson Grain Size Data.zip` (`33,206,343` bytes): Mars Hand Lens Imager (MAHLI) RGB rock/sand grain close-up photos, ImageJ ROIs, and grain-size measurements (Sarah Preston, 2024) | `CC BY 4.0` | **Direct HTTP 200 OK** via open Zenodo REST API (`md5:d927bae6b6c92d13d19f97bb8e48c4a0`), no anti-bot challenge | **`APPROVED_WITH_CONDITIONS`** — Automatically downloaded & verified |
| **Amazon Visual Anomaly (VisA)** | `https://registry.opendata.aws/visa/` / `https://amazon-visual-anomaly.s3.us-west-2.amazonaws.com/VisA_20220922.tar` | Industrial objects (`12` categories), normal images, surface-defect anomaly images, pixel ground-truth anomaly masks, official split CSVs | `CC BY 4.0` | **Direct HTTP 200 OK / 206 Range OK** (`1,929,840,640` bytes / `1.80 GiB`), no credentials required; host bandwidth (~`135–557 KB/s`) caused a multi-hour single-stream transfer during P58, so `.tar.part` cache is preserved cleanly (`PARTIAL_RESUMABLE_CACHED`) | **`APPROVED`** — Resumable partial cache preserved; resume via `--skip-zenodo --skip-zenodo-optical` |
| **GRAIN V1.0** | `https://doi.org/10.17632/b935grbkxm.1` / `https://data.mendeley.com/datasets/b935grbkxm/1` | `6,000` `image/png` binary sand silhouettes across `6` sands + `6` `.xlsx` descriptor tables (`capecod`, `fijipink`, `hawaii`, `ottawa1220`, `peaceriver`, `vieques`) | `CC BY 4.0` | Metadata & linkset APIs (`/public-api/`, `/linkset`) return **`200 OK`** with full SHA-256 catalog; binary `/public-files/.../file_downloaded` returns **`HTTP 403 cf-mitigated: challenge`** (Cloudflare) | **`APPROVED`** (`BLOCKED_BY_EXTERNAL_INPUT` automated binary; `--grain-local-zip` ready) |
| **Barchan Dune Videos (v1 & v2)** | `10.17632/8gs2jy37sf.1` (120 MP4 + `.xlsx`) & `10.17632/2pv85njwpw.2` (84 MP4 + `.xlsx`) | Laboratory sand dune evolution videos under obstacles (`v1`) and porous barriers (`v2`, 30x time-accelerated) | `CC BY 4.0` | Metadata & SHA-256 catalog APIs return **`200 OK`**; binary `/public-files/.../file_downloaded` returns **`HTTP 403 cf-mitigated: challenge`** (Cloudflare) | **`APPROVED_WITH_CONDITIONS`** (`BLOCKED_BY_EXTERNAL_INPUT` automated binary; `--barchan*-local-zip` ready) |
| **Strathclyde PVM Sample** | `https://doi.org/10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0` / `pureportal.strath.ac.uk` | In-situ process analytical / particle vision microscopy focus-evaluation sample (~`1.93 GB` vs excluded `28 TB` full dataset) | `CC BY 4.0` | DataCite REST API returns **`200 OK`**; `pureportal.strath.ac.uk` returns **`HTTP 403 cf-mitigated: challenge`** (Cloudflare) | **`APPROVED_WITH_CONDITIONS`** (`BLOCKED_BY_EXTERNAL_INPUT` automated binary; `--strathclyde-local-zip` ready) |
| **Indian Black Cotton Soil** | `PMC13634762` / IEEE DataPort | Geotechnical engineering soil frames (`CC BY-NC` article; IEEE DataPort external zip) | `CC BY-NC` (article) / IEEE DataPort | IEEE DataPort access requires portal account/subscription; images carry embedded overlays without segmentation masks | **`DEFERRED`** |
| **MVTec AD** | `https://www.mvtec.com/company/research/datasets/mvtec-ad` | Industrial surface defect benchmark | **`CC BY-NC-SA 4.0`** | Official licence forbids commercial use, violating CIP's MIT permissive/commercial-compatible policy | **`REJECTED`** |

---

## 3. Research Conclusions for P59 Benchmarking

1. **Zero-blocker immediate Tier 1 coverage:** Even where Mendeley and University of Strathclyde enforce Cloudflare browser challenges on automated HTTP clients and the `1.80 GiB` Amazon VisA tar requires extended transfer time over the host link (`PARTIAL_RESUMABLE_CACHED`), **Zenodo SEM Particles (`58.5 MiB`)** and **Zenodo Optical Grain Size (`31.7 MiB`)** were lawfully acquired with zero anti-bot bypass and provide immediate real-world particle/grain imagery + measurement ROI ground truth for `P59` classical/ML baseline benchmarking.
2. **Seamless manual upgrade path for Mendeley/Strathclyde:** Official SHA-256 catalogs for `GRAIN V1.0` and `Barchan Dune Videos` have already been fetched from Mendeley's public API and stored under [`data/manifests/datasets/`](../../../data/manifests/datasets/). Whenever the owner downloads those archives via a standard web browser and supplies `--grain-local-zip`, `--barchan1-local-zip`, `--barchan2-local-zip`, or `--strathclyde-local-zip`, [`acquire_public_datasets.py`](../../../scripts/datasets/acquire_public_datasets.py) safely extracts, validates images/videos, and verifies SHA-256 checksums against the upstream Mendeley records offline.
