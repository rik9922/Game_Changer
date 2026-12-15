# 05 — UI Redesign Gap Analysis (3-Way Reconciliation)

This analysis reconciles three artifacts currently present in the workspace:
1. **Shipped Figma v1 PWA (`apps/web/` + `docs/figma-design-audit/`)** — Forest/Sage light-only system.
2. **Pre-existing Uncommitted Redesign Drafts (`docs/design/cip-redesign-v2/`)** — Early v2 icy-blue/emerald discovery (`19` files total, unaccepted drafts).
3. **Target Product & Visual Redesign Specification (Master Directive Parts 7–14 + `Camera_Intelligence_Platform_Complete_System_Architecture.md` §§11–13 + Reference Concept Board `media_1797265155120_49386f02.jpg`)**.

---

## 1. Visual System & Architecture Comparison

| Dimension | Shipped Figma v1 (`apps/web/`) | Uncommitted `docs/design/cip-redesign-v2/` Drafts | Master Directive + Reference Board Target |
| :--- | :--- | :--- | :--- |
| **Visual Language** | Forest/Sage (`#21483C`, `#19382F`, `#F3F4EF`, `#FAFBF8`, `#FFFFFF`) | Icy-blue canvas (`#F2F6FC` light / `#0A1426` dark), emerald accents (`#078C70` / `#12B592`), dark navy sidebar (`#0B1B33`) | Icy pale-blue/lavender atmospheric canvas, translucent glass used sparingly, deep navy sidebar, camera-lens hero, emerald/teal primary CTAs |
| **Theme Coverage** | **Light-only** (`:root` in `apps/web/src/styles/tokens.css`; `0` dark-theme CSS variables) | Light + Dark semantic token table drafted in `DESIGN_SYSTEM_FOUNDATIONS.md` v0.1 | **Complete Light & Dark parity** across every Public, PWA, Live Analysis, Mobile Companion, and Admin screen + user theme toggle & `prefers-reduced-motion` |
| **Typography** | `"Geist Variable"` / `"Geist Mono Variable"` | `Inter` + `JetBrains Mono` proposed (`Geist` fallback) | Clear sans display/heading/body + monospace/tabular numeric instrumentation (`Geist` vs `Inter` decision needed in Phase 2/3) |
| **WCAG Contrast Status** | Tuned for light surface | **Defect in v0.1:** `#76839A` muted text & white text on `#078C70` fail `4.5:1` for small body text (`>= 4.5:1` rule requires darkening `#078C70` or text contrast adjustment) | Strict WCAG 2.1 AA (`>= 4.5:1` body, `>= 3:1` large/UI) in both Light & Dark themes |
| **Navigation Priority** | Project/Capture/Media/Analyze equal sidebar links (`236px` sidebar + `72px` topbar); `/capture` handles still capture | Adds `LIVE-01`–`LIVE-15` above batch workflows | **Primary: Live Analysis**; **Secondary: Image & Video Upload Analysis**; clear top-level Dashboard/Live/Upload/Projects/Datasets/Models/Calibration/Reports/Settings |
| **Route Count** | **`33` child routes + `rootRoute`** (`apps/web/src/router.tsx`) | Catalogue lists `172` screens / `908` frames (`57` existing / `115` proposed; `7` `DRAFT_NEEDS_FIXES`, `901` `NOT_STARTED`) | Complete Part 8 inventory: Public (~20), Auth (3), PWA (~40), Mobile Companion (~4+), Admin Console (~25–28) |
| **Admin Surface** | Single `/admin` route rendering `LocalNodeOpsPage` + `/settings/security` + `/settings/team` | `ADM-01`–`ADM-28` (`112` frames) planned; 3 draft `.jpg`s have severe defects | Dedicated operational/governance Admin Console with strict RBAC separation & no invented multi-node cluster metrics |

---

## 2. Internal Inconsistencies & Defects Found in `docs/design/cip-redesign-v2/`

Phase 0 preserved all files in `docs/design/cip-redesign-v2/` untouched and logged these defects that **must be resolved in Phase 3 (`P44`)**:

1. **Catalogue vs. Audit Count Mismatch:**
   - `completion_register.json` & `SCREEN_INDEX.md` contain **`172` screens / `908` frames** (`314` Desktop, `312` Tablet, `282` Mobile; `454` Light, `454` Dark; `57` existing `E`, `115` proposed `P`).
   - `PHASE_01_REFERENCE_AND_PRODUCT_AUDIT.md` §5 states **`912` frames (`42` existing, `130` proposed)** — out of sync after `tools/catalogue.txt` edits added `LIVE-04`/`LIVE-05` and reclassified `ADM-22`.
2. **All 7 Generated `.jpg` Screen Drafts Are Rejected (`DRAFT_NEEDS_FIXES` in `DESIGN_QA_LOG.md`):**
   - `LIVE-03-DESKTOP-{LIGHT,DARK}.jpg`: Displays `"YOLOv8-Nano · ONNX"` (**direct violation of `ADR-005` & `AGPL-3.0` prohibition**), wrong name `"Camera AI"`, wrong 3:2 ratio (`!= 1440x1000`), missing real nav groups.
   - `PUB-01-DESKTOP-{LIGHT,DARK}.jpg`: Garbled text (`"sero-letency"`, `"Subulfimeter"`, `"EXMO DATA"`, `"Taek Packs"`, `"Camara"`) and unverified `"zero-latency"` claims.
   - `ADM-02-DESKTOP-{LIGHT,DARK}.jpg`: Displays fake multi-node GPU cluster (`"Worker gpu-03"`, `1,284 users`, `42 workspaces`, `24 worker slots`) contradicting the actual single-node M5 laptop (`1` node, `3` `runtime_resource_slots`).
   - Format defect: Raster `.jpg` exports from image generation are unsuitable for text-dense UI handoff (`DESIGN_QA_LOG.md` correctly recommends token-backed HTML/CSS specimen screenshots for UI and reserving image generation solely for photoreal camera-lens / industry photography).

---

## 3. Honesty & Backend-Readiness Gap for Redesigned Screens

Per Master Directive PART 8, PART 12, PART 13, PART 15 (`Phase 14` rule: *"Only implement controls supported by real backend capabilities. Mark proposed capabilities clearly"*), and P40 `DOMAIN_EXPANSION_REVIEW.md`:

| Redesign Surface | Currently Backed by Existing Backend (`4cc9dbd`) | Requires New Backend Scope or Honest Deferred/Proposed Marking |
| :--- | :--- | :--- |
| **Public Site (`/`, Platform, Live Explanation, Industries, Docs, Trust)** | Auth (`/login`, `/create-workspace`), setup check (`/setup`), public node status (`/api/v1/node`), static 4 Task Pack manifests | Multi-page SEO routes (`PUB-02`–`PUB-22E`), Changelog/Privacy/Terms templates; **Industry pages must follow `DOMAIN_EXPANSION_REVIEW.md`** (Manufacturing Bench QC next; Agriculture & Civil explicitly labelled exploratory/unvalidated; never claim clinical diagnosis or pricing tiers). |
| **Live Analysis Screens (`LIVE-*`)** | Partial camera utils & upload capture sessions only | **Zero backend/worker runtime exists yet** — entire `/live` runtime awaits Phases 1–11 (`P42`–`P52`). |
| **Upload / Batch PWA Workflows** | Projects, Media Library (`P15`), Quality (`P16`), Task Packs (`P26`), Calibration (`P34`), Review (`P12`/`P39`), Datasets (`P17`/`P32`), Training/Models/Deployments (`P18`/`P19`/`P35`–`P38`), Reports (`P39`), Offline Sync (`P13`), Team/Security/Node Ops | Theme toggle persistence (`settings/appearance`), workspace preferences (`settings/workspace`), notifications inbox (`notifications`), and live-session history (`session-detail`, `session-comparison`). |
| **Mobile Companion (`/pair`)** | QR pairing, `devtok_` Bearer auth, capture & resumable LAN upload | Continuous mobile-to-workstation live streaming UI/transport (gated on `POC-05` + Phase 11 / `P52`). |
| **Admin Console (`/admin/*`)** | Workspace team/RBAC, audit logs, node diagnostics, OTel traces, `runtime_resource_slots`, Task Packs, Models, Datasets, Deployments, Evaluations, Jobs | Dedicated `/admin` shell/auth confirmation flow, plus **missing backend APIs** for cross-workspace global directory, live-session ops monitor, runtime config overrides, feature flags, and incident tracking (must be explicitly implemented or marked `Proposed`, never mocked). |
