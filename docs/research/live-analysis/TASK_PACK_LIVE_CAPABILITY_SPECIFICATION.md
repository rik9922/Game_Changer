# Task Pack Live Capability Specification (Part 4.5)

**Research Date:** 2026-12-15  
**Authoritative Base Schema Inspected:** `packages/api-contracts/src/task-packs.ts` (`TaskPackManifestSchema` with `additionalProperties: false`) and `task-packs/*/pack.json`.

---

## 1. Compatibility Assessment of All 4 Existing Built-In Task Packs

| Built-In Pack (`0.1.0`) | Execution Adapter | `POC-04` Live Feasibility (`640x480` Apple M5) | Live Classification | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| **`baseline-inspection`** | `opencv_baseline` | **`1.26 ms` mean E2E (`792 FPS`)**, `106 MB` RSS | **Live-Supported (Primary Vertical Slice Candidate)** | Ultra-fast, low memory, optional calibration awareness, immediate quality/luminance/sharpness diagnostics. |
| **`particle-inspection`** | `opencv_particle_watershed` | **`46.11 ms` mean E2E (`21.68 FPS`)**, `144 MB` RSS | **Live-Supported (Sampled Bench Cadence `<= 5–10 FPS`)** | Feasible for steady bench/tray live preview with latest-frame-wins scheduler; stationary-bench tracking semantics required so grains are not double-counted; preserves `P39` metrology & abstention taxonomy. |
| **`sample-color-stats`** | `sample_color_histogram` | Histogram calc `< 2 ms` est. | **Live-Supported (Diagnostics Mode)** | Ideal lightweight RGB/luminance diagnostic baseline. |
| **`calibration-check`** | `opencv_calibration` | Multi-view solver (`3–30` multi-angle views) | **Batch / Guided Multi-Angle Capture Only (`supports_live_input: false`)** | Intrinsic checkerboard/ChArUco calibration collects *still keyframes* across poses then runs global bundle adjustment — should NOT continuously run multi-view `calibrateCamera()` on every video frame; reuse `/calibrate` workflow (with live pose-guidance preview later if desired). |

---

## 2. Additive Schema Extension Proposal (`TaskPackManifestSchema.live`)

Per `AGENTS.md` (Expand -> Migrate -> Contract) and `REG-02` (`packages/api-contracts/src/task-packs.ts` enforces `additionalProperties: false`), `live` MUST be an **optional additive property** on `TaskPackManifestSchema` (remaining 100% backward-compatible with all `0.1.0` manifests, which default to `supports_live_input: false` until explicitly declared and validated).

```jsonc
{
  "live": {
    "supports_live_input": true,
    "live_mode": "stationary_bench", // "stationary_bench" | "continuous_stream" | "pass_counting"
    "supported_frame_formats": ["image/jpeg", "image/webp"],
    "preferred_input_dimensions": { "width": 640, "height": 480 },
    "max_input_dimensions": { "width": 1280, "height": 720 },
    "cadence": {
      "min_fps": 1,
      "preferred_fps": 5,
      "max_fps": 15,
      "backpressure_policy": "latest_frame_wins"
    },
    "runtime": {
      "allowed_placements": ["local_worker_python"], // future: "browser_wasm", "browser_webgpu"
      "max_inference_budget_ms": 150,
      "stale_result_after_ms": 1500,
      "max_memory_mb": 1024
    },
    "tracking": {
      "enabled": true,
      "algorithm": "bytetrack_iou_kalman",
      "max_lost_ms": 1000,
      "confirm_hits": 2
    },
    "quality_gates": {
      "abstain_on_blur": true,
      "abstain_on_exposure_fail": true,
      "min_sharpness_variance": 25.0
    },
    "calibration": {
      "require_for_physical_units": true,
      "fallback_coordinate_space": "pixel"
    },
    "unsupported_scenarios": [
      "Rapid continuous panning motion causing severe motion blur",
      "Stacked or occluded multi-layer granular beds"
    ],
    "live_event_schema": { "type": "object", "additionalProperties": true },
    "session_summary_schema": { "type": "object", "additionalProperties": true }
  }
}
```

---

## 3. Zero-Duplication Execution Rule (Part 4.5 & 4.8)

1. Live execution MUST invoke the **exact same Python preprocessing (`preprocessing.py`), calibration guard (`calibration.py`), declarative ONNX/OpenCV pipeline (`pipeline.py`), and result taxonomy (`particle_inspection.py`)** used by batch jobs — differing only in:
   - Input source (in-memory decoded live frame vs quarantined `media_assets` file).
   - Persistent `ModelCache` reuse instead of temp-dir reload.
   - Wrapping frame outputs through the stateful temporal tracker (`POC-07` / Phase 9).
2. Any Task Pack with `live?.supports_live_input !== true` MUST be clearly marked **Batch / Upload Only** in the Task Pack browser and rejected cleanly from Live Studio setup.
