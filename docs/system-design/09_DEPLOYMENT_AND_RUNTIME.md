# 09 — Deployment, Process Model and Runtime Operations

## 9.1 Development topology

Recommended local developer topology:
- `apps/web`: Vite development server.
- `apps/api`: Fastify API.
- `services/vision-worker`: Python worker.
- PostgreSQL: local service or Docker Compose if Docker is already available and acceptable.
- `var/`: ignored local runtime data.
- Optional local HTTPS proxy for mobile camera testing.

Do not require Docker Desktop if its terms, resource use or installation burden are unacceptable. Native local processes are valid for development.

## 9.2 Production-like local node

One workstation runs:
- Static PWA assets and API.
- PostgreSQL.
- Worker process.
- Media storage.
- HTTPS endpoint suitable for LAN clients.

A service manager or documented start/stop scripts should supervise processes. Do not assume a terminal remains open indefinitely.

## 9.3 Node readiness

Readiness should check:
- Database connection and migration state.
- Media storage writable and capacity threshold.
- Worker heartbeat.
- Required Task Pack/runtime availability.
- TLS endpoint/configuration where required.

Liveness only reports process responsiveness; readiness reports whether the node can accept a given class of work.

## 9.4 Worker scheduling

Initial worker policy:
- One heavy inference job at a time.
- Bounded queue.
- Max input dimensions/duration.
- Per-job timeout.
- Heartbeat and lease expiry.
- Cancellation checkpoints.
- Retry only transient failures.
- Model cache with idle eviction.
- CPU fallback where supported.
- Explicit resource telemetry.

Do not let an unbounded queue fill the 16 GB machine with queued decoded frames or loaded models.

## 9.5 Resource budgets

Treat budgets as configurable and measure them:
- API memory ceiling.
- Worker memory ceiling.
- Maximum model resident set.
- Upload concurrency.
- Per-job memory estimate.
- Temporary disk budget.
- Minimum free disk threshold.
- Maximum clip duration and frame sample count.

The initial numbers must be established by POC benchmarks, not guessed into production defaults.

## 9.6 Network topology

- Workstation is the local node.
- Phone connects over same LAN/Wi-Fi.
- Use HTTPS for camera access and authenticated transfer.
- QR encodes a node URL and short-lived pairing challenge, not a permanent secret.
- Local DNS/mDNS discovery is optional; QR with explicit endpoint is simpler initially.
- Wi-Fi client isolation can block device-to-device access; detect and explain connection failures.
- Cross-network access is out of initial scope.

## 9.7 WebRTC decision

Do not use WebRTC as the only transfer path. Reliable HTTP resumable upload is simpler to recover and test. WebRTC can be added for live camera streaming or low-latency peer media only after a clear use case.

Cross-network WebRTC commonly needs STUN/TURN infrastructure. Free global relay capacity cannot be assumed. If no relay is configured, state that connectivity is limited to tested network conditions.

## 9.8 Operational commands

Provide documented scripts for:
- `dev`: start local dependencies and services.
- `dev:stop`: stop processes cleanly.
- `db:migrate`: apply migrations.
- `db:status`: show schema state.
- `worker:run`: start worker.
- `health`: inspect node readiness.
- `backup`: produce database/media backup.
- `restore:verify`: validate a backup in an isolated location.
- `test`: run unit/integration checks.

Exact scripts depend on repository tooling and must be added only after repository audit.
