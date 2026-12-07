# 14 — Implementation Roadmap and Delivery Slices

## Phase 0 — Repository audit and environment proof

Deliverables:
- Repository structure and code audit.
- Git status/branch confirmation.
- Dependency and licence inventory.
- Local OS/runtime/browser compatibility report.
- Current-state vs target architecture gap list.
- ADRs for any necessary deviations.

Do not begin a broad rewrite.

## Phase 1 — Local node skeleton

Deliverables:
- Monorepo/workspace setup if appropriate after audit.
- PWA shell and API health endpoints.
- PostgreSQL schema/migration baseline.
- Local media storage adapter.
- Structured logging and configuration validation.
- Start/stop/health scripts.

Acceptance:
- Fresh setup documented.
- API/database readiness works.
- No secret committed.
- No paid external dependency.

## Phase 2 — Capture and evidence ingest (POC-01)

Deliverables:
- Camera permission/capture UI.
- Still capture and short clip.
- Local pending capture state.
- Upload session and streaming ingest.
- Asset metadata/hash.
- Evidence detail screen.
- Retake/delete/export behaviour.

## Phase 3 — Secure phone pairing and LAN transfer (POC-02)

Deliverables:
- Pairing session API and QR.
- Device registration/revocation.
- Resumable chunk upload.
- Integrity verification.
- WebSocket status.
- Interrupted transfer recovery.

## Phase 4 — Durable job and worker foundation

Deliverables:
- Job schema/state machine.
- Worker claim/lease/heartbeat.
- Worker process and typed contract.
- Cancellation and retry classification.
- Resource limits and diagnostics.
- Minimal result persistence.

## Phase 5 — First Task Pack: particle inspection (POC-03)

Deliverables:
- Pack manifest and schemas.
- Capture protocol.
- OpenCV baseline.
- Ground-truth dataset and evaluation script.
- Result overlays and limitations.
- Review screen.

## Phase 6 — Calibrated measurement (POC-04)

Deliverables:
- Calibration capture and profile.
- Geometry module.
- Unit/coordinate-space contracts.
- Uncertainty and validity.
- Known-reference evaluation.

## Phase 7 — Local runtime optimisation (POC-05)

Deliverables:
- Runtime adapter benchmark harness.
- CPU/MPS/Core ML/ONNX support only where proven.
- Model cache and eviction.
- Bounded scheduler.
- Resource dashboard.

## Phase 8 — Collaboration (POC-06)

Deliverables:
- Membership and role refinement.
- Presence.
- Draft annotations/comments.
- Offline sync and conflict handling.
- Explicit review revisions.

## Phase 9 — Additional Task Packs

Each pack requires:
- Domain discovery.
- Intended-use/non-goal definition.
- Dataset/model licence register.
- Capture protocol.
- Ground truth.
- Expert validation where required.
- Performance/safety evaluation.
- UI and report integration.

Do not start multiple domain packs in parallel before the first pack proves the extension contract.

## Delivery discipline

- One phase at a time.
- One vertical slice at a time.
- No unrelated large refactors.
- Demo with real captures, not only fixtures.
- Keep acceptance evidence in `docs/poc/<poc-id>/`.
- Update the architecture decision log whenever evidence changes a baseline decision.
