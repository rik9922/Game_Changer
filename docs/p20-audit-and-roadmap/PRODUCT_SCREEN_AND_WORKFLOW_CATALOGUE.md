# Product Screen and Workflow Catalogue (`P20` -> `P22`–`P30`)

Maps the public/onboarding entry points and every inner Studio workspace route against user roles, actions, API dependencies, required UX states, and acceptance criteria.

---

## 1. Screen Inventory Overview

| Route | Screen Name | Primary Role(s) | Replaces Current `App.tsx` Component |
| :--- | :--- | :--- | :--- |
| `/setup` | First-Run Node Onboarding | Local Owner | (Missing — CLI only today) |
| `/login` | Local Operator Sign-In | All Users | Inline Login card |
| `/pair` (`?pair=...`) | Mobile Companion Capture | Mobile Operator | `MobileCompanionView.tsx` |
| `/` (`/overview`) | Home / Node Overview | All Authenticated | `Node Readiness`, `Workspaces`, `Projects` |
| `/capture` | Capture & Device Studio | Operator, Member+ | `CameraCapturePanel.tsx`, `DevicePairingPanel.tsx` |
| `/projects/:id/media` | Media & Quality Studio | Operator, Analyst | Legacy asset card + `MediaLibraryPanel.tsx` + `QualityRestorationPanel.tsx` |
| `/projects/:id/task-packs` | Task Pack Catalogue | Analyst, Admin | `TaskPacksPanel.tsx` |
| `/projects/:id/analyze` | Analysis Setup & Job Queue | Analyst, Member+ | `JobsQueuePanel.tsx` |
| `/projects/:id/calibrate` | Calibration & Measurement Canvas | Analyst, Metrologist | `CalibrationPanel.tsx` |
| `/projects/:id/results/:resultId` | Visual Review, Overlay & Export Studio | Reviewer, Admin | `ReviewExportPanel.tsx` + `CollaborationPanel.tsx` + Lineage card |
| `/projects/:id/datasets` | Dataset & Spatial Annotation Studio | Annotator, ML Engineer | `DatasetsCurationPanel.tsx` |
| `/projects/:id/models` | Model Studio, Governance & Deployments | ML Engineer, Admin | `ModelStudioPanel.tsx` + `DeploymentsLineagePanel.tsx` |
| `/admin` | Node Administration, Audit & Diagnostics | Owner, Admin | `Workspace Members` + missing Admin/Audit/Diagnostics UI |

---

## 2. Detailed Screen Specifications

### 2.1 First-Run Onboarding (`/setup`) & Sign-In (`/login`)
- **Purpose:** Allow initial local owner creation when 0 users exist (loopback-guarded) and clean credential sign-in without spurious `401` console noise.
- **API Dependencies:** `GET /api/v1/auth/status`, `POST /api/v1/auth/bootstrap-first-owner` (only when `users = 0`), `POST /api/v1/auth/session`.
- **States:** Checking node status (loading) -> Setup required (if 0 users) / Sign-In -> Invalid credentials error -> Redirect to `/overview`.
- **Acceptance Criteria:** Zero console `401` errors on unauthenticated load; clear keyboard-accessible form labels.

### 2.2 Home / Node Overview (`/overview`)
- **Purpose:** High-level operational dashboard showing Node Readiness (API, DB, Python Worker heartbeat & RSS, free disk space), active workspace/project selector, active job count, recent results needing review, and connected devices.
- **Roles:** All (`viewer` read-only).
- **API Dependencies:** `GET /health/ready`, `GET /api/v1/node`, `GET /api/v1/workspaces`, `GET /api/v1/workspaces/:id/projects`, `GET /api/v1/projects/:id/analysis-jobs`.
- **States:** Loading skeletons, Degraded worker alert (`vision_worker_connected: false`), Empty workspace wizard, Normal summary cards.

### 2.3 Capture & Device Studio (`/capture` & Mobile Companion `/pair?pair=...`)
- **Purpose:** Connect desktop or phone camera, preview live feed, show honest hardware capabilities + lighting/focus tips, capture still/clip, retake/discard, generate QR pairing codes, monitor live chunked transfers via WebSocket.
- **Roles:** Operator / Member / Admin / Owner (`viewer` sees read-only paired devices list without capture/pairing actions).
- **API Dependencies:** `POST /capture-sessions`, `POST /uploads`, `PUT /uploads/:id/chunks/:idx`, `POST /uploads/:id/finalize`, `POST /pairing-sessions`, `POST /devices/exchange`, `WS /api/v1/ws/transfers`.
- **States:** Permission prompt explanation (never auto-requests camera on load), Active recording badge, Hardware unsupported fallback (file import), Offline queue badge, Responsive `390 px` mobile layout (`0 px` overflow).

### 2.4 Unified Media & Quality Studio (`/projects/:id/media`)
- **Purpose:** Single authoritative Media Library (eliminating P04 duplicate), search/filter by state/retention, inspection drawer with zoom/pan `<canvas>`, quality assessment metrics + warnings, controlled restoration trigger, wipe-slider Original vs Enhanced comparison, retention policy, legal holds, and safe delete/restore.
- **Roles:** Member+ (upload, assess, restore, delete draft); Admin/Owner (retention holds, force purge with documented exception).
- **API Dependencies:** `/api/v1/projects/:id/media`, `/api/v1/assets/:id/*`, `/quality-profiles`, `/restoration-profiles`.
- **States:** Empty library dropzone, Quarantined/Verifying spinner, Legacy unverified `409` prompt with 1-click verify button, Deletion blocker explanation table, Warning banner on unvalidated restoration for metrology.

### 2.5 Task Pack Catalogue (`/projects/:id/task-packs`)
- **Purpose:** Browse built-in & registered custom Task Packs, inspect intended domain, input requirements, model family & licence badge, memory requirements, parameter schema, and compatibility/limitations.
- **API Dependencies:** `GET /api/v1/task-packs`, `GET /api/v1/task-packs/:id/versions`, `POST /api/v1/workspaces/:id/task-packs`, `PATCH /api/v1/task-packs/:id/status`.

### 2.6 Analysis Workbench & Job Monitor (`/projects/:id/analyze`)
- **Purpose:** Guided job submission: pick Task Pack & version -> select verified original OR explicitly flagged restored derivative -> attach optional Calibration Profile -> fill typed inputs generated from `parameters_schema` -> see resolved active model deployment badge -> submit & watch live worker progress/cancel/retry.
- **API Dependencies:** `/analysis-jobs`, `/analysis-jobs/:id/events`, `/analysis-jobs/:id/cancel`, `/analysis-jobs/:id/retry`, `/model-deployments`, `/calibration-profiles`.
- **States:** Validation error on missing schema params, Worker busy (`heavy_compute_slot_0` occupied), Cancelled, Retrying backoff, Succeeded -> 1-click `"Open Result Review"`.

### 2.7 Calibration & Measurement Canvas (`/projects/:id/calibrate`)
- **Purpose:** Compute checkerboard/ChArUco intrinsics, define reference scale or planar homography by **clicking target points directly on the `<canvas>` image viewer**, run coplanar physical measurements displaying units (`mm` vs `px`) and absolute/relative uncertainty bounds.
- **API Dependencies:** `/calibration-profiles`, `/measurements`, `/analysis-jobs` (`calibration-check`).
- **States:** Uncalibrated (`px`-only warning badge), Calibrated (`mm ± uncertainty`), Out-of-plane hazard rejection (`coplanarVerified` check).

### 2.8 Visual Review, Overlay & Export Studio (`/projects/:id/results/:resultId`)
- **Purpose:** Interactive `<canvas>` inspection of original/derivative image overlaid with segmentation contours, bounding boxes, and measurement rulers; side-by-side result comparison; human annotation & collaborative draft presence (WebSocket); manual correction; Admin/Owner official approval/rejection; End-to-End Lineage card; and JSON/CSV/HTML/PDF/Overlay-PNG export.
- **Roles:** Member+ (annotations, corrections, exports); Admin/Owner (Approve / Reject official result decision).
- **API Dependencies:** `/analysis-results/:id`, `/results/:id/lineage`, `/results/:id/provenance`, `/results/:id/reviews`, `/results/:id/exports`, `/ws/workspaces/:id`.

### 2.9 Dataset & Spatial Annotation Studio (`/projects/:id/datasets`)
- **Purpose:** Manage project/session/asset training authorizations (and withdrawal compliance), annotate assets visually on `<canvas>` (`classification`, `bbox`, `polygon`, `point`), review/approve annotations, triage near-duplicate image pairs side-by-side, inspect SVG class-balance/quality charts, configure group-aware splits, import/export COCO JSON, and publish immutable `snapshot_sha256` versions.
- **API Dependencies:** `/training-authorizations`, `/asset-annotations`, `/datasets`, `/dataset-versions`, `/import-coco`, `/export-coco`.

### 2.10 Model Studio, Governance & Deployments (`/projects/:id/models`)
- **Purpose:** Launch reproducible local training jobs, inspect epoch loss/accuracy SVG curves and confusion matrix charts, compare candidate models side-by-side, manage Ed25519 signing keys, execute Admin/Owner governance (`approve`/`reject`/`deprecate`), bind exact `(task_pack_version_id, workspace_id)` deployments, trigger atomic rollback, and view append-only `model_deployment_events`.
- **API Dependencies:** `/training-jobs`, `/trained-models`, `/signing-keys`, `/trained-models/:id/lifecycle`, `/model-deployments`, `/model-deployments/:id/rollback`.

### 2.11 Node Administration, Audit & Diagnostics (`/admin`)
- **Purpose:** Dedicated operator/owner admin hub: workspace members & RBAC roles, filterable Audit Events log (`audit_events`), worker & DB resource metrics (`RSS`, slot status, storage free GB), correlation trace lookup (`trace_id`), backup/restore status, and signed-deployment policy indicator.
- **Roles:** Owner / Admin only (`403` / hidden nav for `member` and `viewer`).
- **API Dependencies:** `/workspaces/:id/members`, `/audit`, `/health/ready`, `/api/v1/node`, `/api/v1/admin/diagnostics/traces`.
