# Live Analysis Product Requirements (Part 1, Part 12 & Part 13)

**Phase:** `P43` (`Phase 2`)  
**Status:** Architecture Specification (`READY_FOR_REVIEW` upon completion of `P43`)  
**Target Hardware:** Apple Silicon MacBook Air M5 (`16 GiB` unified memory, `512 GB` SSD) + mobile LAN capture browser  
**Budget:** `$0` mandatory software, model, or cloud spend

---

## 1. Product Priority Hierarchy

1. **Primary Workflow — Continuous Real-Time Live Analysis (`/live`):**
   - Operator selects project, compatible Task Pack, and camera source (workstation camera or paired mobile LAN companion).
   - Video preview renders smoothly (`15–30 FPS`) at all times while a bounded `latest-frame-wins` pipeline runs continuous Task Pack inference (`2–15+ FPS` depending on Pack compute envelope).
   - Detections, tracks, calibrated/pixel measurements, rolling window telemetry, warnings, and timeline events stream live without per-frame reloads or manual uploads.
   - Operator can pause, resume, adjust allowlisted parameters, save an explicit snapshot (promoted to P15 `media_assets`), record an explicit clip, or finish the session with a permanent summary and provenance record.
2. **Secondary Workflow — Image & Video Upload Batch Analysis (`/projects/$projectId/analyze`):**
   - Preserves complete P04–P40 discrete upload, quarantine probing (`P15`), quality/restoration (`P16`), durable PostgreSQL job queueing (`P07`), dataset curation/training (`P17`–`P18`, `P32`, `P35`–`P38`), calibration (`P34`), and `p39.reproducible_inspection_report.v1` exports (`P39`).
   - Both workflows share Task Pack manifests, preprocessing, calibration math, model versions, and epistemic taxonomy.

---

## 2. Core User Journeys

| Journey | Actor | Entry | Primary Flow | Exit / Persistence |
| :--- | :--- | :--- | :--- | :--- |
| **`LJ-01` Workstation Live Bench Inspection** | `member` / `admin` / `owner` | Overview CTA / Live Nav -> `/live` | Select Project & Live Task Pack -> Start Camera -> Preflight & Warmup -> Start Live Session -> Inspect overlays/tracks/counts -> Pause/Resume/Save Snapshot -> Stop | Persisted `live_sessions` summary + events; explicit snapshots enter P15 `media_assets` quarantine |
| **`LJ-02` Mobile Companion Remote Camera Stream** | Paired Mobile Operator (`devtok_`) | `/pair` -> `Live Stream` tab | Pair via short-lived QR -> Select live-capable session -> Start mobile rear camera -> LAN TLS Binary WS -> Desktop monitors Studio telemetry | Session ends or `DELETE /devices/:id` immediately drops stream & releases mobile camera |
| **`LJ-03` Upload & Batch Deep Inspection** | `member` / `admin` / `owner` | `/upload` or Project workspace | Upload files/video -> P15 verification -> Configure Task Pack -> Durable PG job -> Review/Annotate/Export | Full batch provenance + PDF/JSON/CSV/HTML export |
| **`LJ-04` Live Session Review & Audit** | `viewer`..`owner` | `/projects/$id/sessions/$sessionId` | Inspect timeline events, model/pack versions, calibrated vs pixel measurements, saved snapshots, abstentions | Export reproducible summary; delete snapshot respects P15 blocker gates |

---

## 3. Non-Functional, Scientific Integrity & Non-Goal Boundaries

- **Epistemic Truthfulness (Part 12 & 13):** Never display preview FPS as inference FPS; never claim stale overlays are live; separate `current_frame_detections`, `active_tracks`, and `unique_session_count`; report physical units (`mm`, `mm²`) only with active server-verified calibration + uncertainty; display `abstained` and quality warnings cleanly.
- **Zero-Budget & Offline Capability:** Core live desktop workflows require zero cloud APIs or internet connectivity.
- **Explicit Non-Goals:** No mandatory cloud account, no arbitrary third-party executable Task Pack plugins, no clinical diagnosis/treatment claims, no face recognition, no mass/chemical-composition estimation from single RGB frames, and no silent auto-ingestion of live video frames into training datasets.
