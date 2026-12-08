# Phase Status Tracker (`P00`–`P14`)

**Baseline commit at `P00` audit:** `1f012cb08291acde2ccd91a043afc808be25ae8a` (`main`)  
**Rule:** Only the human project owner can mark a phase `ACCEPTED`. Agents may only set `READY_FOR_REVIEW` after completing all acceptance criteria and evidence checks.

| Phase | Name | Module(s) | Status | Notes / Pre-existing Baseline Mapping |
| :--- | :--- | :--- | :--- | :--- |
| `P00` | Repository Discovery & Baseline | `M00` | `ACCEPTED` | Approved by owner; baseline audited at `1f012cb`. |
| `P01` | Engineering Foundation | `M01` | `ACCEPTED` | Approved by owner; Biome, Python 3.12 `uv`/`ruff`/`pyright`/`pytest`, `justfile`, CI, contract/env tests, and `.gitleaksignore` complete. |
| `P02` | Local Node & Runtime | `M02` | `ACCEPTED` | Approved by owner; runtime config validation, port-conflict safety, graceful shutdown, worker heartbeat, correlation IDs, log redaction, diagnostics, and lifecycle scripts complete. |
| `P03` | Identity & Workspace | `M03` | `ACCEPTED` | Approved by owner; session lifecycle, workspace role policy (`owner`/`admin`/`member`/`viewer`), membership/audit APIs, owner bootstrap/recovery CLIs, and web members UI complete. |
| `P04` | Media Storage & Ingestion | `M04` | `ACCEPTED` | Approved by owner; `0002_media_derivatives.sql`, streaming chunked upload & resume APIs, magic-byte validation, SHA-256 verification, duplicate detection, derivatives, orphan reconciliation, backup/restore scripts, and web Evidence UI verified at `8e64101`. |
| `P05` | Camera Capture | `M05` | `ACCEPTED` | Approved by owner; capture sessions API, browser `getUserMedia()`/`MediaRecorder` UI (`CameraCapturePanel`), quality warnings, fallback file picker, LAN HTTPS `mkcert` helper, unit/integration tests, and headless Chrome fake-camera E2E verified at `cdbff9f`. |
| `P06` | Device Pairing & Wireless Transfer | `M06` | `ACCEPTED` | Approved by owner; `0003_device_pairing.sql`, short-lived single-use QR pairing, Bearer device sessions, dual-actor resumable chunked uploads, bounded concurrency (`429`), `@fastify/websocket` live transfer hub, dual-context Chrome E2E, and backup/restore verified at `a9fe84b`. |
| `P07` | Durable Job Orchestration | `M07` | `ACCEPTED` | Approved by owner; `0004_durable_jobs.sql`, PostgreSQL `SKIP LOCKED` leasing, lease fencing, retry/backoff & crash reclaim, idempotency, bounded queues, Analysis Queue UI, Chrome E2E, and 19-table backup/restore verified at `6517005`. |
| `P08` | Vision Worker Runtime | `M08` | `ACCEPTED` | Approved by owner; re-verified at `db1b2d0` (`just check`, M5 benchmarks, live full-stack E2E passed cleanly). |
| `P09` | Calibration & Measurement | `M09` | `ACCEPTED` | Approved by owner; re-verified at `d211339` (`just check`, 63 JS/TS tests, 10 Python tests, `0` leaks, 5 migrations). |
| `P10` | Task Pack Runtime | `M10` | `ACCEPTED` | Approved by owner; re-verified at `b8b3a52` (`just check`, 68 JS/TS tests, 12 Python tests, `0` leaks, 6 migrations). |
| `P11` | Particle & Material Inspection | `M11` | `READY_FOR_REVIEW` | `0007_result_corrections.sql`, `particle-inspection@0.1.0` manifest, classical OpenCV Lab/watershed segmentation + distinguishable foreign-object detection + calibrated planar sizing + blur/dense-pile abstention gates (`particle_inspection.py`), batch-stratified synthetic benchmark (`0.0%` median error, `100%` foreign recall, `100%` abstention on out-of-scope), append-only human corrections (`corrections.routes.ts` & UI), 70 JS/TS + 14 Python tests, 25-table backup/restore, and live worker + Playwright E2E verified; physical real-world granular holdout capture deferred (`NOT TESTED`). |
| `P12` | Review, Provenance & Export | `M12` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P13` | Collaboration & Offline Synchronisation | `M13` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P14` | Security, Packaging & Release | `M14` | `NOT_STARTED (LOCKED)` | Not implemented. |
