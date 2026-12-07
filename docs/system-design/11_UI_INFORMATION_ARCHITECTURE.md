# 11 — UI Information Architecture and Screen Workflow

## 11.1 Navigation model

Primary navigation:
1. Home / Node overview
2. Workspaces
3. Projects
4. Capture
5. Evidence
6. Task Packs
7. Analysis
8. Measurements
9. Reviews
10. Reports / Exports
11. Devices
12. Node settings

Contextual navigation should reduce unnecessary page changes: project pages can expose evidence, jobs, results and reports as tabs.

## 11.2 Screen map

### First-run
- Welcome / local node setup
- System readiness checks
- Create local admin
- Create workspace
- Create first project
- Pair device

### Home / node overview
- Node readiness (API, database, worker)
- Storage capacity and warning threshold
- Active jobs and queue
- Recent captures and results
- Connected devices
- Offline/online status

### Workspace
- Project list
- Members and roles
- Retention/security settings

### Project workspace
- Overview
- Evidence
- Analysis jobs
- Results
- Measurements
- Reviews
- Exports
- Activity/audit (permission-gated)

### Capture studio
- Camera selection
- Live preview
- Capture mode (still/short clip)
- Capture guidance
- Quality warnings
- Review/retake/accept
- Upload queue and transfer progress

### Evidence detail
- Original preview
- Metadata/provenance
- Hash and storage status
- Derivatives
- Related jobs/results
- Access and retention actions

### Task Pack catalogue/detail
- Domain and intended use
- Inputs and capture requirements
- Compatibility status
- Licence and model provenance
- Limitations
- Version selection

### Analysis setup
- Input evidence selection
- Task Pack/version
- Parameter form generated from schema
- Calibration selection
- Resource estimate/constraints where available
- Submit confirmation

### Job detail
- State and stage
- Progress
- Logs/messages safe for user display
- Cancellation/retry
- Input and Task Pack snapshot

### Result review
- Original/overlay comparison
- Detection/segmentation layers
- Metrics and uncertainty
- Quality flags/limitations
- Provenance
- Annotations
- Review decision

### Measurement workspace
- Image canvas
- Scale/calibration context
- Geometry tools
- Unit display
- Validity/uncertainty panel
- Revision history

### Device management
- Paired devices
- Last seen
- Capabilities
- Revoke
- Pair new device

### Node administration
- Runtime and hardware
- Worker and database health
- Storage
- Model/Task Pack asset integrity
- Backup status
- Logs/diagnostics

## 11.3 UX states

Every screen must explicitly handle:
- Loading.
- Empty state.
- Error state.
- Partial data.
- Offline.
- Permission denied.
- Unsupported capability.
- Processing.
- Cancelled.
- Insufficient evidence.
- Stale cached data.

## 11.4 Capture UX principles

- Never request camera permission on initial page load.
- Explain why camera access is needed.
- Show a persistent camera-active/recording indicator.
- Provide clear stop/retake controls.
- Do not imply a photo has been uploaded until server confirmation.
- Distinguish local pending, uploading, verifying and available states.
- Make quality warnings actionable (move closer, improve lighting, reduce glare, stabilise camera).

## 11.5 Result UX principles

- Always make the original source accessible.
- Distinguish machine output from human correction.
- Show units and coordinate space.
- Show calibration and uncertainty for physical measurements.
- Show quality flags and limitations near the result, not hidden in a settings page.
- Show abstention as a valid outcome, not a generic error.
- Never present model confidence as a probability unless calibrated and validated.

## 11.6 Design system direction

A functional scientific studio should prioritise:
- Clear hierarchy and dense-but-readable data layouts.
- Light-first, high-contrast visual environment.
- Canvas/workbench layouts for capture and result review.
- Consistent status semantics for asset/job/result states.
- Accessible keyboard interaction and visible focus.
- Responsive capture UI for phone and analysis UI for workstation.
- Real loading/progress feedback.
- No decorative 3D or animation that obscures scientific evidence or reduces performance.

Visual styling can be developed after the core workflow and information hierarchy are validated.
