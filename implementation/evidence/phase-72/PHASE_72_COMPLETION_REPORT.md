# Phase 72 Completion Report — Export Provenance Parity Fixes + Live Admin Governance & Supply-Chain Status

**Phase ID:** `P72`  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires project-owner sign-off; did NOT start `P73`)*  
**Evidence Tier:** Tier 0 Software / RBAC / Export Provenance / Conformance Verification. **Tier 2 Physical Specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`): `BLOCKED_BY_EXTERNAL_INPUT` · Extended `15`/`30`-min Soaks: `NOT TESTED` · Agriculture & Civil Domains: `DEFERRED`.**

---

## 1. Part A — Verified `P65` / `P68` Export Provenance Fixes

- Confirmed zero `TODO`/`FIXME`/`XXX`/`HACK`/`console.log(` markers across `apps/web/src`, `apps/api/src`, and `services/vision_worker`.
- Fixed missing `P65`/`P68` mode and verification provenance in CSV, HTML, and PDF exports:
  - [provenance.service.ts](../../../apps/api/src/modules/reviews/provenance.service.ts): Added `scoring_mode`, `glare_suppressed_fraction` (Manufacturing), `segmentation_mode`, `polarity_used`, and `calibration_verified` (Microscopy) to `renderCsvReport` `result_metric` rows and `renderHtmlReport` domain summaries.
  - [export-pdf.ts](../../../apps/api/src/modules/reviews/export-pdf.ts): Emitted `Mode & Verification:` line preserving those exact fields in PDF reports.
  - [export-render.test.ts](../../../apps/api/test/export-render.test.ts): Added assertions across CSV, HTML, and PDF for all new provenance fields.

---

## 2. Part B — Delivered `P72`: Live Admin Governance, Task Packs & Supply-Chain Status

- **Contract:** Added `AdminGovernanceTaskPackEntrySchema` and `AdminGovernanceStatusResponseSchema` in [admin.ts](../../../packages/api-contracts/src/admin.ts).
- **API Route:** Added owner/admin-only `GET /api/v1/admin/governance-status` in [admin.routes.ts](../../../apps/api/src/modules/admin/admin.routes.ts) (`401`/`403` enforced) computing live PostgreSQL `schema_migrations` count, all top-level + nested `versions/` Task Pack manifests, licences & restricted-licence flags, `docs/release/SBOM.cdx.json` version/component/restricted counts, and honest `data/external/physical_specimens/` `p63_b_status`.
- **Web Client & Admin UI:** Added `getAdminGovernanceStatus()` in [api.ts](../../../apps/web/src/lib/api.ts) and rendered **"Platform Governance, Task Packs & Supply Chain"** (`admin-governance-status-card`) inside `AdminOverviewPage` in [AdminConsolePages.tsx](../../../apps/web/src/admin/AdminConsolePages.tsx) using existing design-system primitives (`Card`, `SectionHeading`, `StatusPill`, `cip-table`).
- **Integration Test:** Extended [p55-admin-console.integration.test.ts](../../../apps/api/test/p55-admin-console.integration.test.ts) verifying `403` for non-admin roles and live `200` payload (`22` migrations, `6` packs / `8` manifests, `347` SBOM components, `0` restricted, `p63_b_status = "BLOCKED_BY_EXTERNAL_INPUT"`).

---

## 3. Section 10 Classification Matrix

| Requirement / Gate | Classification | Verified Evidence |
| --- | --- | --- |
| Part A CSV/HTML/PDF `scoring_mode`, `glare_suppressed_fraction`, `segmentation_mode`, `polarity_used`, `calibration_verified` | **PASS** | `export-render.test.ts` |
| `GET /api/v1/admin/governance-status` (`403` RBAC + live DB/manifest/SBOM read) | **PASS** | `p55-admin-console.integration.test.ts` |
| `AdminOverviewPage` live governance card wiring | **PASS** | `pnpm build`, `typecheck`, `apps/web` tests |
| Full CI (`just check`), security (`just security-full`) & conformance (`just conformance`) | **PASS** | Verified post-final-edit (exit code `0`) |
| `15` / `30`-minute extended continuous soak | **NOT TESTED** | Out of scope; `5`-min & `90 s` soaks verified previously |
| Tier 2 physical specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) & physical phones | **BLOCKED_BY_EXTERNAL_INPUT** | Awaiting calibrated physical captures & devices |
| Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs | **DEFERRED** | Kept deferred per `P64` roadmap |
