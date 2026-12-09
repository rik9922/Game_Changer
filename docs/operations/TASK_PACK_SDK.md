# Declarative Task Pack & ONNX Runtime SDK (`P26` / `ADR-010`)

The Camera Intelligence Platform lets workspace owners and administrators register new domain-specific computer-vision workflows cleanly via JSON manifests — **without editing `services/vision_worker/adapters.py` or executing arbitrary third-party Python code**.

---

## 1. Security & Licensing Rules (`ADR-005`, `ADR-010`)

1. **Zero Arbitrary Code Execution:**
   - Task Pack manifests are strictly declarative JSON (`manifest_version: "1"`).
   - Executable fields (`script`, `command`, `eval`, `exec`, `entrypoint`, `module_path`, etc.) are rejected with `422 INVALID_TASK_PACK_MANIFEST`.
   - `requirements.network` MUST be `false` (strictly local-first offline execution).

2. **Permissive Model & Dependency Licence Policy (`ADR-005`):**
   - Only permissive open-source software and model licences (`Apache-2.0`, `MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `MPL-2.0`) are permitted.
   - `AGPL-3.0`, `GPL`, `ultralytics`, `proprietary`, and `non-commercial` dependencies are rejected cleanly at registration with `422 LICENCE_POLICY_VIOLATION`.
   - Recommended open-source ONNX vision families: **RT-DETR / RT-DETRv2** (`Apache-2.0`), **Meta SAM 2** (`Apache-2.0`), **Intel Anomalib / PatchCore** (`Apache-2.0`), and **`timm` image classification backbones** (`Apache-2.0`).

---

## 2. Registering an ONNX Model Artifact

Upload a verified `.onnx` binary (SHA-256 verified server-side and atomically stored under `mediaStorage`) via:

`POST /api/v1/workspaces/:workspaceId/models`

```json
{
  "name": "surface-defect-clf",
  "version": "1.0.0",
  "framework": "onnxruntime",
  "onnx_base64": "<base64-encoded .onnx ModelProto bytes>",
  "sha256": "<64-char lowercase hex sha256>",
  "licence": { "spdx": "Apache-2.0" },
  "provenance": { "family": "timm_mobilenetv3", "exported_opset": 13 },
  "runtime_requirements": { "opset": 13, "cpu_fallback": true }
}
```

When `vision_worker` claims a job bound to that Task Pack, the server delivers the active artifact reference in `claim.task_pack_spec.model_artifacts` and serves weights exclusively over lease-fenced `GET /api/v1/worker/jobs/:jobId/model-artifacts/:modelArtifactId/weights`, re-checking SHA-256 inside the worker before initialization.

---

## 3. Declarative Execution Pipeline (`execution.adapter = "declarative_pipeline"`)

Set `execution.adapter` to `"declarative_pipeline"` and provide an ordered `execution_pipeline` array (`1..16` stages) composed from allowlisted stage kinds:

| Stage `kind` | Model Required? | Purpose & Parameters |
| :--- | :--- | :--- |
| `preprocess` | No | Bounded image decode + resize (`resize_hw: [H, W]`), color space (`rgb` \| `bgr` \| `gray`), normalization `scale`, tensor layout (`nchw` \| `nhwc`). |
| `quality_gate` | No | Evaluates blur (`laplacian_var`), luminance, contrast, and noise (`thresholds`, optional `abort_on_fail: true`). |
| `classical_cv` | No | Invokes built-in OpenCV pipelines (`preset`: `"baseline_inspection"` \| `"particle_watershed"` \| `"calibration_check"`). |
| `onnx_classifier` | Yes (`model_ref`) | Runs ONNX classification + softmax (`labels: [...]`), outputting `predicted_label`, `confidence`, and class `probabilities`. |
| `onnx_detector` | Yes (`model_ref`) | Decodes ONNX detection tensors (`[1, N, 6]` or `boxes` + `scores`), filters by `confidence_threshold`, emits structured `detections` + `detected_count`. |
| `onnx_segmenter` | Yes (`model_ref`) | Decodes segmentation masks (`[1, C, H, W]` argmax or `[1, 1, H, W]` threshold), outputting `foreground_ratio` and `mask_shape`. |
| `onnx_anomaly` | Yes (`model_ref`) | Computes scalar/heatmap anomaly score vs `threshold` (`is_anomalous`, `requires_human_verification: true`). |
| `postprocess_metrology` | No | Projects detected boxes to physical `planar_mm` ONLY when an active calibration profile (`scale_mm_per_px`) is provided; otherwise preserves `coordinate_space: "pixel"` and emits explicit limitations. |

---

## 4. Complete Custom Declarative Task Pack Example

```json
{
  "manifest_version": "1",
  "id": "surface-defect-inspector",
  "version": "1.0.0",
  "display_name": "Surface Defect ONNX Inspector",
  "domain": "manufacturing",
  "intended_use": ["Surface defect classification on benchtop inspection captures"],
  "non_goals": ["Structural safety certification without human engineering sign-off"],
  "inputs": { "media": ["image/png", "image/jpeg"], "min_images": 1, "max_images": 4 },
  "parameters_schema": { "type": "object", "additionalProperties": true, "properties": {} },
  "result_schema": { "type": "object", "additionalProperties": true },
  "execution": {
    "adapter": "declarative_pipeline",
    "max_runtime_seconds": 120,
    "max_memory_mb": 2048,
    "cancellation_supported": true
  },
  "execution_pipeline": [
    { "id": "prep", "kind": "preprocess", "params": { "resize_hw": [224, 224], "color_space": "rgb" } },
    { "id": "qa", "kind": "quality_gate", "params": { "thresholds": { "min_laplacian_var_warn": 40 } } },
    {
      "id": "clf",
      "kind": "onnx_classifier",
      "model_ref": { "name": "surface-defect-clf", "version": "1.0.0" },
      "params": { "labels": ["normal", "scratch", "pitting"] }
    },
    { "id": "metrology", "kind": "postprocess_metrology" }
  ],
  "requirements": {
    "calibration": "optional_for_pixel_geometry",
    "network": false,
    "min_platform_version": "0.1.0"
  },
  "licence": { "pack": "Apache-2.0", "third_party_notices": ["ONNX Runtime (MIT)"] },
  "limitations": ["Predictions require human verification before creating training ground truth."]
}
```

---

## 5. Apple Silicon `CPU` vs `CoreMLExecutionProvider` & M5 Memory Policy (`ADR-004`)

- `services/vision_worker/runtime_providers.py` (`benchmark_onnx_providers`) runs warmup + benchmark passes on both `CPUExecutionProvider` and `CoreMLExecutionProvider` (when present) and enables CoreML **only if**:
  1. `CoreMLExecutionProvider` initializes without error,
  2. Numerical output delta vs FP32 CPU satisfies `max_abs_diff <= 1e-3`, and
  3. CoreML mean latency strictly beats CPU latency after warmup.
- Otherwise `CPUExecutionProvider` is selected cleanly with `fallback_used: true` and an explicit `fallback_reason` recorded in `result.execution.onnx_executions`.
- Worker ONNX sessions are held in a strict bounded `ModelCache(max_models=1)` with explicit `gc.collect()` on eviction/idle so 16 GB M5 unified memory stays well within budget.
