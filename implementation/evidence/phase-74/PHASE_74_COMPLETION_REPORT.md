# Phase 74 Completion Report — Repository Re-Baseline, Defect Reproduction & Development Governance (`Repo Phase P74` ← Master Prompt Proposed `P71`)

**Phase ID:** `P74` *(adapted from Master Prompt proposed `P71` because `P71`–`P73` were already reserved and committed on `main` at `2e356ed`; zero prior history renumbered or overwritten)*  
**Status:** **`READY_FOR_REVIEW`** *(not `ACCEPTED`; requires explicit human project-owner sign-off; did NOT start `P75`)*  
**Evidence Tier:** Tier 0 Software / Static Audit / Deterministic Defect Reproduction / CI & Governance Baseline.

---

## 1. Phase Objective

Establish a verified, line-numbered baseline for the 10-phase Engineering Remediation Programme (`P74`–`P83`, adapted from Master Prompt `P71`–`P80`), reproduce the 13 audit findings plus any live CI failures without modifying production code, document branch-protection status, and establish the remediation test, fixture, baseline, and evidence infrastructure.

## 2. Baseline Commit and Environment

- **Repository:** `rik9922/Game_Changer`
- **Branch / HEAD:** `main` @ `2e356ed16e8ab0bd489b0390c9298a36fb557dc5` (matches `origin/main`; clean working tree before `P74`)
- **Prior Prompt Reference SHA:** `6a686b39641de434e2e37e0f305856bbbbd53dc4` (`2e356ed` is directly ahead of `6a686b3`)
- **Environment:** Apple M5 (`16 GiB` unified RAM), macOS (`zsh`), Node `v26.7.0`, pnpm `11.22.0`, Python `3.12.14`, PostgreSQL `17.10`, ffmpeg `9.0.1`
- **Phase Tracker at Baseline:** `74` rows (`P00`–`P28` `ACCEPTED`, `P29`–`P73` `READY_FOR_REVIEW`)

## 3. Previous Behaviour and Reproduced Defects

All **13 minimum findings** (`REM-01`..`REM-13`) plus **1 live CI regression** (`REM-CI-01`) were confirmed with exact file paths and line numbers in [P74_REMEDIATION_FINDING_REGISTER.md](../../../docs/research/engineering-remediation/P74_REMEDIATION_FINDING_REGISTER.md):

- **10/10 automated deterministic reproductions passed (`exit 0`):**
  - `scripts/qa/reproduce_p74_findings.py` (`6/6`): `REM-04` (`4 MiB` download → `8.5 MiB` peak traced Python RAM, `2.03×`), `REM-05` (`3` eager augmentation copies, `451,584 B`/sample), `REM-06` (`ref_probs = None`, non-blocking spatial/P37 parity), `REM-07` (`accuracy = 1.0` / `0` failures for disjoint wrong-class boxes; `macro_f1 = 0.0` vs `per_class['A']['ap_50'] = 1.0`), `REM-08` (`accuracy = 1.0` with wide `residual_std = 50.0`, flat risk-coverage `[1.0, 1.0, 1.0, 1.0]`, anomaly sigmoid floor `0.5`), `REM-CI-01` (`git check-ignore -q data/external` fails `rc=1` when directory absent vs `rc=0` with trailing slash).
  - `scripts/qa/reproduce_p74_node_findings.mjs` (`4/4`): `REM-09` (all 5 TCP/WS framing invariants), `REM-09-zero-len` (`Unexpected end of JSON input`), `REM-11` (`8/8` restricted/unknown licences bypassed `assertPermissiveLicence`), `REM-13a` (`DrizzleQueryError.code === null`, `cause.code === "23505"`).
- **Line-numbered code audits (no production edits or flaky barrier tests run in `P74`):** `REM-01`, `REM-02`, `REM-03`, `REM-10`, `REM-12`, `REM-13b`.

## 4. Root-Cause Analysis

Detailed per-finding root causes are documented in [P74_REMEDIATION_FINDING_REGISTER.md](../../../docs/research/engineering-remediation/P74_REMEDIATION_FINDING_REGISTER.md). Key systemic patterns:
1. Unlocked read-then-write transitions and missing DB uniqueness / advisory locks (`REM-01`–`REM-03`, `REM-13b`), plus `drizzle-orm@0.45.4` `DrizzleQueryError.cause` wrapping (`REM-13a`).
2. Eager in-memory buffering (`resp.content`, 3× augmentation, `float64` full-split `im2col`, `readFile`/`read_bytes`, unbounded `MediaRecorder` blobs) (`REM-04`, `REM-05`, `REM-10`).
3. Asymmetric validation gates (non-blocking spatial/P37 parity, missing TCP response bounds & WS `maxPayload`, denylist licence regex, trailing-slash CI probe) (`REM-06`, `REM-09`, `REM-11`, `REM-CI-01`).
4. Classification-shaped metric/score reuse for detection, segmentation, anomaly, and regression (`REM-07`, `REM-08`).

## 5. Architecture / Design Decisions

- **Adapted Phase Numbering (`P74`–`P83`):** Preserves committed `P71`–`P73` history untouched per Master Prompt Part 1 §3.
- **Strict Read-Only Re-Baseline:** Zero production source code, migrations, API contracts, or existing tests modified during `P74`.
- **Standalone Reproduction Scripts:** Placed under `scripts/qa/` so `just check` stays green while defects remain reproducibly provable for TDD in `P75`–`P82`.

## 6. Files Changed

- **Added:**
  - `docs/research/engineering-remediation/P74_REMEDIATION_FINDING_REGISTER.md`
  - `docs/research/engineering-remediation/P74_TEST_AND_EVIDENCE_INFRASTRUCTURE.md`
  - `scripts/qa/reproduce_p74_findings.py`
  - `scripts/qa/reproduce_p74_node_findings.mjs`
  - `implementation/evidence/phase-74/PHASE_74_COMPLETION_REPORT.md`
- **Modified:**
  - `implementation/status/PHASE_STATUS.md` *(header `P00`–`P74` + appended `P74` row only; `P00`–`P73` untouched)*
- **Production code / SQL / existing tests modified:** **None (`0` files).**

## 7. Database Migrations and Compatibility

None. Zero schema changes or migrations (`22` migrations / `62` tables unchanged).

## 8. Security and Privacy Review

- **Branch Protection (`main`):** Confirmed **unprotected** (`gh api .../branches/main/protection` → `HTTP 404`; `rulesets` → `[]`). Documented owner action required; no remote repository settings altered automatically.
- **Security Scans (`just security-full`):** `gitleaks` (`75` commits, `0` leaks), `osv-scanner` (`283` npm + `65` uv, `0` issues), `pnpm audit --prod` (`0` CVEs), `bandit` (`0`), `pip-audit` (`0`).
- **New Security Findings Tracked:** `REM-09` (DoS/OOM via unbounded TCP response / 100 MiB WS default), `REM-11` (licence denylist bypass), `REM-12` (inert `upload_token_hash`).

## 9. Scientific-Integrity Implications

Confirmed two critical scientific-integrity defects scheduled for remediation in `P79` and `P80`:
- `REM-07`: P38 evaluation accepts equal-count disjoint wrong-class detections as `accuracy = 1.0`.
- `REM-08`: Anomaly heuristic pseudo-probabilities are fed into Brier score; regression hard-codes `0.95` confidence with flat risk-coverage and `ModelStudioCharts` aliases `R²` as `"Test Accuracy"`.

No product accuracy claims were changed in `P74`.

## 10. Tests and Exact Command Results

| Command | Exit Code | Result |
| :--- | :--- | :--- |
| `pg_isready -h 127.0.0.1 -p 5432` | `0` | `accepting connections` |
| `just conformance` *(baseline)* | `0` | `ok: true` (`22` migs, `8` manifests, `347` SBOM, `74` rows, `0` broken links) |
| `just check` *(Biome, build, typecheck, Vitest, ruff, pyright, pytest, gitleaks)* | `0` | `355` Biome files; `24` (`api-contracts`) + `97` (`web`, `36` files) + `103` (`api`, `43` files) + `116` (`pytest`, `13.37s`); `0` pyright errors; `0` leaks |
| `just security-full` | `0` | `0` leaks, `0` CVEs (`osv-scanner`, `pnpm audit`, `bandit`, `pip-audit`) |
| `.venv/bin/python scripts/qa/reproduce_p74_findings.py` | `0` | `6/6` reproduced (`REM-04`..`REM-08`, `REM-CI-01`) |
| `node scripts/qa/reproduce_p74_node_findings.mjs` | `0` | `4/4` reproduced (`REM-09`, `REM-09-zero-len`, `REM-11`, `REM-13a`) |
| `gh run view 50463030784` (`2e356ed`) | `failure` | `node-and-postgres` `success`, `python-and-security` `failure` (`REM-CI-01`) |
| Post-`P74` `just conformance` | `0` | `ok: true` (`22` migs, `8` manifests, `347` SBOM, `75` rows, `2` shell scripts, `0` broken links) |
| New script lint/format (`biome`, `ruff`) | `0` | `reproduce_p74_node_findings.mjs` & `reproduce_p74_findings.py` clean |

## 11. Performance and Resource Results

- Baseline test suite times: `api-contracts` + `web` (`1.53s`), `api` (`101.33s` serial DB), `pytest` (`13.37s`).
- `REM-04` loopback probe: `4,194,304` B payload peaked at `8,505,948` B traced Python RAM (`2.03×`).
- `REM-05` single-sample augmentation probe: `150,528` B (`224×224×3`) → `451,584` B (`3×` eager copies).
- Extended `15`/`30`-min live soaks: `NOT_TESTED` (planned for `P81`/`P83`).

## 12. Regression Matrix

| Area | Status | Notes |
| :--- | :--- | :--- |
| `P00`–`P73` existing unit/integration/security tests | `PASS` | `just check` & `just security-full` exit `0` |
| Existing `PHASE_STATUS.md` rows `P00`–`P73` | `PASS` | Preserved verbatim |
| Remote GitHub Actions `python-and-security` on `2e356ed` | `FAIL` | Pre-existing `REM-CI-01` (fresh-checkout `git check-ignore`) |

## 13. Known Limitations

- Concurrent DB race harnesses for `REM-01`, `REM-02`, `REM-03`, and `REM-13b` are deferred to `P75` (to pair deterministically with the fixes and avoid flaky tests in `P74`).
- `REM-10` (`MediaRecorder` byte cap & tab throttling) is verified by source audit; browser harness execution deferred to `P81`.
- Tier 2 physical specimens (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) and physical mobile devices remain `BLOCKED_BY_EXTERNAL_INPUT`.
- Agriculture and Civil Engineering Task Packs remain `DEFERRED` per `P64`.

## 14. Acceptance Classification

| Criterion | Classification | Reason |
| :--- | :--- | :--- |
| Revalidate repo HEAD, `PHASE_STATUS.md`, CI runs, and `P71`–`P73` collision | `PASS` | Verified `2e356ed`, `74` rows, `P74`–`P83` mapping |
| All 13 minimum findings (+ `REM-CI-01`) documented with line numbers | `PASS` | Complete in `P74_REMEDIATION_FINDING_REGISTER.md` |
| Deterministic reproductions without weakening tests or editing prod code | `PASS` | `10/10` reproduced cleanly; `0` prod edits |
| Branch protection & rulesets status recorded | `PASS` | `HTTP 404` & `[]`; owner action documented |
| Remediation test/fixture/baseline/template infrastructure created | `PASS` | Complete in `P74_TEST_AND_EVIDENCE_INFRASTRUCTURE.md` |
| No prior phase history altered | `PASS` | `P00`–`P73` rows untouched |
| Remote GitHub `main` branch protection enabled | `NEEDS_OWNER_APPROVAL` | Requires repo-admin action |
| Fix `REM-01`..`REM-13` and `REM-CI-01` | `DEFERRED` | Scoped strictly to `P75`–`P82` (per `P74` stop rule) |
| Tier 2 physical specimen & mobile hardware validation | `BLOCKED_BY_EXTERNAL_INPUT` | Awaiting owner specimens/devices |
| `15`/`30`-minute extended live soaks | `NOT_TESTED` | Planned for `P81`/`P83` |

## 15. Rollback and Recovery Procedure

`P74` adds only documentation, standalone read-only scripts under `scripts/qa/`, and one appended row in `implementation/status/PHASE_STATUS.md`. Rollback requires only reverting those files (no DB or runtime state affected).

## 16. Recommended Next Phase

After human owner review and approval of `P74` (and optionally fixing the 1-line `REM-CI-01` `git check-ignore` trailing slash so `main` CI returns green), proceed to **`P75` (← Master Prompt proposed `P72`): Atomic Media Upload, Resumability, Finalisation Integrity & Job Idempotency/Queue Locks** (`REM-01`, `REM-02`, `REM-03`, `REM-12`, `REM-13`).
