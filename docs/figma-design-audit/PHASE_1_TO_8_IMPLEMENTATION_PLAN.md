# Phased Implementation Plan (Phases 1–8)

Strict execution sequence following Master Implementation Directive §14–§17. Every phase preserves all accepted `P00`–`P30` backend/frontend functionality and existing Playwright/Vitest/API tests, advancing **only one approved & verified phase at a time**.

---

## Phase 1 — Design Foundation & Application Shell
- **Scope:**
  - Load/self-host `Geist` and `Geist Mono` typography cleanly in `apps/web` (`index.html`, `@fontsource-variable/geist` / local static font assets or clean font stack verified offline — check licence & bundle footprint before adding) and update [manifest.webmanifest](file:///Users/ritik/Documents/AI_Detection/apps/web/public/manifest.webmanifest) to `#F3F4EF` / `#21483C`.
  - Create centralized token CSS (`apps/web/src/styles/tokens.css`), typography classes, spacing utilities (`4/8/12/16/24/32`), and shared UI primitive library (`apps/web/src/components/ui/`: `Button`, `Badge`/`StatusPill`, `Card`, `MetricCard`, `Input`, `Select`, `Tabs`, `DataTable`, `Modal`, `Drawer`, `EmptyState`, `ErrorAlert`, `LoadingState`).
  - Refactor [StudioShell.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/studio/StudioShell.tsx) to match `13:8` (`236×960` `#FAFBF8` sidebar, optical SVG brand mark, `200×44` Workspace Switcher, 4 grouped sections, `3×31` `#21483C` active indicator, `LOCAL NODE · READY` footer) + `72px` `#FFFFFF` Topbar (breadcrumb, global search popover, `LOCAL NODE ONLINE` pill, avatar profile menu) + responsive mobile/tablet drawer navigation (`< 1024px`).
- **Verification Gate:** Unit/component tests for tokens & shared primitives, `1440×960` + `1024px` + `390×844` layout overflow checks (`0px` horizontal overflow), visual screenshot check against `00-foundations.png` & shell chrome in `05-app-workspace-overview.png`, all existing Vitest suites passing.

## Phase 2 — Public Experience
- **Scope:** Implement **01 Landing (`6:9`)**, **02 Sign in (`10:165`)**, **03 Create workspace (`10:220`)**, and **04 First-run setup (`10:261`)** wired strictly to real auth/setup APIs (`/api/v1/system/setup-status`, `/api/v1/auth/status`, `/api/v1/auth/session`, `/api/v1/auth/bootstrap-first-owner`, `/api/v1/workspaces`) honoring `DEV-01`..`DEV-03`.
- **Verification Gate:** Unauthenticated routing (`/`, `/login`, `/create-workspace`, `/setup`), zero console `401` noise on load, login + setup form integration/E2E verification, screenshot comparison against `01`–`04` PNGs at `1440×960` and `390×844`.

## Phase 3 — Workspace & Capture Workflows
- **Scope:** Implement **01 Workspace overview (`13:49`)**, **02 Projects (`13:196`)**, **03 Project detail (`13:327`)**, **04 Live capture studio (`13:535`)**, **05 Device pairing (`13:719`)**, and **06 Media library (`13:886`)**. Split `OverviewPage` & `CaptureDevicesPage` stacking cleanly; re-theme [CameraCapturePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/camera/CameraCapturePanel.tsx), [DevicePairingPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/DevicePairingPanel.tsx), and [MediaLibraryPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/media/MediaLibraryPanel.tsx).
- **Verification Gate:** Real capture-to-resumable-upload ingest test, QR session generation + WebSocket transfer feed, filter/grid selection drawer on Media Library, screenshot comparison against `05`–`10` PNGs.

## Phase 4 — Image Intelligence Workflows
- **Scope:** Implement **07 Asset detail & integrity (`15:248`)**, **08 Quality & restoration (`15:372`)**, **09 Task Pack catalogue (`15:538`)**, **10 Inspection studio (`15:649`)**, and **11 Calibration manager (`15:802`)**. Re-theme [VisualCanvasViewer.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/VisualCanvasViewer.tsx), [WipeCompareViewer.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/WipeCompareViewer.tsx), [QualityRestorationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/quality/QualityRestorationPanel.tsx), [TaskPacksPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/task-packs/TaskPacksPanel.tsx), [JobsQueuePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/jobs/JobsQueuePanel.tsx), and [CalibrationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/calibration/CalibrationPanel.tsx).
- **Verification Gate:** Legacy `409` verification gate + structure verification job, before/after wipe slider without mutating original, Inspection Studio real job run & stage indicators, calibrated vs uncalibrated (`px`-only) state checks, screenshot comparison against `11`–`15` PNGs.

## Phase 5 — Review, Datasets & ML Workflows
- **Scope:** Implement **12 Review queue (`15:947`)**, **13 Dataset studio (`17:488`)**, **14 Annotation studio (`17:598`)**, **15 Training experiment (`17:750`)**, **16 Model registry (`17:892`)**, **17 Model deployment (`17:1004`)**, and **18 Result lineage (`17:1108`)**. Re-theme [SpatialAnnotationCanvas.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/components/SpatialAnnotationCanvas.tsx), [ModelStudioCharts.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioCharts.tsx), [DatasetsCurationPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/datasets/DatasetsCurationPanel.tsx), [ModelStudioPanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/training/ModelStudioPanel.tsx), and [DeploymentsLineagePanel.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/deployments/DeploymentsLineagePanel.tsx).
- **Verification Gate:** Real polygon/box annotation save & verify, immutable snapshot hash verification, real CPU training job + holdout metrics + signed deployment + rollback, 5-node E2E lineage view, screenshot comparison against `16`–`22` PNGs.

## Phase 6 — Governance & Operations
- **Scope:** Implement **19 Reports & export (`18:728`)**, **20 Workspace & team (`18:830`)**, **21 Security & audit (`18:952`)**, and **22 Local node operations (`18:1063`)**. Preserve RBAC role gates (`viewer`, `member`, `admin`, `owner`), audit trail filtering, and admin OTel trace inspection.
- **Verification Gate:** Member add/revoke + audit filtering + node health/trace diagnostics + multi-format report exports (`PDF/HTML/CSV/JSON`), screenshot comparison against `23`–`26` PNGs.

## Phase 7 — Mobile Companion (`390×844`)
- **Scope:** Rebuild [MobileCompanionView.tsx](file:///Users/ritik/Documents/AI_Detection/apps/web/src/devices/MobileCompanionView.tsx) into the 4 dedicated native-feeling mobile companion tabs: **23 Companion home (`18:1173`)**, **24 Secure pairing (`18:1230`)**, **25 Live camera capture (`18:1266`)**, and **26 Transfer review (`18:1339`)** wired to real `/devices/exchange`, `getUserMedia`, IndexedDB queue, and chunked resumable upload endpoints.
- **Verification Gate:** `390×844` viewport verification (`0px` overflow), real pairing exchange, revoked-token `401` handling, resumable transfer flow, screenshot comparison against `27`–`30` PNGs.

## Phase 8 — Complete Visual, Accessibility & Functional QA
- **Scope:** Full-suite regression across desktop (`1440×960`, `1280×800`), tablet (`768×1024`), and mobile (`390×844`); keyboard navigation & ARIA contrast check; live screenshot diff inspection across all 30 screens against [references/](file:///Users/ritik/Documents/AI_Detection/docs/figma-design-audit/references); final Vitest + Playwright/E2E verification and Phase 8 acceptance report.
