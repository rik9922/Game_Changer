# Phase 0 — Repository & Figma Design Audit

**Status:** Complete (Ready for Human Owner Review)  
**Product:** Camera Intelligence Platform  
**Figma Source:** [Camera_Intelligence_Platform_—_Product_Design_System.fig](file:///Users/ritik/Documents/AI_Detection/docs/figma-design-audit/assets/tokens.json) (`https://www.figma.com/design/emDiR2OcIu9rP2IHyXduyI`, exported `2026-12-12T12:25:49.366Z`, 3,074 Kiwi scene nodes)  
**Audit Policy:** Strictly read-only with respect to product code (`apps/*`, `packages/*`, `services/*`, database migrations); zero code or runtime modifications were made.

---

## 1. Repository & Stack Discovery

| Layer | Verified Implementation | Location |
|---|---|---|
| Frontend Framework | React `19.1.0`, React DOM `19.1.0`, strict TypeScript, Vite `6.2.5` | [apps/web/package.json](file:///Users/ritik/Documents/AI_Detection/apps/web/package.json) |
| Routing & Query State | `@tanstack/react-router` (`^1.171.0`), `@tanstack/react-query` (`^5.108.7`), React Context | [router.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/router.tsx), [StudioContext.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/studio/StudioContext.tsx) |
| Offline & QR Utilities | Browser IndexedDB offline/upload queues, `uqr` QR generator (`16`-file domain structure) | [offline-store.ts](file:///Users/ritik/Documents/AI_Detection/apps/web/src/collaboration/offline-store.ts), [pending-upload-store.ts](file:///Users/ritik/Documents/AI_Detection/apps/web/src/camera/pending-upload-store.ts), [qr-code.ts](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/qr-code.ts) |
| Backend Application API | Fastify (`5.x`) + `@fastify/type-provider-typebox` + `@fastify/cookie`, `@fastify/cors`, `@fastify/rate-limit`, `@fastify/websocket`, Drizzle ORM + PostgreSQL (`pg`) | [app.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/app.ts) |
| Typed Shared Contracts | TypeBox schemas compiled via `@camera-intel/api-contracts` across 18 contract modules | [packages/api-contracts/src](file:///Users/ritik/Documents/AI_Detection/packages/api-contracts/src) |
| Python Vision Worker | Python `3.12` local process + OpenCV/classical CV adapters + training runner | [adapters.py](file:///Users/ritik/Documents/AI_Detection/services/vision_worker/adapters.py) |
| Web Automated Tests | 13 Vitest suites covering camera utils, QR, IndexedDB stores, upload chunking, and typed API panels | [apps/web/test](file:///Users/ritik/Documents/AI_Detection/apps/web/test) |

---

## 2. Extracted Figma Design System (`00 — Foundations`)

Inspected from page `0:1` (`00 — Foundations`), variable sets in `0:2` (`CIP · Color` & `CIP · Spacing & Radius`), frame `2:43` (`CIP · Design Foundations`, `1440×1160`), and component `13:8` (`CIP / App Shell / Primary Sidebar`, `236×960`).

### 2.1 Color System (`0:2` Variables + Screen Literals)
- **Ink:** `#1E2A25` (`ink/900`), `#42514A` (`ink/700`), `#68766F` (secondary text on screens), `#738078` (`ink/500`), `#8B9690` (muted eyebrow/table headers).
- **Forest Brand:** `#21483C` (`brand/700` primary CTA & emphasis surfaces), `#16372D` (`brand/900`), `#19382F` (directive dark forest), `#B8C8B8` (`brand/300` sage optical ring/chart bars), `#E6EEE7` / `#E7EEE7` (`brand/100` active nav / pill bg).
- **Surfaces & Borders:** `#F3F4EF` (`surface/page` content canvas background), `#FAFBF8` (sidebar, landing/setup chrome & sub-panels), `#FFFFFF` (`surface/primary` cards & topbar), `#F8F9F6` (`surface/secondary`), `#DDE3DC` (`border/default`) / `#E1E6DF` (frame divider & card border), `#C8D1C8` (`border/strong`).
- **Dark Accent Surfaces (Landing Capability band, Sign-in panel, Local Node & Snapshot Highlight Cards):** Fill `#21483C`, inset card `#294F43`, inset border `#496B5E`, pill bg `#365D4F` / `#395E51`, secondary copy `#D5E2D9` / `#CAD9D0`.
- **Semantic Status Tokens:**
  - **Success / Verified / Ready:** `#347A58` on `#E7F2EA` / `#E5F0E8`
  - **Info / Technical / Locked / Derivative:** `#4C7892` on `#EAF1F4`
  - **Warning / Review / Expired:** `#A96F2B` on `#F7EEDF` / `#F4EBDD` (`data/amber`: `#C48A3A`)
  - **Danger / Error / Revoked:** `#B64D46` on `#F8EAE7`
- Notice: Zero `IMAGE` bitmap fills exist anywhere in the `.fig` file (`0` raster paints); all visual illustrations (particle grid overlays, ChArUco calibration target, verified-asset preview, brand optical disc) are pure geometric primitives (`ELLIPSE`, `ROUNDED_RECTANGLE`, `FRAME`).

### 2.2 Typography, Spacing & Shape Language
- **Font Family:** `Geist` across all 1,290 Figma text nodes (weights `Regular` 400, `Medium` 500, `SemiBold` 600, `Bold` 700), with `Geist Mono` specified on technical identifiers/hashes/instrumentation metrics (`2:43`).
- **Spacing Scale (`0:2`):** `4 / 8 / 12 / 16 / 24 / 32` px (`space/4`..`space/32`), with `36px` horizontal outer canvas padding on desktop `1204px` content areas and `20px` horizontal margin on `390px` mobile screens.
- **Corner Radii:** `8px` (`Nav item`, `Workspace switcher`, `Topbar search`), `9px` (`Input`, `Action` button), `10px` (`Primary`/`Secondary` button), `12px` (`Metric card`, `Standard nested card`), `14px` (`Main desktop cards`), `16px` (`Signup panels`), `18px` (`Sample preview`), `22px` (`Landing hero showcase`), `99px` (`Status pills`).
- **Elevation:** Flat clean hairline `1px` borders (`#DDE3DC` / `#E1E6DF`); zero heavy drop shadows (`effects: 0`).

### 2.3 Application Shell Dimensions (`13:8` + Desktop Frames)
- **Desktop Canvas:** `1440 × 960`
- **Primary Sidebar (`13:8`):** Fixed `236 × 960`, `#FAFBF8`, `34×34` optical brand disc + stacked `CAMERA INTELLIGENCE` wordmark, `200×44` Workspace switcher, 4 grouped sections (`WORKSPACE`, implicit capture/media spacer, `INTELLIGENCE`, `DATA & MODELS`, `MANAGE`) totaling 11 nav links (`Overview`, `Projects`, `Capture`, `Devices`, `Media library`, `Inspections`, `Review`, `Datasets`, `Models`, `Reports`, `Settings`), left `3×31px` `#21483C` active indicator bar, and bottom `LOCAL NODE · READY` status footer above a `y=916` `#E1E6DF` hairline.
- **Topbar (`Application top bar`):** `1204 × 72`, `#FFFFFF` with `1px` `#E1E6DF` bottom border, containing left breadcrumb (`Workspace / <Screen>`), global search (`230×38` `#F3F4EF` `r=8px`), `LOCAL NODE ONLINE` status pill, and `32×32` circular user avatar initials.

---

## 3. Existing Frontend Visual & Architectural Gaps

1. **Zero Design Token Alignment Today:** [index.html](file:///Users/ritik/Documents/AI_Detection/apps/web/index.html) loads no `Geist` or `Geist Mono` fonts (`#0f172a` theme color); [manifest.webmanifest](file:///Users/ritik/Documents/AI_Detection/apps/web/public/manifest.webmanifest) specifies `#0b1120` / `#0f172a`; [styles.css](file:///Users/ritik/Documents/AI_Detection/apps/web/src/styles.css) uses generic slate/blue (`#f8fafc`, `#e2e8f0`, `#2563eb`, `#1d4ed8`) instead of mineral light forest (`#F3F4EF`, `#FAFBF8`, `#FFFFFF`, `#21483C`, `#1E2A25`).
2. **Missing Public Experience & Landing Route:** Unauthenticated visitors currently hit `AuthOrSetupGate` directly ([StudioPages.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/studio/StudioPages.tsx#L65-L200)); Figma defines 4 dedicated public/onboarding views: **Landing (`6:9`)**, **Sign in (`10:165`)**, **Create workspace (`10:220`)**, and **First-run setup (`10:261`)**.
3. **Panel Stacking vs Focused Desktop Screens (10 routes vs 22 Figma screens):**
   - Current [StudioPages.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/studio/StudioPages.tsx) stacks unrelated concerns onto single routes (`OverviewPage` has Node Readiness + Workspaces + Projects + Quick Launch; `CaptureDevicesPage` stacks Pairing + Capture; `MediaQualityPage` stacks Upload + Media Library + Quality & Restoration; `ModelsDeploymentsPage` stacks Training + Models + Deployments + Lineage; `AdminDiagnosticsPage` stacks Diagnostics + Traces + Members + Audit).
   - Figma decomposes these into **22 distinct focused views** across 11 sidebar destinations with clean sub-navigation / drill-down routes (e.g., dedicated `Projects`, `Project detail` with 6 tabs, `Asset detail & integrity`, `Quality & restoration`, `Task Pack catalogue`, `Inspection studio`, `Calibration manager`, `Review queue`, `Dataset studio`, `Annotation studio`, `Training experiment`, `Model registry`, `Model deployment`, `Result lineage`, `Reports & export`, `Workspace & team`, `Security & audit`, `Local node operations`).
4. **Missing Search/Profile/Breadcrumb Chrome & Header Consistency:** [StudioShell.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/studio/StudioShell.tsx) uses a wide 260px sidebar with workspace/project `<select>` dropdowns in the topbar rather than the Figma sidebar workspace switcher (`200×44`), breadcrumb, global search bar, `LOCAL NODE ONLINE` pill, and avatar menu (`32×32`).
5. **Mobile Companion Single-View Consolidation:** [MobileCompanionView.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/MobileCompanionView.tsx) renders pairing + project selection + desktop `CameraCapturePanel` stacked vertically instead of the 4 dedicated native-feeling mobile views (`Companion home`, `Secure pairing`, `Live camera capture`, `Transfer review`) with fixed `68px` 4-tab bottom navigation (`Home`, `Capture`, `Transfers`, `Settings`).

---

## 4. Reusable Component Inventory (`apps/web/src`)

| Existing Module | Functional Capability Preserved | Visual Refactor Action Needed |
|---|---|---|
| [VisualCanvasViewer.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/VisualCanvasViewer.tsx) | Zoom/pan/SVG detection overlay viewer with real auth-fetched images | Re-theme chrome, overlay pills (`MODEL OUTPUT` / `VISUAL OVERLAY ONLY`), borders & zoom bar to Figma tokens |
| [WipeCompareViewer.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/WipeCompareViewer.tsx) | Interactive before/after slider comparing original vs enhanced derivative | Re-theme divider/handle (`#21483C` instead of `#1d4ed8`), tags (`ORIGINAL`, `RESTORATION V2`), and surface |
| [SpatialAnnotationCanvas.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/SpatialAnnotationCanvas.tsx) | Interactive `bbox`, `polygon`, `point`, `measure`, GrabCut brush assist | Integrate directly into the 3-column Figma **Annotation studio (`17:598`)** (`Classes & Tools` left rail, `Canvas` center, `Selected region` right panel) |
| [ModelStudioCharts.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioCharts.tsx) | SVG loss/F1 curves, dataset distribution, confusion matrix | Re-theme palette (`#21483C`, `#4C7892`, `#347A58`, `#B8C8B8`, `#E1E6DF`) to match `15 Training experiment` & `13 Dataset studio` |
| [CameraCapturePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/camera/CameraCapturePanel.tsx) & [camera-utils.ts](file:///Users/ritik/Documents/AI_Detection/apps/web/src/camera/camera-utils.ts) | Real `getUserMedia`, track caps probe, quality heuristic, resumable upload + IndexedDB queue | Separate UI chrome cleanly into **Live capture studio (`13:535`)** (3-column desktop) and **Mobile Live camera capture (`18:1266`)** |
| [DevicePairingPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/DevicePairingPanel.tsx) & [MobileCompanionView.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/MobileCompanionView.tsx) | QR session generation, `uqr` rendering, pairing exchange, WebSocket transfer hub | Split pairing view (`13:719`) from live capture; implement 4-tab Mobile Companion (`18:1173`..`18:1339`) |
| [MediaLibraryPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/media/MediaLibraryPanel.tsx) & [QualityRestorationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/quality/QualityRestorationPanel.tsx) | Paged library, `409` legacy verification gate, derivatives, holds, safe deletion, restoration profiles | Route into **Media library (`13:886`)**, **Asset detail & integrity (`15:248`)**, and **Quality & restoration (`15:372`)** |
| [TaskPacksPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/task-packs/TaskPacksPanel.tsx), [JobsQueuePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/jobs/JobsQueuePanel.tsx), [CalibrationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/calibration/CalibrationPanel.tsx) | Task Pack catalogue, dynamic schema job runner, ChArUco/scale calibration & physical uncertainty | Align with **Task Pack catalogue (`15:538`)**, **Inspection studio (`15:649`)**, and **Calibration manager (`15:802`)** |
| [ReviewExportPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/reviews/ReviewExportPanel.tsx), [CollaborationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/collaboration/CollaborationPanel.tsx) | Human review queue, manual corrections, approvals, Yjs/offline sync drafts, PDF/HTML/CSV/JSON exports | Route into **Review queue (`15:947`)**, **Result lineage (`17:1108`)**, and **Reports & export (`18:728`)** |
| [DatasetsCurationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/datasets/DatasetsCurationPanel.tsx), [ModelStudioPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioPanel.tsx), [DeploymentsLineagePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/deployments/DeploymentsLineagePanel.tsx) | Training auth, near-duplicate review, immutable snapshot hash, local MLP training, Ed25519 signing, deployment/rollback, E2E lineage | Split cleanly across **Dataset studio (`17:488`)**, **Annotation studio (`17:598`)**, **Training experiment (`17:750`)**, **Model registry (`17:892`)**, **Model deployment (`17:1004`)**, **Result lineage (`17:1108`)** |

---

## 5. Missing Backend Capabilities & Honest Boundaries Identified

Inspecting [auth.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/auth/auth.routes.ts), [workspaces.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/workspaces/workspaces.routes.ts), [projects.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/projects/projects.routes.ts), and [health.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/health/health.routes.ts) surfaced specific places where backend endpoints intentionally differ from unannotated Figma copy (documented in [DESIGN_DEVIATION_REGISTER.md](file:///Users/ritik/Documents/AI_Detection/docs/figma-design-audit/DESIGN_DEVIATION_REGISTER.md)):

1. **No Public Self-Registration (`users > 0`) & No Email Password Reset:** `POST /api/v1/auth/bootstrap-first-owner` only runs on loopback when `users === 0`. Afterward, workspaces are created by signed-in users via `POST /api/v1/workspaces` and users join via owner/admin member addition (`POST /api/v1/workspaces/:id/members`), with CLI owner recovery (`owner-recovery.ts`). UI must represent `"Forgot password?"` and unauthenticated `"Create workspace"` (after bootstrap) honestly rather than simulating email reset/signup.
2. **Global Search Endpoint Scope:** The Figma topbar includes `Search assets, projects…`; there is no single cross-project global search endpoint yet (`listProjects`, `listProjectAssetsPage`, `listTaskPacks`, `listProjectDatasets` are scoped client-side/per-project). Phase 1/3 can provide an honest live client-side palette searching loaded workspace projects, assets, datasets, and Task Packs (with explicit scope indicator).
3. **Human-Readable Short Codes & Aggregate Workspace Stats:** Backend entities use prefixed UUIDs (`ws_*`, `prj_*`, `ast_*`) whereas Figma displays short codes (`PRJ-0104`, `AST-0184`) and 7-day trend deltas (`+12.8% · vs last 7 days`). Live UI will display real counts/timestamps and truncated/full backend IDs (with copy action), never fabricated deltas.
4. **Hardware Camera Telemetry vs Browser Constraints:** `MediaStreamTrack` only exposes `exposureTime`, `iso`, `focusDistance`, `colorTemperature` on supported Chromium desktop/Android hardware (`inspectActiveTrackCapabilities`); unsupported sliders must render honest read-only/unavailable notices.
5. **Local Node Telemetry Fields:** [health.routes.ts](file:///Users/ritik/Documents/AI_Detection/apps/api/src/modules/health/health.routes.ts) exposes API `rss_bytes`, `heap_used_bytes`, `uptime_seconds`, `database.latency_ms`, `storage.free_bytes`, `worker.status` / `age_ms`, migrations count, and OTel spans (`/api/v1/admin/diagnostics/traces`), rather than fabricated host CPU % (until/unless optional OS telemetry is added cleanly). UI must display the real reported telemetry fields cleanly in Figma cards.
