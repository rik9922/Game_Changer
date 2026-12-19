# Dependency, Software, Dataset & Model-Weight Licence Audit (`v0.3.0`)

**Generated from `pnpm-lock.yaml` & active `.venv` (zero orphaned store entries):** `docs/release/SBOM.cdx.json`  
**Total Inventoried Components:** **347** (`283` npm + `64` Python)  
**Built-In Task Pack Manifests Audited:** **8** (including nested immutable `versions/` manifests)  
**Zero-Budget / Licence Compliance Summary:**
- **GPL / AGPL / Non-Commercial (NC) flags in scanned npm licenses:** `0`
- **GPL / AGPL / Non-Commercial (NC) flags in scanned Python licenses:** `0`
- **Mandatory paid APIs, cloud GPUs, or card-required services:** `0`

---

## 1. Built-In Task Packs, Algorithms & Benchmark Datasets

| Task Pack | Algorithm Adapter | Licence | Third-Party / Dataset Notices |
| :--- | :--- | :--- | :--- |
| `baseline-inspection@0.1.0` | `opencv_baseline` | MIT | OpenCV (Apache-2.0); NumPy (BSD-3-Clause) |
| `calibration-check@0.1.0` | `opencv_calibration` | MIT | OpenCV (Apache-2.0) |
| `manufacturing-surface-inspection@0.1.0` | `opencv_surface_anomaly` | MIT | OpenCV (Apache-2.0); NumPy (BSD-3-Clause); Amazon Visual Anomaly VisA Benchmark (CC BY 4.0) |
| `manufacturing-surface-inspection@0.2.0` | `opencv_surface_coreset_v2` | MIT | OpenCV (Apache-2.0); NumPy (BSD-3-Clause); Amazon Visual Anomaly VisA Benchmark (CC BY 4.0) |
| `microscopy-materials-morphology@0.1.0` | `opencv_microscopy_morphology` | MIT | OpenCV (Apache-2.0); SciPy (BSD-3-Clause); NumPy (BSD-3-Clause); Zenodo SEM Particle Micrographs 10.5281/zenodo.23498332 (CC BY 4.0); Zenodo Optical MAHLI Grains 10.5281/zenodo.12572878 (CC BY 4.0) |
| `microscopy-materials-morphology@0.2.0` | `opencv_microscopy_morphology_v2` | MIT | OpenCV (Apache-2.0); SciPy (BSD-3-Clause); NumPy (BSD-3-Clause); Zenodo SEM Particle Micrographs 10.5281/zenodo.23498332 (CC BY 4.0); Zenodo Optical MAHLI Grains 10.5281/zenodo.12572878 (CC BY 4.0) |
| `particle-inspection@0.1.0` | `opencv_particle_watershed` | MIT | OpenCV (Apache-2.0); NumPy (BSD-3-Clause) |
| `sample-color-stats@0.1.0` | `sample_color_histogram` | MIT | OpenCV (Apache-2.0); NumPy (BSD-3-Clause) |

- **Model/Algorithm Artifacts:** Classical OpenCV + SciPy + NumPy baseline algorithms plus compact locally trainable architectures (no bundled GPL/AGPL/NC weights).
- **External Benchmark Datasets (`data/external/`, git-ignored):** Amazon VisA (`CC BY 4.0`), Zenodo SEM Particle Micrographs `10.5281/zenodo.23498332` (`CC BY 4.0`), and Zenodo Optical MAHLI Grains `10.5281/zenodo.12572878` (`CC BY 4.0`). `MVTec AD` (`CC BY-NC-SA 4.0`) remains explicitly `REJECTED`.

---

## 2. Direct JavaScript / TypeScript Dependencies

| Package | Resolved Lockfile Version | Licence |
| :--- | :--- | :--- |
| `@biomejs/biome` | `1.9.4` | MIT OR Apache-2.0 |
| `@fastify/cookie` | `11.1.5` | MIT |
| `@fastify/cors` | `11.4.3` | MIT |
| `@fastify/rate-limit` | `10.3.0` | MIT |
| `@fastify/type-provider-typebox` | `5.2.0` | MIT |
| `@fastify/websocket` | `11.3.8` | MIT |
| `@fontsource-variable/geist-mono` | `5.3.1` | OFL-1.1 |
| `@fontsource-variable/geist` | `5.3.1` | OFL-1.1 |
| `@sinclair/typebox` | `0.34.52` | MIT |
| `@tanstack/react-query` | `5.108.7` | MIT |
| `@tanstack/react-router` | `1.171.0` | MIT |
| `@types/node` | `22.20.7` | MIT |
| `@types/pg` | `8.23.1` | MIT |
| `@types/react-dom` | `19.3.0` | MIT |
| `@types/react` | `19.3.3` | MIT |
| `@vitejs/plugin-react` | `4.7.0` | MIT |
| `dotenv` | `16.6.1` | BSD-2-Clause |
| `drizzle-orm` | `0.45.4` | Apache-2.0 |
| `fastify` | `5.12.8` | MIT |
| `pg` | `8.23.1` | MIT |
| `react-dom` | `19.3.1` | MIT |
| `react` | `19.3.1` | MIT |
| `tsx` | `4.23.15` | MIT |
| `typescript` | `5.9.3` | Apache-2.0 |
| `uqr` | `0.1.3` | MIT |
| `vite` | `6.4.6` | MIT |
| `vitest` | `4.1.12` | MIT |

---

## 3. Core Python Worker & Security/Test Dependencies

| Package | Installed Version | Licence |
| :--- | :--- | :--- |
| `albumentations` | `2.0.8` | MIT License |
| `bandit` | `1.9.4` | Apache-2.0 |
| `numpy` | `2.5.5` | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 |
| `onnxruntime` | `1.32.0` | MIT License |
| `opencv-python-headless` | `5.1.0.95` | Apache 2.0 |
| `opentelemetry-api` | `1.46.1` | Apache-2.0 |
| `opentelemetry-sdk` | `1.46.1` | Apache-2.0 |
| `pillow` | `13.0.0` | MIT-CMU |
| `pydantic` | `2.14.4` | MIT |
| `pyright` | `1.1.414` | MIT |
| `pytest` | `9.2.0` | MIT |
| `requests` | `2.34.2` | Apache-2.0 |
| `ruff` | `0.17.7` | MIT |
| `scikit-image` | `0.26.0` | BSD License |
| `scipy` | `1.18.1` | BSD License |

---

## 4. Full Machine-Readable Inventory

See the CycloneDX 1.5 SBOM at `docs/release/SBOM.cdx.json` covering all `347` resolved packages.
