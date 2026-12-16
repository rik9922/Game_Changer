# Release Notes — Camera Intelligence Platform `v0.2.0` (`P41`–`P57`)

**Release Date:** 2026-12-16  
**Baseline Scope:** All `P00`–`P40` (`v0.1.0`) capabilities plus `P41`–`P57` (Live Analysis Runtime & Full Dual-Theme Product Redesign)  
**Licence:** MIT (`LICENSE`)  
**Target Hardware:** Apple Silicon MacBook Air (`arm64`, `16 GB` unified memory, local-first)  
**Infrastructure Budget:** ₹0 mandatory cost (zero cloud APIs, zero paid hosting, zero paid licences)

---

## 1. Major Capabilities Delivered (`P41`–`P57`)

- **Dual-Theme Product Design System & App Shell (`P44`–`P46`, `P54`):**
  - WCAG 2.1 AA validated Light and Dark semantic design tokens (`--cip-*`, `22` Light + `22` Dark pairs verified `>= 4.5:1`), collapsible deep-navy sidebar, glass topbar, mobile 5-slot bottom navigation bar, and `@media (prefers-reduced-motion: reduce)` overrides.
  - Complete public website redesign (`/` hero, `/platform`, `/product/:feature`, `/industries`, `/task-packs`, `/docs`, `/security`, `/licensing`, `/about`, `/contact`, `/legal/*`, `/status`), SEO metadata (`robots.txt`, `sitemap.xml`, `noindex` enforcement on private/auth/admin routes), and PWA workflow parity (`64` routes total across Studio, Notifications Center `/notifications`, Offline & Sync Center `/settings/sync`, Help & Diagnostics `/help`, Workspace & Team `SET-05`/`SET-03`).
- **Continuous Real-Time Live Analysis Pipeline (`P47`–`P52`):**
  - **14-State Live Session UX, Bounded Frame Scheduler & Optional Clip Recording (`P47`–`P48`, `P57`):** Explicit camera permission flow, Focus Mode (`F`/`Esc`), `Aria-live` telemetry strip separating Preview FPS, Inference FPS, E2E Latency, and `dropped_superseded`, `rVFC`/`rAF` `maxQueue=1` latest-frame-wins scheduler, `live.frame.v1` binary framing (`8 KiB` header / `2 MiB` payload limit), and bounded `MediaRecorder` live clip capture (`<= 30 s` -> P15 Media Library).
  - **Persistent Live Worker & MIT ByteTrack Tracker (`P49`–`P50`):** Long-lived Python TCP socket inference loop (`services/vision_worker/live_inference.py`) sharing Task Pack adapters with batch `pipeline.py`, `BoundedModelCache`, pure-NumPy/SciPy `LiveObjectTracker` with wall-clock expiry, stationary vs flow counting, quality/abstention gates, and strict server-verified calibration guard (`pixel` fallback when uncalibrated).
  - **Live Control Plane, Offline Outbox & Mobile LAN Streaming (`P51`–`P52`):** Expand-only SQL migration `0022_live_analysis_sessions.sql` (`62` total PostgreSQL tables), Fastify live REST + `/media/ws` + `/events/ws` WebSocket hub (`?after_seq` catch-up, CSWSH `1008`, `heavy_compute_slot_0` lease exclusion, P15 snapshot quarantine promotion, `DELETE /devices/:id` immediate `4003` termination), metadata-only IndexedDB offline sync, and companion `/pair` LAN live streaming (`devtok_` auth).
- **Harmonised Batch Analysis & Workspace-Scoped Admin Console (`P53`, `P55`):**
  - Unified `LIVE + BATCH` / `BATCH ONLY` Task Pack capability banners, inline P15 verification readiness checks, and bounded `ffmpeg` representative video frame extraction.
  - Dedicated `/admin/*` Admin Console (`Overview`, `Live & Workers`, `Users & Workspaces`, `Jobs & Devices`, `Audit & Security`, `Diagnostics`) strictly scoped by workspace `owner`/`admin` membership (`403 FORBIDDEN` for `member`/`viewer`) with server-side session termination & immutable audit logging.
- **Release Qualification, Visual QA & Live Soak (`P56`–`P57`):**
  - Headless Chrome multi-viewport QA across all `6` viewports (`1440x1000`, `1280x800`, `1024x768`, `768x1024`, `390x844`, `360x800`) × `2` themes (`132/132` checks passed, `0` horizontal overflow, `0` broken assets, `reducedMotion=true`).
  - Measured `POC-08` 5-minute Apple M5 continuous live soak (`300.0 s`, `3000/3000` frames processed, `0` silent drops, `0` errors, constant `152.12 MiB` worker RSS, `0.0 MB/min` post-warmup slope, `1.004` particle thermal latency drift, clean SIGTERM exit).
  - Reproducible PostgreSQL 17 backup & isolated 62-table restore drill (`22` migrations applied, `0` pending) and refreshed CycloneDX 1.5 SBOM (`289` components, `0` restricted licences).

## 2. Honest Limitations & External Blockers

- **Cross-Browser & Physical Mobile Field Runs (`BLOCKED_BY_EXTERNAL_INPUT`):** Desktop Chrome headless `6`-viewport emulation (`132/132`) and synthetic fake-camera tests passed; macOS Safari hardware FaceTime sessions, Android Chrome LAN HTTPS pairing, and iOS Safari `playsinline` companion capture require interactive user/hardware testing.
- **Extended 15-Min / 30-Min Live Soaks & Real Specimen Holdouts (`NOT TESTED` / `BLOCKED_BY_EXTERNAL_INPUT`):** `5`-minute live soak passed (`152.12 MiB` steady RSS); `15`-minute and `30`-minute continuous thermal soaks remain `NOT TESTED` (`poc08_soak_benchmark.py --duration-minutes 15|30`), and physical specimen ground-truth datasets (`P33`/`P39`) await owner-captured physical samples.
