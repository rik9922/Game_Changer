# P64 Domain Comparison & Market / Product Research (`§13`)

- **Assessment Date:** `2026-12-19`
- **Target Hardware Baseline:** `MacBook Air M5` (`16 GB` unified memory, `512 GB` SSD) + mobile LAN camera (`$0` mandatory spend)
- **Structured Evidence Source:** [`p64_domain_decision_matrix.json`](../../../../implementation/evidence/phase-64/p64_domain_decision_matrix.json) (`p64.domain_decision_matrix.v1`)

---

## 1. 14-Criterion Weighted Domain Comparison Matrix (`§13`)

Every domain is scored on `1..5` across all 14 mandatory `§13` dimensions (`1.00` total weight), grounded in measured platform performance (`P58`–`P63`):

| Criterion (Weight) | Manufacturing Surface Inspection | Microscopy & Materials Research | Agriculture / Seed / Crop | Civil Engineering Surface |
|---|---:|---:|---:|---:|
| Customer problem severity (`0.09`) | `5` | `4` | `4` | `4` |
| Measurable value (`0.09`) | `4` | `5` | `3` | `3` |
| Legally usable `$0` data (`0.10`) | `5` | `4` | `2` | `3` |
| Ground-truth cost & feasibility (`0.08`) | `4` | `4` | `2` | `2` |
| Hardware / camera constraints (`0.08`) | `4` | `4` | `2` | `2` |
| Algorithm reuse (`0.10`) | `5` | `5` | `3` | `2` |
| Validation complexity (`0.07`) | `4` | `4` | `2` | `2` |
| Safety & liability (`0.08`, higher = safer) | `4` | `5` | `3` | `1` |
| Operating environment control (`0.06`) | `5` | `5` | `2` | `2` |
| Offline / local-first fit (`0.05`) | `5` | `5` | `4` | `4` |
| Competitive alternatives gap (`0.05`) | `4` | `4` | `2` | `3` |
| Deployment & support burden (`0.05`) | `4` | `4` | `2` | `2` |
| `$0` constraint feasibility (`0.05`) | `5` | `5` | `4` | `3` |
| Potential pilot/customer access (`0.05`) | `4` | `3` | `3` | `2` |
| **Weighted Score (`max 5.00`)** | **`4.45`** | **`4.38`** | **`2.70`** | **`2.49`** |
| **Recommended Disposition** | **`ACTIVE_PRIORITY (v0.2 + P63-B)`** | **`NEXT_NEW_DOMAIN (P66)`** | **`DEFERRED`** | **`DEFERRED`** |

### Measured Evidence Anchors (`P58`–`P63`)
- **Manufacturing (`4.45`):** Reuses `P62` `manufacturing-surface-inspection@0.1.0`, `P37` normal-patch memory ONNX (`0.15`–`0.25 ms/img`), and live `14.65–25.53 ms` e2e inference (`P61`, `162.47 MiB` steady RSS). On `CC BY 4.0` VisA, `M3` achieved **`0.8580` AUROC (`F1 0.5333` @ `1.0%` normal FPR)** on `candle` and `M2` achieved `0.7281` on `capsules` with **`100%` blur/dark abstention** — leaving translation-invariant coreset matching (`R-17`) as a clear, bounded `v0.2.0` improvement.
- **Microscopy / Materials (`4.38`):** Reuses `P39` `particle-inspection@0.1.0` + `P60` `adaptive_bimodal_v2` (`124.8`–`132.0 ms` p95 on `2048px` Zenodo SEM `CC BY 4.0` imagery; `0.1725` Val F1 / `0.1598` Holdout F1), paired with `P34` planar calibration and `P63` stage-micrometer protocol.
- **Agriculture (`2.70`, `DEFERRED`):** Lacks NIR/multispectral hardware on laptop/mobile cameras, suffers outdoor weather/lighting variance, and faces severe `PlantVillage` `CC BY-SA 3.0 US` / mixed `NC` mirror licensing risk.
- **Civil (`2.49`, `DEFERRED`):** Carries high structural PE liability (`§14` / `P40`), relies on patch-only crack classification in `SDNET2018` without calibrated pixel crack-width masks, and needs high-resolution tile stitching plus field optical rangefinding.

---

## 2. TAM / SAM / SOM Disclosure (`§13`)

**`tam_sam_som.status = "OMITTED_NO_VERIFIED_FREE_PRIMARY_DATA"`**  
Per the strict zero-fabrication requirement in `§13`, no speculative currency estimates or paywalled third-party market sizing projections are invented here. Credible TAM/SAM/SOM numbers will be added only if sourced from verifiable primary industry or government census filings.

---

## 3. Competitive Product Comparison (Verified Primary Sources, `2026-12-19`)

| Competitor | Primary Domains | Verified Licensing & Pricing Model | Primary Source (Accessed `2026-12-19`) | CIP Differentiation |
|---|---|---|---|---|
| **ImageJ / Fiji** | Microscopy, Materials | Open-source free (ImageJ public domain; ImageJ2 `BSD-2-Clause`; Fiji `GPL` + plugin licences) | [imagej.net/software/fiji](https://imagej.net/software/fiji/) | Integrated camera capture, P15 SHA-256 media custody, blur/glare abstention, mobile LAN companion, and immutable dataset/model lineage missing from macros. |
| **MIPAR** | Microscopy, Manufacturing | Commercial annual subscriptions & perpetual licences (Base + Deep Learning/3D/Live modules) | [mipar.us](https://www.mipar.us/) | `$0` `MIT` core runtime, inspectable ONNX contracts, and full self-hosted PostgreSQL review/export audit trail. |
| **Cognex VisionPro** | Manufacturing QC | Commercial hardware-secured USB dongle or Cognex camera/frame-grabber per-feature licences | [cognex.com VisionPro](https://www.cognex.com/products/machine-vision/visionpro-software) | Hardware-agnostic USB/browser/mobile LAN bench capture without proprietary dongles or per-tool runtime fees. |
| **MVTec HALCON** | Manufacturing QC | Commercial Progress (annual subscription) or Steady (perpetual) node-locked/floating/dongle licences | [mvtec.com HALCON Licensing](https://www.mvtec.com/products/halcon/editions-and-licensing) | Open `MIT` Task Pack orchestration, offline consumer laptop footprint (`16 GB` M5), and explicit non-factory disclaimers + human review. |
| **LandingLens** | Manufacturing QC | Cloud SaaS tiers; Free tier restricts downloaded models to non-commercial use; Enterprise custom edge pricing | [landing.ai](https://landing.ai/) | `100%` local processing keeping proprietary customer/factory images off external clouds with zero per-prediction credits. |
| **Roboflow** | Manufacturing, General CV | Tiered cloud SaaS (`$0` Free `10` credits/mo; Core `~$79–$99/mo`; Enterprise custom commercial model licences) | [roboflow.com/pricing](https://roboflow.com/pricing) | Zero credit metering, integrated classical+ONNX baselines, co-planar calibration uncertainty (`± mm`), and `p63` custody enforcement. |
| **Plantix** | Agriculture | Ad-supported free consumer crop app + quote-based commercial B2B Intelligence API | [plantix.net](https://plantix.net/) | Agriculture domain remains `DEFERRED` pending clean `CC BY 4.0` datasets and agronomist ground truth. |
| **DroneDeploy** | Agriculture, Civil | Annual cloud reality-capture subscription (`Ag Lite` `~$1,908/yr`; `Individual` `~$4,188/yr`; Enterprise) | [dronedeploy.com/pricing](https://www.dronedeploy.com/pricing) | CIP targets controlled close-range benchtop/macro visual inspection rather than aerial orthomosaic drone photogrammetry. |
| **Bentley iTwin Capture** | Civil Infrastructure | Commercial Virtuoso subscriptions (`Engine` `~$4,000–$4,100+/yr`, `WorkSuite` `~$5,000–$5,100+/yr` + cloud credits) | [bentley.com iTwin Capture](https://www.bentley.com/software/itwin-capture/) | Civil infrastructure reality meshes & licensed structural engineering sign-off remain outside CIP benchtop scope (`DEFERRED`). |
