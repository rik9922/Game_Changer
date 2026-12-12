# P30 Operator Manual, Troubleshooting & Local Release Guide (`v1.0.0-local`)

## 1. Local Hardware Baseline & Zero-Budget Stack

- **Target Hardware:** Apple Silicon MacBook Air M5, 16 GB unified memory, 512 GB SSD (CPU fallback supported across platforms).
- **Core Services:** Vite + React PWA (`:5173`), Fastify API (`:4000`), PostgreSQL 17, and isolated Python 3.12 Vision Worker (OpenCV + ONNX Runtime CPU/CoreML).
- **Zero Paid Services:** Zero mandatory cloud GPUs, object stores, API keys, or SaaS telemetry backends.

---

## 2. Installation & First-Time Setup

```bash
# Run automated preflight, frozen dependency install, DB migrations, build, and status check:
just release-install

# Seed local operator user/workspace if starting fresh:
pnpm db:seed

# Start Vite UI + Fastify API + Python Vision Worker locally:
just dev
```

---

## 3. Security Profile (`REQUIRE_SIGNED_MODEL_DEPLOYMENTS`)

- For development/testing, `.env` defaults `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=false`.
- For strict local operations where every deployed model MUST carry a valid, unrevoked **Ed25519** signature alongside SHA-256 checksums, set:

```bash
export REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true
```

Verify active policy in `/admin` (`Signed Deployments` badge) or `GET /api/v1/node/diagnostics`.

---

## 4. Observability, Tracing & Diagnostics Bundle (`ADR-008`)

- Both Fastify API and Python `vision_worker` (`opentelemetry-sdk` `BatchSpanProcessor`) emit correlated traces into `${VAR_ROOT}/traces/spans.jsonl`.
- **Automatic Retention Guard:** Ring buffer strictly enforces **7-day max age** and **100 MB max size** so logs never exhaust SSD space.
- **UI Trace Explorer:** Workspace owners/admins open **Admin & Diagnostics (`/admin`)**, filter by `job_id` or `correlation_id` (`req_...`), inspect end-to-end latencies/errors, and click **Download Health Bundle** to export a redacted JSON diagnostics snapshot.

---

## 5. Backup, Restore & Safe Upgrade

```bash
# Full backup -> isolated restore verification into temp DB -> migrations -> build:
bash scripts/release/upgrade.sh --cleanup-backup

# Generate fresh CycloneDX-style SBOM & dependency licence inventory:
just sbom
```

If an upgrade must be rolled back manually, stop the API/worker processes, restore `database.sql` from the backup directory, and sync `media/` back into `${VAR_ROOT}/data/media`.

---

## 6. Release & Security Verification Checklist

- `just check` (Biome lint/format + 3-workspace TypeScript build/typecheck + Vitest unit/integration suite)
- `just test-py` (`ruff check`, `ruff format --check`, `pyright`, `.venv/bin/pytest`)
- `just security-full` (`gitleaks`, `osv-scanner`, `pnpm audit --prod`, `bandit -ll`, `pip-audit`)
- `pnpm db:status` (`Pending (0): none`)
- Live Playwright E2E suites across studio workflows with zero console/page/500 errors and zero horizontal overflow.
