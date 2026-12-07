# 04 — End-to-End Workflow Design

## 4.1 First-run and local node setup

**Goal:** make the local node usable without a hosted account or paid cloud service.

1. User installs/runs the local application bundle or development stack.
2. Setup checks OS/architecture, free disk, database readiness, API readiness and worker readiness.
3. User creates the initial local administrator identity.
4. User creates a workspace and project.
5. Application generates a local-node identity and pairing endpoint.
6. User sees health status and a QR pairing option.
7. System explains that the workstation must remain awake and connected for phone-to-node processing.

Failure handling:
- Database unavailable: show degraded setup and do not claim ready.
- Worker unavailable: capture/import may still be allowed, but analysis is marked unavailable.
- Disk below configured threshold: warn and block large uploads before data loss.
- HTTPS unavailable: explain browser camera/pairing restrictions and provide supported setup path; do not silently downgrade authenticated traffic.

## 4.2 Device pairing workflow

```mermaid
sequenceDiagram
  participant P as Phone PWA
  participant N as Local Node API
  participant DB as PostgreSQL
  participant U as User

  U->>N: Open Pair Device
  N->>DB: Create one-time pairing challenge
  N-->>U: Display QR with short-lived token
  U->>P: Scan QR
  P->>N: Exchange token
  N->>DB: Validate hash, expiry, unused state
  N->>DB: Consume token and register device
  N-->>P: Device session + node details
  P-->>U: Show paired node/workspace
```

Rules:
- QR token is one-time, short-lived and high entropy.
- Pairing token grants only device registration within the intended workspace; it is not an administrator credential.
- Device session can be revoked.
- Pairing must be rate-limited and audited.
- Display node identity so the user can detect pairing to the wrong workstation.

## 4.3 Camera capture workflow

1. User opens Capture.
2. UI explains purpose and requests camera permission only after user action.
3. User selects available camera and capture mode.
4. UI displays live preview and a clear recording/camera-active indicator.
5. User captures still or starts/stops a short clip.
6. Client records available metadata: capture time, dimensions, selected device label where permitted, settings and client version.
7. Client runs basic quality checks (blur, exposure, frame quality) where implemented.
8. User reviews preview and can retake or accept.
9. Accepted capture becomes a pending local asset.
10. Client queues upload if node is unavailable.

The browser camera API is permission-gated and may expose sensitive data. Avoid requesting camera access on page load; make capture deliberate and visible. W3C Media Capture specification discusses explicit consent and privacy indicators. [Source](https://www.w3.org/TR/mediacapture-streams/)

## 4.4 Media ingest and resumable upload

1. Client requests an upload session with declared file size, content type and optional expected hash.
2. API checks workspace permission, quota/limits and allowed media policy.
3. API creates a pending asset and upload session.
4. Client sends numbered chunks.
5. API streams chunks to temporary storage; never buffers an entire large video in memory.
6. API records chunk receipt and supports safe retry of the same chunk.
7. Client finalises upload.
8. Server verifies chunk completeness, assembled size, actual file signature and SHA-256.
9. Server performs metadata extraction and safe media probing.
10. Server atomically moves the object to immutable original storage and marks asset available.
11. API emits durable evidence-created event.
12. Client removes pending local upload only after server confirms availability.

Idempotency:
- Each upload chunk has upload ID + chunk index + chunk hash.
- Repeating an identical chunk is safe.
- Conflicting duplicate chunk content is rejected.
- Finalisation is idempotent.
- A content hash can identify duplicates, but deduplication must respect workspace privacy and retention policy.

## 4.5 Analysis submission workflow

1. User selects one or more available evidence assets.
2. User selects a Task Pack version.
3. UI checks declared input requirements and calibration prerequisites.
4. User configures validated parameters.
5. API verifies workspace access to every asset and Task Pack compatibility.
6. API creates immutable job request snapshot and idempotency key.
7. Job enters `queued`.
8. Worker claims a lease and begins execution.
9. Client receives progress through WebSocket; if disconnected, it refetches job snapshot/events.
10. Worker stores result artifacts and result metadata.
11. Job becomes terminal.
12. UI shows success, partial, insufficient evidence or failure distinctly.

A long-running analysis must not be held open as an HTTP request.

## 4.6 Worker execution workflow

```mermaid
flowchart TD
  Q[Poll / claim eligible job] --> L{Lease acquired?}
  L -- No --> Q
  L -- Yes --> V[Validate job, inputs, pack and model]
  V --> C{Cancellation requested?}
  C -- Yes --> X[Mark cancelled]
  C -- No --> I[Load authorised input assets]
  I --> P[Preprocess and assess quality]
  P --> E{Evidence sufficient?}
  E -- No --> A[Create insufficient-evidence result]
  E -- Yes --> R[Run Task Pack algorithm]
  R --> O[Validate output schema and metrics]
  O --> F[Write artifacts and provenance]
  F --> S[Commit result and succeed]
  A --> S
  X --> T[Release lease and finish]
```

Worker rules:
- Claim job transactionally.
- Lease with expiry and heartbeat.
- Check cancellation at safe boundaries.
- Do not trust file paths from job JSON; resolve asset IDs through authorised storage metadata.
- Use bounded memory and execution time.
- Validate output before commit.
- Write artifacts to temporary names, verify hashes, then atomically publish.
- A crash must not leave a false success.

## 4.7 Result review workflow

1. Analyst opens result.
2. UI displays original source and overlays separately.
3. Result summary shows status, limitations, quality flags and provenance.
4. User inspects detections/segments/measurements.
5. User may add annotation or correction.
6. Original machine output remains preserved.
7. Reviewer may approve, reject or request re-analysis with rationale.
8. Decision creates a revision and audit event.
9. Report export uses the selected result/review revision and includes traceability.

## 4.8 Calibrated measurement workflow

1. User chooses camera/device and measurement task.
2. UI guides capture of calibration target (checkerboard/ChArUco or defined reference).
3. System estimates camera parameters and evaluates calibration quality.
4. User records known reference dimensions and uncertainty.
5. Calibration profile is stored with device/camera/method/version and validity.
6. User captures subject in a geometry compatible with the calibration.
7. Measurement engine checks whether planar assumptions and target geometry are valid.
8. Output declares coordinate space, unit, calibration ID and uncertainty.
9. If geometry is invalid or unknown, system returns pixel units or abstains.

Do not treat a planar homography as a universal depth correction.

## 4.9 Offline workflow

- Client stores a local pending operation queue in IndexedDB.
- Every queued operation has a stable client-generated ID and idempotency key.
- Pending captures remain visible with local-only status.
- On reconnect, client asks server for current state before replay.
- Uploads resume from confirmed chunk receipt.
- Draft annotations can merge if using a tested CRDT workflow.
- Permission changes are revalidated on the server; a queued operation may be rejected after access revocation.
- Official measurements/reviews never auto-merge silently.

## 4.10 Collaboration workflow

Initial collaboration scope:
- Presence and online status.
- Draft annotations/comments.
- Review assignment and explicit decisions.
- Read-only evidence sharing within workspace permissions.

Yjs may manage concurrent draft document state, but server-side authorisation is required for every subscription/update. PostgreSQL remains authoritative for review state, official measurement values, roles and audit. Do not use CRDT convergence as proof of scientific correctness.

## 4.11 Export workflow

1. User chooses report scope and output format.
2. API verifies permission for all included assets/results.
3. Export service builds a manifest of source hashes, Task Pack/model versions, parameters, calibration and review state.
4. Report generator creates PDF/CSV/JSON and optionally a media bundle.
5. Export artifact is hashed and stored.
6. User downloads through an authorised short-lived endpoint.
7. Export event is audited.

Redact private metadata (e.g. GPS EXIF) according to workspace policy and explicit export choice.
