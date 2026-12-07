# 01 — Product Definition, Scope and User Requirements

## 1.1 Product statement

The Camera Intelligence Platform is a local-first, camera-first visual evidence and analysis environment. It lets an operator capture or import visual data, select a domain-specific workflow, execute analysis on a local node, review the output, preserve provenance, collaborate with authorised people and export reproducible results.

It is a **platform with multiple specialised workflows**, not one general-purpose model. It must not claim that a single camera or model can reliably solve every industry problem.

## 1.2 Product objectives

1. Reduce friction between a phone camera and a workstation-based analysis workflow.
2. Preserve original captures and make every result traceable to source evidence.
3. Run useful analysis locally without a mandatory internet connection.
4. Provide a reusable runtime for independently versioned domain Task Packs.
5. Make measurements and AI results reviewable, qualified and scientifically defensible.
6. Support small teams through secure LAN transfer and collaboration.
7. Keep the essential platform buildable and operable at zero mandatory spend.

## 1.3 Personas and jobs-to-be-done

| Persona | Primary job | Key needs |
|---|---|---|
| Operator | Capture a sample/site/object | Camera guidance, simple capture, transfer status, quality warnings |
| Analyst | Run and interpret analysis | Task Pack selection, parameters, provenance, measurements, comparison |
| Reviewer | Validate findings | Source image, overlays, uncertainty, revision history, approve/reject |
| Workspace owner | Organise a team and evidence | Membership, access, retention, exports |
| Local administrator | Keep the node healthy | Storage, worker status, model assets, backups, diagnostics |
| Task Pack developer | Add a domain workflow | Typed manifest, adapters, test fixtures, versioning, licence metadata |

## 1.4 Core use cases

- Create a local workspace and project.
- Pair a phone to a workstation using a short-lived QR code.
- Capture a still image or short clip from the phone.
- Import media from device storage.
- Upload media over local Wi-Fi with resumable transfer.
- View evidence metadata and quality warnings.
- Select a compatible Task Pack.
- Configure a workflow using validated parameters.
- Submit, monitor, cancel or retry an analysis job.
- Inspect overlays and structured outputs.
- Add annotations and reviewer comments.
- Create calibrated measurements when the setup supports them.
- Export a report with original asset hashes, method versions and limitations.
- Work offline temporarily and reconcile queued operations when reconnected.

## 1.5 Product modules

### A. Workspace and project management
Provides tenant-like local workspaces, projects, membership and roles. Workspace is the primary security boundary. Projects organise work but must not weaken workspace authorisation.

### B. Device pairing and capture
Provides QR-based pairing, device revocation, camera permission UX, capture sessions and capture guidance. Camera capture must be user-initiated and visibly active.

### C. Evidence library
Stores original media, derived media, hashes, capture metadata, provenance, retention state and access policy. Original files are immutable after ingest.

### D. Task Pack catalogue
Shows installed and compatible workflows, required inputs, hardware needs, licence notices, intended use and limitations.

### E. Analysis workspace
Allows users to configure jobs, submit, observe progress, cancel, inspect outputs and rerun with changed parameters. A rerun creates a new job and never overwrites historical results.

### F. Measurement and annotation
Supports pixel-space geometry, calibrated planar measurements where valid, regions, labels, notes and review. Every measurement declares units, coordinate system and calibration context.

### G. Collaboration and review
Supports presence, draft annotations, comments, review assignments and explicit review decisions. Collaborative drafts are not the authoritative source for approval state.

### H. Reporting and export
Creates PDF/CSV/JSON and evidence bundles with provenance and limitations. Export must respect workspace permissions and redaction policy.

### I. Node administration
Shows API/database/worker status, storage capacity, runtime versions, installed models, Task Pack integrity, backup status and diagnostics.

## 1.6 Initial release boundary

Initial release should prove one coherent vertical slice:
- A local node can start and report health.
- Browser can request camera permission and capture an image.
- Capture is persisted as an original asset with a hash and metadata.
- Phone can pair to local node and transfer media reliably.
- One bounded analysis job can run locally and produce a traceable result.
- The user can review and export the result.

The first domain Task Pack is a controlled visible-particle/material workflow. It is not a claim of broad industrial validation.

## 1.7 Explicit non-goals

- Universal industry intelligence.
- Clinical diagnosis or treatment decisions.
- Structural safety certification.
- Material chemistry/mineral identification from ordinary RGB appearance.
- Mass or purity-by-mass estimation from a 2D image.
- Counting fully hidden or occluded particles.
- True 3D dimensions from one uncalibrated image.
- Automatic cloud upload or mandatory cloud account.
- Arbitrary third-party code execution.
- Distributed Kubernetes infrastructure in the first release.
- Face identification or sensitive-trait inference by default.

## 1.8 Product success measures

Measure workflow reliability before vanity adoption metrics:
- Capture completion rate and permission failure rate.
- Upload completion/retry rate and checksum mismatch rate.
- Time from capture to evidence availability.
- Job success, failure, cancellation and recovery rates.
- Median and p95 processing latency by input class.
- Memory pressure and thermal behaviour.
- Percentage of results with complete provenance.
- Scientific metrics appropriate to each Task Pack.
- Reviewer correction rate and abstention rate.
- Data-loss incidents (target zero).
