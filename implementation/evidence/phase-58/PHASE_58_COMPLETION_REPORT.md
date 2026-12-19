# Section 10 Completion Report — Phase `P58` (`Public Dataset Acquisition, Licence & Governance`)

- **Phase ID:** `P58` (Program `P58`–`P64`: Public-Data AI/ML Accuracy Program)
- **Status Classification:** **`READY_FOR_REVIEW`** *(only human project owner can mark `ACCEPTED`)*
- **Date:** `2026-12-17`
- **Baseline Verified Commit:** `0779d842bbf5f7497419f081e8492042a42ec2e1` (`main`, tag `v0.2.0`)
- **Zero-Regression Protection:** Zero training weights altered, zero `P59`+ work started prematurely, and zero regressions across all `P00`–`P28` (`ACCEPTED`) and `P29`–`P57` (`READY_FOR_REVIEW`) modules (`22` migrations, `64` routes, `4` built-in Task Packs).

---

## 1. Summary of P58 Deliverables & Findings

1. **Git Isolation & Checksum Manifest Storage ([`.gitignore`](../../../.gitignore) & [`data/manifests/datasets/`](../../../data/manifests/datasets/)):**
   - Added `.gitignore` exclusions for `/data/external/`, `/data/processed/`, `/data/synthetic/`, and `/data/benchmark/predictions/`, verified cleanly with `git status --ignored -s data/` (`!! data/external/`).
   - Stored compact JSON SHA-256 & FAIR reference manifests under [`data/manifests/datasets/`](../../../data/manifests/datasets/).
2. **Hardened Public Dataset Acquisition & Integrity Tooling ([`acquire_public_datasets.py`](../../../scripts/datasets/acquire_public_datasets.py) & [`test_p58_dataset_acquisition.py`](../../../tests/python/test_p58_dataset_acquisition.py)):**
   - Implemented strict HTTPS host allowlists, path-traversal/symlink/hardlink/executable/bomb checks (`safe_extract_tar`, `safe_extract_zip`), resumable HTTP `206` retry logic (`download_file_verified`), MD5/SHA-256 integrity verification, stdlib `.xlsx` parsing, `PNG`/`JPEG`/`TIFF` magic-byte & bounded OpenCV decode checks, `ffprobe` MP4 inspection, and `p17.perceptual.v1` duplicate checking via [`dataset_hashing.py`](../../../services/vision_worker/dataset_hashing.py).
   - Verified `8 / 8` offline unit tests in `tests/python/test_p58_dataset_acquisition.py` with `ruff` and `pyright` reporting `0` errors.
3. **Lawful Zero-Cost Public Dataset Acquisition ([`DATASET_ACQUISITION_MANIFEST.json`](../../../docs/research/datasets/DATASET_ACQUISITION_MANIFEST.json)):**
   - **Zenodo SEM Particle Size & Shape (`10.5281/zenodo.23498332`, `CC BY 4.0`, `APPROVED_WITH_CONDITIONS`):** Downloaded `Data_S2_data.zip` (`61,354,520` B, MD5 `f3beb50d67f3567010d5b4050e5d1adb` **MATCHED**, SHA-256 `514ccc0c8b42f7c4a7ec65ce447780f6e7e58b8a816692d7eb33581cb2d8a80c`), safely extracted `187` files (`67,625,863` B), validated `32 / 32` SEM images (`30` `.jpg` + `2` `.tif`, `2048x1347`–`2048x1536`, `0` quarantined), `98` feature/QC CSVs, and `28` `.npz` files.
   - **Zenodo Optical Grain Size (`10.5281/zenodo.12572878`, `CC BY 4.0`, `APPROVED_WITH_CONDITIONS`):** Downloaded `Preston et al Stimson Grain Size Data.zip` (`33,206,343` B, MD5 `d927bae6b6c92d13d19f97bb8e48c4a0` **MATCHED**, SHA-256 `5b198675834ab555223bc46a2e79abf160b8336756444511181deb8efedc451d`), safely extracted `33` content files (`37` upstream `__MACOSX`/`.DS_Store` sidecars filtered by `_is_macos_archive_sidecar`), and validated `8 / 8` MAHLI optical grain close-ups (`1584x1184`, `0` quarantined, `0` duplicates) alongside `8` clean ImageJ measurement CSVs (`2,643` rows).
   - **Amazon Visual Anomaly (`VisA_20220922.tar`, `CC BY 4.0`, `APPROVED`):** Direct S3 `200`/`206` verified with zero credentials; `478,674,944 / 1,929,840,640` B (`24.8%`) cached cleanly in `.tar.part` (`PARTIAL_RESUMABLE_CACHED`) and ready to resume via `--skip-zenodo --skip-zenodo-optical`.
   - **Cloudflare-Gated Sources (`BLOCKED_BY_EXTERNAL_INPUT`, Never Bypassed):** **GRAIN V1.0** (`10.17632/b935grbkxm.1`, `6,006` items, `246` catalog SHA-256 hashes recorded), **Barchan Dune Videos v1 & v2** (`10.17632/8gs2jy37sf.1`, `10.17632/2pv85njwpw.2`), and **Strathclyde PVM Sample** (`10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0`) enforce Cloudflare `HTTP 403 cf-mitigated: challenge` on automated binary downloads. Official FAIR/DataCite API catalogs were recorded cleanly and local browser ZIP ingestion flags (`--*-local-zip`) were implemented and unit-tested.
   - **Commercial-Compatibility Gate Enforced:** **Indian Black Cotton Soil** (`PMC13634762` / IEEE DataPort) classified `DEFERRED`; **MVTec AD** (`CC BY-NC-SA 4.0`) strictly classified `REJECTED`.
4. **Code-Verified AI/ML Audit & Governance Documentation:**
   - Authored [`EXISTING_AIML_FOUNDATION_AUDIT.md`](../../../docs/research/datasets/EXISTING_AIML_FOUNDATION_AUDIT.md), [`PUBLIC_DATASET_ACQUISITION_RESEARCH.md`](../../../docs/research/datasets/PUBLIC_DATASET_ACQUISITION_RESEARCH.md), [`DATASET_LICENCE_AND_COMMERCIAL_USE_REGISTER.md`](../../../docs/research/datasets/DATASET_LICENCE_AND_COMMERCIAL_USE_REGISTER.md), [`DATASET_INVENTORY.md`](../../../docs/research/datasets/DATASET_INVENTORY.md), [`DATASET_INGESTION_AND_INTEGRITY_REPORT.md`](../../../docs/research/datasets/DATASET_INGESTION_AND_INTEGRITY_REPORT.md), [`DATASET_GROUPING_AND_LEAKAGE_PLAN.md`](../../../docs/research/datasets/DATASET_GROUPING_AND_LEAKAGE_PLAN.md), [`DATASET_DOWNLOAD_AND_VERIFY_RUNBOOK.md`](../../../docs/research/datasets/DATASET_DOWNLOAD_AND_VERIFY_RUNBOOK.md), and 6 [`DATASET_CARDS/`](../../../docs/research/datasets/DATASET_CARDS/ZENODO_SEM_PARTICLES_23498332.md).
   - Updated [`THIRD_PARTY_NOTICES.md`](../../../THIRD_PARTY_NOTICES.md) and [`RISK_REGISTER.md`](../../risks/RISK_REGISTER.md) (`R-15`, `R-16`).

---

## 2. Section 10 Gate Classification

| Category / Requirement | Status | Observed Evidence |
|---|---|---|
| **Git Exclusion & Zero-Media-in-Git Hygiene** | `PASS` | `git status --ignored -s data/` confirms `!! data/external/`; tracked `data/manifests/datasets/` holds JSON checksums only |
| **Safe Archive, Image/Video & XLSX Verification Tooling** | `PASS` | `8 / 8` tests passed in `tests/python/test_p58_dataset_acquisition.py`; `ruff` & `pyright` reported `0` errors |
| **Existing AI/ML Foundation Audit (13 Modules)** | `PASS` | Verified live code across `training_engine.py`, `snapshot-loader.ts`, `training_cnn.py`, `training_det_seg.py`, `training_p37.py`, `evaluation_p38.py`, `particle_inspection.py`, `live_inference.py`, `live_tracker.py`, `deployments.service.ts`, and `task-packs/` |
| **Zenodo SEM Particles (`10.5281/zenodo.23498332`)** | `PASS` | `ACQUIRED_AND_VERIFIED`: `61,354,520` B, MD5 `f3beb50d67f3567010d5b4050e5d1adb` matched, `32/32` valid micrographs, `0` quarantined |
| **Zenodo Optical Grain Size (`10.5281/zenodo.12572878`)** | `PASS` | `ACQUIRED_AND_VERIFIED`: `33,206,343` B, MD5 `d927bae6b6c92d13d19f97bb8e48c4a0` matched, `8/8` valid MAHLI PNGs + `8` clean CSVs (`2,643` rows), `0` quarantined (`37` `__MACOSX`/`.DS_Store` sidecars filtered cleanly) |
| **Amazon VisA (`VisA_20220922.tar`)** | `NOT TESTED` *(Partial Cache)* | `PARTIAL_RESUMABLE_CACHED`: `478,674,944 / 1,929,840,640` B (`24.8%`) cached cleanly; full tar extraction deferred cleanly due to slow host connection (~135 KB/s) and resumable via `--skip-zenodo --skip-zenodo-optical` |
| **GRAIN V1.0, Barchan Videos v1/v2 & Strathclyde PVM Binaries** | `BLOCKED_BY_EXTERNAL_INPUT` | Cloudflare `HTTP 403 cf-mitigated: challenge` blocks headless binary downloads; never bypassed; FAIR/DataCite metadata + official SHA-256 catalogs recorded cleanly & local `--*-local-zip` path verified |
| **Indian Black Cotton Soil & MVTec AD Exclusion** | `PASS` | `PMC13634762` marked `DEFERRED` (IEEE DataPort / NC / no masks); `MVTec AD` strictly marked `REJECTED` (`CC BY-NC-SA 4.0`) |
| **JS/TS Lint, Build, Typecheck & Vitest Regression (`just check`)** | `PASS` | `biome check .` (`320` files), `pnpm -r build` (`472` web modules), `pnpm -r typecheck`, `api-contracts` (`1` file / `24` tests), `web` (`32` files / `87` tests), `api` (`40` files / `99` tests) -> `73` files / `210` tests passed |
| **Python Lint, Typecheck & Pytest (`just test-py`)** | `PASS` | `ruff check`, `ruff format --check` (`52` files), `pyright` (`0` errors), `pytest` (`70` passed in `7.81s`) |
| **Security & Vulnerability Gate (`just security-full`)** | `PASS` | `gitleaks` (`0` leaks), `osv-scanner` (`283` npm + `65` PyPI), `pnpm audit --prod` (`0` CVEs), `bandit -ll` (`0` issues), `pip-audit` (`0` CVEs) |
| **Physical Domain Specimens (`Tier 2` Product Validation)** | `BLOCKED_BY_EXTERNAL_INPUT` | Physical benchtop specimens & target camera/caliper pairs unavailable; preserved cleanly as distinct from Tier 1 public datasets |

---

## 3. Acceptance Gate

`P58` stops strictly at `READY_FOR_REVIEW`. `P59` (**Existing Algorithm Benchmarking & Failure Diagnosis on Public Data**) must not begin until the project owner reviews `P58` (and optionally resumes Amazon VisA or supplies manual browser ZIP downloads for Mendeley/Strathclyde).
