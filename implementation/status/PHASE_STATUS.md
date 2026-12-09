# Phase Status Tracker (`P00`–`P30`)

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
| `P11` | Particle & Material Inspection | `M11` | `ACCEPTED` | Approved by owner; re-verified at `ee539e8` (`just check`, 70 JS/TS tests, 14 Python tests, `0` leaks, 7 migrations). |
| `P12` | Review, Provenance & Export | `M12` | `ACCEPTED` | Approved by owner; re-verified at `c4ef334` (`just check`, 74 JS/TS tests, 14 Python tests, `0` leaks, 8 migrations). |
| `P13` | Collaboration & Offline Synchronisation | `M13` | `ACCEPTED` | Approved by owner; re-verified at `78ae578` (`just check`, 77 JS/TS tests, 14 Python tests, `0` leaks, 9 migrations). |
| `P14` | Security, Packaging & Release | `M14` | `ACCEPTED` | Approved by owner; re-verified at `aac5b30` (`just check`, `just security-full`, 78 JS/TS tests, 14 Python tests, `0` CVEs/leaks, 9 migrations). |
| `P15` | Media Asset Manager | `M15` | `ACCEPTED` | Approved by owner; verified at `e7a56c0` (`just check`, `just security-full`, 86 JS/TS + 18 Python tests, 34-table restore drill, live Playwright E2E, 10 migrations). |
| `P16` | Quality & Restoration Engine | `M16` | `ACCEPTED` | Approved by owner; verified at `7c4f611` (`just check`, `just security-full`, 89 JS/TS + 20 Python tests, 38-table restore drill, live Playwright E2E, 11 migrations). |
| `P17` | Dataset Curation, Split Management & Leakage Prevention | `M17` | `ACCEPTED` | Approved by owner; verified at `be21010` (`just check`, `just security-full`, 93 JS/TS + 21 Python tests, 51-table restore drill, live Playwright E2E, 12 migrations). |
| `P18` | Model Registry, Training Orchestration & Evaluation | `M18` | `ACCEPTED` | Approved by owner; verified at `d87ea45` (`just check`, `just security-full`, 97 JS/TS + 22 Python tests, 55-table restore drill, live Playwright E2E, 13 migrations). |
| `P19` | Task Pack Model Deployment & Real-World Runtime Integration | `M19` | `ACCEPTED` | Approved by owner; verified at `63f8be7` (`just check`, `just security-full`, 101 JS/TS + 22 Python tests, 0 leaks/CVEs, 57-table restore drill, 14 migrations, live Playwright E2E). |
| `P20` | Product Reality Audit & Scope Reconciliation | `Audit` | `ACCEPTED` | Approved by owner; empirical product audit (`DEF-01`..`DEF-10`), live DOM/M5 benchmarks, deep research, ADRs, and `P21`–`P30` roadmap delivered with zero code edits. |
| `P21` | Runtime Reliability, Worker/Deployment Unification & Packaging Repair | `M21` | `ACCEPTED` | Approved by owner; verified at `e81b20c` (`just check` 104 JS/TS + 23 Python tests, `just security-full`, 57-table restore drill, live Playwright/worker E2E). |
| `P22` | Product Shell, Route-Based Studio Navigation & Design System | `M22` | `ACCEPTED` | Approved by owner after verification at `79420a0` (`just check` 106 JS/TS + 23 Python tests, `just security-full`, zero-overflow desktop/mobile Playwright E2E, RBAC verified). |
| `P23` | Visual Workbench, Analysis Configuration & Operator End-to-End Workflows | `M23` | `ACCEPTED` | Approved by owner after verification at `5a7737d` + `JobsQueuePanel.tsx` duplicate JSX fix (`just check` 107 JS/TS + 23 Python tests, `just security-full`, live Playwright/worker E2E including canvas picks, PDF/PNG exports, and restored derivative caution gate). |
| `P24` | Camera, Mobile Companion & LAN Reliability Hardening | `M24` | `READY_FOR_REVIEW` | Honest `track.getCapabilities()` inspection without fabricated sliders, 4-stage transfer pipeline (`Pending -> Uploading/Interrupted -> Quarantined -> Verified`), Retake workflow, IndexedDB pending capture persistence across reload, mid-chunk drop recovery (`[1, 2]` skip `0` + SHA-256 verified), and physical device runbook delivered (`just check` 109 JS/TS + 23 Python tests, `just security-full`, fake-camera + reload E2E; physical iOS/Android phone field run deferred to owner). |
| `P25` | Media & Image Quality Studio | `M25` | `NOT_STARTED` | LOCKED — awaiting owner authorization. |
| `P26` | Pluggable ONNX / CoreML Deep-Learning Runtime & Task Pack SDK | `M26` | `NOT_STARTED` | LOCKED — awaiting owner authorization. |
| `P27` | Interactive Dataset & Spatial Annotation Studio | `M27` | `NOT_STARTED` | LOCKED — awaiting owner authorization. |
| `P28` | Model Studio, Training Orchestration & Experiment Comparison | `M28` | `NOT_STARTED` | LOCKED — awaiting owner authorization. |
| `P29` | Real-World Domain Pilot Validation & Model Operations | `M29` | `NOT_STARTED` | LOCKED — awaiting owner authorization and domain selection. |
| `P30` | Observability, Operational Readiness & Production Local Release | `M30` | `NOT_STARTED` | LOCKED — awaiting owner authorization. |
