# Release Notes — Camera Intelligence Platform `v0.1.0` (`M00`–`M14`)

**Release Date:** 2026-12-08  
**Target Hardware:** Apple Silicon MacBook Air (`16 GB` unified memory, local-first)  
**Infrastructure Budget:** ₹0 mandatory cost (zero cloud APIs, zero paid hosting, zero paid licences)

---

## 1. Platform Capabilities Delivered (`P00`–`P14`)

- **Core Platform & Identity (`P00`–`P03`):** TypeScript strict-mode monorepo (`@camera-intel/api-contracts`, `@camera-intel/api`, `@camera-intel/web`), local lifecycle & readiness health checks, structured redacted logging, PostgreSQL session auth with CSRF & workspace RBAC (`owner`/`admin`/`member`/`viewer`), and immutable `audit_events`.
- **Media, Camera Capture & Wireless Pairing (`P04`–`P06`):** Chunked resumable HTTP uploads with magic-byte/SHA-256 verification and quarantine staging, browser `getUserMedia` / `MediaRecorder` capture with blur/exposure checks and offline file fallback, short-lived single-use QR pairing for companion mobile browsers, WebSocket transfer progress hub, and orphan reconciliation.
- **Durable Jobs, Vision Worker, Calibration & Task Packs (`P07`–`P10`):** PostgreSQL `SKIP LOCKED` leased job queue with retries/cancellations, isolated Python CV worker with ONNX CoreML/CPU fallback and memory caps, 2D reference-scale & ChArUco planar homography calibration with uncertainty & out-of-plane abstention, and declarative signed Task Packs (`baseline-inspection`, `calibration-check`, `particle-inspection`, `sample-color-stats`).
- **Particle Inspection, Provenance, Export & Collaboration (`P11`–`P13`):** Classical OpenCV Lab watershed particle counting + distinguishable foreign-object detection + blur/heap abstention gates + append-only human corrections, revisioned annotations (`409 REVISION_CONFLICT`), owner/admin official review sign-off, live source SHA-256 provenance verification, redacted JSON/CSV/sandboxed-HTML exports, authenticated WebSocket presence/broadcasts, IndexedDB offline cache & outbox, and explicit server-vs-local conflict resolution.
- **Security, SBOM & Release Tooling (`P14`):** Zero Critical/High/Medium CVEs (`drizzle-orm 0.45.2`, `vitest 4.1.12`), defensive HTTP security headers & HTML CSP sandbox, CycloneDX 1.5 SBOM (`docs/release/SBOM.cdx.json`), licence audit (`docs/release/LICENCE_AUDIT.md`), clean-install/upgrade scripts, and M5 thermal/RSS benchmarks (`138.3 MB` peak RSS, `0.988` thermal drift ratio over 30s soak).

## 2. Known Limitations & Test Scope Disclosures

- **Browser & Device Coverage:** Automated E2E verified headless Chromium (single- and dual-context workflows); native macOS Safari, Firefox, and live external hardware phone-camera LAN captures remain unverified manually (`NOT TESTED`) for `v0.1.0`.
- **Binary PDF Export:** Native PDF binary rendering is deferred under the zero-budget constraint; standalone HTML exports (`Content-Security-Policy`-sandboxed) support offline print-to-PDF.
- **Physical Granular Holdout:** `particle-inspection` achieved `0.0%` median count error and `100%` foreign-object recall on batch-stratified synthetic trays; real physical granular material holdout testing remains `NOT TESTED`.
- **Multi-Node Scaling:** Single-node deployment model (`CollaborationHub` in-memory per API instance); horizontal multi-node WebSocket fan-out is out of scope for `v0.1.0`.
