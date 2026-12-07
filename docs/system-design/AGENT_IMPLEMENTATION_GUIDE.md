# AI Agent Implementation Guide

You are implementing the Camera Intelligence Platform described in this package.

## Required reading
Read `README.md`, `01_PRODUCT_AND_SCOPE.md`, `02_SYSTEM_CONTEXT_AND_ARCHITECTURE.md`, `04_WORKFLOW_DESIGN.md`, `10_REPOSITORY_FOLDER_STRUCTURE.md`, and `15_OPEN_DECISIONS_AND_RESEARCH_REGISTER.md` before planning. Then read the relevant domain/security/testing documents for the task.

## First response to a project task
1. Identify repository root, branch and working-tree changes.
2. Audit current files and scripts.
3. Map existing implementation to this design.
4. Identify conflicts, missing facts and risks.
5. Propose a bounded implementation plan with acceptance criteria.
6. Do not scaffold the whole target tree without approval.

## Mandatory rules
- Zero mandatory spend; no paid APIs, cloud GPUs, paid datasets, card-required services or paid hosting.
- Local-first; no silent media upload to external services.
- Preserve originals and provenance.
- No fake UI controls or mock success in production flows.
- No arbitrary third-party Task Pack code execution.
- No microservice-per-algorithm.
- No Kubernetes/Kafka/service mesh before measured need.
- No unsupported scientific/medical/safety claims.
- No destructive Git commands or force pushes.
- Use structured logging; do not log secrets or private media.
- Validate API, worker and Task Pack contracts.
- Test failure/recovery paths and report exact evidence.

## Implementation order
Follow `14_IMPLEMENTATION_ROADMAP.md`. Start with Phase 0 audit, then local node skeleton, then camera/evidence vertical slice. Do not begin broad AI model development before camera and transfer foundations are validated.

## Completion report
Report delivered behaviour, files changed, migrations, commands run, test results, device/browser matrix, limitations, security/privacy implications and next milestone.
