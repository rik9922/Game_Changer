# 02 — System Context and Architecture

## 2.1 Architecture principles

- **Local-first:** local node is the default processing and storage authority.
- **Evidence-first:** source media and provenance precede analysis.
- **Modular monolith first:** strong module boundaries inside a small deployment; split processes where workload/runtime isolation is useful.
- **Task Pack modularity:** domain workflows are versioned and isolated from platform concerns.
- **Asynchronous processing:** long-running vision tasks are durable jobs, not synchronous HTTP requests.
- **Fail visibly:** unsupported inputs, poor image quality and insufficient evidence are explicit states.
- **Zero mandatory spend:** no essential path depends on paid services.
- **Scale only from evidence:** split services when resource, security, deployment or lifecycle needs justify it.

## 2.2 Context diagram

```mermaid
flowchart LR
  OP[Operator / Analyst / Reviewer]
  PHONE[Phone Browser / PWA]
  WEB[Workstation Browser / PWA]
  NODE[Local Application Node]
  DB[(PostgreSQL)]
  MEDIA[(Local Media Store)]
  WORKER[Python Vision Worker]
  PACKS[Task Packs and Model Assets]
  EXT[Optional External Sources]

  OP --> PHONE
  OP --> WEB
  PHONE <-->|Pair / Upload / Status| NODE
  WEB <-->|HTTPS / WebSocket| NODE
  NODE <--> DB
  NODE <--> MEDIA
  NODE <-->|Durable Job Contract| WORKER
  WORKER --> MEDIA
  WORKER --> PACKS
  NODE --> PACKS
  EXT -. optional dataset/model acquisition .-> PACKS
```

The optional external source is only for deliberate asset acquisition. Runtime processing must not silently send private captures to it.

## 2.3 Logical component architecture

### Client: PWA
Responsibilities:
- Authentication/session presentation.
- Workspace/project navigation.
- Camera access and capture lifecycle.
- Pairing QR display/scanning.
- Local pending-upload queue.
- Upload chunking/retry.
- Job progress and result review.
- Annotation/measurement interaction.
- Offline status and conflict resolution UI.

The client is not trusted to enforce permissions, declare official results, or decide job status.

### Application API: Fastify
Responsibilities:
- Auth/session and workspace authorisation.
- Device pairing and revocation.
- Media upload session creation/finalisation.
- Evidence metadata and access.
- Task Pack discovery/compatibility.
- Job creation, cancellation and status.
- Result, annotation and review APIs.
- WebSocket authentication and event delivery.
- Export orchestration and audit events.

Keep API routes thin. Use application services/use cases for business workflows and domain modules for invariants.

### Vision worker: Python
Responsibilities:
- Claim durable jobs.
- Fetch authorised input assets from local storage.
- Validate Task Pack and model compatibility.
- Decode/normalise media under resource limits.
- Execute preprocessing and algorithm/model.
- Generate overlays and structured outputs.
- Persist derivatives/results through controlled interfaces.
- Heartbeat, progress, cancellation and final status.

Worker must not trust arbitrary client-supplied paths or unrestricted Task Pack code.

### PostgreSQL
Authoritative for:
- Users, workspaces, memberships and roles.
- Device registrations and pairing state.
- Media metadata and provenance.
- Job lifecycle and durable events.
- Task Pack/model registry metadata.
- Result metadata and structured domain payload references.
- Calibration profiles, reviews and audit events.

### Local media store
Stores:
- Original images/videos.
- Thumbnails and display derivatives.
- Analysis overlays and result artifacts.
- Model files and Task Pack assets.
- Temporary upload and processing data.

Use a storage adapter so local filesystem can later be replaced by a compatible object store without rewriting domain logic. The initial adapter is local disk.

## 2.4 Deployment shape: first release

One workstation hosts:
- PWA static assets/API.
- PostgreSQL.
- Python worker.
- Local media directory.
- Optional local reverse proxy for HTTPS.

Phone and other clients connect over the LAN. The laptop may sleep or disconnect; therefore clients need clear offline/pending states. Do not claim the local node is available while it is asleep.

## 2.5 Process boundaries

Start with separate API and Python worker processes because the vision stack has distinct dependencies, resource needs and failure modes. PostgreSQL is a separate process. Do not introduce a separate microservice for every domain module.

Recommended initial runtime processes:
1. `api`: Fastify application.
2. `worker-vision`: Python job consumer.
3. `postgres`: database.
4. Optional `proxy`: local HTTPS termination.
5. Browser PWA: served client.

## 2.6 Request and job sequence

```mermaid
sequenceDiagram
  participant C as PWA
  participant A as Fastify API
  participant D as PostgreSQL
  participant S as Media Store
  participant W as Python Worker

  C->>A: Create upload session
  A->>D: Create pending asset/upload record
  A-->>C: Upload ID + chunk policy
  C->>A: Upload chunks
  A->>S: Stream chunks to temporary storage
  C->>A: Finalize upload
  A->>S: Verify assembled file + SHA-256
  A->>D: Mark asset available + provenance
  A-->>C: Evidence asset ID
  C->>A: Submit analysis request
  A->>D: Validate and create queued job
  A-->>C: Job ID
  W->>D: Claim job lease
  W->>S: Read original media
  W->>W: Execute Task Pack
  W->>S: Write overlays/artifacts
  W->>D: Persist result + terminal job state
  C->>A: Get job/result or receive WebSocket event
  A-->>C: Result metadata and authorised artifact URLs
```

## 2.7 Service extraction triggers

Extract a bounded context into a network service only if at least one is demonstrated:
- Independent scaling requirements.
- Different security boundary or trust level.
- Independent release cadence.
- Failure isolation cannot be achieved with process boundaries.
- Multiple nodes need the capability.
- A clear team ownership boundary exists.

Do not extract purely for theoretical scale.

## 2.8 Resilience and failure domains

- API restart must not lose queued jobs.
- Worker restart must allow expired leases to be reclaimed.
- Database outage must stop new authoritative writes and surface a clear degraded state.
- Disk-full must stop ingest safely before corrupting existing media.
- Partial uploads must expire and be cleaned only after a retention window.
- WebSocket loss must not lose durable job state; client can refetch snapshots.
- Original media must not be deleted merely because an analysis job failed.
