# Target Product Architecture (`P21`–`P30`)

This architecture reconciles the `P00`–`P19` implemented core with the full multi-industry visual intelligence product vision for a local-first Apple Silicon MacBook Air M5 (16 GB RAM, 512 GB SSD, `$0` mandatory budget). It retains the modular-monolith Fastify API, PostgreSQL `57`-table core, local filesystem media store, and Python worker while repairing split-brain worker execution, single-page UI stacking, and hardcoded Task Pack dispatch.

---

## 1. System Context & Container Architecture

```mermaid
flowchart TD
    Op["Operator / Analyst / Admin Desktop Browser"] -->|"HTTPS or Localhost :5173"| Web["React 19 Studio Web App (TanStack Router + Query + Canvas)"]
    Mob["Mobile Camera Companion (LAN HTTPS)"] -->|"QR Pair + Resumable Chunks + WS"| Web
    Web -->|"REST + WebSocket + CSRF"| Api["Node.js Fastify API Modular Monolith (:4000)"]
    Api -->|"Drizzle / SQL + Immutability Triggers"| Pg["PostgreSQL 17 (57+ Tables + Slot Leases)"]
    Api -->|"Atomic Write + SHA-256"| Store["Local Media Store ($VAR_ROOT/data)"]
    Worker["Python 3.12 Vision & Training Worker (CPU + ONNX CoreML)"] -->|"HTTP Claim / Heartbeat / Complete + Bearer"| Api
    Worker -->|"Shared Read-Only / Controlled Model Cache"| Models["Verified Model Artifacts (.json / .onnx)"]
    Sup["Unified Local Process Supervisor (just dev)"] -.->|"Manages & Health-Checks"| Api
    Sup -.->|"Manages & Health-Checks"| Worker
    Sup -.->|"Manages & Health-Checks"| Web
```

---

## 2. Frontend Studio Architecture (`P22`–`P23`)

Replaces the `13,562 px` 18-panel single-page stack with route-based nested studio workspaces:

```mermaid
flowchart LR
    Shell["Studio AppShell (Light-first Theme + Sidebar Nav + Health Badge + Offline Queue)"] --> R1["/overview (Node Readiness & Quick Launch)"]
    Shell --> R2["/capture (Camera Studio & Mobile Pairing)"]
    Shell --> R3["/projects/:projectId/media (Unified Media Library, Quality & Compare Viewer)"]
    Shell --> R4["/projects/:projectId/analyze (Task Pack Schema Form, Calibration Picker & Job Monitor)"]
    Shell --> R5["/projects/:projectId/results/:resultId (Canvas Overlay Viewer, Metrology, Review & PDF Export)"]
    Shell --> R6["/projects/:projectId/datasets (Canvas Annotation Studio, Splits & Leakage Audit)"]
    Shell --> R7["/projects/:projectId/models (Training Jobs, Eval Charts, Approvals, Deployments & Lineage)"]
    Shell --> R8["/admin (Workspaces, Members, Audit Events, Backups & Diagnostics)"]
```

- **State Layer:** `@tanstack/react-router` manages typed URL search params (`?asset=`, `?derivative=`, `?tab=`); `@tanstack/react-query` manages deduplicated fetches (eliminating StrictMode duplicate `401` noise), polling active job progress, and WebSocket-driven cache invalidation.
- **Shared Canvas Engine:** Single reusable HTML5 `<canvas>` + SVG overlay component powering:
  - Media zoom/pan & split-wipe restoration comparison (`P25`)
  - Calibration reference scale & homography point picking (`P23`)
  - Result bounding-box/polygon/mask overlays (`P23`)
  - Spatial dataset annotation editing (`P27`)

---

## 3. Unified Worker & Deployed-Model Execution Flow (Fixing `DEF-01` & `DEF-02`)

```mermaid
sequenceDiagram
    participant UI as "Operator / Analysis UI"
    participant API as "Fastify API + JobsService"
    participant DB as "PostgreSQL (model_deployments + slots)"
    participant W as "Python Vision Worker"

    UI->>API: "POST /projects/:id/analysis-jobs (pack, version, asset_id, calibration_id, derivative_id, params)"
    API->>DB: "Resolve active model_deployments for (workspace_id or global, task_pack_version_id)"
    API->>DB: "Insert analysis_jobs (queued, immutable manifest_sha256, optional target deployment snapshot)"
    API-->>UI: "201 Job Queued"

    W->>API: "POST /api/v1/worker/jobs/claim (acquires heavy_compute_slot_0)"
    API->>DB: "Re-resolve active deployment & live model_artifact + weights integrity"
    API-->>W: "ClaimEnvelope + ModelExecutionSpec (builtin OR verified weights SHA-256)"

    alt "Pack binds active trained weights"
        W->>W: "Verify disk weights SHA-256 == expected_sha256; run training_engine/ONNX predict"
    else "Declarative ONNX / Classical Task Pack"
        W->>W: "Dispatch manifest pipeline (CPU / benchmarked CoreML EP)"
    end

    W->>API: "POST /worker/jobs/:id/complete (+ model_provenance)"
    API->>DB: "Persist analysis_results with ON DELETE RESTRICT model_deployment_id & task_pack_version_id"
```

---

## 4. Pluggable Task Pack & Hardware-Abstracted Inference (`P26`)

Eliminates hardcoded `TASK_PACK_ADAPTER_MAP`:
- **Safe Manifest Execution:** Custom Task Packs remain declarative JSON manifests (`pack.json`) referencing allowlisted built-in pipeline stages (`preprocess`, `quality_gate`, `classical_cv`, `onnx_classifier`, `onnx_detector`, `onnx_segmenter`, `onnx_anomaly`, `postprocess_metrology`) — **never** executing arbitrary untrusted Python code (`eval`/`exec`/dynamic `import` forbidden).
- **Execution Provider Abstraction (`runtime_providers.py`):**
  1. Small classical & lightweight linear/MLP graphs run directly on `CPUExecutionProvider` (zero ANE compilation penalty).
  2. Larger ONNX vision models run on `CoreMLExecutionProvider` **only after** automated startup/calibration parity check confirms `max_abs_diff <= 1e-3` and lower wall-clock latency than CPU; otherwise automatic `CPUExecutionProvider` fallback is logged cleanly.
  3. Bounded LRU `ModelCache` enforces M5 `16 GB` RAM ceilings (`max_loaded_models = 1` for heavy models, automatic unload on idle).

---

## 5. End-to-End Media, Dataset & Model State Lifecycles

```mermaid
stateDiagram-v2
    [*] --> Quarantined: "Upload / Capture"
    Quarantined --> Verifying: "Claimed by Probe"
    Verifying --> VerificationFailed: "Corrupt / Bomb / Codec Error"
    Verifying --> Ready: "SHA-256 + Probe OK + Atomic Promote"
    Ready --> SoftDeleted: "Authorized Safe Delete (No Holds/Refs)"
    SoftDeleted --> Ready: "Restore within Grace Window"
    SoftDeleted --> PurgedTombstone: "Purge Original Bytes (Keep Audit + Tombstone)"
```

- **Training Authorization Separation (`P17`):** Being `Ready` never implies training permission. Assets require an active non-withdrawn `training_authorizations` match + human-approved `asset_annotations` before inclusion in a deterministic `training_dataset_versions` snapshot.
- **Historical Lineage Integrity:** Purging deleted assets removes media bytes while preserving tombstones; `model_deployments` and `model_deployment_events` are trigger-immutable; `analysis_results` retains `ON DELETE RESTRICT` bindings to `model_artifact_id`, `model_deployment_id`, and `task_pack_version_id`.

---

## 6. Security, Offline Sync & Failure Recovery

- **Trust Boundaries:** Workspace membership (`owner`, `admin`, `member`, `viewer`) enforced server-side on every query; local filesystem paths never returned in API responses; device uploads scoped by project-bound paired sessions (`Bearer`) with short-lived single-use QR tokens; desktop session cookies remain `HttpOnly`, `SameSite=Lax`, CSRF-protected.
- **Offline & Crash Recovery:** Pending client actions queue in IndexedDB with idempotency keys (`sync_operation_receipts`); interrupted uploads resume per chunk via `GET /uploads/:id`; API/worker restarts reclaim stale leases via PostgreSQL `NOW()` clock and `409 LEASE_LOST` fencing; unified `just dev` process supervisor automatically detects and restarts crashed local processes without leaving orphaned Vite UI shells.
