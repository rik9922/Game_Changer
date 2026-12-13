# P33 Flagship Pilot Problem Specification — Particle & Granular-Material Visual Inspection

**Document ID:** `p33.particle_pilot.problem_spec.v1`  
**Phase:** `P33` — Flagship Domain Pilot and Real Dataset Acquisition Foundation  
**Corresponding Task Pack:** [`task-packs/particle-inspection/pack.json`](../../../task-packs/particle-inspection/pack.json) (`particle-inspection@0.1.0`)  
**Status:** Software & Protocol Ready; **Physical Specimen Acquisition Pending (`BLOCKED_BY_EXTERNAL_INPUT`)**

---

## 1. Purpose & Scope Narrowing (`§6.3.1`)

To prevent unvalidated "universal AI" claims, the first real-world domain pilot is tightly scoped to **2D controlled-tray inspection of dry granular material** using an ordinary visible-light camera:

| Dimension | Pilot Envelope Definition |
| :--- | :--- |
| **Target Material Class** | One dry, clean, visually opaque or semi-matte granular mineral/pellet medium (e.g., washed coarse quartz sand or uniform white ceramic beads, nominal diameter `1.0–4.0 mm`), selected and supplied by the project owner. |
| **Target Foreign-Object Class** | One visually distinguishable non-target solid contaminant (e.g., dark elastomer/polymer fragments, dyed wood/seed husk, or dark slag pellets with distinct colour/shape contrast vs. the matte tray and host grains). |
| **Presentation Geometry** | Monolayer spread on a flat, rigid, matte contrasting inspection tray (`100 × 100 mm` to `200 × 200 mm` stage) filling 15%–70% area coverage (`max_foreground_fraction <= 0.70`) so touching grains remain separable at their visible borders. |
| **Primary Outputs** | 1. Visible particle count (`visible_particle_count`) <br> 2. Foreign-object detections & bounding boxes (`foreign_object_count`, `items`) <br> 3. Optional 2D instance segmentation (`polygon` / watershed masks) <br> 4. Qualified 2D area / equivalent-diameter / aspect-ratio statistics in `pixel` (uncalibrated) or `planar_mm` (strictly when co-planar calibration applies). |
| **Operating Envelope** | Controlled overhead diffused lighting (`300–1000 lux` target), camera orthogonal (`~90°` nadir ± 2°), sharpness above Task Pack `min_sharpness_variance`, zero liquid/dust haze or deep multi-layer piling. |

---

## 2. Explicit Scientific Non-Goals & Refusal Boundaries (`AGENTS.md` / `SCIENTIFIC_INTEGRITY.md`)

A visible-light 2D photograph **cannot** and **must not** claim to establish:

1. **Chemical, mineralogical, or elemental composition** (quartz vs. carbonate, silica purity, or chemical contamination).
2. **Sample mass, moisture content, bulk density, or purity percentage by weight/mass**.
3. **Sub-surface, hidden, or completely occluded particles** buried beneath surface grains.
4. **Arbitrary 3D volume or thickness** without out-of-plane metrology validation.
5. **Unqualified physical dimensions (`mm` / `µm`)** unless calibrated on the exact imaging plane with an accepted `P34` physical calibration profile (`calibration_status = valid_planar`).

Every output category must remain labeled accurately as **observed**, **detected**, **segmented**, **measured (with uncertainty)**, or **abstained / insufficient evidence**.
