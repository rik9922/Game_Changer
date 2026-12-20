# Camera Intelligence Platform (`Game_Changer`)

**Current Engineering Baseline:** `P00`–`P28` `ACCEPTED`; `P29`–`P75` `READY_FOR_REVIEW` (`23` SQL migrations, `61` app / `62` PostgreSQL tables, `8` MIT Task Pack manifests, MIT `LICENSE`); physical specimen holdouts (`P29`/`P33`/`P34`/`P38`/`P39`/`P63-B`) `BLOCKED_BY_EXTERNAL_INPUT` pending owner captures  
**Budget constraint:** ₹0 / $0 mandatory infrastructure spend (local-first open-source stack)  
**Initial hardware:** Apple Silicon MacBook Air M5, 16 GB unified memory, 512 GB SSD; laptop and mobile-device cameras  
**Product direction:** Camera-first, evidence-first, local-first visual intelligence platform

## Quick Start (Zero-Cost Local Stack)

```bash
cp .env.example .env
# Edit .env with a strong 32+ char SESSION_SECRET and your local DATABASE_URL
bash scripts/release/install-and-verify.sh
pnpm db:seed
pnpm dev:stack
```

For mobile camera pairing over local Wi-Fi, launch Vite on LAN (`VITE_HOST=0.0.0.0 pnpm dev:stack`) and see [CAMERA_CAPTURE_AND_LAN_HTTPS.md](docs/operations/CAMERA_CAPTURE_AND_LAN_HTTPS.md).

## Key Documentation & Governance Records

- **Phase Tracker:** [implementation/status/PHASE_STATUS.md](implementation/status/PHASE_STATUS.md) (`ACCEPTED` requires explicit human owner approval)
- **Risk Register:** [implementation/risks/RISK_REGISTER.md](implementation/risks/RISK_REGISTER.md) & [PROJECT_RISK_REGISTER.md](docs/p20-audit-and-roadmap/PROJECT_RISK_REGISTER.md)
- **Operator & Release Guide:** [P30_OPERATOR_RUNBOOK_AND_RELEASE.md](docs/operations/P30_OPERATOR_RUNBOOK_AND_RELEASE.md) · [RELEASE_NOTES_v0.3.0.md](docs/release/RELEASE_NOTES_v0.3.0.md) · [RELEASE_NOTES_v0.2.0.md](docs/release/RELEASE_NOTES_v0.2.0.md) · [RELEASE_NOTES_v0.1.0.md](docs/release/RELEASE_NOTES_v0.1.0.md)
- **Installation & Safe Upgrade Guide:** [INSTALLATION_AND_UPGRADE_GUIDE.md](docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md)
- **Branch Protection & CI Policy:** [BRANCH_PROTECTION_AND_CI.md](docs/operations/BRANCH_PROTECTION_AND_CI.md)
- **Domain & Release Validation:** [P29_DOMAIN_PILOT_REPORT.md](docs/validation/P29_DOMAIN_PILOT_REPORT.md) · [PARTICLE_INSPECTION_OPERATING_ENVELOPE.md](docs/validation/p39-particle-product/PARTICLE_INSPECTION_OPERATING_ENVELOPE.md) · [OPERATIONAL_BENCHMARKS_AND_REGRESSION_MATRIX.md](docs/validation/p40-release-qualification/OPERATIONAL_BENCHMARKS_AND_REGRESSION_MATRIX.md) · [DOMAIN_EXPANSION_REVIEW.md](docs/validation/p40-release-qualification/DOMAIN_EXPANSION_REVIEW.md)
- **Release, Licensing & Security Audits:** [LICENSE](LICENSE) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [LICENCE_AUDIT.md](docs/release/LICENCE_AUDIT.md) · [SBOM.cdx.json](docs/release/SBOM.cdx.json) · [SECURITY_AND_PRIVACY_REASSESSMENT.md](docs/validation/p40-release-qualification/SECURITY_AND_PRIVACY_REASSESSMENT.md)

## Architecture & PoC Specifications

1. `docs/architecture/SYSTEM_ARCHITECTURE_SPECIFICATION.md`
2. `docs/technology/TECHNOLOGY_COMPATIBILITY_MATRIX.md`
3. `docs/licensing/OPEN_SOURCE_AND_DATASET_LICENCE_REGISTER.md`
4. `docs/poc/POC_01_CAMERA_CAPTURE.md` through `docs/poc/POC_06_COLLABORATION_SYNC.md`
5. `docs/system-design/README.md` (`01_PRODUCT_AND_SCOPE.md`–`15_OPEN_DECISIONS_AND_RESEARCH_REGISTER.md`)
6. `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md` and `docs/p20-audit-and-roadmap/NEXT_PHASE_ROADMAP.md`

## AI Agent Operating Contract

1. Read [AGENTS.md](AGENTS.md) completely before changing code.
2. Read `docs/agent/PRODUCT_CONTEXT.md`, `docs/agent/ARCHITECTURE.md`, and `docs/agent/SCIENTIFIC_INTEGRITY.md`.
3. Never treat synthetic test images as real-world model or calibration validation (`P29` physical captures remain open until executed on real specimens and targets).
4. Never skip phase gates or mark unreviewed/unapproved phases as `ACCEPTED`.

## Non-Negotiable Platform Constraints

- **Zero mandatory paid infrastructure:** No paid APIs, hosted DBs, cloud GPUs, or credit-card services required.
- **Offline-capable local core:** Capture, media integrity, classical CV, calibration, datasets, training, and governance run locally.
- **Provenance & integrity:** Original captures remain immutable; AI predictions and human approvals remain strictly separate; pixel measurements never masquerade as calibrated physical dimensions without verified calibration.
- **Bounded 16 GB M5 footprint:** Explicit concurrency, memory, and frame/dimension bounds protect interactive workstation usability.
