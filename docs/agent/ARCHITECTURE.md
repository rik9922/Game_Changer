# System Architecture — Provisional Baseline v1.0

## 1. Architecture style

**Edge-first, local-first, modular platform with bounded contexts and selectively separated processes.**

Begin with one local node and a small number of independently testable processes. Preserve extraction paths for future scale, but do not distribute everything prematurely.

## 2. Logical topology

```text
Mobile / Laptop Browser (PWA)
  ├── Camera APIs (MediaDevices)
  ├── Local cache / pending work (IndexedDB)
  ├── Pairing and capture UI
  └── HTTPS / WebSocket
          │
          ▼
Local Application Node
  ├── Fastify API
  │    ├── Identity / workspace / permissions
  │    ├── Device pairing
  │    ├── Media ingest / evidence metadata
  │    ├── Task Pack registry
  │    ├── Job lifecycle / result APIs
  │    └── Audit / export
  │
  ├── PostgreSQL
  │    ├── users, workspaces, memberships
  │    ├── devices, media metadata, provenance
  │    ├── jobs, job events, results metadata
  │    ├── Task Pack and model registry
  │    └── audit records
  │
  ├── Local media storage
  │    ├── immutable originals
  │    ├── derived media / thumbnails
  │    ├── model assets
  │    └── temporary processing files
  │
  └── Python Vision Worker
       ├── OpenCV baseline
       ├── model/runtime adapters
       ├── measurement/calibration
       └── versioned Task Pack execution
```

This diagram is logical. The first implementation may run API, database and worker on one machine, but keep process boundaries and contracts clear.

## 3. Technology direction

| Concern | Provisional choice | Constraint |
|---|---|---|
| PWA | React + TypeScript + Vite | Verify exact version and browser APIs |
| API | Node.js + Fastify | JSON Schema/TypeBox-style contracts |
| Vision | Python | Separate worker process; avoid coupling Python runtime to API |
| Database | PostgreSQL | Durable metadata and transactional state |
| Media | Local filesystem behind storage interface | Preserve originals and hashes |
| Browser cache | IndexedDB | Cache/pending queue only |
| Job queue | PostgreSQL job table | Leases, heartbeat, retry, backoff, cancellation |
| Progress | WebSocket | Reconnect and replay/snapshot strategy |
| Reliable transfer | Resumable HTTP over LAN | Baseline before WebRTC |
| Live media | WebRTC, optional | Cross-network use may require TURN |
| Draft collaboration | Yjs, optional | Not authoritative for approvals or measurements |
| Observability | Pino / Python logging | Structured logs; no secrets or raw private media |

Technology versions are provisional until compatibility tests and lockfiles prove them. See `ENGINEERING_STANDARDS.md`.

## 4. Bounded contexts

- **Identity and Access:** users, sessions, roles, workspace membership and authorisation.
- **Device and Capture:** device pairing, camera session metadata and capture context.
- **Evidence:** original media, hashes, metadata, derivatives, retention and provenance.
- **Task Pack Registry:** manifests, versions, compatibility and installed assets.
- **Job Orchestration:** submission, queueing, leases, cancellation, retries and state transitions.
- **Vision Execution:** image/video preprocessing, algorithm/model execution and result packaging.
- **Measurement:** calibration profiles, units, image-space geometry, uncertainty and result provenance.
- **Review and Collaboration:** annotations, comments, presence, review states and revisions.
- **Reporting and Audit:** exports, reproducibility records and immutable audit events.

Do not create a separate network service for every context in the first milestone. Module boundaries first; process/service extraction only when justified.

## 5. Job lifecycle

Use explicit, validated transitions. A suggested lifecycle:

`queued → leased → running → succeeded | failed | cancelled`

Optional states such as `retry_wait` may be added if needed. Every transition must be persisted. Worker ownership must use a lease/heartbeat so abandoned work can be recovered safely.

Required properties:
- Idempotent submission or duplicate detection.
- Bounded retries with backoff.
- Cancellation checked at safe execution boundaries.
- Worker crash recovery.
- Explicit timeout and failure classification.
- Progress events are informative but not the source of truth.
- Result commit is atomic from the application's perspective.

## 6. Storage ownership

- PostgreSQL owns durable metadata and authoritative state.
- Local media storage owns binary originals and derived artifacts.
- IndexedDB owns browser-local cache and unsent/pending operations.
- Yjs documents may own collaborative drafts, not authoritative approval or measurement records.
- Model and Task Pack assets must be versioned, integrity-checked and linked to execution records.

## 7. Scaling path

1. Single local node.
2. LAN team node with multiple capture devices and bounded worker pool.
3. Separate vision workers when resource isolation or independent scaling is demonstrated.
4. Multiple site/edge nodes with explicit synchronisation boundaries.
5. Optional hosted control plane only if the user later approves the cost, privacy and operational model.

Do not add Kubernetes, Kafka, service mesh or multi-region infrastructure by default.

## 8. Key architectural risks

- Browser camera access generally requires a secure context; local-network HTTPS setup must be tested.
- Device/browser camera capabilities vary.
- Wi-Fi isolation, firewalls and NAT affect connectivity.
- WebRTC peer connectivity is not guaranteed without relay infrastructure.
- macOS MPS/Core ML/ONNX execution-provider support varies by OS, package build and model operators.
- Local media storage needs capacity monitoring, backup, integrity checks and deletion workflows.
- Collaborative conflict resolution must not silently rewrite official scientific records.
