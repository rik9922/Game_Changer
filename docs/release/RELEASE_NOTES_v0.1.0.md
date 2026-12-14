# Release Notes — Camera Intelligence Platform `v0.1.0` (`P00`–`P40`)

**Release Date:** 2026-12-14  
**Licence:** MIT (`LICENSE`)  
**Target Hardware:** Apple Silicon MacBook Air (`arm64`, `16 GB` unified memory, local-first)  
**Infrastructure Budget:** ₹0 mandatory cost (zero cloud APIs, zero paid hosting, zero paid licences)

---

## 1. Platform Capabilities Delivered (`P00`–`P40`)

- **Core Platform & Identity (`P00`–`P03`):** TypeScript strict-mode monorepo (`@camera-intel/api-contracts`, `@camera-intel/api`, `@camera-intel/web`), local lifecycle & readiness health checks, structured redacted logging, PostgreSQL session auth with CSRF & workspace RBAC (`owner`/`admin`/`member`/`viewer`), and immutable `audit_events`.
- **Media, Camera Capture & Wireless Pairing (`P04`–`P06`, `P15`, `P24`–`P25`):** Chunked resumable HTTP uploads with magic-byte/SHA-256 verification, quarantine probing, legacy verification gate (`409 ASSET_REQUIRES_VERIFICATION`), retention & legal-hold safe deletion, browser `getUserMedia` / `MediaRecorder` capture with fallback file picker, short-lived single-use QR pairing for companion mobile browsers, WebSocket transfer progress hub, and orphan reconciliation.
- **Quality, Calibration, Durable Jobs & Task Packs (`P07`–`P10`, `P16`, `P26`, `P34`):** PostgreSQL `SKIP LOCKED` leased job queue with retries/cancellations and `runtime_resource_slots` coordination, isolated Python CV/ML worker with ONNX CoreML/CPU fallback and memory caps, 2D reference-scale & ChArUco planar homography calibration with server drift/expiry locking & uncertainty propagation, versioned immutable quality/restoration profiles (`allowed_for_quantitative_measurement`), and declarative allowlisted Task Packs (`baseline-inspection`, `calibration-check`, `particle-inspection`, `sample-color-stats`).
- **Datasets, ML Lifecycle, Evaluation & Deployment (`P17`–`P19`, `P27`–`P29`, `P32`, `P35`–`P38`):** Interactive spatial annotation + GrabCut draft assist, acquisition-group & perceptual near-duplicate leakage prevention, deterministic published snapshot reconstruction by `annotation_version_id` & SHA-256, authorization withdrawal compliance tracking, compact CPU/ONNX pipelines (`classical_multiscale_mlp_onnx`, `compact_conv_image_onnx`, `compact_grid_detector_onnx`, `compact_unet_instance_seg_onnx`, `normal_patch_memory_anomaly_onnx`, `compact_visual_regressor_onnx`), resumable checkpoints, independent frozen-weight qualification (Wilson CIs, 7-condition robustness, OOS & quality-failure abstention, synthetic-only block, Model Cards), signed approval, and atomic deployment/rollback.
- **Particle Product, Provenance, Collaboration & Exports (`P11`–`P13`, `P22`–`P23`, `P39`):** Light-first Figma design system (`cip-*`) React Studio + Mobile Companion PWA, IndexedDB offline cache/outbox, Yjs/WebSocket collaboration & presence, Particle Inspection `shape_statistics`/`detections`/`instance_masks`/`evidence_taxonomy` (`observed`, `model_derived`, `calibrated_physical`), material/batch identification, append-only human corrections & official reviews, and verifiable redacted JSON (`p39.reproducible_inspection_report.v1`), CSV, sandboxed HTML, `%PDF-1.4`, and Overlay PNG exports.
- **Security, SBOM, Licensing & Release Qualification (`P14`, `P30`–`P31`, `P40`):** MIT `LICENSE` + `THIRD_PARTY_NOTICES.md`, CycloneDX 1.5 SBOM (`docs/release/SBOM.cdx.json`), `0` Critical/High/Medium CVEs (`osv-scanner`, `pnpm audit --prod`, `pip-audit`, `bandit`, `gitleaks`), verified 59-table PostgreSQL backup/restore drill, measured Apple Silicon operational benchmarks (`docs/validation/p40-release-qualification/`), and next-domain expansion review.

## 2. Known Limitations & Test Scope Disclosures

- **Real-World Physical Holdout (`BLOCKED_BY_EXTERNAL_INPUT`):** Automated suites verify software contracts, calibration/abstention math, and synthetic visual scenes cleanly; untouched physical granular specimens, caliper/sieve ground-truth counts, live smartphone LAN camera field validation, and real cross-device holdout benchmarks (`P29`/`P33`/`P34`/`P38`/`P39`) require owner-supplied hardware & specimens.
- **Multi-Hour Neural Thermal Soak (`NOT TESTED`):** Short-burst training/inference and 30-second sustained CV soaks (`0.988` drift, `<= 578 MB` RSS) passed on `arm64`; multi-hour continuous deep-network training thermal stability remains unmeasured.
- **Single-Node Topology:** Collaboration and `runtime_resource_slots` assume one local node per installation (`16 GB` M5 target); multi-node horizontal WebSocket clustering is out of scope for `v0.1.0`.
