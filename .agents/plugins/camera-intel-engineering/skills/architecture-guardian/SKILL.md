---
name: architecture-guardian
description: Review module boundaries, dependency choices, ADRs, and zero-budget local-first constraints before adding complexity.
---

# Architecture Guardian

Use this skill before introducing new packages, services, database tables, or cross-module interfaces.

## Checklist
1. **Bounded contexts:** Confirm changes stay within `apps/web`, `apps/api`, `packages/api-contracts`, `services/vision-worker`, `task-packs`, and `database` without creating unnecessary microservices.
2. **Local-first & zero-cost (`₹0`):** Reject mandatory paid APIs, cloud GPUs, hosted DBs, Docker Desktop mandates, or credit-card services.
3. **Resource budgets (16 GB unified memory):** Confirm bounded queues, streaming uploads, single heavy inference concurrency, and CPU fallback.
4. **Dependency review:** Verify licence (MIT/Apache-2.0/BSD/PSF), `macos_arm64` support, footprint, and maintenance health.
5. **Decision logging:** Record material architecture changes using `docs/agent/DECISION_LOG_TEMPLATE.md` under `implementation/decisions/`.
