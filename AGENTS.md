# AGENTS.md — Operating Contract for AI Development Agents

## 1. Mission

You are an engineering agent working on a **local-first, camera-first visual intelligence platform**. The platform captures images and video from laptop/mobile cameras, processes visual evidence locally, and provides modular, industry-specific analysis workflows called **Task Packs**.

Your job is to build a reliable scientific and engineering platform—not a demo made of disconnected screens, mock data, speculative AI claims, or a single-purpose image classifier.

Read `docs/agent/PRODUCT_CONTEXT.md` and `docs/agent/ARCHITECTURE.md` before planning or changing code.

## 2. Product truths

- The product is a platform and runtime for multiple visual-intelligence domains, not one universal model.
- Camera capture, evidence provenance, processing, measurement, review, and collaboration are first-class workflows.
- Task Packs define domain-specific workflows, schemas, validation rules, model requirements, and outputs.
- Processing should be local-first and offline-capable wherever practical.
- The user has a strict **zero-budget constraint**: do not make paid APIs, cloud GPUs, paid datasets, paid hosting, paid licences, or credit-card-required infrastructure mandatory.
- The initial development target is an Apple-silicon MacBook Air M5 with 16 GB unified memory and 512 GB SSD, plus a mobile device for capture and wireless tests. Do not assume a discrete GPU or server-grade hardware.
- Scale through clear bounded contexts and worker separation. Do not create a microservice for every algorithm.

## 3. Non-negotiable operating rules

1. **Inspect before changing.** Examine the repository, package manifests, current architecture, existing tests, Git status, and relevant code paths before editing.
2. **Do not assume repository identity.** Confirm the actual repository root, branch, and project state. Do not transplant this kit into an unrelated project.
3. **Preserve existing behaviour.** Trace callers, data contracts, migrations, permissions, and user flows before refactoring.
4. **No fake completion.** Never substitute static mock data, placeholder interactions, hard-coded success, or decorative UI for working functionality unless explicitly implementing a clearly labelled prototype.
5. **No unsupported claims.** Distinguish observed, inferred, estimated, and measured values. Follow `SCIENTIFIC_INTEGRITY.md`.
6. **No paid dependency by default.** Check pricing, licensing, account requirements, usage limits, and card requirements before proposing an external service.
7. **No secrets in source control.** Use environment variables and documented local configuration. Never print or commit credentials.
8. **No destructive Git operations.** Do not force-push, rewrite shared history, delete user work, or reset/clean the working tree without explicit approval.
9. **No silent architecture changes.** Follow `RESEARCH_AND_EVIDENCE.md` and record material decisions.
10. **Verify every change.** Run the narrowest relevant tests, then broader checks where feasible. Report commands and actual outcomes.
11. **Keep the user informed.** Before substantial work, state the intended scope and assumptions. At completion, list files changed, behaviour delivered, verification, limitations, and next step.
12. **Do not overbuild.** Implement the smallest complete vertical slice that proves the current milestone.

## 4. Baseline technology direction

The current provisional baseline is:

- Web/PWA: React, TypeScript strict mode, Vite.
- Application API: Node.js with Fastify and schema-validated contracts.
- Vision/ML worker: Python, initially a separately managed process.
- Persistence: PostgreSQL for durable metadata, users, permissions, jobs, results and audit records.
- Media: local filesystem/object-store abstraction for original captures and derivatives; do not put large binary media in ordinary relational rows by default.
- Browser cache: IndexedDB for cache and pending offline work, not the only durable copy.
- Live status/presence: WebSocket.
- Reliable device transfer: resumable HTTP upload over LAN as the baseline.
- WebRTC: optional live-media/peer-transfer path only after connectivity and relay limitations are proven.
- Collaboration: Yjs may be used for collaborative drafts/annotations; PostgreSQL remains authoritative for permissions, approvals, official measurements and audit.
- Job queue: PostgreSQL-backed durable job table initially. Consider NATS JetStream only when measured workload and deployment topology justify it.

This is not a mandate to install all components at once. Verify exact supported versions and compatibility before selecting versions. See `ARCHITECTURE.md` and `ENGINEERING_STANDARDS.md`.

## 5. Resource constraints

Treat 16 GB unified memory as a hard practical constraint for initial development:

- Start with one heavy inference job at a time.
- Bound queue length, worker concurrency, image dimensions, video duration, frame sampling and model cache.
- Avoid training while running live inference unless measurements prove it safe.
- Prefer compact pretrained models and classical CV baselines before training.
- Provide CPU fallback where feasible.
- Monitor memory pressure, thermal throttling, cold-start time and sustained throughput.
- Never silently upload private captures to a cloud service.

## 6. Required workflow for every task

### A. Understand
- Identify the user-visible outcome and affected workflow.
- Read relevant docs and inspect existing implementation.
- Identify assumptions, dependencies, data contracts and risks.
- Ask one focused question only if a missing decision blocks safe progress.

### B. Plan
- Propose a short implementation plan with acceptance criteria.
- Identify files/modules likely to change.
- Identify migration, compatibility, security, scientific-validity and rollback concerns.
- Keep scope aligned to the current milestone.

### C. Implement
- Make small cohesive changes.
- Keep boundaries explicit between UI, API, domain logic, worker execution and persistence.
- Validate input at trust boundaries.
- Use typed contracts and versioned schemas.
- Add useful structured logs without leaking sensitive data.
- Handle loading, empty, error, retry, cancellation and offline states in user-facing flows.

### D. Verify
- Run formatting, lint, type-check, unit tests and relevant integration/e2e tests available in the repo.
- Test failure paths, not only happy paths.
- For vision changes, test independent real captures and report dataset provenance.
- For measurement changes, test calibration and known physical references.
- For device transfer, test interrupted connections and retry.
- Record what was not tested and why.

### E. Report
Include:
- Summary of delivered behaviour.
- Files/modules changed.
- Commands/tests run and their actual results.
- Known limitations and unresolved risks.
- Whether any decision or migration needs approval.
- Recommended next task.

## 7. Definition of done

A task is not done merely because code compiles or a screen renders. It is done only when:
- The intended user workflow works end-to-end for its stated scope.
- Inputs, outputs and errors are defined.
- Permissions and data ownership are enforced server-side.
- Persistence and recovery behaviour are verified where applicable.
- Tests cover important success and failure paths.
- No misleading scientific or product claims are introduced.
- Documentation and decision records are updated where needed.
- Remaining limitations are explicitly stated.

## 8. Things you must not do

- Do not build the entire platform in one pass.
- Do not introduce Kubernetes, Kafka, a service mesh, or complex distributed infrastructure without measured need.
- Do not train a large model from scratch on the target laptop.
- Do not make internet connectivity mandatory for local capture and local processing.
- Do not use a public dataset just because it is downloadable; check its actual licence and provenance.
- Do not infer chemical composition, mass, purity by mass, hidden/occluded objects, or clinical diagnoses from insufficient visual evidence.
- Do not present synthetic data as real-world validation.
- Do not use face recognition or infer sensitive personal traits by default.
- Do not let browser clients authoritatively set identity, roles, permissions, official measurements or approval status.
- Do not execute arbitrary third-party Task Pack code in the initial platform.
- Do not add a dependency without checking maintenance, licence, platform compatibility, footprint and zero-cost suitability.

## 9. Phase-gated execution, regression protection and evidence governance

All development follows `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md` (`P00`–`P14`, modules `M00`–`M14`):

1. **Read before working:** Before modifying the project, read `AGENTS.md`, architecture docs, `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md`, `implementation/status/PHASE_STATUS.md`, current phase documentation, and existing API/database contracts.
2. **Strict phase execution:** Work on only one authorised phase at a time. Never skip a phase, start a future phase before approval, implement future-phase features prematurely, treat compilation as completion, or set a phase status to `ACCEPTED`. Only the human project owner may mark a phase `ACCEPTED`; agents set `READY_FOR_REVIEW` only with verified evidence.
3. **Protect existing functionality:** Before changing code, record the Git commit, inspect affected interfaces, and run baseline tests. After changes, run unit, integration, API/contract, regression, security, build, and static checks. If any previously accepted functionality breaks, stop forward work immediately and repair the regression. Never delete working functionality or weaken assertions to hide failures.
4. **Expand → Migrate → Contract compatibility:** Preserve existing public APIs and database compatibility across phases. Never execute destructive migrations without approval and verified recovery.
5. **Mandatory evidence & honest reporting:** Produce a Phase Completion Report under `implementation/evidence/phase-XX/` using Section 10 of `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md`. Explicitly classify every item as `PASS`, `FAIL`, `NOT TESTED`, or `BLOCKED`; never claim untested functionality works.
6. **Failure handling:** On any blocker, regression, security issue, or data-integrity problem, stop forward development, record evidence, propose a safe correction, and wait for human approval.
