# Phase 29 Status & Evidence Pointer (`M29`)

**Status:** `READY_FOR_REVIEW` (`BLOCKED_BY_EXTERNAL_INPUT` on physical captures)

The canonical `P29` domain pilot software verification & physical validation report resides at:

- [docs/validation/P29_DOMAIN_PILOT_REPORT.md](../../../docs/validation/P29_DOMAIN_PILOT_REPORT.md)

**Summary (Unchanged at `P31` Reconciliation):**
- **Verified software gates (`PASS`):** Server-side calibration age/residual drift alerts, strict `REQUIRE_SIGNED_MODEL_DEPLOYMENTS=true` Ed25519 enforcement & rollback drill (`p29-model-ops.integration.test.ts`), calibrated confidence abstention gate (`status: insufficient_evidence`), and `vision_worker.pilot_validation` harness.
- **Unverified physical requirements (`NOT TESTED` / `BLOCKED_BY_EXTERNAL_INPUT`):** Owner target domain selection, physical ChArUco camera captures, physical caliper `mm ± sigma` ground-truth measurements, and independent real holdout image evaluation. `P29` must not be marked `ACCEPTED` until those physical validations are completed and reviewed (`P33`–`P34`, `P38`–`P39`).
