# Product Context — Camera Intelligence Platform

## 1. Product definition

A local-first visual intelligence platform that turns camera captures into traceable, reviewable visual evidence and domain-specific analysis.

A user can:
1. Pair a phone or other capture device with a local workstation.
2. Capture or import images and short videos.
3. Select a Task Pack suited to the inspection/research problem.
4. Run a guided workflow locally.
5. Review detections, segmentations, measurements, uncertainty and quality warnings.
6. Save results with source-media provenance and processing metadata.
7. Collaborate with authorised team members and export evidence.

The platform is a reusable foundation. It is not a universal AI model and does not promise that every domain can be solved by one camera or one algorithm.

## 2. Product ambition

Support multiple domains over time, potentially including:
- Agriculture and crop/plant observation.
- Civil engineering and surface/structural visual inspection.
- Manufacturing and quality inspection.
- Materials and granular-particle analysis.
- Environmental and field research.
- Human pose/movement research.
- Medical or biomedical research under strict research-only and governance boundaries.

These are candidate domains, not a claim that the product is already validated for them. Each domain requires its own data, ground truth, workflow, validation and risk assessment.

## 3. Core product principles

### Local-first
Prefer local capture, processing, storage and review. The system should continue useful work without an internet connection once required assets are available.

### Evidence-first
Every result must link back to source media, capture context, processing version, model/algorithm version and review history.

### Modular by domain
A Task Pack owns domain-specific workflow logic and output definitions. The platform runtime owns capture, identity, storage, jobs, permissions, collaboration and audit.

### Scientific honesty
Show uncertainty, limitations, quality flags and abstentions. A result can be “insufficient evidence”; the system must not invent certainty.

### Zero-budget operability
Core development and essential workflows must be buildable and runnable using free/open-source tools and locally available hardware. Optional paid integrations may never become mandatory without explicit user approval.

### Progressive complexity
Start with a working local node and a small number of validated workflows. Add distributed deployment only when a real requirement and test evidence justify it.

## 4. Primary user roles

- **Workspace owner:** creates a workspace, manages membership and retention settings.
- **Operator/capture user:** captures or imports evidence and runs permitted workflows.
- **Analyst/researcher:** reviews evidence, annotations, measurements and analysis outputs.
- **Reviewer/approver:** checks and approves/rejects results where the workflow supports formal review.
- **Administrator:** manages local installation, system configuration, model/Task Pack availability and diagnostics.

One person may hold multiple roles in an early prototype. Enforce permissions in the backend even if the initial UI is simple.

## 5. Core product areas

1. **Workspace and projects** — organisational context and access boundaries.
2. **Device pairing** — secure short-lived pairing between mobile capture device and local node.
3. **Camera and media capture** — permissions, camera selection, still/video capture, import and quality checks.
4. **Evidence library** — original media, derivatives, metadata, hashes, provenance and retention.
5. **Task Pack catalogue** — installed, compatible, versioned domain workflows.
6. **Analysis workspace** — job submission, progress, cancellation, result review and quality flags.
7. **Measurement and annotation** — calibrated image-space/2D measurements, regions, labels and reviewer comments.
8. **Reports and export** — reproducible outputs with source and processing traceability.
9. **Collaboration** — presence, draft annotations, review comments and offline reconciliation.
10. **System settings and diagnostics** — local runtime, storage, workers, model assets, device status and logs.

## 6. Non-goals for the initial release

- A universal model that understands every industry.
- Guaranteed operation on every phone, browser, camera or operating system.
- Cloud-first processing or mandatory hosted accounts.
- Large-scale distributed orchestration before local workflows are proven.
- Arbitrary execution of third-party code or plugins.
- Clinical diagnosis, treatment recommendations or autonomous safety decisions.
- Chemical composition, material identity or mass estimation from ordinary RGB images without a validated modality and method.
- True 3D reconstruction from a single uncalibrated 2D image.
- Hidden/occluded object counting from pixels that do not show the objects.
- Identity recognition or sensitive-trait inference.

## 7. Initial milestone

The first milestone is not a polished multi-industry product. It is to prove:
- Reliable laptop/mobile camera capture.
- Secure phone-to-workstation pairing.
- Reliable local wireless media transfer, including interrupted-transfer recovery.
- A bounded local processing job can run and return traceable results.
- A controlled particle/material workflow can produce measurable, honestly qualified outputs.
- Calibration-based 2D measurement can be validated against known references.

Do not jump to broad domain coverage before these foundations work.
