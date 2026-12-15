# Live Data Retention, Privacy & Evidence Policy (Part 5.7, Part 13 & Part 14)

**Research Date:** 2026-12-15  
**Preserved Contracts:** `P15` (`media_assets` quarantine/verification, 6 deletion blocker classes, tombstones), `P17` (training authorization separation), `P32` (frozen training snapshots).

---

## 1. Ephemeral Frames vs. Durable Evidence Classification

| Data Artifact | Default Live Retention State | Storage Tier | `P15` Quarantine Required? | Training Eligible by Default? |
| :--- | :--- | :--- | :--- | :--- |
| **Raw camera preview & sampled frames** | **Transient (Ephemeral)** | RAM / worker buffer only; overwritten immediately by `latest-frame-wins` & freed on stop | No (never hits disk/PG) | **NEVER** |
| **Intermediate tensors, overlays, JPEG stream packets** | **Transient (Ephemeral)** | RAM / in-flight stream only | No | **NEVER** |
| **Live session metadata** (`id`, project, Task Pack/model version, device, timestamps, processing location, summary stats) | **Persisted on Session Start/Stop** | PostgreSQL (`live_sessions`) + IndexedDB outbox when offline | N/A | N/A |
| **Structured timeline events & warnings** (`track`, `threshold_alert`, `quality_warning`, `abstention`, metric snapshots) | **Persisted per session policy** (coalesced rate, no per-frame spam) | PostgreSQL (`live_session_events`) | N/A | No (observations/predictions only) |
| **Operator-triggered Snapshot (`Save Snapshot`)** | **Explicitly Retained Evidence** | Local disk -> uploaded via P15 ingestion (`quarantined` -> verified SHA-256 -> `ready`), linked to `live_session_id` | **YES (Full P15 integrity preserved)** | **NO** — requires explicit `P17` workspace/project/asset training authorization + human annotation approval (`P27`/`P32`) |
| **Optional Live Clip (`Record Clip`)** | **Explicitly Toggled by Operator** | Browser `MediaRecorder` -> chunked upload -> P15 quarantine (`<= 60 s` or configured quota) | **YES (Full P15 integrity + `ffprobe` codec check)** | **NO** |

---

## 2. Non-Negotiable Privacy & Scientific Integrity Controls

1. **Zero Silent Cloud / External Transmission:** Frames stay in browser memory and/or local `127.0.0.1`/LAN workstation node over `mkcert` TLS. Never transmit frames externally without explicit future opt-in.
2. **Visible Privacy & Processing Disclosure Bar (Live Studio & Mobile Companion):**
   - Camera Hardware State (`Camera Active` LED badge vs `Stopped / Released`).
   - Processing Location (`Browser Local` vs `Local Workstation Node` vs `Remote — Disclosed`).
   - Frame Persistence State (`Ephemeral — Frames Not Saved` vs `Recording Clip` / `Snapshot Saved`).
   - Dataset Training Status (`Excluded from Training by Default`).
3. **Teardown & Revocation Guarantees:**
   - Stopping a session, navigating away, or closing the tab stops all `MediaStreamTrack`s (`readyState === 'ended'`), clears `waitingSlot` bitmaps/buffers, and flushes/closes worker queues.
   - Revoking a paired mobile device (`DELETE /api/v1/devices/:deviceId`) immediately drops its active Media & Control WS connections and rejects reconnects.
4. **Log Redaction:** Correlation IDs, latency metrics, drop counts, and error codes are logged; raw frame buffers, image bytes, session cookies, and `devtok_` Bearer tokens are strictly excluded from logs and OTel traces.
