# Release Notes — Camera Intelligence Platform `v0.3.0` (`P00`–`P70`)

**Status:** `READY_FOR_REVIEW` *(owner sign-off required before marking `ACCEPTED` or tagging a final release)*  
**Hardware Target:** Apple Silicon MacBook Air M5, 16 GB unified memory, 512 GB SSD · **Mandatory Budget:** ₹0 / $0 local-first

---

## 1. Highlights Since `v0.2.0` (`P58`–`P70`)

- **Public-Data Governance & Benchmarks (`P58`–`P61`):** Verified `CC BY 4.0` Zenodo SEM (`10.5281/zenodo.23498332`), Optical MAHLI (`10.5281/zenodo.12572878`), and Amazon VisA (`capsules`, `candle`) subsets (git-ignored under `data/external/`). Improved particle inspection (`HC2` `Det F1` `6.2×`, `HC1` `3.1×`), CenterNet-style grid detector (`Test F1 0.0645 → 0.7500`), and live tracking/soak qualification.
- **Manufacturing Surface Inspection (`P62`, `P65`):** Added immutable `v0.1.0` (`opencv_surface_anomaly`) and `v0.2.0` (`opencv_surface_coreset_v2`: surgical specular glare suppression + `16×16` normal patch coreset, lifting VisA `capsules` Hybrid AUROC `0.7124 → 0.7492` & Pixel Dice `5.2×`).
- **Microscopy & Materials Lab Morphology (`P66`, `P68`):** Added strictly non-clinical `v0.1.0` (`opencv_microscopy_morphology`) and `v0.2.0` (`opencv_microscopy_morphology_v2`: shading-resistant illumination flattening, hole filling, dynamic-range CLAHE gating, `stage_micrometer_verified` gating). Benchmarked on SEM `HC2` (`MAE 614.0 → 20.0`, `Det F1 0.0738 → 0.5047`) and vignetted brightfield (`F1 0.5882 → 1.000`), preserving `v0.1.0` rollback for dense touching spheres (`HC1-02n`).
- **Cross-Pack Stability, Physical Readiness & Roadmap (`P63`, `P64`, `P67`):** `P63-A` capture SOP, custody templates (incl. `microscopy_morphology_ground_truth.template.csv`), and independent GT harness `READY`; `90.03 s` cross-pack TCP live soak (`900/900` frames, `0` errors, `1.0093` thermal drift).
- **Capture Suitability Advisor & Read-Only A/B Version Comparison (`P69`):** Pure OpenCV/NumPy image-physics advisor (`frame_advisor.py`) + authenticated API (`POST /api/v1/projects/:projectId/task-packs/{advise,compare-versions}`) + `TaskPackAdvisorPanel.tsx` (`14/14` empirical winner match across paired SEM `HC2`/`HC1`; honest `VisA_candle` colorfulness limitation documented).
- **Full `P00`–`P69` Audit Fixes & Release Hardening (`P70`):**
  - Added `require_server_flag=True` enforcement on untrusted `raw_params["calibration"]` (`calibration.py` + `live_inference.py`), periodic WS calibration re-check + `live_tracking` merge (`live.routes.ts`), abstention verdict update (`live_inference.py`), and fallback Overlay PNG bounds/scaling (`export-overlay-png.ts`).
  - Removed duplicated video sampling & review summary blocks (`JobsQueuePanel.tsx`, `ReviewExportPanel.tsx`), fixed `.wipe-corner-tag` and spotlight card dark-mode contrast, added `diameterUm`/`areaUm2`/`calibrationVerified`/`segmentationMode`/`polarityUsed` live parity, added mobile multi-version pinning & telemetry, fixed `batchAnalysisHelpers.ts` manifest keys, fixed cold-start `listTaskPackVersions()`, and cleaned raw markdown backticks & public catalog filter/counts.
  - Fixed `install-and-verify.sh` clean-checkout `.env` `SESSION_SECRET` generation + `ffmpeg`/`ffprobe`/`pg_isready` checks.
  - Rebuilt `generate-sbom-and-licences.mjs` to parse `pnpm-lock.yaml`, audit all `8` Task Pack manifests (incl. `0.2.0`), fix `scikit-image` licence parsing, tighten GPL/AGPL/NC detection, and regenerate clean **`docs/release/SBOM.cdx.json`** (`347` components: `283` npm, `64` PyPI, `0` restricted, `0` orphaned stale packages).
  - Added automated `P00`–`P70` conformance gate (`scripts/qa/verify_repo_conformance.py`).

---

## 2. Explicit Scope Exclusions & Known Limitations

- **Tier 2 Physical Specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`):** **`BLOCKED_BY_EXTERNAL_INPUT`** — real calibrated physical captures and independent reference instruments are still pending.
- **Extended `15` / `30`-Minute Continuous Soaks:** **`NOT TESTED`** (`5`-min single-pack & `90 s` cross-pack soaks verified).
- **Agriculture (`2.70`) & Civil Engineering (`2.49`) Task Packs:** **`DEFERRED`** per `P64` roadmap.
- **Physical Mobile Device / Safari Webcam Runs:** **`BLOCKED_BY_EXTERNAL_INPUT`**.
