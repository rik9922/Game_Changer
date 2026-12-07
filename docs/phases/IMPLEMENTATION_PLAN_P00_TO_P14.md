# Camera Intelligence Platform — Complete Module-Wise and Phase-Wise Implementation Plan

**Document version:** 1.0  
**Implementation phases:** 15 (`P00`–`P14`)  
**Logical modules:** 15 (`M00`–`M14`)  
**Purpose:** Provide a complete implementation roadmap and strict operating instructions for AI coding agents. The platform must be developed incrementally, with each module and phase completed, tested, reviewed, and approved before proceeding.

---

## 1. Fundamental Development Rules

These rules are mandatory for every AI agent working on this project.

### Rule 1 — Never proceed before completing the current phase

The agent must work on only one authorised phase at a time:

- Phase `P00` must be completed and approved before Phase `P01` starts.
- Phase `P01` must be completed and approved before Phase `P02` starts.
- Phase `P02` must be completed and approved before Phase `P03` starts.

This continues throughout the entire project. An agent cannot decide independently that a phase is complete. The phase must satisfy its acceptance criteria, pass required tests, and receive explicit human approval.

### Rule 2 — Never break previously completed functionality

When implementing a new module or phase, the agent must preserve all previously completed and accepted functionality.

For example, if identity and authentication, workspace management, media storage, and camera capture are already working when implementing wireless device pairing, the agent must not break authentication, workspace permissions, media uploads, camera capture, existing media storage, or existing API contracts. The new implementation must integrate with the existing system without damaging its functionality. If an existing feature breaks, the agent must stop progressing, investigate, and repair the regression.

### Rule 3 — Testing is mandatory

The agent must not consider implementation complete simply because the code compiles. Testing must cover:

- Unit testing
- Integration testing
- API and contract testing
- End-to-end testing
- Regression testing
- Error handling
- Security testing
- Performance testing where applicable
- Data integrity testing
- Recovery testing where applicable

### Rule 4 — Do not introduce unnecessary changes

During a phase, the agent must not:

- Rewrite unrelated working modules.
- Change the entire architecture unnecessarily.
- Upgrade unrelated dependencies.
- Delete existing working functionality.
- Replace working implementations without evidence.
- Modify public APIs without compatibility planning.
- Introduce fake functionality or placeholder implementations.
- Add paid services or mandatory paid APIs.
- Introduce unnecessary microservices.

Every significant architectural change must have a documented reason and approval.

### Rule 5 — Evidence is mandatory

Every completed phase must have evidence, such as test results, build results, API responses, screenshots, screen recordings, performance benchmarks, database migration verification, logs, manual testing results, and regression test reports.

The agent must distinguish between:

- `PASS`
- `FAIL`
- `NOT TESTED`
- `BLOCKED`

It must never report an untested feature as working.

---

## 2. Project Architecture and Module Catalogue

The platform is divided into 15 logical modules. These modules represent ownership boundaries, not necessarily 15 separate microservices. Initially, the platform uses a local-first architecture with independently organised application, API, and vision-worker components.

| Module | Name | Primary responsibility |
| :--- | :--- | :--- |
| `M00` | Product Governance | Requirements, architecture, decisions, and phase management |
| `M01` | Engineering Foundation | Development environment, tooling, testing, and CI |
| `M02` | Local Node & Runtime | Application lifecycle and local runtime |
| `M03` | Identity & Workspace | Users, workspaces, roles, and permissions |
| `M04` | Media & Storage | Media ingestion, storage, and integrity |
| `M05` | Camera Capture | Laptop and mobile camera integration |
| `M06` | Device Pairing & Transfer | Wireless device pairing and file transfer |
| `M07` | Job Orchestration | Background jobs, queues, retries, and execution |
| `M08` | Vision Worker Runtime | Computer vision and local AI execution |
| `M09` | Calibration & Measurement | Camera calibration and physical measurements |
| `M10` | Task Pack Runtime | Modular industry-specific workflows |
| `M11` | Particle/Material Inspection | First specialised intelligence workflow |
| `M12` | Review & Provenance | Result verification, annotations, and exports |
| `M13` | Collaboration & Offline | Multi-user collaboration and synchronisation |
| `M14` | Security & Release | Security hardening, packaging, and release |

### Module Architecture

- **`M00` — Product Governance:** Maintain product requirements, architecture documentation, implementation phases, architecture decision records, risks and dependencies, acceptance criteria, and change control.
- **`M01` — Engineering Foundation:** Repository organisation, package management, development scripts, TypeScript configuration, Python environment, code formatting, linting, static analysis, automated testing, and continuous integration.
- **`M02` — Local Node & Runtime:** Application startup and shutdown, API lifecycle, worker lifecycle, database readiness, local configuration, environment validation, port management, structured logging, health checks, and diagnostics.
- **`M03` — Identity & Workspace:** User identity, authentication, session management, workspace creation, workspace membership, roles and permissions, access control, and security auditing.
- **`M04` — Media & Storage:** Image storage, video storage, media metadata, file validation, SHA-256 integrity verification, original media preservation, derived media management, thumbnails, storage recovery, and retention/deletion.
- **`M05` — Camera Capture:** Browser camera permissions, camera enumeration, camera selection, front/rear camera support where available, still image capture, video recording, capture preview, retake and cancel, capture metadata, and image quality warnings.
- **`M06` — Device Pairing & Transfer:** QR-based device pairing, short-lived pairing tokens, device authorisation, wireless media transfer, resumable uploads, transfer progress, retry and reconnect, and transfer integrity verification.
- **`M07` — Job Orchestration:** Job creation, scheduling, status, worker assignment, leases, heartbeats, retry and backoff, cancellation, failure handling, and job progress.
- **`M08` — Vision Worker Runtime:** Python worker, computer vision execution, AI model loading, model management, OpenCV processing, PyTorch and ONNX evaluation, Core ML evaluation, CPU fallback, resource management, and result validation.
- **`M09` — Calibration & Measurement:** Camera calibration, lens distortion correction, reference-scale calibration, perspective correction, planar measurement, pixel-to-unit conversion, measurement uncertainty, and calibration validity.
- **`M10` — Task Pack Runtime:** Task Pack registration, manifests, version management, input/output schemas, capability declarations, workflow execution, model/algorithm references, and compatibility management.
- **`M11` — Particle and Material Inspection:** Particle detection, segmentation, visible particle counting, foreign-object detection, shape analysis, size analysis, confidence and uncertainty reporting, and human correction workflow.
- **`M12` — Review & Provenance:** Analysis result review, human annotations, corrections, approval workflow, audit history, result provenance, report generation, and export functionality.
- **`M13` — Collaboration & Offline:** Multiple users, shared workspaces, live presence, shared annotations, comments, offline work, synchronisation, and conflict management.
- **`M14` — Security & Release:** Security testing, dependency auditing, licence verification, backup and restore, installation, upgrades, diagnostics, performance verification, and release packaging.

---

## 3. Complete Phase-Wise Implementation Roadmap

| Phase | Name | Focus |
| :--- | :--- | :--- |
| `P00` | Repository Discovery & Baseline | Understand the existing project before changing anything |
| `P01` | Engineering Foundation | Establish reproducible development and testing |
| `P02` | Local Node & Runtime | Make the platform start, stop, and recover reliably |
| `P03` | Identity & Workspace | Establish authentication and permission boundaries |
| `P04` | Media Storage & Ingestion | Build reliable media storage and integrity verification |
| `P05` | Camera Capture | Implement laptop and mobile camera capture |
| `P06` | Device Pairing & Wireless Transfer | Connect phones to the local node securely |
| `P07` | Durable Job Orchestration | Establish reliable background job processing |
| `P08` | Vision Worker Runtime | Implement local computer-vision execution |
| `P09` | Calibration & Measurement | Establish trustworthy image measurements |
| `P10` | Task Pack Runtime | Implement modular domain-specific workflow execution |
| `P11` | Particle & Material Inspection | Build and validate the first specialised intelligence workflow |
| `P12` | Review, Provenance & Export | Make results traceable, reviewable, and exportable |
| `P13` | Collaboration & Offline Synchronisation | Introduce multi-user collaboration |
| `P14` | Security, Packaging & Release | Complete system-wide release validation |

---

## 4. Detailed Phase Implementation

### PHASE 00 — Repository Discovery & Baseline

- **Type:** First phase, no feature development.
- **Objective:** Understand the existing repository, architecture, code, dependencies, and working functionality before making changes.
- **Implementation tasks:**
  - Inspect complete repository structure, frontend/backend/worker/database components, package manifests, lockfiles, documentation, and agent instructions.
  - Identify existing API routes and consumers, database schemas/migrations, media storage mechanisms, camera functionality, AI/CV functionality, incomplete/placeholder implementations, and duplicate/unused code.
  - Inspect current build/test scripts, run available tests, run the application and verify existing workflows, and record existing bugs separately from future implementation issues.
- **Required documents:** Repository inventory, existing architecture report, existing workflow documentation, API inventory, database inventory, dependency and licence report, existing functionality report, baseline testing report, architecture gap analysis, risk register.
- **Acceptance criteria:** Agent understands actual project structure; existing working functionality and bugs are identified; baseline tests, dependencies, and runtime versions are recorded; no existing functionality is deleted or modified; implementation roadmap is compared against actual repository.
- **Phase completion:** Human reviews audit and approves `P01`.

### PHASE 01 — Engineering Foundation

- **Objective:** Establish a stable development environment before implementing product functionality.
- **Implementation tasks:** Finalise repository organisation based on `P00` findings; configure package management, TypeScript, Python environment isolation, formatting, linting, static analysis, unit/integration testing, build scripts, CI workflows, environment variable validation, `.gitignore`, development documentation, and regression test conventions.
- **Acceptance criteria:** Fresh checkout installs dependencies; build and static checks succeed; existing baseline functionality still works; automated tests execute successfully; secrets and local media are excluded from Git; development instructions are reproducible.

### PHASE 02 — Local Node & Runtime

- **Objective:** Establish the foundation for running the platform locally.
- **Implementation tasks:** Local configuration management and validation, API startup/shutdown, worker lifecycle management, PostgreSQL readiness checks, health/readiness endpoints, structured logging, request correlation IDs, graceful shutdown, port-conflict detection, diagnostics, startup/recovery docs.
- **Acceptance criteria:** Complete local runtime starts reliably; unavailable dependencies are detected; invalid configuration produces clear errors; port conflicts do not terminate unrelated apps; shutdown does not corrupt persistent data; logs never expose credentials or sensitive media; restart behaviour is verified.

### PHASE 03 — Identity & Workspace

- **Objective:** Build the security foundation before allowing users and devices to interact with stored media.
- **Implementation tasks:** Identity models, authentication, session management, workspace creation, membership, role management, permission validation, workspace-level isolation, audit events, session expiry/revocation, local-owner bootstrap and recovery procedures.
- **Acceptance criteria:** Unauthenticated users cannot access protected resources; users cannot access another workspace's resources; permissions enforced server-side; expired sessions rejected; roles work as expected; security-sensitive operations audited; existing runtime functionality remains intact.

### PHASE 04 — Media Storage & Ingestion

- **Objective:** Build reliable storage before integrating camera capture or wireless transfer.
- **Implementation tasks:** Media metadata schemas, original image/video storage, streamed uploads, file-size limits, media type validation, SHA-256 hashing, duplicate detection, temporary upload storage, atomic media promotion, thumbnail/derivative storage, authorised retrieval, interrupted-upload recovery, orphan-file reconciliation, backup and restore testing.
- **Acceptance criteria:** Original media preserved; stored hashes verifiable; partial uploads not exposed as completed files; invalid files rejected; interrupted uploads recover safely; DB metadata and filesystem storage remain consistent; media cannot cross workspace boundaries.

### PHASE 05 — Camera Capture

- **Objective:** Enable camera capture directly through the web application.
- **Implementation tasks:** Browser camera permissions, enumerate/select cameras (front/rear where supported), live preview, image capture, video recording, capture preview, retake/cancel, explicit save, capture metadata, capability checks, camera error handling, integration with `P04` media storage.
- **Acceptance criteria:** Capture works on target Mac browser and at least one actual mobile device/browser; permissions and camera errors handled gracefully; captured media stored via existing ingestion system; original integrity preserved; camera resources released when no longer required.

### PHASE 06 — Device Pairing & Wireless Transfer

- **Objective:** Enable wireless communication between mobile devices and the local platform.
- **Implementation tasks:** Pairing state machine, QR-code pairing, short-lived one-time tokens, workspace binding, device registration, resumable HTTP uploads, transfer progress, interrupted-transfer recovery, retry/reconnect, optional WebSocket progress, `P04` integrity validation, multi-device tests.
- **Acceptance criteria:** Devices pair securely; expired/reused tokens rejected; uploads resume after interruption and pass integrity verification; workspace permissions enforced; actual phone-to-Mac wireless transfer tested. (WebRTC may be evaluated later; never replace resumable HTTP without validated need.)

### PHASE 07 — Durable Job Orchestration

- **Objective:** Establish a reliable processing engine before connecting CV algorithms.
- **Implementation tasks:** Job schemas and state transitions, job creation/scheduling, worker assignment, leases, heartbeats, progress, retries/backoff, cancellation, timeouts, idempotency, restart recovery, failure diagnostics, bounded queue management.
- **Acceptance criteria:** Accepted jobs are not silently lost; worker failures are recoverable; duplicate processing does not create duplicate official results; cancellation works; queue size bounded; transitions validated; history traceable.

### PHASE 08 — Vision Worker Runtime

- **Objective:** Build the execution environment for CV and AI algorithms.
- **Implementation tasks:** Python worker structure, typed worker contracts, job consumption, input/output validation, OpenCV CPU processing, evaluate PyTorch MPS / ONNX Runtime / Core ML, model loading/caching/unloading, memory-aware scheduling, CPU fallback, execution timeouts, crash recovery, inference benchmarking.
- **Acceptance criteria:** Worker consumes valid jobs and returns schema-valid results; failures do not corrupt job state; CPU fallback works; memory limits enforced; target-machine benchmarks recorded; model/algorithm versions traceable.

### PHASE 09 — Calibration & Measurement

- **Objective:** Establish trustworthy measurement capabilities.
- **Implementation tasks:** Calibration profiles, checkerboard/ChArUco calibration, lens distortion correction, reference-scale calibration, pixel-to-unit conversion, planar perspective correction, measurement APIs, validity checks, uncertainty reporting, calibration versioning, distance/angle and out-of-plane/parallax limitation tests.
- **Acceptance criteria:** Uncalibrated images report pixel measurements only; physical measurements include units and calibration provenance; invalid calibration rejected/warned; uncertainty reported; accuracy benchmarked; unsupported 3D measurements never presented as valid. (Initial controlled planar target `<= 2%` error subject to calibration validation.)

### PHASE 10 — Task Pack Runtime

- **Objective:** Create the modular workflow engine for industry-specific workflows.
- **Implementation tasks:** Task Pack architecture, manifests, registration, version management, input/output schemas, capability declarations, workflow execution, schema validation, model/algorithm references, compatibility management, lifecycle, sample test Task Pack.
- **Acceptance criteria:** Task Packs register and validate; invalid manifests rejected; versions traceable; contracts enforced; packs cannot bypass platform permissions; disabled packs do not affect platform; arbitrary untrusted code execution prohibited.

### PHASE 11 — Particle & Material Inspection

- **Objective:** Build the first specialised visual intelligence workflow.
- **Initial scope:** Dry granular material; visually separable particles; visible counting; detection of one distinguishable foreign-object class; segmentation; 2D size/shape analysis; calibrated planar dimensions where supported.
- **Implementation tasks:** Define intended use; research datasets and verify licences; prepare real-world samples and capture conditions; build OpenCV baseline (thresholding, morphology, connected components, watershed); evaluate learned segmentation only if necessary; prepare independent holdout dataset; measure precision/recall, counting error, segmentation IoU, false positives, inference performance; implement human correction; document limitations.
- **Acceptance criteria:** Target controlled-demo gates: `>= 90%` recall for defined foreign-object target (with false positives disclosed); median absolute count error `<= 5%` under qualified conditions; invalid/unsupported scenes trigger explicit abstention; measured on independent real-world samples; occlusion/overlap limitations documented. Prohibited claims: chemical composition, hidden particle counts, mass, or purity by mass from a single ordinary image.

### PHASE 12 — Review, Provenance & Export

- **Objective:** Make analysis results understandable, traceable, and exportable.
- **Implementation tasks:** Result lifecycle, result screens, annotations, manual corrections, approval workflows, review permissions, audit history, provenance records, export manifests, report generation, source media verification, result comparison.
- **Acceptance criteria:** Original AI results preserved; human corrections stored separately; approved results require authorised users; full provenance; exports contain input, model, algorithm, parameter, and calibration info; capture-to-export works end-to-end.

### PHASE 13 — Collaboration & Offline Synchronisation

- **Objective:** Enable multiple users to work together.
- **Implementation tasks:** Collaboration architecture, workspace presence, shared annotations, comments, real-time updates, offline caching, pending operation queues, reconnect handling, conflict resolution, Yjs evaluation for draft state, subscription/update auth checks, audit history for official changes.
- **Acceptance criteria:** Authorised users collaborate; offline edits sync; conflicts handled predictably; unauthorised users blocked; official measurements/approvals not silently merged; server remains authoritative.

### PHASE 14 — Security, Packaging & Release

- **Objective:** Prepare the complete platform for reliable use.
- **Implementation tasks:** Architecture and threat-model review; auth/authz, file upload, token replay, and workspace isolation testing; dependency, software, dataset, and model-weight licence audits; SBOM; installation packaging and upgrade procedures; backup/restore drills; end-to-end, performance, sustained thermal, and browser matrix benchmarks; release documentation.
- **Acceptance criteria:** No unresolved critical/high security issues; licences documented; clean install, upgrade, backup/restore verified; full regression passes; target-machine resource usage measured; zero mandatory paid service; human owner approves release readiness.

---

## 5. Mandatory Phase Completion and Approval Workflow

### Phase Execution Lifecycle

1. **Phase authorised:** Owner approves the phase and scope.
2. **Pre-implementation assessment:** Agent checks existing code, dependencies, contracts, and risks.
3. **Implementation:** Agent develops only the authorised phase.
4. **Focused testing:** Agent tests newly implemented functionality.
5. **Regression testing:** Agent verifies all previously accepted functionality.
6. **Quality and security review:** Agent verifies compatibility, data integrity, security, and performance.
7. **Documentation and evidence:** Agent prepares test reports, implementation notes, and limitations.
8. **Human review:** Owner inspects implementation and evidence.
9. **Phase acceptance:** Owner explicitly approves or returns for corrections.
10. **Next phase authorised:** Only after approval can the agent start the next phase.

### Phase Status Definitions

| Status | Meaning |
| :--- | :--- |
| `NOT_STARTED` | Work has not started |
| `IN_PROGRESS` | Current authorised work is underway |
| `BLOCKED` | A dependency, decision, or test prevents progress |
| `READY_FOR_REVIEW` | Agent has completed its evidence package |
| `ACCEPTED` | Human owner has approved the phase |
| `REOPENED` | A regression or defect requires previously accepted work to be revisited |

**Only the human owner can mark a phase as `ACCEPTED`.**

---

## 6. Regression Protection Strategy

### 6.1 Before implementing a new phase

1. Identify all previously accepted modules and run their regression tests.
2. Record current results, Git commit, and uncommitted changes.
3. Identify interfaces the new phase will use and potential compatibility risks.

### 6.2 During implementation

- Make small, focused changes; preserve existing contracts; avoid unrelated refactoring.
- Add tests for new functionality; never delete existing tests or weaken assertions.
- Keep unfinished features disabled and use compatibility adapters where needed.

### 6.3 After implementation

Run: new feature unit tests, integration tests, API/contract tests, previously accepted module regression tests, existing end-to-end workflows, security tests for affected boundaries, build & static checks, and data integrity tests.

### 6.4 If a regression occurs

Stop further implementation, identify root cause and affected accepted modules, repair the regression, re-run affected and full regression suites, document cause and repair, and request review if accepted baseline changed materially.

---

## 7. Database and API Compatibility Policy

Use **Expand → Migrate → Contract**:

1. **Expand:** Add new fields, tables, or compatible interfaces without removing old ones.
2. **Migrate:** Move data and update consumers while both old and new representations remain supported.
3. **Contract:** Remove old representations only after all consumers have migrated, tests pass, and owner approves.

Preserve existing API behaviour, version breaking contracts, keep worker messages versioned, preserve original media, keep migrations traceable, and verify backup/restore before risky data changes. Never execute destructive migrations without approval.

---

## 8. Mandatory AI Agent Working Instructions

1. **Read Before Working:** Read `AGENTS.md`, architecture docs, current phase docs, module docs, API/DB contracts, and regression testing docs.
2. **Strict Phase Execution:** Work only on the authorised phase; never skip phases, pre-implement future phases, mark complete without evidence, or self-set `ACCEPTED`.
3. **Protect Existing Functionality:** Inspect, run baseline tests before changes, run full tests/regressions after changes, never delete working functionality to simplify new code.
4. **Implementation Discipline:** Small maintainable changes, preserve public interfaces, avoid unrelated upgrades, no fake production features, no skipped/weakened tests, verify dependency compatibility & licences.
5. **Data and Security Protection:** Never perform destructive DB operations without approval, never delete original user media, never expose private workspace data or commit secrets, validate external input, preserve provenance.
6. **Evidence Requirements:** Report files changed, functionality implemented, commands executed, test/regression/security/performance results, known limitations, untested conditions, recovery procedure, and blockers.
7. **Phase Completion:** Run all tests, verify acceptance criteria and existing functionality, update docs, write Section 10 report, set status to `READY_FOR_REVIEW`.
8. **Failure Handling:** On blocker, regression, security issue, or data integrity issue, stop forward development, record evidence, propose safe correction, and wait for approval.

---

## 9. Recommended Documentation & Implementation Structure

Implementation tracking and phase evidence live under:

```text
implementation/
├── status/PHASE_STATUS.md
├── decisions/
├── risks/RISK_REGISTER.md
└── evidence/
    ├── phase-00/
    ├── phase-01/
    └── ...
```

---

## 10. Phase Acceptance Report Template

Every completed phase must produce a Phase Completion Report containing:

- Phase ID, Phase Name, Status (`READY_FOR_REVIEW` / `BLOCKED` / `IN_PROGRESS`)
1. Implementation Summary
2. Files Changed (created/modified/deleted with reasons)
3. Acceptance Criteria (`PASS` / `FAIL` / `NOT TESTED`)
4. Testing Results (Unit, Integration, API, E2E, Regression, Security, Performance)
5. Previously Accepted Functionality (tested workflows and regressions)
6. Data and Security
7. Performance
8. Known Limitations
9. Risks and Blockers
10. Recovery Procedure
11. Final Recommendation (`READY_FOR_REVIEW` / `BLOCKED` / `REQUIRES_FIXES`, `Human approval requested: YES / NO`, `Next phase: LOCKED until explicit owner approval`)

---

## 11. Cross-Phase Engineering Requirements

- **Architecture:** Logical modularity over premature microservices; platform separate from Task Packs; PostgreSQL for metadata/jobs; filesystem for original/derived media; DB-backed job queue initially.
- **AI & CV:** Real-world validation; separate train/val/holdout; model/dataset provenance; report uncertainty/limitations; CPU fallback required; bound heavy jobs on 16 GB Mac; avoid training from scratch unnecessarily.
- **Security:** Workspace isolation, short-lived pairing tokens, upload validation, path traversal protection, secrets outside source control, audit sensitive actions.
- **Zero-cost:** No paid APIs, cloud GPUs, paid hosting, paid datasets, or card-required services.

---

## 12. Research and Engineering Basis

1. Google SRE — Canarying Releases: https://sre.google/workbook/canarying-releases/
2. GitLab — Multi-version compatibility (Expand, Migrate, Contract): https://docs.gitlab.com/development/multi_version_compatibility/
3. NIST — Secure Software Development Framework (SSDF): https://csrc.nist.gov/Projects/ssdf
4. Playwright — Test isolation and retries: https://playwright.dev/docs/test-retries
5. GitHub — Protected branches: https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches

---

## 13. Final Project Execution Rules

Never skip a phase, never start a future phase without explicit approval, never self-accept a phase, never break previously accepted functionality, always run regressions, never hide failing tests, never delete working functionality without approval, never claim untested functionality works, preserve zero-cost infrastructure, and stop on blockers.

**Initial execution instruction:** Start with Phase `P00` only. Do not implement new product features until the repository audit and baseline have been reviewed and approved.
