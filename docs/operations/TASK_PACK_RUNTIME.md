# Task Pack Runtime & Security Architecture (`P10`)

This document specifies how declarative Task Packs are registered, validated, versioned, executed, and isolated from host and workspace boundaries in Phase `P10`.

## 1. Platform vs. Task Pack Boundary

| Responsibility | Owned By | Enforcement Mechanism |
| :--- | :--- | :--- |
| Identity, workspace RBAC, evidence ownership | Platform (`apps/api`) | Cookie/CSRF + active workspace membership + asset project scoping |
| Durable queuing, retries, lease fencing, audit trail | Platform (`apps/api`) | `analysis_jobs` + `FOR UPDATE SKIP LOCKED` + `lease_token` |
| Declarative domain workflow, input/parameter/result contracts | Task Pack (`task-packs/<id>/pack.json`) | Canonical JSON SHA-256 (`manifest_sha256`) + JSON Schema validation |
| Execution engine, FS isolation, cancellation, memory limits | Trusted Adapter Runtime (`services/vision_worker/adapters.py`) | Immutable `TASK_PACK_ADAPTER_MAP` + constrained `AdapterContext` |

## 2. Manifest Rules & Zero Arbitrary Code Execution

Every Task Pack manifest (`manifest_version = "1"`) must satisfy strict validation (`task-packs.validator.ts`):
- **No executable hooks:** Any nested key matching `script`, `scripts`, `command`, `shell`, `entrypoint`, `code`, `eval`, `exec`, `binary`, `wasm_module`, `python_file`, `module_path`, or `hooks` fails registration (`422 INVALID_TASK_PACK_MANIFEST`).
- **Trusted adapter allowlist:** `execution.adapter` must be one of the platform-verified adapters (`opencv_baseline`, `opencv_calibration`, `sample_color_histogram`). Unknown adapters are rejected (`422 UNTRUSTED_EXECUTION_ADAPTER`).
- **Offline-first constraint:** `requirements.network` must equal `false`.
- **Compatibility:** `requirements.min_platform_version` cannot exceed the running platform version (`0.1.0`, otherwise `422 INCOMPATIBLE_PLATFORM_VERSION`).
- **Resource bounds:** `max_runtime_seconds` must be `5..3600` (and job submissions are capped to `min(requested, manifest.execution.max_runtime_seconds)`); `max_memory_mb` must be `64..4096`.
- **Canonical immutability:** Canonical key-sorted JSON yields a deterministic `manifest_sha256`. Published `(task_pack_id, version)` pairs cannot be overwritten (`409 TASK_PACK_VERSION_EXISTS`).

## 3. Built-In & Sample Reference Packs

- `baseline-inspection@0.1.0` (`opencv_baseline`): OpenCV thresholding, morphology, connected components, and optional `planar_mm` bounding boxes.
- `calibration-check@0.1.0` (`opencv_calibration`): Multi-view checkerboard / ChArUco camera intrinsics (`>= 3` images).
- `sample-color-stats@0.1.0` (`sample_color_histogram`): Sample test pack validating strict parameter (`bins` 4..64) and strict output (`additionalProperties: false`) schemas end-to-end across API and Python worker.

## 4. Lifecycle Isolation & Access Control

- **Registration & status transitions:** Restricted to `owner` and `admin` workspace roles (`403 FORBIDDEN` for `member`/`viewer`).
- **Disable / Retire semantics:** Setting a pack or version to `disabled` blocks new job creation (`409 TASK_PACK_DISABLED`) without affecting other packs or historical results. Setting a pack or version to `retired` is irreversible (`409 TASK_PACK_RETIRED` on re-enable).
- **Worker output validation:** Before persisting `analysis_results`, the API validates `result.payload` against the pinned `task_pack_versions.result_schema_json` (`422 TASK_PACK_RESULT_INVALID` on mismatch) and records `task_pack_version_id` and `manifest_sha256` inside `execution` provenance.
