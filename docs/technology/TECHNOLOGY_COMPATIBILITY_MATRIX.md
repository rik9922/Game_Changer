# Technology Compatibility Matrix

**Document ID:** CIA-TECH-002  
**Version:** 1.0-provisional  
**Target date:** 2026-12-07  
**Target device:** MacBook Air M5, 16 GB unified memory, 512 GB SSD; mobile cameras as clients

## 1. How to read this matrix

The matrix records recommended technology families, not a promise that every newest release works together. Exact patch versions must be resolved together in a clean lockfile and tested on the target Mac. No production dependency is frozen solely from a marketing page or a version number.

Status: **P** = provisional preferred; **E** = evaluate in POC; **D** = deferred; **N** = not selected.

## 2. Core stack matrix

| Layer | Candidate | Status | Compatibility / constraints | POC gate |
|---|---|---:|---|---|
| Runtime | Node.js 24 LTS | P | Mature LTS line; Vite requires Node 20.19+ or 22.12+; test Node 26 LTS separately before adopting | API build, tests, Vite build |
| Runtime candidate | Node.js 26 LTS | E | Current Active LTS line as of research date; verify all native packages and toolchain support | clean install + CI |
| Language | TypeScript strict mode | P | Use supported compiler and lock version; typecheck separate from Vite transpilation | typecheck + contract tests |
| UI | React | P | MIT core; choose stable release compatible with router/UI libraries | mobile/desktop PWA tests |
| Build | Vite 8.x | P | Current docs show Node 20.19+/22.12+; confirm selected Node LTS | build, HMR, PWA plugin compatibility |
| API | Fastify 5.x or current supported major | P | Confirm Node engine range and plugin major compatibility | route/schema/performance tests |
| Validation | JSON Schema + TypeBox or equivalent | P | Select one schema-authoring approach; avoid duplicate runtime validation layers | contract generation and validation |
| API specification | OpenAPI | P | Generated/validated from route schemas; keep spec version explicit | client contract test |
| Database | PostgreSQL current supported major | P | ARM64 macOS installation; pin major and test backup/restore | migration, backup/restore, query tests |
| ORM/query layer | Drizzle ORM | E | Verify supported PostgreSQL driver, migration workflow and query coverage | migrations + transaction tests |
| AI language | Python 3.12 baseline; test 3.13/3.14 | P/E | PyTorch current macOS docs list Python 3.10–3.14; Core ML Tools wheels list through 3.14 in current docs; ecosystem package intersection must be tested | clean env install and imports |
| CV | OpenCV 4.5+ / current supported | P | OpenCV 4.5+ Apache-2.0; verify arm64 wheels and codecs used | image/video IO + benchmark |
| Training | PyTorch current stable | P | MPS needs compatible Apple silicon/macOS; operation coverage varies; CPU fallback required | MPS availability + model benchmark |
| Apple acceleration | PyTorch MPS | P | Shared unified memory; not all ops necessarily supported/performance-equal | operator coverage and fallback test |
| Portable inference | ONNX Runtime | E | CoreML EP available in macOS builds when packaged with support; verify providers at runtime | model export and parity |
| Apple-native inference | Core ML / coremltools | E | Hardware-aware CPU/GPU/Neural Engine execution; conversion can alter outputs | conversion parity + device benchmark |
| Browser/mobile inference | LiteRT | D/E | Evaluate only for a concrete browser/Android/iOS need; Python tooling version range differs from PyTorch | later mobile POC |
| Apple ML research | MLX | D | Optional Apple-silicon-specific experiments; not required for core CV | only if a measured use case appears |
| Camera capture | MediaDevices API | P | Requires user permission and secure context in supported browsers | camera permission/device matrix |
| Peer media | WebRTC | E | STUN/TURN/NAT behavior varies; no global relay guarantee | LAN and cross-network tests |
| Realtime app events | WebSocket | P | Use for progress/presence; not for bulk media transport | reconnect/backpressure tests |
| Collaboration | Yjs | E/P | CRDT shared data; provider and persistence architecture must be chosen | concurrent/offline merge tests |
| Browser persistence | IndexedDB | P | Browser quota/eviction vary; cache and pending queue, not sole archive | offline/reload/quota tests |
| Initial queue | PostgreSQL job table | P | Durable transactional job state; careful lease/locking/backoff | crash/retry/idempotency tests |
| Future broker | NATS JetStream | D | Persistent streams, replay and at-least-once delivery; adds operational cost | multi-worker trigger only |
| Annotation | CVAT Community | E | Community core MIT; FFmpeg component licence obligations need review | local installation and export |
| Dataset versioning | DVC local remote | E | Local filesystem remote avoids cloud bill; verify storage behavior | add/checkout/restore test |
| Experiment tracking | MLflow local | E | Local SQLite/filesystem tracking possible; avoid hosted service | experiment reproducibility |
| Logging | Pino + Python logging | P | Structured logs, correlation IDs; no production console.log | log redaction/correlation test |
| Telemetry | OpenTelemetry | E | Add when multi-process traces/metrics are useful; keep exporter local initially | trace context propagation |
| Packaging | Native processes first; Compose optional | P | Keep laptop overhead low; Docker Desktop eligibility/licence terms must be reviewed if distributed commercially | clean start/stop test |

## 3. Runtime and version policy

### Node.js

- Preferred initial candidate: Node.js 24 LTS for ecosystem maturity.
- Compatibility candidate: Node.js 26 LTS, currently Active LTS as of 2026-12-07.
- Do not use an odd-numbered Current/Alpha release in the baseline.
- Check each dependency's `engines` field and native module support.
- Lock the exact patch release in `.node-version` or equivalent and commit the package-manager lockfile.

### Python

The earlier assumption that Python 3.12 is required is not substantiated by current PyTorch macOS installation guidance: current docs recommend Python 3.10–3.14. Core ML Tools' current installation page lists wheels through Python 3.14. Therefore:

- Test Python 3.12, 3.13 and the user's existing 3.14 environment in isolated environments.
- Select the version with the best intersection across PyTorch, OpenCV, ONNX Runtime, Core ML Tools, annotation utilities and required scientific packages.
- Do not reuse or modify the user's existing `ai` environment for the project.
- Lock dependencies and capture `pip freeze`/uv lock output for every experiment.

### macOS and MPS

- Verify actual macOS version and MPS availability on the target machine.
- Run `torch.backends.mps.is_available()` and `torch.backends.mps.is_built()` as part of environment diagnostics.
- Benchmark CPU and MPS separately; do not assume MPS is faster for tiny models or unsupported operators.
- Record fallback behavior and peak unified memory.

## 4. Compatibility test protocol

Every candidate environment must pass:

1. Fresh install from lockfile on Apple Silicon.
2. Import smoke test for every direct dependency.
3. Native architecture check (`arm64`, not accidental Rosetta-only runtime).
4. Camera access in supported browsers.
5. OpenCV image decode, encode, resize, morphology and video frame extraction.
6. PyTorch CPU and MPS tensor/model smoke test.
7. ONNX export and inference parity for at least one model if selected.
8. PostgreSQL migration, transaction and backup/restore test.
9. API schema validation and generated OpenAPI consistency.
10. PWA build, offline shell load and IndexedDB persistence test.
11. WebRTC LAN connectivity test on actual phone and laptop.
12. Memory, CPU, GPU and thermal benchmark during representative workload.

## 5. Version freezing rules

- Pin direct dependencies and commit lockfiles.
- Use supported stable releases; no alpha/beta/RC in production path.
- Upgrade one dependency family at a time.
- Run compatibility suite before merging an upgrade.
- Record known incompatibilities and workarounds in this matrix.
- Revalidate quarterly and before a commercial release.

## 6. Current primary references

- Node.js release status: https://nodejs.org/en/about/previous-releases
- Node.js downloads: https://nodejs.org/en/download/current/
- Vite guide and Node requirement: https://vite.dev/guide/
- Vite release support: https://vite.dev/releases
- PyTorch macOS installation: https://pytorch.org/get-started/locally/
- PyTorch MPS backend: https://docs.pytorch.org/docs/main/notes/mps.html
- Core ML Tools installation: https://apple.github.io/coremltools/docs-guides/source/installing-coremltools.html
- ONNX Runtime CoreML EP: https://onnxruntime.ai/docs/execution-providers/CoreML-ExecutionProvider.html
- OpenCV licence: https://opencv.org/license/
- PostgreSQL licence: https://www.postgresql.org/about/licence/
- CVAT licence overview: https://docs.cvat.ai/docs/getting_started/overview/
- NATS JetStream: https://docs.nats.io/concepts/jetstream
