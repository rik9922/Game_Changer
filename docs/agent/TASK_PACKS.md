# Task Pack System — Domain Workflow Contract

## 1. Purpose

A Task Pack is a versioned, constrained definition of a domain-specific visual workflow. It is separate from the platform runtime and separate from the model itself.

The platform provides capture, evidence, storage, permissions, job execution, provenance, review, collaboration and export. A Task Pack defines what a particular analysis means and how its outputs are validated.

## 2. Task Pack responsibilities

A Task Pack may declare:
- Unique ID, display name, description and domain.
- Semantic version and manifest schema version.
- Supported input media types and constraints.
- Required capture guidance and calibration prerequisites.
- Algorithm/model requirements and checksums.
- Preprocessing and execution configuration schema.
- Output schema and units.
- Quality checks and abstention rules.
- Known limitations and intended-use boundaries.
- Dataset/model provenance and licence notices.
- Hardware/runtime compatibility.
- Test fixtures and acceptance metrics.

## 3. Initial safety model

- No arbitrary third-party code execution in the initial platform.
- Prefer declarative manifests and approved execution adapters.
- Only signed/verified and administrator-approved assets may be installed.
- Validate every manifest and output against a schema.
- Enforce resource limits and timeouts.
- Run processing with least privilege and restricted filesystem access.
- A Task Pack cannot grant itself permissions or bypass workspace policy.

## 4. Versioning and reproducibility

- Use semantic versioning for Task Pack releases where compatibility permits.
- Breaking output schema changes require a major version.
- Pin Task Pack version and model/algorithm checksum on every job.
- Preserve old version metadata so previous results remain interpretable.
- Do not silently upgrade a Task Pack and re-label old results.
- Define migration/compatibility rules explicitly.

## 5. Output contract

Every Task Pack output must provide common envelope fields as defined in `DOMAIN_MODEL.md`, plus a versioned domain-specific payload.

Outputs must include quality flags, limitations and an explicit insufficient-evidence state. Numerical values require units and coordinate space.

## 6. Initial candidate packs

### Particle / granular material inspection
First candidate POC. Scope is controlled visible grain and distinguishable foreign-object analysis. See `SCIENTIFIC_INTEGRITY.md` and `TESTING_AND_POC.md`.

### Civil surface inspection
Future candidate. Requires a narrowly defined defect taxonomy, capture protocol, representative data, expert-reviewed ground truth and field validation. Do not imply structural safety certification.

### Human pose / movement research
Future candidate. Requires consent, minimised identity data, privacy review, defined biomechanical scope and validation. No diagnosis.

### Agriculture observation
Future candidate. Requires crop/region/season-specific data and expert validation. Do not generalise performance across crops or environments from one dataset.

## 7. Task Pack acceptance checklist

- [ ] Intended use and non-goals documented.
- [ ] Input requirements and capture protocol defined.
- [ ] Dataset/model provenance and licence reviewed.
- [ ] Output schema versioned.
- [ ] Units and coordinate spaces defined.
- [ ] Quality checks and abstention rules implemented.
- [ ] Resource limits declared and enforced.
- [ ] Held-out evaluation completed.
- [ ] Limitations visible in UI/report.
- [ ] Reproducibility metadata stored.
- [ ] Security and privacy review completed.
