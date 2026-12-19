# Phase 71 Completion Report — Remaining `P00`–`P70` Audit Fixes + Live Camera Frame Pre-Flight Suitability Advisory

**Phase ID:** `P71`  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires project-owner sign-off; did NOT start `P72`)*  
**Evidence Tier:** Tier 0 Software / API Security / Conformance Verification. **Tier 2 Physical Specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`): `BLOCKED_BY_EXTERNAL_INPUT` · Extended `15`/`30`-min Soaks: `NOT TESTED` · Agriculture & Civil Domains: `DEFERRED`.**

---

## 1. Part A — Verified Remaining `P00`–`P70` Audit Fixes

1. **Swallowed Fetch Errors & Pinned Parameter Forwarding (`JobsQueuePanel.tsx` / `TaskPackAdvisorPanel.tsx`):**
   - Surfaced `.catch()` errors on `getAnalysisResult()` and `listTaskPackVersions()` in [JobsQueuePanel.tsx](../../../apps/web/src/jobs/JobsQueuePanel.tsx) instead of silently resetting state.
   - Extracted `builtParameters` as a `useMemo` helper and forwarded it into [TaskPackAdvisorPanel.tsx](../../../apps/web/src/jobs/TaskPackAdvisorPanel.tsx) → `compareTaskPackVersionsForAsset()` so A/B comparisons honor pinned schema parameters (e.g., `background_polarity`, `stage_micrometer_um_per_px`).
2. **Live Quick-Start & Upgrade Version Propagation (`LiveAnalysisStudioPage.tsx`):**
   - Stored `taskPackVersion: defaultPack?.latest_version?.version ?? '0.1.0'` on quick-start `LiveSessionRecord` creation and forwarded `task_pack_version: rec.taskPackVersion ?? '0.1.0'` when upgrading an unbacked session via `createLiveSession()`.
3. **Public Task Pack Detail Versions (`PublicPages.tsx`):**
   - Updated `PublicTaskPackDetailPage` in [PublicPages.tsx](../../../apps/web/src/public/PublicPages.tsx) to render all `availableVersions` (`0.1.0, 0.2.0 (default 0.1.0)`).
4. **Operational Conformance Recipes & Extended Checks (`justfile` / `verify_repo_conformance.py`):**
   - Added `conformance`, `restore-verify`, and `release-upgrade` recipes to [justfile](../../../justfile).
   - Extended [verify_repo_conformance.py](../../../scripts/qa/verify_repo_conformance.py) with `bash -n scripts/release/*.sh` syntax checks and `git check-ignore` checks for `data/external` and `data/synthetic`.

---

## 2. Part B — Delivered `P71`: Live Camera Frame Pre-Flight Suitability Advisory

- **Contract:** Added `LiveFrameSuitabilityAdviseRequestSchema` (`image_base64` capped at `7_000_000` chars ≈ `5 MiB`) in [task-packs.ts](../../../packages/api-contracts/src/task-packs.ts).
- **API Route:** Added `POST /api/v1/projects/:projectId/live/advise-frame` in [task-packs.routes.ts](../../../apps/api/src/modules/task-packs/task-packs.routes.ts) enforcing auth (`401`), non-enumerating workspace isolation (`404`), `12 B..5 MiB` decoded size cap (`422`), and PNG/JPEG/WebP magic-byte validation (`422`), reusing `runFrameSuitabilityAdvisory()` (zero DB mutation, `evidence_type = "heuristic_capture_advisory"`).
- **Web Client & Live Studio UX:** Added `adviseLiveFrame()` in [api.ts](../../../apps/web/src/lib/api.ts) and a **"Check Frame Suitability"** button (`live-advise-frame-btn`) + compact inline advisory readout (`live-advisor-result`: verdict pill, sharpness, luminance, vignette Δ, glare %, suggested version) in [LiveAnalysisStudioPage.tsx](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx) without ever interrupting or auto-switching an active session.
- **Integration Tests:** Extended [p69-task-pack-advisor.integration.test.ts](../../../apps/api/test/p69-task-pack-advisor.integration.test.ts) covering `401`, cross-workspace `404`, invalid-magic-byte `422`, and live `200` advisory response.

---

## 3. Section 10 Classification Matrix

| Requirement / Gate | Classification | Verified Evidence |
| --- | --- | --- |
| Part A remaining fixes (error surfacing, compare params, live version upgrade, public versions, `justfile`, conformance script) | **PASS** | `just conformance`, `just check` |
| `POST /api/v1/projects/:projectId/live/advise-frame` (`401`/`404`/`422`/`200` magic-byte gated) | **PASS** | `p69-task-pack-advisor.integration.test.ts` |
| `LiveAnalysisStudioPage` "Check Frame Suitability" UI wiring | **PASS** | `pnpm build`, `typecheck`, `apps/web` tests |
| Full CI (`just check`), security (`just security-full`) & conformance (`just conformance`) | **PASS** | Verified post-final-edit (exit code `0`) |
| `15` / `30`-minute extended continuous soak | **NOT TESTED** | Deferred to release hardening |
| Tier 2 physical specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) & physical phones | **BLOCKED_BY_EXTERNAL_INPUT** | Awaiting calibrated physical captures & devices |
| Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs | **DEFERRED** | Kept deferred per `P64` roadmap |
