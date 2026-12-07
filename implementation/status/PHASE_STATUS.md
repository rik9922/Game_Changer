# Phase Status Tracker (`P00`–`P14`)

**Baseline commit at `P00` audit:** `1f012cb08291acde2ccd91a043afc808be25ae8a` (`main`)  
**Rule:** Only the human project owner can mark a phase `ACCEPTED`. Agents may only set `READY_FOR_REVIEW` after completing all acceptance criteria and evidence checks.

| Phase | Name | Module(s) | Status | Notes / Pre-existing Baseline Mapping |
| :--- | :--- | :--- | :--- | :--- |
| `P00` | Repository Discovery & Baseline | `M00` | `ACCEPTED` | Approved by owner; baseline audited at `1f012cb`. |
| `P01` | Engineering Foundation | `M01` | `READY_FOR_REVIEW` | Biome lint/format, Python 3.12 `uv`/`ruff`/`pyright`/`pytest`, `.pre-commit-config.yaml`, `justfile`, CI workflow, contract/env tests, and regression docs complete; awaiting owner approval to unlock `P02`. |
| `P02` | Local Node & Runtime | `M02` | `NOT_STARTED (LOCKED)` | Baseline env validation, Pino logging, `/health/*`, and graceful shutdown exist; still needs worker lifecycle, port-conflict diagnostics, and start/stop/recovery docs. |
| `P03` | Identity & Workspace | `M03` | `NOT_STARTED (LOCKED)` | Baseline `scrypt` login, HTTP-only session cookies, CSRF, workspaces/projects, and audit events exist; still needs membership/role endpoints and owner recovery flows. |
| `P04` | Media Storage & Ingestion | `M04` | `NOT_STARTED (LOCKED)` | Baseline `LocalFilesystemMediaStorage` + `0001_initial_core.sql` tables exist; upload endpoints, streaming chunk promotion, derivatives, and orphan reconciliation are not yet implemented. |
| `P05` | Camera Capture | `M05` | `NOT_STARTED (LOCKED)` | Not implemented (`apps/web` currently has auth/workspace/project shell only). |
| `P06` | Device Pairing & Wireless Transfer | `M06` | `NOT_STARTED (LOCKED)` | Not implemented (`mkcert -install` pending interactive CA trust). |
| `P07` | Durable Job Orchestration | `M07` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P08` | Vision Worker Runtime | `M08` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P09` | Calibration & Measurement | `M09` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P10` | Task Pack Runtime | `M10` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P11` | Particle & Material Inspection | `M11` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P12` | Review, Provenance & Export | `M12` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P13` | Collaboration & Offline Synchronisation | `M13` | `NOT_STARTED (LOCKED)` | Not implemented. |
| `P14` | Security, Packaging & Release | `M14` | `NOT_STARTED (LOCKED)` | Not implemented. |
