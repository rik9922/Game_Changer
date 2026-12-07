# 15 — Open Decisions and Research Register

## 15.1 Decisions already accepted provisionally

| Area | Baseline | Status |
|---|---|---|
| Product | Local-first camera visual intelligence platform | Provisional baseline |
| Architecture | Modular bounded contexts; local node first | Provisional baseline |
| Frontend | React + TypeScript + Vite PWA | Candidate baseline; verify exact compatibility |
| API | Node.js + Fastify | Candidate baseline; verify exact supported versions |
| Vision | Python worker | Provisional baseline |
| Database | PostgreSQL | Provisional baseline |
| Media | Local filesystem through storage abstraction | Provisional baseline |
| Jobs | PostgreSQL-backed durable job table initially | Provisional baseline |
| Device transfer | Resumable HTTP over LAN | Preferred first implementation |
| Live media | WebRTC optional | Deferred until POC |
| Collaboration | Yjs for drafts only if POC supports it | Optional |
| Broker | NATS JetStream deferred | Not required initially |
| Orchestration | No Kubernetes initially | Deferred |
| Budget | Zero mandatory spend | Hard constraint |

## 15.2 Open technical decisions

### Authentication for local node
Compare local password-based accounts, OS-integrated auth and passkey options for usability, offline behaviour, secure storage and recovery. Avoid external identity dependency for core local use.

### HTTPS for LAN
Determine a workable local HTTPS strategy for camera access on target mobile browsers. Evaluate certificate trust, local DNS/IP changes and onboarding complexity. A development-only self-signed setup may not be acceptable for non-technical users.

### Database and migration tooling
Select ORM/query layer only after schema and transaction requirements are understood. Compare migration ergonomics, type safety, query control and licence.

### Python environment manager
Select one project-level dependency/lock strategy after checking Python version and native wheel support. Do not reuse an unrelated conda environment.

### Media storage
Begin with local filesystem. Define quota, backup, integrity and path abstraction. Object storage is a future adapter, not a required dependency.

### Job scheduling
PostgreSQL job table first. Benchmark polling/locking and queue behaviour before adding NATS.

### Browser upload chunk size
Determine by mobile browser, Wi-Fi reliability, file size and retry cost in POC-02.

### Camera capture support matrix
Test actual browsers and device models; do not infer support from standards alone.

### Inference backend
Benchmark OpenCV CPU, PyTorch CPU/MPS, ONNX Runtime CoreML EP and Core ML where available. Keep a CPU baseline.

### Collaboration
Only add Yjs if concurrent draft editing is a real requirement and offline/reconnect POC passes.

## 15.3 Research checklist for every Task Pack

- [ ] Define user and decision context.
- [ ] Define intended use and non-goals.
- [ ] Identify physical/visual observability limits.
- [ ] Define capture protocol and camera constraints.
- [ ] Find datasets and confirm licences individually.
- [ ] Establish independent ground truth.
- [ ] Define train/validation/test split to avoid leakage.
- [ ] Select metrics and abstention policy.
- [ ] Benchmark on target hardware.
- [ ] Review privacy, safety and regulatory boundaries.
- [ ] Document reproducibility and model provenance.

## 15.4 Change-control template

For any material baseline change, record:
- Current choice and observed problem.
- Evidence and reproducible test.
- Alternatives considered.
- Compatibility matrix.
- Licence/cost/privacy impact.
- Performance and resource impact.
- Migration and rollback.
- Decision owner and status.

## 15.5 Research source register

Primary/standards references used to ground this design:

1. W3C Media Capture and Streams — browser camera permissions, privacy and indicators: https://www.w3.org/TR/mediacapture-streams/
2. OWASP ASVS 5.0 — application security verification requirements: https://asvs.owasp.org/
3. OWASP ASVS V5 File Handling — file type/size policy and upload risk controls: https://github.com/OWASP/ASVS/blob/master/5.0/en/0x14-V5-File-Handling.md
4. Vite documentation — build tool architecture and configuration: https://vite.dev/guide/
5. Fastify Vite documentation — example Fastify/Vite integration and project layout: https://vite.fastify.dev/guide/getting-started

Additional primary sources must be added during implementation for exact Node/Python/database/vision-runtime versions and licence review. A reference link is not proof that a particular package version works on the target hardware.
