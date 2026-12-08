# Camera Intelligence Platform (`v0.1.0` Release Candidate)

**Status:** All engineering phases `P00`–`P14` (`M00`–`M14`) implemented and verified locally (`P14` pending owner release acceptance)  
**Date:** 8 December 2026  
**Budget constraint:** ₹0 mandatory infrastructure spend  
**Initial hardware:** Apple-silicon MacBook Air M5, 16 GB unified memory, 512 GB storage; laptop and mobile-device cameras  
**Product direction:** Camera-first, local-first, edge-native visual intelligence ecosystem

## Quick Start & Release Documentation

```bash
bash scripts/release/install-and-verify.sh
pnpm db:seed
./scripts/dev/start.sh && ./scripts/dev/start-worker.sh
pnpm --filter @camera-intel/web dev --port 5173
```

- [Release Notes (`v0.1.0`)](docs/release/RELEASE_NOTES_v0.1.0.md)
- [Installation & Upgrade Guide](docs/release/INSTALLATION_AND_UPGRADE_GUIDE.md)
- [Security & Threat Model Review](docs/release/SECURITY_AND_THREAT_MODEL_REVIEW.md)
- [Dependency & Licence Audit](docs/release/LICENCE_AUDIT.md) · [CycloneDX SBOM](docs/release/SBOM.cdx.json)
- [Target-Machine Performance & Thermal Benchmark](docs/release/PERFORMANCE_AND_THERMAL_BENCHMARK.md)

## Purpose

This repository establishes a testable engineering baseline and AI agent operating context before full application implementation. It is not a claim that every proposed technology has already passed a local proof of concept. Technologies marked **provisional** must pass the specified compatibility and workload tests before being frozen for production.

The first engineering milestone is the camera-capture and wireless-connectivity proof of concepts on the target Mac and at least one mobile device.

## Architecture & PoC Documents

1. `docs/architecture/SYSTEM_ARCHITECTURE_SPECIFICATION.md`
2. `docs/technology/TECHNOLOGY_COMPATIBILITY_MATRIX.md`
3. `docs/licensing/OPEN_SOURCE_AND_DATASET_LICENCE_REGISTER.md`
4. `docs/poc/POC_01_CAMERA_CAPTURE.md`
5. `docs/poc/POC_02_WIRELESS_CONNECTIVITY.md`
6. `docs/poc/POC_03_PARTICLE_INTELLIGENCE.md`
7. `docs/poc/POC_04_CALIBRATED_MEASUREMENT.md`
8. `docs/poc/POC_05_LOCAL_AI_RUNTIME.md`
9. `docs/poc/POC_06_COLLABORATION_SYNC.md`

## Full System Design Specification (`docs/system-design/`)

- `docs/system-design/README.md` — Reading order & status definitions
- `docs/system-design/AGENT_IMPLEMENTATION_GUIDE.md` — Vertical-slice implementation guide
- `docs/system-design/DIAGRAMS_AND_STATE_MACHINES.md` — Diagrams & state machines
- `docs/system-design/01_PRODUCT_AND_SCOPE.md` through `15_OPEN_DECISIONS_AND_RESEARCH_REGISTER.md`

## Phase-Gated Implementation Governance (`P00`–`P14`)

- `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md` — Complete 15-phase, 15-module roadmap & strict approval rules
- `implementation/status/PHASE_STATUS.md` — Current phase status tracker (`ACCEPTED` requires owner approval)
- `implementation/risks/RISK_REGISTER.md` — Active technical, hardware, and compatibility risks
- `implementation/evidence/phase-00/PHASE_00_COMPLETION_REPORT.md` — Phase 00 baseline audit & completion report

## AI Agent Context Kit

This package gives coding agents the product context, architectural constraints, engineering rules, validation strategy, and working protocol for the Camera Intelligence Platform.

### Start here

1. Read the root `AGENTS.md` completely.
2. Read `docs/agent/PRODUCT_CONTEXT.md` and `docs/agent/ARCHITECTURE.md`.
3. Before touching a subsystem, read the relevant domain, safety, security, testing, and Task Pack guidance.
4. Treat the provisional architecture baseline as a controlled baseline, not permission to implement every planned component immediately.
5. Work in small, verifiable increments. Do not claim a feature is complete without test evidence.

### Agent kit documents

- `AGENTS.md` — primary operating instructions for any AI coding agent.
- `docs/agent/PRODUCT_CONTEXT.md` — product purpose, users, principles, scope and non-goals.
- `docs/agent/ARCHITECTURE.md` — baseline system architecture and service boundaries.
- `docs/agent/DOMAIN_MODEL.md` — core domain concepts and data ownership.
- `docs/agent/ENGINEERING_STANDARDS.md` — code quality, stack, repository and implementation rules.
- `docs/agent/RESEARCH_AND_EVIDENCE.md` — research protocol, evidence requirements and technology-change control.
- `docs/agent/SCIENTIFIC_INTEGRITY.md` — computer-vision limits, measurement validity and claim discipline.
- `docs/agent/SECURITY_PRIVACY.md` — camera permissions, pairing, access control, data handling and threat model.
- `docs/agent/TESTING_AND_POC.md` — proof-of-concept sequence, acceptance criteria and test evidence.
- `docs/agent/TASK_PACKS.md` — rules for modular industry-specific workflows.
- `docs/agent/ROADMAP_AND_WORKFLOW.md` — implementation phases and agent work protocol.
- `docs/agent/DECISION_LOG_TEMPLATE.md` — template for proposed architecture or product decisions.

## Decision status vocabulary

- **Baseline:** selected direction; still subject to acceptance tests.
- **Provisional:** preferred candidate, not yet validated on target hardware.
- **Deferred:** intentionally not part of the initial implementation.
- **Rejected:** not permitted as a mandatory dependency under the current constraints.

## Global rules

- No paid API, hosted database, cloud GPU, hosted media storage or paid dataset subscription may be mandatory for core operation.
- Local operation must remain possible with internet disconnected after required software and model assets are installed.
- Every model, dataset and dependency must have provenance and licence metadata.
- Results must expose uncertainty and abstain when measurement conditions are invalid.
- Do not claim calibrated physical measurements from pixels alone.
- Do not claim medical diagnosis or clinical decision support in the initial product.
- Do not identify people or infer sensitive personal attributes by default.
- The architecture is microservices-ready, but the initial deployment is intentionally small.
- All capacity claims must be supported by measured benchmarks on named hardware.

## Important hardware reality

A 16 GB unified-memory laptop is a capable development and edge-prototype machine, not a substitute for an industrial multi-GPU training cluster. Use small models, CPU/GPU benchmarking, frame sampling, tiled processing, transfer learning and bounded concurrency. Do not assume all workloads fit in memory simultaneously.

## Research integrity

Version numbers and package compatibility change. This baseline records version families and a validation policy rather than pretending that a single package-version snapshot is permanently correct. The compatibility matrix must be rechecked at the time of installation and whenever dependencies are upgraded.
