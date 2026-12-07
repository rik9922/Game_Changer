# Roadmap and AI Agent Work Protocol

## 1. Roadmap

### Phase 0 — Repository and environment discovery
- Confirm target repository, branch, working tree and current code.
- Inspect existing docs, dependencies, scripts and tests.
- Verify Mac hardware/OS, Node, Python, browser and mobile test environment.
- Identify conflicts between repository reality and this baseline.
- Produce an audit before making structural changes.

### Phase 1 — Capture foundation
- Minimal PWA shell for camera access.
- Capture still image and short video.
- Capture metadata, quality indicators and hashing.
- Local media ingest and evidence record.
- Permission, failure and unsupported-browser states.
- Complete POC-01.

### Phase 2 — Secure wireless transfer
- Local node discovery strategy.
- One-time QR pairing and device revocation.
- Resumable upload and integrity verification.
- WebSocket job/upload status.
- Interrupted transfer and reconnect.
- Complete POC-02.

### Phase 3 — Processing foundation
- Worker process and typed job contract.
- Durable job lifecycle and recovery.
- One compact OpenCV-based workflow.
- Result provenance and review UI.
- Complete POC-05 baseline runtime validation as required by the chosen implementation.

### Phase 4 — First validated Task Pack
- Particle workflow input protocol.
- Classical CV baseline.
- Independent ground truth and held-out tests.
- Result quality, abstention and limitations.
- Complete POC-03.

### Phase 5 — Calibrated measurement
- Calibration capture and profile management.
- Geometry/measurement service.
- Uncertainty and validity reporting.
- Complete POC-04.

### Phase 6 — Collaboration
- Workspace roles and review workflow.
- Draft annotations and comments.
- Offline reconciliation.
- Add Yjs only if collaboration requirements and POC justify it.
- Complete POC-06.

### Phase 7 — Expand domain coverage
Add one Task Pack at a time. Each pack requires its own research, dataset/licence review, ground truth, evaluation, safety boundary and acceptance gate.

## 2. Work item template

Every implementation task should define:
- Objective.
- User workflow affected.
- In scope / out of scope.
- Existing behaviour to preserve.
- Acceptance criteria.
- Data/API contract changes.
- Security/privacy implications.
- Scientific validity implications.
- Tests and evidence required.
- Rollback or recovery approach.

## 3. Agent execution rules

- Work on one bounded milestone at a time.
- Do not combine unrelated refactors with feature delivery.
- Do not replace working architecture without evidence.
- Prefer a thin end-to-end vertical slice over many disconnected abstractions.
- Keep API and worker contracts explicit.
- Update docs when implementation diverges from the baseline.
- Record material decisions in an ADR or decision log.
- Ask before adding costs, external data transfer, paid services, destructive migrations or major product scope.

## 4. Completion report format

### Delivered
What works from the user's perspective.

### Changed
Files, modules, schema and configuration.

### Verification
Commands, test counts, device/browser matrix and actual results.

### Evidence
Screenshots, logs, benchmark output or dataset references as appropriate.

### Limitations
Known unsupported cases, untested paths and remaining risks.

### Next
One recommended next milestone, with its acceptance criteria.
