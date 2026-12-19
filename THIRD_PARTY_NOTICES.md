# Third-Party Notices & Open-Source Attributions

Camera Intelligence Platform (`v0.1.0`) is licensed under the MIT License (`LICENSE`).
It bundles zero mandatory GPL, AGPL, or Non-Commercial (NC) software dependencies, weights, or datasets.

For the complete machine-readable CycloneDX 1.5 inventory of all `289` resolved dependencies (`225` npm + `64` Python), see [`docs/release/SBOM.cdx.json`](docs/release/SBOM.cdx.json) and [`docs/release/LICENCE_AUDIT.md`](docs/release/LICENCE_AUDIT.md).

## Key Runtime & Computer-Vision Attributions

- **OpenCV (`opencv-python-headless`):** Apache License 2.0
- **ONNX Runtime (`onnxruntime`):** MIT License
- **NumPy / SciPy / scikit-image:** BSD-3-Clause (and compatible permissive components)
- **Albumentations:** MIT License
- **Pillow:** HPND / MIT-CMU
- **Pydantic / Fastify / React / React Router / React Query / TypeBox / Vite / uqr / Vitest:** MIT License
- **Drizzle ORM / TypeScript / OpenTelemetry / Biome:** Apache-2.0 (Biome dual MIT OR Apache-2.0)
- **PostgreSQL (runtime database service):** PostgreSQL License (permissive)
- **Apple CoreML Execution Provider (optional local macOS runtime acceleration):** macOS system framework
- **Fonts (`Geist` & `Geist Mono`):** SIL Open Font License 1.1 (`@fontsource/geist`, `@fontsource/geist-mono`)

## Task Pack & Export Licensing Policy

- Built-in Task Packs (`baseline-inspection`, `calibration-check`, `particle-inspection`, `sample-color-stats`) carry MIT manifests with explicit third-party attributions (`OpenCV Apache-2.0`, `NumPy BSD-3-Clause`).
- Operator-registered external ONNX models and datasets are policy-enforced server-side against permissive allowlists (rejecting `AGPL-3.0`, `NC`, or unspecified proprietary licences with `422 LICENCE_POLICY_VIOLATION`).
- Inspection exports (`json`, `csv`, `html`, `pdf`, `overlay_png`) are open, self-contained, zero-vendor-lock-in formats embedding exact Task Pack, model, and third-party licence provenance.

## External Research Datasets (Not Bundled in Source Control)

The datasets below are **not** bundled or tracked inside this Git repository (`/data/external/` is excluded by `.gitignore`). They are fetched locally on demand by operators/developers solely for Tier 1 reproducible algorithm benchmarking and governed under explicit commercial-compatible open licences:

- **Amazon Visual Anomaly (VisA — `VisA_20220922`):** CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), AWS Open Data Registry (`https://registry.opendata.aws/visa/`).
- **Automated Particle Size and Shape Analysis from SEM Images (`10.5281/zenodo.23498332`, `Data_S2_data.zip`):** Habtom Desta Asfaw, CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), Zenodo (`https://zenodo.org/records/23498332`).
- **Stimson Formation Optical Grain Size Dataset (`10.5281/zenodo.12572878`, `Preston_et_al_Stimson_Grain_Size_Data.zip`):** Sarah Preston, CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), Zenodo (`https://zenodo.org/records/12572878`).
- **GRAIN V1.0 Sand Particle Dataset (`10.17632/b935grbkxm.1`):** Linzhu Li & Magued Iskander, CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), Mendeley Data (`https://data.mendeley.com/datasets/b935grbkxm/1`).
- **Barchan Dune Evolution Videos (`10.17632/8gs2jy37sf.1` & `10.17632/2pv85njwpw.2`):** CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), Mendeley Data.
- **University of Strathclyde PVM Focus-Evaluation Sample (`10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0`):** CC BY 4.0 (`https://creativecommons.org/licenses/by/4.0/`), University of Strathclyde PurePortal (sample subset only; full 28 TB dataset excluded).
- **Explicit Exclusion:** MVTec AD (`CC BY-NC-SA 4.0`) is strictly rejected and excluded due to non-commercial licensing.
