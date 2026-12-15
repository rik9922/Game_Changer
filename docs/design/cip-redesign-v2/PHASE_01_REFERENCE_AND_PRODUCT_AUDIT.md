# Phase 1 — Reference and Product Audit (`CIP Redesign v2`)

**Status:** Verified & Complete (`§29 Phase 1`)  
**Visual Reference:** `/Users/ritik/.gemini/antigravity/brain/6d826b75-a9e1-4f84-a433-e921985c86db/.user_uploaded/media_1797265155120_49386f02.jpg`  
**Constraint:** Design specification only — zero changes to application code, routes, contracts, or shipped CSS under `apps/`, `packages/`, `services/`, or `database/`.

---

## 1. Visual Reference Analysis (`media_1797265155120_49386f02.jpg`)

### Visual Traits Adopted
- **Atmosphere & Canvas:** Pale icy-blue (`#F2F6FC`) and cool-white atmospheric backgrounds with subtle lavender/ice gradients rather than flat hospital white.
- **Surfaces & Glass Layering:** Translucent white glass cards, thin cool-grey borders (`#DCE5F0`), soft micro-elevation, and consistent rounded card geometry (`14px`–`16px` cards, `10px` buttons).
- **Color Hierarchy:** Deep navy ink (`#101B31`), cool slate secondary text, dark navy/teal left sidebar (`#0B1B33`) and dark-focus camera/analytics regions, paired with emerald/deep-teal primary CTAs (`#067A62`/`#078C70`) and restrained blue/violet/amber data-visualization series.
- **Hero Art Direction:** Photorealistic optical multi-element camera lens with brushed metal barrel, subtle emerald botanical leaf accents, and glass depth, leaving calm low-detail space for typography.
- **Dense Operational Readability:** Clean 3-zone Live Analysis layout, multi-widget Overview dashboard, checkerboard calibration workspace, dense tabular Admin views, and focused full-screen portrait Mobile Companion view.

### Honesty & Product-Reality Deltas (Never Copy Verbatim from Concept Board)
| Element on Concept Board | Why It Violates Product Truth | Mandatory Redesign Rule |
|---|---|---|
| `"Start Free Trial"` CTA | Local-first MIT open-source core (`LICENSE`, `package.json`), `$0` budget, no paid SaaS trial | Use `"Get Started"` / `"Open Local Studio"` and transparent OSS/optional support copy (`PUB-18`). |
| `"98.7% Accuracy"` & `"99.99% Uptime"` | Fabricated unmeasured figures violate scientific integrity (`AGENTS.md` §3, `§28`) | Label sample screens `DEMO DATA` / `ILLUSTRATIVE DATA`; show availability as measured local health checks (e.g., `/health/ready`). |
| `"12.5K users"`, `"42 GB"`, `"Worker gpu-03"` | Platform runs single-node on Apple Silicon MacBook Air M5 (`16 GB` unified memory, CPU / `CoreMLExecutionProvider`), not a GPU cluster | Illustrative single-node scale (`runtime_resource_slots`, CPU/CoreML state, bounded local disk/memory). |
| `"Camera AI"` short sidebar header | Official product identity is `Camera Intelligence Platform` (`CIP`) | Use `Camera Intelligence Platform` wordmark and `CIP` compact mark consistently. |
| `"Medical Research"` badge | Clinical diagnostic claims are prohibited without regulatory evidence (`AGENTS.md` §8) | Use `"Healthcare research"` only, with explicit non-clinical/research-use framing. |

---

## 2. Existing Screen Catalogue Inventory (`31` Figma v1 Artboards)

Audited against [`docs/figma-design-audit/FIGMA_TO_ROUTE_AND_API_MAP.md`](../../figma-design-audit/FIGMA_TO_ROUTE_AND_API_MAP.md):
- **Design System v1 Baseline:** Forest/Sage palette (`#21483C` forest green, `#F3F4EF` canvas, `#FAFBF8` shell, `#E1E6DF` border, `Geist` / `Geist Mono`, light-only) defined in `apps/web/src/styles/tokens.css` (`84` lines).
- **31 Baseline Artboards:** `1` Foundations (`2:43`) + `1` App Shell Sidebar (`13:8`, `236×960`), `4` Public Experience (`Landing 6:9`, `Sign in 10:165`, `Create workspace 10:220`, `First-run setup 10:261`), `22` Authenticated Desktop Screens (`13:49` through `18:1063`), and `4` Mobile Companion Frames (`18:1173` through `18:1339`).

---

## 3. Actual PWA Routes & UI Component Inventory

### Verified TanStack Router Routes (`33` routes in `apps/web/src/router.tsx`)
1. `/` (`PublicLandingPage` unauthenticated -> `OverviewPage` authenticated)
2. `/landing` (`PublicLandingPage`)
3. `/overview` (`OverviewPage`)
4. `/setup` (`FirstRunSetupPage` authenticated, or `CreateWorkspacePage`/`SignInPage` unauthenticated)
5. `/login` (`SignInPage`)
6. `/create-workspace` (`CreateWorkspacePage`)
7. `/pair` (`MobileCompanionView` when paired or `?pair=...` present)
8. `/capture` (`CaptureDevicesPage`)
9. `/devices` (`DevicesPage`)
10. `/projects` (`ProjectsPage`)
11. `/projects/$projectId` (`ProjectDetailPage`)
12. `/admin` (`AdminDiagnosticsPage` -> alias to `LocalNodeOpsPage` + diagnostics)
13. `/projects/$projectId/media` (`MediaQualityPage`)
14. `/projects/$projectId/media/$assetId` (`AssetDetailPage`)
15. `/projects/$projectId/media/$assetId/quality` (`AssetQualityPage`)
16. `/projects/$projectId/quality` (`AssetQualityPage`)
17. `/projects/$projectId/task-packs` (`TaskPacksPage`)
18. `/projects/$projectId/analyze` (`AnalyzeJobsPage`)
19. `/projects/$projectId/calibrate` (`CalibrateMeasurePage`)
20. `/projects/$projectId/review` (`ReviewResultsPage`)
21. `/projects/$projectId/results/$resultId` (`ResultLineagePage`)
22. `/projects/$projectId/datasets` (`DatasetsPage`)
23. `/projects/$projectId/datasets/$datasetId/annotate` (`AnnotationStudioPage`)
24. `/projects/$projectId/annotate` (`AnnotationStudioPage`)
25. `/projects/$projectId/training` (`TrainingExperimentPage`)
26. `/projects/$projectId/models` (`ModelsDeploymentsPage`)
27. `/projects/$projectId/deployments` (`ModelDeploymentPage`)
28. `/reports` (`ReportsExportPage`)
29. `/projects/$projectId/reports` (`ReportsExportPage`)
30. `/settings` (`WorkspaceTeamPage`)
31. `/settings/team` (`WorkspaceTeamPage`)
32. `/settings/security` (`SecurityAuditPage`)
33. `/settings/node` (`LocalNodeOpsPage`)

### Existing Shell Navigation & Reusable UI Modules
- **Sidebar Groups (`apps/web/src/studio/StudioShell.tsx`):** `WORKSPACE` (`Overview`, `Projects`), Capture/Evidence (`Capture`, `Devices`, `Media library`), `INTELLIGENCE` (`Inspections`, sublinks `Task Packs` / `Calibration`, `Review & Exports`), `DATA & MODELS` (`Datasets`, sublink `Annotation studio`, `Models`, sublinks `Training` / `Deployments`), and `MANAGE` (`Reports`, `Settings`, plus admin-only sublinks `Security & audit` / `Local node`).
- **UI Primitives (`apps/web/src/components/ui/`):** `BrandMark`, `Button`, `Card`, `DataTable`, `FeedbackStates`, `FormControls`, `ModalDrawer`, `StatusPill`, `Tabs`, `index.ts`.
- **Vision Canvas Components (`apps/web/src/components/`):** `VisualCanvasViewer`, `SpatialAnnotationCanvas`, `WipeCompareViewer`.

---

## 4. Role & Permission Boundary Matrix

Verified directly against `apps/api/src/modules/workspaces/workspaces.policy.ts`, `workspaces.routes.ts`, `media-lifecycle.service.ts`, `reviews-exports.routes.ts`, `task-packs.routes.ts`, `training.routes.ts`, `deployments.routes.ts`, `health.routes.ts`, and `apps/web/src/studio/StudioPages.tsx`:

| Role | Scope & Enforcement | Permitted UI Actions | Restricted / Server-Blocked Actions |
|---|---|---|---|
| `visitor` | Unauthenticated browser | View `/`, `/landing`, proposed public website/docs (`PUB-01`–`PUB-22E`), `/login`, `/create-workspace` (only eligible when `needs_setup=true` on loopback). | All authenticated workspace/project/device/admin routes return `401`/redirect. |
| `viewer` | Workspace member (`role = 'viewer'`) | Read-only overview, projects, media, analysis jobs/results, calibrations, models, reports, team list. | Cannot create projects, capture/upload, submit jobs, annotate, correct, approve, manage devices, or export. |
| `member` | Standard operator (`role = 'member'`) | All `viewer` reads + `canCreateProject`, capture/upload media, manage devices, submit analysis jobs, draw/verify annotations, add count/label corrections, generate exports, curate datasets, launch training jobs. | Cannot approve official results (`canApprove`), manage members (`canManageMembers`), inspect audit logs (`canViewAuditEvents`), register/toggle Task Packs, approve/deploy/rollback models, or access `/settings/node` / `/admin`. |
| `admin` | Privileged workspace admin (`role = 'admin'`) | All `member` actions + invite/remove/change roles of `member`/`viewer`, official result approval, audit explorer, security/retention legal holds, Task Pack lifecycle, model approval/deployment/rollback, local node diagnostics (`/settings/node`, `/admin`). | Cannot modify or revoke workspace `owner` or another `admin` (`canModifyTargetMember` returns `false`, HTTP `409 OWNER_PROTECTED`), cannot execute owner-only media physical purge exceptions. |
| `owner` | Workspace owner (`role = 'owner'`) | Full workspace & admin control, modifying/revoking `admin` roles, `OWNER_EXCEPTION_REQUIRED` physical media purge override, system administration console (`ADM-01`–`ADM-28`). | Owner role protection prevents self-orphan / demotion (`OWNER_PROTECTED`). |
| `paired_device` | Mobile companion (`Bearer` device token on `/pair`) | Paired project companion capture, resumable chunked uploads, transfer status/retry. | Scoped strictly to paired device session (`401` on revocation -> forced re-pairing); no workspace member/admin access. |

---

## 5. Existing vs. Missing Screens (`172` Screens / `908` Frames)

See [`SCREEN_INDEX.md`](SCREEN_INDEX.md) and [`completion_register.json`](completion_register.json) for the authoritative machine-checked map (`314` Desktop, `312` Tablet, `282` Mobile across `Light` + `Dark`).

- **Covered by Existing Routes (`57` Screen IDs marked `E`, `322` frames):** Core public entry (`PUB-01`), auth/onboarding (`AUTH-01`, `AUTH-02`, `AUTH-03A`, `AUTH-04`), desktop shell (`SHELL-01`), workspace & projects (`PWA-01`, `PWA-02`, `PWA-04`), capture/devices (`CAP-01`, `DEV-01`, `DEV-02`, `DEV-03`), media & quality (`MEDIA-01`–`03`, `MEDIA-06`–`08`), Task Packs & analysis (`TASK-01`, `TASK-03`, `ANALYSIS-01`, `ANALYSIS-02`), calibration (`CAL-01`, `CAL-04`, `CAL-06`), review & lineage (`REV-01`, `REV-02`, `REV-04`, `REV-06`), datasets (`DATA-01`, `DATA-03`, `DATA-05`–`08`), training/models/deployments (`MODEL-01`–`04`, `MODEL-06`–`09`), reports & workspace settings (`REP-01`, `REP-03`, `REP-04`, `SET-01`–`04`, `SET-08`, `SET-09`), admin diagnostics alias (`ADM-22`), and mobile companion (`MOB-01`–`03`, `MOB-05`).
- **Missing / Newly Proposed Workflows (`115` Screen IDs marked `P`, `586` frames):**
  - Expanded Public Site & Documentation (`PUB-02`–`PUB-22E`): Platform, feature showcases, 5 industry solutions, public Task Pack explorer, documentation hub, legal/status/error routes.
  - Multi-step Onboarding & Security Error States (`AUTH-03B`–`D`, `AUTH-05A`–`F`).
  - Dedicated Live Analysis Studio (`LIVE-01`–`LIVE-15`, including dark-focus `LIVE-04` and mobile `LIVE-05`): Continuous camera inference workspace, preflight, degraded/paused/reconnecting states, event detail, session history/replay. *(Note: current backend uses durable batch job queue + capture sessions; continuous frame-streaming protocol is proposed.)*
  - Responsive Shells (`SHELL-02` Tablet, `SHELL-03` Mobile PWA) & Modal/Wizard Sub-flows (`PWA-03A`–`C`, `PWA-05`, `CAP-02`, `MEDIA-04`–`05`, `TASK-02`, `ANALYSIS-03`–`04`, `CAL-02`–`03`, `CAL-05`, `REV-03`, `REV-05`, `DATA-02`, `DATA-04`, `MODEL-05`, `REP-02`, `SET-05`–`07`, `MOB-04`, `MOB-06`–`MOB-08E`).
  - Dedicated Admin Console (`ADM-01`–`ADM-28`): Current router only exposes `/admin` -> `AdminDiagnosticsPage`/`LocalNodeOpsPage`; dedicated user, global workspace, Task Pack/model approval, worker/queue, storage/backup, audit, security, and configuration screens (`/admin/*`) are explicitly flagged `P` (proposed).

---

## 6. Core User Journeys (`Journey A` – `Journey J`, §30)

| Journey | Name | Sequence (`Screen IDs`) | Implementation Status |
|---|---|---|---|
| **A** | New user setup | `PUB-01` -> `AUTH-02` -> `AUTH-03A..D` -> `PWA-01` | Existing (`AUTH-03B..D` step screens proposed) |
| **B** | Start a live session | `PWA-01` -> `LIVE-01` -> `LIVE-02` -> `LIVE-03`/`04`/`05` -> `LIVE-10` -> `LIVE-13` -> `LIVE-15` | Proposed (`P` — new continuous streaming workflow) |
| **C** | Capture from mobile | `DEV-02` -> `MOB-02` -> `MOB-01` -> `MOB-03` -> `MOB-05` -> `DEV-03` -> `MEDIA-01` | Existing (`MOB-06` history & expanded error screens proposed) |
| **D** | Upload & analyse | `PWA-04` -> `MEDIA-02` -> `MEDIA-03` -> `TASK-01` -> `ANALYSIS-01` -> `ANALYSIS-02` -> `REV-02` | Existing (`TASK-02`, `ANALYSIS-03` detail drawer proposed) |
| **E** | Calibration | `PWA-04` -> `CAL-01` -> `CAL-02` -> `CAL-03` -> `CAL-04` -> `CAL-05` -> `CAL-06` | Hybrid (`CAL-01/04/06` existing; multi-step ChArUco wizard `CAL-02/03/05` proposed) |
| **F** | Human review | `REV-01` -> `REV-02` -> `REV-03` -> `REV-06` -> `REV-04` -> `REP-03` | Existing (`REV-03` rich inline geometry editor & `REV-05` history expanded) |
| **G** | Dataset preparation | `DATA-01` -> `DATA-05` -> `DATA-03` -> `DATA-04` -> `DATA-06` -> `DATA-07` -> `DATA-08` | Existing (`DATA-02` & `DATA-04` dedicated annotation review proposed) |
| **H** | Model lifecycle | `MODEL-01` -> `MODEL-02` -> `MODEL-03` -> `MODEL-04` -> `MODEL-07` -> `MODEL-08` -> `MODEL-09` | Existing (`MODEL-05` standalone detail page proposed) |
| **I** | Administration | `ADM-01` -> `ADM-02` -> `ADM-03`..`08` -> `ADM-09`..`15` -> `ADM-17`..`22` | Proposed (`P` — current repo maps `/admin` to `LocalNodeOpsPage`) |
| **J** | Offline recovery | `SHELL-01` offline banner -> `SET-07` -> `MOB-08E` -> `DEV-03` -> `MEDIA-01` | Hybrid (IndexedDB outbox exists; dedicated `SET-07` Sync Centre UI proposed) |

---

## 7. Unresolved Assumptions & Owner Decisions Required Before Code Changes

1. **Theme Cutover Approval:** Adopting `CIP Redesign v2` (`#F2F6FC` icy blue + `#067A62` emerald + dark mode) replaces the shipped Figma v1 Forest/Sage (`#21483C` + `#F3F4EF` light-only) design system. Requires owner approval before modifying `apps/web/`.
2. **Live Analysis Architecture (`LIVE-01`–`LIVE-15`):** Real-time continuous video inference implies a streaming worker loop / WebSocket frame channel not yet present in the durable job-queue API; design keeps latency/preview/inference metrics visibly separated until implemented.
3. **Single-Node Admin vs. Multi-Tenant Admin (`ADM-01`–`ADM-28`):** Dedicated `/admin/*` screens assume workspace-owner / local node admin privileges. Multi-organization billing or remote multi-cluster telemetry is out of scope for the `$0` local-first MacBook Air M5 node.
4. **Public Marketing & Docs Hosting (`PUB-02`–`PUB-22E`):** Decide later whether expanded public pages live inside the Vite router (requiring unauthenticated code-splitting) or a separate static site while keeping `PUB-01` in the PWA.
5. **Licensing Posture (`PUB-18`):** Root repository uses `MIT` (`LICENSE`); keep pricing/licensing screens purely factual without invented paid plans.
