# P64 Next Task Pack Recommendation & Multi-Phase Roadmap

- **Assessment Date:** `2026-12-19`
- **Decision Source:** [`p64_domain_decision_matrix.json`](../../../../implementation/evidence/phase-64/p64_domain_decision_matrix.json) & [`P64_DOMAIN_COMPARISON_AND_MARKET_RESEARCH.md`](P64_DOMAIN_COMPARISON_AND_MARKET_RESEARCH.md)

---

## 1. Explicit Prioritized Recommendation & Confidence

1. **Immediate Priority (`P65` — Deepen & Physically Qualify Manufacturing + Granular Bench QC):**
   - Execute **`P63-B`** physical holdout evaluation using [`P63_PHYSICAL_CAPTURE_SOP.md`](../../../validation/p63-physical-readiness/P63_PHYSICAL_CAPTURE_SOP.md) and [`run_p63_physical_validation_harness.py`](../../../../scripts/validation/run_p63_physical_validation_harness.py) as soon as owner physical samples arrive.
   - Upgrade [`manufacturing-surface-inspection`](../../../../task-packs/manufacturing-surface-inspection/pack.json) to `v0.2.0` (preserving immutable `v0.1.0`) with **translation-invariant patch coreset memory** + **glare-mask suppression** to close the verified `P62` VisA `capsules` unaligned-part gap (`0.7281` AUROC -> higher recall at `val_normal_q95` without raising normal FPR).
2. **First New Domain Task Pack (`P66` — After `P65` Gate):**
   - Build **`microscopy-materials-morphology@0.1.0`** targeting indoor stereomicroscope & bench lab crystal/powder/fiber morphology (reusing `P39`/`P60` `adaptive_bimodal_v2` + `shape_statistics` + `P34` stage-micrometer scale calibration, directly solving `ImageJ`/`MIPAR`'s lack of end-to-end camera custody & dataset provenance).
3. **Explicitly Deferred Domains:**
   - **Agriculture (`2.70`)** and **Civil Engineering (`2.49`)** stay **`DEFERRED`** until clean permissive datasets and domain-specific ground-truth fixtures exist; do not start speculative UI or model stubs for either domain.
4. **Confidence Assessment:**
   - **Technical, Licensing & Hardware Readiness Confidence:** **`High`** — verified directly via `P58`–`P63` artifacts (`16 GB` M5 CPU/ORT parity, `162.47 MiB` soak RSS, `0` security vulnerabilities, complete `P63-A` SOP & harness).
   - **Commercial Conversion Confidence:** **`Medium`** — cannot rise to `High` until `P63-B` real customer/bench specimens validate repeatable physical error bounds.

---

## 2. Capture & Independent Ground-Truth Plan

Every upcoming domain Pack MUST follow [`P63_PHYSICAL_CAPTURE_SOP.md`](../../../validation/p63-physical-readiness/P63_PHYSICAL_CAPTURE_SOP.md) and [`P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md`](../../../validation/p63-physical-readiness/P63_INDEPENDENT_GROUND_TRUTH_PROTOCOL.md):
- **Manufacturing (`P65`):** Stationary nadir bench rig (`20–35 cm`), diffused softbox/ring light (`glare_fraction < 0.15`), ChArUco/certified steel scale in focal plane, `>= 2` repeats per `specimen_id` sharing `acquisition_group_key`, and double-blind physical inspection (`inspector_a_label` / `inspector_b_label`, Cohen's $\kappa \ge 0.80$) stored via [`manufacturing_defect_ground_truth.template.csv`](../../../../data/templates/p63/manufacturing_defect_ground_truth.template.csv).
- **Microscopy / Materials (`P66`):** Certified `0.01 mm` glass stage micrometer shot prior to slides, matte uniform lighting, `digital_caliper_micrometer` / sieve reference validation ([`particle_ground_truth.template.csv`](../../../../data/templates/p63/particle_ground_truth.template.csv)), and inter-annotator polygon IoU `>= 0.70`.

---

## 3. Cross-Domain Dataset Licence Register Summary

| Dataset | Domain | Licence | Governance Status | Rationale |
|---|---|---|---|---|
| `amazon_visa_20220922` | Manufacturing | `CC BY 4.0` | **`APPROVED`** | Extracted verified `candle` (`1,000/100`) & `capsules` (`602/100`) subsets in `P62` |
| `zenodo_sem_particles_23498332` | Microscopy / Materials | `CC BY 4.0` | **`APPROVED_WITH_CONDITIONS`** | `32` SEM micrographs acquired in `P58`; SEM modality caveat recorded |
| `zenodo_optical_grains_12572878` | Materials / Geology | `CC BY 4.0` | **`APPROVED_WITH_CONDITIONS`** | `8` MAHLI close-ups + `2,643` ROI rows acquired in `P58` |
| `sdnet2018_usu_48` | Civil Concrete | `CC BY 4.0` | **`DEFERRED`** | Permissive licence (DOI `10.15142/T3TD19`), but patch-only labels lack pixel width masks |
| `plantvillage_disease` | Agriculture | `CC BY-SA 3.0 US` / mixed `NC` | **`DEFERRED`** | `ShareAlike` + third-party `NC` mirror contamination hazard |
| `mvtec_ad` | Manufacturing | `CC BY-NC-SA 4.0` | **`REJECTED`** | Explicitly non-commercial; excluded from pipeline |

---

## 4. Architecture Impact (`$0` / Local-First / M5 `16 GB` Bounded)

- **Zero new infrastructure or paid dependencies:** Both `P65` and `P66` execute within existing Node/Fastify (`apps/api`), Python Vision Worker (`services/vision_worker`), React PWA (`apps/web`), and single `heavy_compute_slot_0` PostgreSQL coordination (`< 2 GB` worker RSS limit).
- **Task Pack Isolation:** New functionality ships only via versioned immutable manifests (`pack.json`) mapped to allowlisted trusted Python adapters (`TRUSTED_ADAPTERS` / `APPROVED_ADAPTERS`), keeping domain vocabularies separated (`manufacturing` vs `particles`/`microscopy`).

---

## 5. Gated Implementation Phase Proposal (`P65`–`P67`)

| Proposed Phase | Scope | Entry Gate | Exit / Verification Gate | Explicit Non-Goals |
|---|---|---|---|---|
| **`P65`** | `P63-B` physical holdout (when specimens arrive) + `manufacturing-surface-inspection@0.2.0` translation-invariant patch coreset & glare suppression | `P64` accepted by owner (+ specimens for `P63-B`) | Higher VisA `capsules` test AUROC & lower normal FPR without live/batch parity or memory regressions | Do NOT remove `v0.1.0`; do NOT claim factory release without `P63-B` physical data |
| **`P66`** | `microscopy-materials-morphology@0.1.0` Task Pack & stage-micrometer scale validation workflow | `P65` reviewed/accepted | Verified morphology stats + physical/micrometer uncertainty tests (`± um`/`mm`), clean `just check && just security-full` | No clinical/medical pathology or diagnostic claims |
| **`P67`** | Domain Holdout Audit & Cross-Pack Live Stability Soak | `P66` reviewed/accepted | Reproducible multi-pack soak + frozen holdout regression report (`READY_FOR_REVIEW`) | No premature Agriculture or Civil packs without new `CC BY 4.0` mask datasets |
