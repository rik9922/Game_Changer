# Live Analysis & Full Product Redesign Implementation Roadmap (`P41`–`P57`)

**Phase:** `P43` (`Phase 2`)  
**Policy:** Reconciles Master Directive PART 15 (`Phase 0`–`16`) and Target Architecture (`G0`–`G9`) onto clean sequential repository IDs `P41`–`P57`, leaving `P00`–`P28` (`ACCEPTED`) and `P29`–`P40` (`READY_FOR_REVIEW`) completely untouched. **Execute strictly one authorized phase at a time.**

---

## 1. Execution Dependency Flow

```mermaid
flowchart LR
  P41[P41 Phase 0 Baseline - READY_FOR_REVIEW] --> P42[P42 Phase 1 Research + POC-01..05 - READY_FOR_REVIEW]
  P42 --> P43[P43 Phase 2 Architecture + Contracts + ADRs]
  P43 --> P44[P44 Phase 3 UX System + Light/Dark Tokens + Assets]
  P44 --> P45[P45 Phase 4 Dual-Theme Design System & App Shell]
  P45 --> P46[P46 Phase 5 Public Website & SEO]
  P45 --> P47[P47 Phase 6 Live Studio Frontend & Session UX]
  P43 --> P48[P48 Phase 7 Frame Scheduler & Bounded Ingestion]
  P47 --> P48
  P48 --> P49[P49 Phase 8 Live Inference Vertical Slice POC-06]
  P49 --> P50[P50 Phase 9 Tracking & Session Metrics POC-07]
  P50 --> P51[P51 Phase 10 Live Control Plane, Events & Offline Sync]
  P51 --> P52[P52 Phase 11 Mobile-to-Workstation Live Streaming]
  P45 --> P53[P53 Phase 12 Harmonise Secondary Batch Analysis]
  P51 --> P53
  P53 --> P54[P54 Phase 13 Complete PWA Workflows]
  P54 --> P55[P55 Phase 14 Complete Admin Console]
  P52 --> P56[P56 Phase 15 Visual, Motion & Asset QA]
  P55 --> P56
  P56 --> P57[P57 Phase 16 Regression, 30m Soak POC-08 & Release]
```

---

## 2. Phase Schedule, Migration Plan & Exit Gates

| Repo ID | Phase Title | Migrations / Key Modules | Mandatory Exit / Verification Gate |
| :--- | :--- | :--- | :--- |
| **`P41`** | Phase 0: Baseline Verification | None (docs + lint/dup fix only) | 7 Phase 0 docs, `biome` & `just check` green (`READY_FOR_REVIEW`) |
| **`P42`** | Phase 1: Research & `POC-01`–`05` | `scripts/poc/live-analysis/` only | `10` research docs, measured M5 POCs, `just check && just security-full` green (`READY_FOR_REVIEW`) |
| **`P43`** | **Phase 2: Architecture, Contracts & ADRs** | Docs & blueprints only | Complete `19/19` Part 6 docs, threat model, state machine, `ADR-011`–`020`, `0` broken links |
| **`P44`** | Phase 3: UX, Dual-Theme Design System & Assets | Reconcile `docs/design/cip-redesign-v2/` (`908` vs `912`, WCAG contrast, SVG/HTML specs, generated hero/industry photos) | Visual board & specimen review across Public, PWA, Live Studio, Mobile & Admin (Light + Dark); retire AGPL/GPU `.jpg` drafts |
| **`P45`** | Phase 4: Design System & App Shell | `apps/web/src/styles/`, shared primitives, responsive Desktop/Tablet/Mobile shell elevating `/live` | `apps/web/test/*` green + responsive overflow (`1440`..`360`) + theme toggle tested |
| **`P46`** | Phase 5: Public Website Redesign & SEO | Public routes, lens hero, honest Industry & Task Pack pages, `noindex` on private routes | Responsive + accessibility + SEO meta verification; zero fabricated claims |
| **`P47`** | Phase 6: Live Analysis Frontend & Session UX | `/live` launch, camera/pack setup, preflight, central stage, Focus mode, telemetry strip, timeline | UI state machine, keyboard/screen-reader `aria-live`, labelled test events only before `P48`–`P50` |
| **`P48`** | Phase 7: Camera Frame Scheduler & Bounded Ingestion | `packages/camera-runtime` (or `apps/web/src/live/`), `rVFC`, `maxQueue=1`, bitmap disposal | Zero leak under slow worker, safe teardown on unmount/`pagehide`, `P24` still/clip green |
| **`P49`** | Phase 8: Live Inference Vertical Slice (`POC-06`) | `TaskPackManifestSchema.live` (`packages/api-contracts`), persistent Python live stream loop sharing `pipeline.py` | First non-clinical pack (`baseline-inspection`, then `particle-inspection`) runs continuous live inference w/ batch parity |
| **`P50`** | Phase 9: Tracking, Temporal & Metrics (`POC-07`) | Python MIT ByteTrack-style tracker, counting semantics, live quality/abstention gates, calibration guard | Stationary vs flow count-accuracy suite + zero-calibration `px` enforcement pass |
| **`P51`** | Phase 10: Live Control Plane, Events & Offline Sync | **`0022_live_analysis_sessions.sql`**, Fastify live REST + `/media/ws` + `/events/ws`, `P15` snapshot promotion, IndexedDB outbox | Full pause/resume/stop, `?after_seq` reconnect, `heavy_compute_slot_0` arbitration, `restore-verify.sh` passes |
| **`P52`** | Phase 11: Mobile-to-Workstation Live Streaming | Companion `/pair` live stream, `devtok_` stream auth, instant `DELETE /devices/:id` kill `4003` | Physical LAN phone test (`BLOCKED_BY_EXTERNAL_INPUT` fallback documented if absent) + token revocation E2E |
| **`P53`** | Phase 12: Harmonise Secondary Batch Analysis | Batch upload, video sampling, P15 progress, Task Pack config, review/export UI on shared contracts | All `P04`–`P40` batch/particle regression tests pass in Light + Dark |
| **`P54`** | Phase 13: Complete PWA Workflow Redesign | All Part 8 PWA screens (`Projects`, `Media`, `Quality`, `Datasets`, `Annotate`, `Models`, `Calibration`, `Reports`, `Settings`, `Notifications`) | 100% route inventory match; RBAC, responsive & dual-theme checks pass |
| **`P55`** | Phase 14: Complete Admin Console | Dedicated `/admin/*` UI + strictly scoped RBAC endpoints (`live-sessions`, users/projects/workers/audit) | Server-side owner/admin enforcement + audit tests; unbuilt items never mocked |
| **`P56`** | Phase 15: Visual, Motion & Asset QA | Screen-by-screen screenshots (`1440`..`360` Light+Dark), reduced motion, contrast | Visual sign-off across entire screen index |
| **`P57`** | Phase 16: Full Regression, Soak (`POC-08`) & Release | 5/15/30-min soak, cross-browser matrix, `just check && just security-full`, backup/restore | Section 10 final qualification classifying every item honestly (`PASS`/`FAIL`/`NOT TESTED`/`BLOCKED`) |
