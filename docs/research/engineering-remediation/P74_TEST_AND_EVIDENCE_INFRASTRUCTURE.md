# P74 Remediation Test, Fixture, Baseline & Recovery Infrastructure

**Phase ID:** `P74` *(adapted from Master Prompt proposed `P71`)*  
**Baseline Commit:** `2e356ed16e8ab0bd489b0390c9298a36fb557dc5` (`main`)  
**Date:** `2026-12-19`  
**Host Environment:** Apple M5, `16 GiB` unified RAM (`17,179,869,184` B), macOS (`zsh`), Node `v26.7.0`, pnpm `11.22.0`, Python `3.12.14`, PostgreSQL `17.10`, ffmpeg `9.0.1`.

---

## 1. Remediation Test Index

| Layer | Suite / Script | Scope | Current Count |
| :--- | :--- | :--- | :--- |
| Contracts | `packages/api-contracts` (`vitest`) | TypeBox contracts & schemas | `1` file / `24` tests |
| Web Unit/UI | `apps/web/test/*` (`vitest`) | Shell, live UX, scheduler, batch, admin, design system, advisor | `36` files / `97` tests |
| API Unit/Integration | `apps/api/test/*` (`vitest`, serial DB `fileParallelism: false`) | Auth, media, pairing, jobs, calibration, packs, training, live, admin, exports | `43` files / `103` tests |
| Python Unit/Integration | `tests/python/*` (`pytest`) | Worker, CV, calibration, training, P36–P39, live tracking/soak, P58–P70 | `116` tests |
| Conformance | `scripts/qa/verify_repo_conformance.py` | Migrations (`22`), manifests (`8`), SBOM (`347`), links (`0` broken), `PHASE_STATUS` (`74` rows), shell syntax (`2`) | `ok: true` locally (`REM-CI-01` in fresh CI) |
| Visual / Full-Stack QA | `scripts/qa/visual-qa-p56.mjs`, `scripts/qa/live-fullstack-e2e-p57.mjs` | 6-viewport Light/Dark CDP QA, live fake-camera E2E | On-demand |
| Security | `just security-full` | `gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit`, `pip-audit` | `0` leaks / `0` CVEs |
| **P74 Reproductions** | `scripts/qa/reproduce_p74_findings.py`, `scripts/qa/reproduce_p74_node_findings.mjs` | Read-only deterministic reproductions of `REM-04`..`REM-09`, `REM-11`, `REM-13a`, `REM-CI-01` | **`10/10` reproduced** |

---

## 2. Test Fixture & Dataset Inventory

| Tier | Location / Artifact | Licence / Provenance | Git Status |
| :--- | :--- | :--- | :--- |
| Tier 0 (synthetic) | Generated in-memory / temp dirs by Vitest, Pytest, `synthetic_video_gt.py` | Repo MIT | Code tracked; outputs ephemeral |
| Tier 1 (public, local) | `data/external/` — Zenodo SEM `23498332` (`32` imgs), Zenodo MAHLI `12572878` (`8` imgs + `8` CSVs), Amazon VisA subset (`candle`, `capsules`, `2,004` files) | `CC BY 4.0` (verified manifests in `data/manifests/datasets/`) | Git-ignored |
| Tier 1 (partial cache) | `data/external/` — Remaining Amazon VisA archive (`478,674,944 / 1,929,840,640` B resumable) | `CC BY 4.0` | Git-ignored |
| Tier 1 (blocked external) | GRAIN V1.0, Barchan v1/v2, Strathclyde PVM | Cloudflare challenge (`BLOCKED_BY_EXTERNAL_INPUT`) | Not downloaded |
| Tier 2 (physical) | Physical specimens, ChArUco board, caliper/sieve ground truth (`P63-B`) | Pending owner captures (`BLOCKED_BY_EXTERNAL_INPUT`) | Templates in `data/templates/p63/` |

---

## 3. Reproducible Baseline Run & Performance Snapshot (`2026-12-19`)

All baseline checks were executed unmodified against `2e356ed16e8ab0bd489b0390c9298a36fb557dc5`:

| Command | Exit Code | Key Output / Timing |
| :--- | :--- | :--- |
| `pg_isready -h 127.0.0.1 -p 5432` | `0` | `accepting connections` |
| `just conformance` | `0` | `ok: true`, `22` migrations, `8` manifests, `347` SBOM components, `74` phase rows, `2` shell scripts, `0` broken links |
| `pnpm lint` (`biome check .`) | `0` | `355` files in `223ms` |
| `pnpm -r build` | `0` | `api-contracts` `767ms`, `web` `4.5s` (`vite` `846ms`), `api` `2.7s` |
| `pnpm -r typecheck` | `0` | `api-contracts` `606ms`, `web` + `api` `0` errors |
| `pnpm test` (`api-contracts` / `web` / `api`) | `0` | `24` (`api-contracts`) + `97` (`36` files, `1.53s`) + `103` (`43` files, `101.33s`) |
| `just test-py` (`ruff`/`pyright`/`pytest`) | `0` | `72` formatted, `0` pyright errors, **`116` passed in `13.37s`** |
| `just security-full` | `0` | `gitleaks` `75` commits `0` leaks (`684ms`), `osv-scanner` `283` npm + `65` uv `0` issues, `pnpm audit --prod` `0`, `bandit` `0`, `pip-audit` `0` |
| `.venv/bin/python scripts/qa/reproduce_p74_findings.py` | `0` | `6/6` reproduced (`REM-04`, `REM-05`, `REM-06`, `REM-07`, `REM-08`, `REM-CI-01`) |
| `node scripts/qa/reproduce_p74_node_findings.mjs` | `0` | `4/4` reproduced (`REM-09`, `REM-09-zero-len`, `REM-11`, `REM-13a`) |
| GitHub Actions `50463030784` (`main` `2e356ed`) | `failure` | `node-and-postgres` `success`, `python-and-security` `failure` (`REM-CI-01`) |

**Prior Measured M5 Resource Reference (unchanged; not re-run in `P74`):**
- `P57` 5-min live soak (`poc08-soak-results.json`): `300.0 s`, `3000/3000` frames, `152.12 MiB` steady RSS, `0.0 MB/min` slope, `1.004` thermal drift.
- `P67` 90 s cross-pack soak: `900/900` frames, `161.23 -> 182.41 MiB`, `slope=+3.027 MiB/min`, `drift=1.0093`.
- `15`-min and `30`-min extended live soaks remain `NOT_TESTED` (planned for `P81`/`P83`).

---

## 4. Failure & Recovery Test Matrix (Planned Coverage by Remediation Phase)

| Failure Scenario | Current Automated Coverage | Target Remediation Phase |
| :--- | :--- | :--- |
| Concurrent `POST /uploads/:id/finalize` | None (`REM-01`) | `P75` |
| Chunk PUT overlapping finalize / corrupt retry | None (`REM-02`) | `P75` |
| Concurrent identical-bytes duplicate upload | None (`REM-03`) | `P75` |
| Concurrent `client_request_id` job creation (`23505`) | None (`REM-13a`) | `P75` |
| Concurrent queue-limit burst (`createJob` / `retryJob`) | None (`REM-13b`) | `P75` |
| Disk full / orphan temp chunk / stuck `finalizing` recovery | Partial (`p30` restart/resume only) | `P75` |
| Large worker download without full RAM buffering / bad SHA-256 / truncated stream | None (`REM-04`) | `P76` |
| Worker killed / lease lost / disk quota breach during download | None (`REM-04`) | `P76` |
| Memory-bounded dataset loading / val / streaming SHA-256 / resume | Smoke only (`REM-05`) | `P77` |
| Deliberate spatial/P37/MobileNetV3 parity mismatch & missing ref | None (`REM-06`) | `P78` |
| Equal-count wrong-box / wrong-class / mask IoU / AR / empty GT fixtures | Vacuous (`REM-07`) | `P79` |
| Anomaly score vs probability / regression conformal coverage / val-only calibration | None (`REM-08`) | `P80` |
| Oversized/zero/truncated TCP worker response, hang timeout, WS `maxPayload` | None (`REM-09`) | `P81` |
| `MediaRecorder` byte cap, background tab, stop error cleanup, `15`-min soak | Static string only (`REM-10`) | `P81` |
| Restricted/unknown SPDX licence rejection & non-zero SBOM exit | `AGPL`/`ultralytics` only (`REM-11`) | `P82` |
| Full E2E + DB backup/restore + `15`/`30`-min soak + release qualification | `P57`/`P70` baselines | `P83` |

---

## 5. Consistent Phase Evidence Template (`P74`–`P83`)

Every completion report under `implementation/evidence/phase-XX/PHASE_XX_COMPLETION_REPORT.md` uses the 16-item structure defined in Master Prompt Part 3 §5:

1. Phase objective
2. Baseline commit and environment
3. Previous behaviour and reproduced defects
4. Root-cause analysis
5. Architecture/design decisions
6. Files changed
7. Database migrations and compatibility
8. Security and privacy review
9. Scientific-integrity implications
10. Tests and exact command results
11. Performance and resource results
12. Regression matrix
13. Known limitations
14. Acceptance classification (`PASS` / `FAIL` / `NOT_TESTED` / `BLOCKED_BY_EXTERNAL_INPUT` / `DEFERRED` / `REJECTED` / `NEEDS_OWNER_APPROVAL`)
15. Rollback and recovery procedure
16. Recommended next phase
