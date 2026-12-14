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
