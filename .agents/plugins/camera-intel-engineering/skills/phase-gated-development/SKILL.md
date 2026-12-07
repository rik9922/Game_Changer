---
name: phase-gated-development
description: Enforce strict phase-gated development (P00-P14), protecting previously accepted work and producing Section 10 evidence reports.
---

# Phase-Gated Development

1. Read `AGENTS.md`, `docs/phases/IMPLEMENTATION_PLAN_P00_TO_P14.md`, and `implementation/status/PHASE_STATUS.md` before changing files.
2. Work only on the single human-authorised phase. Never skip phases or implement locked future-phase features.
3. Before editing: record current `git rev-parse HEAD`, check `git status`, inspect affected contracts/migrations, and run baseline tests.
4. During editing: follow Expand → Migrate → Contract for DB/API changes, avoid unrelated refactors, and never weaken or delete tests.
5. After editing: run unit, integration, contract, regression, security, build, and static checks.
6. Write the Section 10 Phase Completion Report under `implementation/evidence/phase-XX/` classifying every item honestly as `PASS`, `FAIL`, `NOT TESTED`, or `BLOCKED`.
7. Set phase status to `READY_FOR_REVIEW` only—never set `ACCEPTED` without explicit human owner approval.
