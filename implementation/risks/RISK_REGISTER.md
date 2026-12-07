# Project Risk Register

**Last updated:** 2026-12-07 (`P00` Baseline Audit)

| ID | Category | Risk | Severity | Likelihood | Current State / Mitigation |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `R-01` | Hardware / Disk | Target MacBook Air M5 has ~118 GiB free (`126,843,404,288` bytes reported by `/api/v1/node`); ML wheels, model weights, and raw media could exhaust SSD. | Medium | Medium | Enforce `MIN_FREE_DISK_MB` readiness gate (already wired in `/health/ready`) and retention/cleanup caps in `P04`/`P08`. |
| `R-02` | Hardware / Thermal | Fanless MacBook Air M5 chassis can thermally throttle during sustained MPS/CPU inference. | Medium | High | Bound heavy jobs to concurrency `1`, spawn supervised child inference processes, and measure sustained runs in `P08`. |
| `R-03` | Runtime / Node | System runs `node v26.7.0`; native C++ npm addons may fail or lag on Node 26. | Medium | Medium | Phase 1 uses 100% pure-JS/TS (`pg`, `crypto.scrypt`, TypeBox); avoid native C++ addons unless tested on Node 26.7.0. |
| `R-04` | Engineering (`P01`) | No formatter, linter, CI workflow, or isolated Python `uv` project environment exists yet. | Medium | High | Scheduled for `P01` upon `P00` approval (`ruff`, ESLint/Biome, GitHub Actions, `uv` Python env). |
| `R-05` | Browser / E2E | `apps/web` has only 1 unit smoke test (`smoke.test.ts`); interactive React UI and browser camera flows have not been executed in a browser. | Medium | High | Add browser E2E/component tests in `P01`/`P05` and record explicit `NOT TESTED` status until verified. |
| `R-06` | LAN HTTPS (`P05`/`P06`) | `mkcert v1.4.4` is installed, but `mkcert -install` (local CA trust) has not been run yet; mobile browsers block `getUserMedia()` on plain HTTP LAN origins. | High | High | User runs `mkcert -install` interactively before `P05`/`P06` mobile camera testing; issue SAN certs for `<host>.local` + LAN IP. |
| `R-07` | Architecture (`P07`/`P08`) | Dual-writer risk if both Fastify (Node) and Python worker mutate PostgreSQL schema or media paths directly. | High | Medium | Fastify/TS owns all SQL migrations; worker uses versioned contracts and opaque storage keys (`ADR-003`/`ADR-004`). |
| `R-08` | Scientific (`P09`) | Monocular images cannot detect arbitrary out-of-plane elevation/parallax without explicit cues. | High | High | Enforce explicit co-planarity operator precondition and detectable-geometry abstention gates in `P09`. |
| `R-09` | Python Native Builds | `cmake`, `rustc`, and `cargo` are not installed on target Mac; Python packages without prebuilt `macos_arm64` wheels cannot compile locally. | Medium | Medium | Restrict `P08` dependencies to prebuilt `macos_arm64` wheels on Python 3.12/3.13 via `uv`. |
