# Phase 70 Completion Report — Full `P00`–`P69` Audit Fixes + `v0.3.0` Release Qualification, Clean SBOM & Conformance Gate

**Phase ID:** `P70`  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires project-owner sign-off; did NOT start `P71`)*  
**Evidence Tier:** Tier 0 Software / Security / Governance / Backup-Restore Verification + Reconciled Tier 1 Benchmarks. **Tier 2 Physical Specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`): `BLOCKED_BY_EXTERNAL_INPUT` · Extended `15`/`30`-min Soaks: `NOT TESTED` · Agriculture & Civil Domains: `DEFERRED`.**

---

## 1. Part A — Full `P00`–`P69` Audit & Verified Fixes

Conducted automated and dual-subagent read-only audits across `P00`–`P40` and `P41`–`P69`, confirming zero `schema.ts` ↔ `0001..0022` SQL drift (`61` app / `62` DB tables), zero missing static routes (`64` routes), zero broken markdown links, and zero dead stubs — while catching and fixing these real defects:

1. **Security & Runtime Integrity:**
   - [calibration.py](../../../services/vision_worker/calibration.py) & [live_inference.py](../../../services/vision_worker/live_inference.py): Added `require_server_flag: bool = False` to `validate_runtime_calibration_payload` and enforced `require_server_flag=(calibration is None)` in `live_inference.py` so untrusted `raw_params["calibration"]` without `calibration_verified_server: True` is refused without breaking direct Python unit-test callers.
   - [live.routes.ts](../../../apps/api/src/modules/live/live.routes.ts): Added periodic `10 s` `resolveVerifiedCalibration` refresh mid-session and preserved existing `cfgParams.live_tracking` keys instead of clobbering them.
   - [live_inference.py](../../../services/vision_worker/live_inference.py): Updated `extra_summary["capture_quality_verdict"]` to `"abstained_quality_fail"` when `evaluate_live_quality_gate` triggers abstention.
   - [export-overlay-png.ts](../../../apps/api/src/modules/reviews/export-overlay-png.ts): Scaled bounding-box coordinates when clamping `> 1200×900` and fixed `x0`/`y0`/`x1`/`y1` off-by-one scanline buffer overwrite.
2. **UI, Contrast, Parity & Copy Fixes:**
   - [JobsQueuePanel.tsx](../../../apps/web/src/jobs/JobsQueuePanel.tsx): Removed duplicated `batch-video-sampling-panel` JSX block and replaced inline `#FAFBF8` spotlight background with `var(--cip-surface-soft)` for dark-mode contrast.
   - [ReviewExportPanel.tsx](../../../apps/web/src/reviews/ReviewExportPanel.tsx): Removed duplicated primary/verdict fact tiles inside `.rv-model-facts` and added `loadingResults` loading state.
   - [VisualCanvasViewer.tsx](../../../apps/web/src/components/VisualCanvasViewer.tsx): Deduplicated `items[]` vs top-level `features`/`defect_candidates` overlays by `tone:id:bbox` key.
   - [batchAnalysisHelpers.ts](../../../apps/web/src/jobs/batchAnalysisHelpers.ts): Fixed manifest parsing for `live.cadence.max_fps` and `supportsCalibration` (`requirements.calibration` / `parameters_schema.properties`).
   - [TaskPackAdvisorPanel.tsx](../../../apps/web/src/jobs/TaskPackAdvisorPanel.tsx): Replaced lexicographic `localeCompare` with numeric semver-tuple sorting.
   - [liveSessionMachine.ts](../../../apps/web/src/live/liveSessionMachine.ts), [liveStreamClient.ts](../../../apps/web/src/live/liveStreamClient.ts), [LiveOverlayCanvas.tsx](../../../apps/web/src/live/LiveOverlayCanvas.tsx), [LiveAnalysisStudioPage.tsx](../../../apps/web/src/live/LiveAnalysisStudioPage.tsx): Added `diameterUm`, `areaUm2`, and `calibrationVerified` parity, fixed hardcoded `@0.1.0` display tags to use `taskPackVersion`, and renamed `'awaiting_p49_stream'` to `'awaiting_stream'`.
   - [MobileLiveStreamPanel.tsx](../../../apps/web/src/devices/MobileLiveStreamPanel.tsx): Surfaced active `P65`–`P69` telemetry fields (`anomalyScore`, `glareSuppressedFraction`, `scoringMode`, `segmentationMode`, `morphologyFeatureCount`, `D50`, `captureQualityVerdict`, `calibrationVerified`) in the mobile status card.
   - [styles.css](../../../apps/web/src/styles.css): Fixed `.wipe-corner-tag` dark-mode white-on-white contrast using `var(--cip-surface-glass)` + `var(--cip-text-primary)`.
   - [PublicPages.tsx](../../../apps/web/src/public/PublicPages.tsx) & [publicCatalogData.ts](../../../apps/web/src/public/publicCatalogData.ts): Added `'manufacturing'` filter pill, searched `adapter` and `domain`, replaced stale `"four"`/`"Five"` pack counts with `6`.
   - Removed raw markdown backticks from prose in [PublicShared.tsx](../../../apps/web/src/public/PublicShared.tsx), [HelpDiagnosticsPage.tsx](../../../apps/web/src/governance/HelpDiagnosticsPage.tsx), [StudioShell.tsx](../../../apps/web/src/studio/StudioShell.tsx), and [NotificationsCenterPage.tsx](../../../apps/web/src/governance/NotificationsCenterPage.tsx).
3. **Clean-Install & Documentation Reconciliation:**
   - [install-and-verify.sh](../../../scripts/release/install-and-verify.sh): Added `ffmpeg`/`ffprobe`/`pg_isready` checks and automatic fresh 32-byte hex `SESSION_SECRET` generation (`chmod 600 .env`) when bootstrapping `.env` from `.env.example`.
   - Reconciled [README.md](../../../README.md), [RISK_REGISTER.md](../../risks/RISK_REGISTER.md), [INSTALLATION_AND_UPGRADE_GUIDE.md](../../../docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md), and [PHASE_STATUS.md](../../status/PHASE_STATUS.md) header (`P00`–`P70`).

---

## 2. Part B — Delivered `P70` Release Qualification (`v0.3.0`)

- **Lockfile-Accurate CycloneDX 1.5 SBOM & Licence Audit:** Rewrote [generate-sbom-and-licences.mjs](../../../scripts/release/generate-sbom-and-licences.mjs) to parse `pnpm-lock.yaml` (eliminating `14` orphaned `node_modules/.pnpm` entries incl. stale `drizzle-orm@0.41.0` & `vitest@3.2.7`), scan all `8` Task Pack manifests (incl. nested `versions/0.2.0/pack.json`), prefer `License-Expression`/non-boilerplate `License`/`Classifier` (fixing `scikit-image@0.26.0` from `"Files: *"` → `BSD License`), tighten GPL/AGPL/NC regex, and regenerate [SBOM.cdx.json](../../../docs/release/SBOM.cdx.json) (`347` components: `283` npm, `64` PyPI, `0` restricted) and [LICENCE_AUDIT.md](../../../docs/release/LICENCE_AUDIT.md).
- **Release Notes:** Published [RELEASE_NOTES_v0.3.0.md](../../../docs/release/RELEASE_NOTES_v0.3.0.md).
- **Automated Conformance Gate:** Added [verify_repo_conformance.py](../../../scripts/qa/verify_repo_conformance.py) and [test_p70_conformance_and_sbom.py](../../../tests/python/test_p70_conformance_and_sbom.py) permanently enforcing sequential migrations, `8/8` MIT Task Pack parity, SBOM hygiene, zero broken markdown links, zero `awaiting_p49_stream` strings, and contiguous `PHASE_STATUS.md` rows.
- **Database Backup / Restore Drill:** Executed `scripts/release/upgrade.sh --cleanup-backup` (verified `62` tables restored, `22/22` migrations).

---

## 3. Section 10 Classification Matrix

| Requirement / Gate | Classification | Verified Evidence |
| --- | --- | --- |
| Full `P00`–`P69` audit & verified fixes (security, UI, parity, scripts, docs) | **PASS** | `verify_repo_conformance.py` (`ok = true`), `just check` |
| Lockfile-accurate `SBOM.cdx.json` (`347` components, `0` restricted, `0` orphaned) | **PASS** | `test_p70_conformance_and_sbom.py`, `LICENCE_AUDIT.md` |
| PostgreSQL 17 backup/restore drill (`upgrade.sh --cleanup-backup`) | **PASS** | Exit code `0`, `62` tables, `22` migrations |
| Full CI checks (`just check`) & security scans (`just security-full`) | **PASS** | Verified post-final-edit (exit code `0`) |
| `15` / `30`-minute extended continuous soak | **NOT TESTED** | Out of scope; `5`-min & `90 s` soaks verified previously |
| Tier 2 physical specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) & physical phones | **BLOCKED_BY_EXTERNAL_INPUT** | Awaiting calibrated physical captures & devices |
| Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs | **DEFERRED** | Kept deferred per `P64` roadmap |
