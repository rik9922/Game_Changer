# 10 — Recommended Repository Folder Structure

## 10.1 Recommendation: TypeScript/Python monorepo

Use one repository initially. This makes contracts, UI/API integration, Task Pack development and local setup easier to coordinate. Keep language-specific packages isolated. A monorepo does not mean one runtime or one dependency tree.

The following is a **target structure**, not an instruction to create every folder immediately. Create directories as the corresponding milestone begins.

```text
camera-intelligence-platform/
├── AGENTS.md
├── README.md
├── LICENSE
├── NOTICE
├── SECURITY.md
├── CONTRIBUTING.md
├── CODE_OF_CONDUCT.md
├── .gitignore
├── .editorconfig
├── .env.example
├── package.json
├── pnpm-workspace.yaml
├── pnpm-lock.yaml
├── pyproject.toml
├── uv.lock                         # or one selected Python lock strategy
├── tsconfig.base.json
├── biome.json                      # or selected formatter/linter config
├── vitest.workspace.ts
├── playwright.config.ts
│
├── apps/
│   └── web/                        # PWA client
│       ├── package.json
│       ├── index.html
│       ├── vite.config.ts
│       ├── public/
│       │   ├── icons/
│       │   └── manifest.webmanifest
│       └── src/
│           ├── app/
│           │   ├── bootstrap/
│           │   ├── providers/
│           │   ├── router/
│           │   └── app-shell/
│           ├── routes/
│           ├── modules/
│           │   ├── auth/
│           │   ├── workspaces/
│           │   ├── projects/
│           │   ├── devices/
│           │   ├── capture/
│           │   ├── evidence/
│           │   ├── task-packs/
│           │   ├── analysis/
│           │   ├── measurements/
│           │   ├── annotations/
│           │   ├── reviews/
│           │   ├── exports/
│           │   └── node-admin/
│           ├── shared/
│           │   ├── api-client/
│           │   ├── auth/
│           │   ├── components/
│           │   ├── hooks/
│           │   ├── lib/
│           │   ├── styles/
│           │   ├── types/
│           │   └── utils/
│           ├── offline/
│           │   ├── db/
│           │   ├── outbox/
│           │   ├── upload-resume/
│           │   └── sync/
│           ├── workers/            # browser workers only
│           └── test/
│
├── apps/
│   └── api/                        # Fastify application
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── server/
│           │   ├── build-server.ts
│           │   ├── register-plugins.ts
│           │   └── register-routes.ts
│           ├── modules/
│           │   ├── identity/
│           │   ├── workspaces/
│           │   ├── projects/
│           │   ├── devices/
│           │   ├── pairing/
│           │   ├── evidence/
│           │   ├── uploads/
│           │   ├── task-packs/
│           │   ├── models/
│           │   ├── jobs/
│           │   ├── results/
│           │   ├── measurements/
│           │   ├── annotations/
│           │   ├── reviews/
│           │   ├── exports/
│           │   └── audit/
│           ├── infrastructure/
│           │   ├── database/
│           │   ├── media-storage/
│           │   ├── worker-client/
│           │   ├── websocket/
│           │   ├── auth/
│           │   └── observability/
│           ├── plugins/
│           ├── config/
│           └── test/
│
├── services/
│   └── vision-worker/              # Python worker runtime
│       ├── pyproject.toml
│       ├── src/
│       │   └── vision_worker/
│       │       ├── __init__.py
│       │       ├── main.py
│       │       ├── config/
│       │       ├── worker/
│       │       │   ├── claim.py
│       │       │   ├── heartbeat.py
│       │       │   ├── cancellation.py
│       │       │   └── lifecycle.py
│       │       ├── contracts/
│       │       ├── execution/
│       │       ├── media/
│       │       ├── runtime_adapters/
│       │       │   ├── opencv/
│       │       │   ├── pytorch/
│       │       │   ├── onnx/
│       │       │   └── coreml/
│       │       ├── calibration/
│       │       ├── provenance/
│       │       └── observability/
│       └── tests/
│
├── packages/
│   ├── api-contracts/              # OpenAPI/generated TS contracts
│   ├── domain-schemas/             # JSON schemas shared by API/worker
│   ├── ui-kit/                     # product UI primitives
│   ├── config/                     # shared lint/TS config
│   └── test-fixtures/
│
├── task-packs/
│   ├── particle-inspection/
│   ├── civil-surface-inspection/   # future; do not implement prematurely
│   ├── agriculture-observation/    # future
│   └── human-movement-research/    # future
│
├── database/
│   ├── migrations/
│   ├── seeds/
│   ├── schema/
│   └── README.md
│
├── infra/
│   ├── local/
│   │   ├── scripts/
│   │   ├── proxy/
│   │   └── compose/                # optional only
│   ├── packaging/
│   ├── backup/
│   └── monitoring/
│
├── docs/
│   ├── product/
│   ├── architecture/
│   ├── workflows/
│   ├── api/
│   ├── data/
│   ├── security/
│   ├── research/
│   ├── poc/
│   ├── operations/
│   ├── decisions/
│   └── agent/
│
├── scripts/
│   ├── dev/
│   ├── db/
│   ├── test/
│   ├── benchmark/
│   └── release/
│
├── tests/
│   ├── integration/
│   ├── e2e/
│   ├── security/
│   ├── device/
│   └── performance/
│
└── var/                             # local runtime data; gitignored
    ├── data/
    ├── models/
    ├── task-packs/
    ├── temporary/
    ├── exports/
    └── logs/
```

## 10.2 Why this structure

### `apps/web`
Only browser-facing PWA code. It contains UI modules, camera interaction, browser storage and API client. It must not contain server secrets or authoritative business rules.

### `apps/api`
The application boundary and orchestration layer. Organise by business module rather than generic `controllers/` and `services/` dumping grounds. Each module can contain routes, schemas, use cases and repositories.

Suggested module shape:
```text
modules/evidence/
  evidence.routes.ts
  evidence.schemas.ts
  evidence.service.ts
  evidence.repository.ts
  evidence.policy.ts
  evidence.types.ts
  evidence.test.ts
```
Do not force every module to have every file if it adds no value.

### `services/vision-worker`
Python-specific computer vision and model runtime. It owns image/video processing and model adapters. It does not own user authentication or workspace policy; the API supplies authorised job context.

### `packages`
Only reusable contracts, schemas, UI primitives and configuration. Avoid turning this into a miscellaneous shared-code bucket.

### `task-packs`
Domain workflows, test protocols and domain assets. Keep pack-specific code isolated from the platform runtime.

### `database`
Migrations and schema definitions. Migrations are reviewed and versioned. Do not keep production-only manual SQL as the source of truth.

### `infra`
Local developer/runtime scripts and optional packaging. Avoid paid infrastructure assumptions.

### `docs`
Product and technical documentation organised by topic. Architecture decision records are stored under `docs/decisions/`.

### `var`
Local runtime data, ignored by Git. Never commit user media, database files, model weights or secrets by default.

## 10.3 Workspace and package manager

Use a workspace package manager for TypeScript packages after confirming compatibility. Keep Python dependencies under a separate project environment and lock file. Do not try to force Node and Python into one dependency manager.

## 10.4 Naming conventions

- TypeScript files: `kebab-case.ts` or repository-consistent naming.
- React components: `PascalCase.tsx`.
- Python modules: `snake_case.py`.
- Database tables/columns: `snake_case`.
- API paths: plural resource nouns.
- Event names: `domain.action` (e.g. `job.progress`).
- Task Pack IDs: stable lowercase kebab-case.

## 10.5 Build order: create only what is needed

Milestone 1: `apps/web`, `apps/api`, `packages/api-contracts`, `database`, `docs`, `scripts`, `var`.

Milestone 2: `services/vision-worker`, worker contract tests.

Milestone 3: first `task-packs/particle-inspection` implementation and evaluation assets.

Milestone 4: collaboration/offline modules if POC-06 passes.

Do not scaffold empty directories for all future domains.
