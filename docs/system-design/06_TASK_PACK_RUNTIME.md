# 06 — Task Pack Runtime and Plugin Architecture

## 6.1 Purpose

A Task Pack is a declarative, versioned workflow package that describes a domain-specific analysis. It is not a free-form plugin with arbitrary access to the host machine.

## 6.2 Separation of responsibilities

Platform runtime owns:
- Identity and permissions.
- Evidence access.
- Job scheduling and cancellation.
- Resource limits.
- Storage and provenance.
- Result validation and review.
- Audit and exports.

Task Pack owns:
- Intended use and scope.
- Input requirements.
- Capture guidance.
- Parameter schema.
- Preprocessing/algorithm adapter selection.
- Model requirements.
- Output schema.
- Quality gates and abstention conditions.
- Limitations and evaluation metadata.

## 6.3 Suggested package layout

```text
task-packs/
  particle-inspection/
    pack.yaml
    README.md
    schemas/
      parameters.schema.json
      result.schema.json
    adapters/
      opencv_baseline/
        adapter.py
        config.schema.json
    assets/
      labels.json
    tests/
      fixtures/
      test_contract.py
      test_quality_gates.py
    evaluation/
      protocol.md
      metrics.json
    LICENSES/
      THIRD_PARTY_NOTICES.md
```

This is a source package layout. Installed packs should be staged in a managed directory with manifest/hash verification.

## 6.4 Example manifest (illustrative)

```yaml
manifest_version: "1"
id: "particle-inspection"
version: "0.1.0"
display_name: "Visible Particle Inspection"
domain: "materials"
intended_use:
  - "Controlled visible-particle counting and segmentation research"
non_goals:
  - "Chemical composition identification"
  - "Mass or hidden-particle estimation"
inputs:
  media:
    - image/jpeg
    - image/png
  min_images: 1
  max_images: 10
parameters_schema: "schemas/parameters.schema.json"
result_schema: "schemas/result.schema.json"
execution:
  adapter: "opencv_baseline"
  max_runtime_seconds: 120
  max_memory_mb: 2048
  cancellation_supported: true
requirements:
  calibration: "optional_for_pixel_geometry"
  network: false
licence:
  pack: "MIT"
  model_assets: []
limitations:
  - "Occluded particles are not observable"
```

The manifest must be parsed against a strict schema. Unknown executable hooks are rejected.

## 6.5 Runtime lifecycle

1. Registry resolves exact Task Pack version.
2. Compatibility engine checks input, platform, runtime, model and calibration requirements.
3. Job scheduler applies resource limits.
4. Worker loads a trusted adapter.
5. Adapter receives a constrained context: asset readers, output writer, logger, cancellation token and progress reporter.
6. Adapter returns a typed result.
7. Runtime validates output schema, provenance and declared quality gates.
8. Runtime persists artifacts and result.
9. Registry records exact pack/model checksums.

## 6.6 Adapter interface (conceptual)

```python
class TaskPackAdapter:
    def validate_inputs(self, context, inputs, parameters):
        ...

    def execute(self, context, inputs, parameters):
        ...

    def validate_result(self, context, result):
        ...
```

The context should not expose unrestricted filesystem or process execution. Actual implementation must define timeouts, cancellation, memory and file-access constraints.

## 6.7 Versioning

- Published versions are immutable.
- A result pins pack version and manifest checksum.
- Breaking result schema change increments major version.
- Model asset version/checksum is pinned independently.
- Updates never relabel historical results.
- Retired packs remain readable for historical result interpretation.

## 6.8 Initial Task Pack: particle inspection

Scope:
- Controlled dry granular samples.
- Visible particles.
- One visually distinguishable foreign-object class.
- 2D segmentation/count and pixel geometry.
- Calibrated planar size only when calibration conditions are valid.

Pipeline:
1. Decode and validate image.
2. Assess focus/exposure/background quality.
3. Select/validate region of interest.
4. Normalise illumination/colour if justified.
5. Segment candidate foreground.
6. Separate touching objects (e.g. watershed) where feasible.
7. Filter components using measured features.
8. Detect target foreign object if a labelled classifier/detector is justified.
9. Compute count/geometry.
10. Estimate quality and ambiguity.
11. Abstain or mark partial where overlap/occlusion invalidates the count.
12. Emit overlays, structured result and provenance.

Start with OpenCV baseline. Introduce learned instance segmentation only if measured failure modes justify it.
