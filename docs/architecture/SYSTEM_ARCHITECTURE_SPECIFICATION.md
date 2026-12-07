# System Architecture Specification

**Document ID:** CIA-ARCH-001  
**Version:** 1.0-provisional  
**Date:** 2026-12-07  
**Decision:** Edge-first, local-first, microservices-ready architecture

## 1. Product definition

The product is a camera-native visual intelligence ecosystem. It accepts images, video and supported camera streams from existing laptops and mobile devices; validates capture quality; runs appropriate computer-vision and measurement workflows locally; records evidence, provenance and uncertainty; and supports controlled collaboration and synchronization.

It is not one universal AI model. It is a platform composed of reusable visual-processing capabilities and industry-specific Task Packs.

### Initial target domains

1. Particle and material inspection — flagship proof of value.
2. Civil surface inspection — second validation domain.
3. Human pose and movement analytics — third validation domain, with privacy controls.
4. Later candidates: agriculture, manufacturing, environmental monitoring, microscopy research, logistics and facilities inspection.

## 2. Architecture principles

1. **Local-first:** core capture, analysis, evidence and reporting work without a cloud dependency.
2. **Edge-native:** customer-owned computers can host processing and data.
3. **Camera-first:** capture, calibration, camera metadata and media provenance are first-class concepts.
4. **Task/model/runtime separation:** a task definition is not tied to one model or inference runtime.
5. **Bounded resource use:** queues, memory limits, concurrency limits and cancellation are mandatory.
6. **Evidence-first:** preserve original input, transformations, model version, calibration and review history.
7. **Uncertainty-aware:** invalid conditions and low-confidence outputs must be surfaced, not silently converted to facts.
8. **Microservices-ready, not microservices-maximal:** clear bounded contexts now; extract services when independent deployment or scaling is justified.
9. **Open formats and replaceable infrastructure:** avoid vendor lock-in and proprietary-only storage formats.
10. **Security and privacy by default:** least privilege, explicit sharing, local retention controls and no unnecessary biometric processing.

## 3. Logical architecture

```mermaid
flowchart TB
  subgraph Clients[Camera clients]
    PWA[Web PWA]
    PHONE[Mobile browser / companion]
    LAPTOP[Laptop camera]
  end
  subgraph Edge[Local intelligence node]
    API[Fastify application API]
    VISION[Python vision worker]
    JOBS[Durable job table / scheduler]
    DB[(PostgreSQL metadata)]
    FILES[(Local media and model files)]
    COLLAB[Collaboration adapter]
  end
  subgraph Packs[Task Pack layer]
    PARTICLE[Particle and material]
    CIVIL[Civil inspection]
    HUMAN[Human motion]
  end
  PWA --> API
  PHONE --> API
  LAPTOP --> PWA
  API --> JOBS
  JOBS --> VISION
  VISION --> Packs
  API --> DB
  VISION --> DB
  API --> FILES
  VISION --> FILES
  PWA <--> COLLAB
  COLLAB <--> API
```

## 4. Initial deployment topology

The initial local deployment consists of:

- One React + TypeScript PWA served locally.
- One Fastify + TypeScript application process.
- One Python vision-worker process, initially with controlled concurrency of one heavy job.
- One local PostgreSQL instance.
- Local filesystem directories for original media, derived assets, models, temporary work and backups.
- Optional CVAT, DVC and MLflow tools started only when needed; they are research tools, not always-on product dependencies.

Use native processes and a simple documented launcher first. Docker Compose may be used for reproducible integration tests, but Docker Desktop must not be required for normal local operation.

## 5. Bounded contexts and future service boundaries

| Context | Owns | Initial location | Extraction trigger |
|---|---|---|---|
| Identity/workspace | users, organizations, roles, project membership | API module | independent org/security lifecycle or scale |
| Camera/device | pairing, camera sessions, capabilities, capture metadata | API module + client | device fleet complexity or independent release |
| Media/assets | asset metadata, derivatives, storage policy | API module + filesystem adapter | storage throughput, remote storage or independent lifecycle |
| Workflow/jobs | task state, retries, scheduling, cancellation | API module + PostgreSQL job table | multiple worker pools/nodes or queue throughput |
| Visual intelligence | preprocessing, detection, segmentation, tracking, measurement | Python worker | independent accelerator pools / model runtime needs |
| Model/dataset registry | model manifests, dataset manifests, provenance, licence status | API module + research tooling | multi-team governance or distribution |
| Collaboration/sync | presence, annotations, sync protocol, conflict records | client + adapter | multi-node or large concurrent collaboration |
| Reporting/evidence | reports, immutable evidence references, review records | API module | export throughput or compliance requirements |

Do not create one microservice per algorithm. Detection, segmentation, classification and measurement are capabilities within the visual-intelligence domain until workload or lifecycle evidence justifies separation.

## 6. Service contracts and communication

### Synchronous

- REST/JSON over HTTP for commands and queries.
- OpenAPI generated or validated from route schemas.
- JSON Schema for request, response and Task Pack manifest validation.
- WebSocket for progress, presence and live application events.

### Media transport

- MediaDevices API for browser capture.
- WebRTC for live peer media/data where required and feasible.
- For first LAN POC, HTTP upload is the simpler baseline; do not make continuous WebRTC streaming a prerequisite for basic capture.
- Remote WebRTC may require STUN/TURN infrastructure. No global relay availability is promised in the zero-budget edition.

### Asynchronous jobs

Initial implementation: PostgreSQL-backed durable job table with transactional job creation, lease/claim, heartbeat, retry count, backoff, cancellation, timeout, idempotency key and terminal states.

Future implementation: NATS JetStream when independently deployed workers/nodes need durable event delivery, replay or fan-out. Keep a queue adapter so application modules do not depend directly on a specific broker.

### Delivery semantics

Assume at-least-once job execution. Make handlers idempotent. Do not claim exactly-once execution. Persist job state transitions and output asset references transactionally where possible.

## 7. Data architecture

### PostgreSQL owns

- Users, workspaces, memberships and access policy.
- Projects, inspections and workflow configuration.
- Device registrations and camera metadata.
- Job state and execution history.
- Task Pack manifests and versions.
- Model/dataset provenance metadata and licence review status.
- Measurement records, review decisions and audit events.

### Filesystem owns

- Original images and videos.
- Normalized/derived images.
- Masks, crops, thumbnails and annotated evidence.
- Model weights and runtime artifacts.
- Dataset files and experiment outputs.

Database records store stable asset IDs, hashes, paths through a storage abstraction, MIME type, dimensions, timestamps and provenance. Never store a full video blob in ordinary relational rows by default.

### Browser local storage

IndexedDB may hold offline work queues, drafts, small metadata and pending collaboration updates. Large media persistence is quota-limited and browser-dependent; treat it as a cache, not the only durable source.

## 8. Task Pack architecture

Each Task Pack must have a manifest describing:

- Unique ID, semantic version, publisher and description.
- Domain and intended use.
- Supported input media and accepted formats.
- Capture requirements and calibration requirements.
- Processing graph and capability requirements.
- Model artifact identifiers, hashes, runtime and hardware requirements.
- Output schema and measurement units.
- Confidence/uncertainty semantics and abstention conditions.
- Validation protocol, datasets, metrics and known limitations.
- Dependency and model licences.
- Security permissions and filesystem/network access requirements.

Task Packs must not execute arbitrary untrusted code with unrestricted host access. The first release should load only built-in, reviewed packs. A third-party SDK/marketplace is deferred until sandboxing, signing, dependency isolation and update security are designed.

## 9. Scientific validity and measurement

A pixel count is not a physical measurement. Physical dimensions require a known scale or calibrated camera geometry, controlled capture conditions and an uncertainty estimate. Perspective, lens distortion, depth variation, occlusion, motion blur and object overlap can invalidate measurement.

For each Task Pack, define ground truth and measurement protocol before selecting a model. Report accuracy metrics appropriate to the task: precision, recall, F1, AP/IoU for detection/segmentation; MAE/RMSE and limits of agreement for measurement; count error and exact-count rate for counting. Report performance by capture condition, not only aggregate scores.

Medical research features are initially research/quantification tools, not diagnosis or clinical decision support. Any later medical intended use requires a separate regulatory assessment for each target jurisdiction. Human analytics must avoid identity recognition and sensitive trait inference by default.

## 10. Security and privacy

- Explicit camera permission and visible capture state.
- Pair devices with a short-lived, one-time token or QR code; bind to workspace and node.
- TLS for browser access to local network origins where secure-context APIs require it.
- Authentication and role-based authorization for shared projects.
- Signed or integrity-checked Task Pack/model artifacts.
- No arbitrary plugin execution in the initial product.
- Secrets stored outside source control.
- Audit access to original evidence and derived outputs.
- Configurable retention, deletion and export.
- No automatic upload to external providers.
- Encrypt sensitive records at rest where practical; document the limits of local-device encryption and backups.

## 11. Observability and reliability

Use structured logs (Pino in Node; standard Python logging with structured formatter), request/job correlation IDs, process health checks and resource metrics. Add OpenTelemetry traces/metrics when there are multiple processes or service boundaries that benefit from distributed tracing.

Minimum metrics: API latency/error rate, job queue depth/age, job success/failure/retry rate, inference latency, peak RSS, MPS availability, model load time, media throughput, storage free space and device reconnect rate.

## 12. Resource budget policy for 16 GB unified memory

This is a policy, not a hardware guarantee:

- Keep the OS and browser usable; do not allocate all memory to AI.
- One heavy model loaded at a time initially.
- One heavy inference job at a time until benchmarked.
- Avoid simultaneous training and real-time camera processing.
- Sample video frames adaptively; do not decode entire videos into memory.
- Use bounded queues and stream large files.
- Use CPU fallback if MPS is unavailable or unsupported for an operation.
- Record peak memory and thermal/performance behavior for every POC.
- Stop/evict idle models after configurable inactivity.

## 13. Scaling path

1. Single local node: one API, one worker, local PostgreSQL/filesystem.
2. Small team LAN: multiple clients, shared local node, role-based access, queued analysis.
3. Organization: separate worker machines and extracted media/workflow/collaboration services where justified.
4. Multi-site: independently operating edge nodes with explicit synchronization policies.
5. Large platform: optional hosted control plane, object storage and autoscaled workers, never mandatory for local core operation.

Kubernetes, service mesh, Kafka and multi-region cloud are deferred until measured operational requirements justify them.

## 14. Architecture decision records required before implementation

- ADR-001: local-first deployment and data ownership.
- ADR-002: initial monorepo and process boundaries.
- ADR-003: Node/Python responsibility split.
- ADR-004: PostgreSQL job queue versus broker threshold.
- ADR-005: media storage abstraction and content hashing.
- ADR-006: Task Pack manifest and execution contract.
- ADR-007: model/runtime portability policy.
- ADR-008: calibration and uncertainty representation.
- ADR-009: local-network TLS and device pairing.
- ADR-010: collaboration data model and conflict policy.

## 15. Exit criteria for architecture phase

Architecture is ready for implementation planning only when all six POCs have recorded results, the compatibility matrix is tested on the target Mac, all chosen dependencies have licence review, and the team has accepted the measurable limits of local hardware and network connectivity.
