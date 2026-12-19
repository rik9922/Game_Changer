# Phase 69 — Capture Suitability & Task-Pack Version Advisor + Read-Only A/B Version Comparison

**Status:** `READY_FOR_REVIEW`  
**Advisor Engine:** [frame_advisor.py](../../../../services/vision_worker/frame_advisor.py) (`frame-advisor-0.1.0`)  
**Benchmark Driver:** [run_p69_advisor_benchmark.py](../../../../scripts/benchmarks/run_p69_advisor_benchmark.py)  
**Machine Evidence:** [p69_advisor_benchmark.json](../../../../implementation/evidence/phase-69/p69_advisor_benchmark.json) & [p69_advisor_per_image.csv](../../../../implementation/evidence/phase-69/p69_advisor_per_image.csv)

---

## 1. Evidence & Honesty Classification

- **Evidence Type:** `heuristic_capture_advisory` (zero learned weights, zero ground-truth leakage, zero paid APIs).
- **Tier 0 Engineering Verification:** Synthetic vignetted brightfield, high-glare surface, blurred frame, dark frame, and read-only side-by-side `compare_pack_versions` execution for both `microscopy-materials-morphology` and `manufacturing-surface-inspection`.
- **Tier 1 Public Benchmarks (`CC BY 4.0`, `n=84` images across `5` groups):** Zenodo SEM `HC2` (`n=12`), Zenodo SEM `HC1` (`n=4`), Optical `MAHLI` (`n=8`), VisA `capsules` (`n=30` sample: 15 Anomaly + 15 Normal), VisA `candle` (`n=30` sample: 15 Anomaly + 15 Normal).
- **Explicit Exclusions:** Tier 2 physical lab/factory specimens (`P63-B`) remain `BLOCKED_BY_EXTERNAL_INPUT`; `15`/`30`-min extended continuous soaks remain `NOT TESTED`; Agriculture (`2.70`) & Civil Engineering (`2.49`) remain `DEFERRED`.

---

## 2. Unsupervised Physics-Based Advisor Results (`n=84` Real Images)

| Dataset Group | Target Pack | `n` | Advised Versions | Verdicts | Mean FG / Dark Border | Mean Vignette Δ / Glare | Mean Colorfulness | `p50 / p95` (ms) |
| --- | --- | ---: | --- | --- | --- | --- | ---: | ---: |
| `SEM_HC2` | `microscopy-materials-morphology` | `12` | **`0.2.0`: 12** | `pass`: 11, `warning`: 1 | `0.0931` / `0.1785` | `-2.925` / `0.0075` | `0.0` | `36.49 / 56.69` |
| `SEM_HC1` | `microscopy-materials-morphology` | `4` | **`0.1.0`: 3**, `0.2.0`: 1 | `pass`: 4 | `0.3747` / `0.4972` | `-1.451` / `0.0067` | `0.0` | `26.84 / 31.4` |
| `Optical_MAHLI` | `microscopy-materials-morphology` | `8` | `0.2.0`: 6, `0.1.0`: 2 | `pass`: 6, `warning`: 2 | `0.4764` / `0.1059` | `10.775` / `0.0007` | `38.839` | `45.78 / 54.63` |
| `VisA_capsules` | `manufacturing-surface-inspection` | `30` | **`0.2.0`: 30** | `pass`: 14, `warning`: 16 | `0.5403` / `0.0008` | `-25.343` / `0.006` | `55.293` | `17.51 / 19.63` |
| `VisA_candle` | `manufacturing-surface-inspection` | `30` | `0.2.0`: 30 *(limitation)* | `warning`: 30 | `0.3541` / `0.9959` | `79.725` / `0.0` | `47.616` | `15.71 / 17.12` |

### Tier 0 Synthetic Checks & A/B Comparisons
- **Vignetted Brightfield:** `verdict = "warning"`, `vignette_delta = 71.521`, advised **`0.2.0`**. A/B comparison delta: `elapsed_ms_b_minus_a = -24.46`, `primary_count_b_minus_a = -2` (corner false positives eliminated), `abstention_changed = false`.
- **Glare Surface:** `verdict = "warning"`, `glare_fraction = 0.1434`, advised **`0.2.0`**. A/B comparison delta: `elapsed_ms_b_minus_a = +5.62`, `primary_count_b_minus_a = +2`, `abstention_changed = false`.
- **Blur & Dark Frames:** Both correctly flagged `verdict = "fail"` (`severe_blur_will_abstain`, `underexposed_dark_frame`).

### Honest Scientific Reading & Known Limitation
- On **Microscopy**, the unsupervised foreground-density rule cleanly separates sparse/moderate `SEM_HC2` (`12/12` → `0.2.0`, matching `P68`'s 6.8× F1 gain) from dense touching `SEM_HC1` (`3/4` → `0.1.0` rollback, matching `P68`'s recall trade-off — **`14/14` exact empirical winner match** across all paired SEM micrographs: `HC2` `11/11` → `0.2.0`, `HC1-04n` → `0.2.0`, `HC1-02n` & `HC1-05n` → `0.1.0`), while flagging `Optical_MAHLI` colorfulness (`38.839`) as low-confidence out-of-envelope.
- On **Manufacturing**, `VisA_capsules` (`30/30` → `0.2.0`) aligns with `P65`'s empirical AUROC gain (`0.7124 → 0.7492`). **Known Limitation on `VisA_candle`:** warm golden wax produces high Hasler-Susstrunk colorfulness (`47.616`) with `0.0%` glare, so the un-tuned `colorfulness >= 12.0` rule advises `0.2.0` even though `P65`/`P67` showed aligned monochrome-tray `candle` performs stronger with fixed-layout `P62 M3` / `v0.1.0`. Rather than overfitting a candle-specific threshold, `frame_advisor.py` remains **strictly advisory-only** and pairs directly with the one-click read-only **Compare v0.1.0 vs v0.2.0** table in `JobsQueuePanel.tsx`.

![Phase 69 Advisor Feature Space](../../../../implementation/evidence/phase-69/charts/p69_advisor_feature_space.png)

Full implementation inventory and test results are documented in [PHASE_69_COMPLETION_REPORT.md](../../../../implementation/evidence/phase-69/PHASE_69_COMPLETION_REPORT.md).
