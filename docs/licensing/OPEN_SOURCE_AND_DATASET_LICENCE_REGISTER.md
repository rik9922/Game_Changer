# Open-Source Software, Model and Dataset Licence Register

**Document ID:** CIA-LIC-003  
**Version:** 1.0-provisional  
**Purpose:** Prevent accidental use or distribution of software, model weights or datasets without appropriate rights.

## 1. Governing rules

1. A free download is not proof of permission for commercial use.
2. Software licence, model-weight licence, training-data licence and dataset annotation licence are separate records.
3. A repository's top-level licence does not automatically cover every file, model, dataset, dependency or third-party asset.
4. Dataset rights must be checked at the exact record/version and retained with a copy or snapshot of the licence terms.
5. Unknown, missing or contradictory rights status means **QUARANTINE**: do not use for product training, redistribution or commercial demonstrations until clarified.
6. This register is an engineering control, not legal advice. Obtain qualified legal review before product distribution or regulated use.

## 2. Software register

| Component | Project licence / rights note | Commercial-use posture | Required action |
|---|---|---|---|
| React | MIT | Generally permissive | Preserve notices; audit transitive packages |
| Vite | MIT | Generally permissive | Preserve notices; audit plugins |
| Fastify | MIT | Generally permissive | Audit plugins and transitive packages |
| TypeScript | Apache-2.0 | Generally permissive | Preserve notices and review bundled tools |
| Node.js | MIT with bundled third-party notices | Generally permissive | Retain third-party notices for redistributed binaries |
| PostgreSQL | PostgreSQL License | Permissive | Preserve copyright/licence notice |
| Drizzle ORM | MIT (verify exact release) | Generally permissive | Confirm package metadata and migration dependencies |
| Python | PSF License | Generally permissive | Preserve notices for redistributed runtime |
| OpenCV >=4.5 | Apache-2.0 | Generally permissive | Note older OpenCV versions differ; audit opencv_contrib separately |
| PyTorch | BSD-3-Clause for main project; distribution includes third-party components | Generally permissive with notices | Generate third-party licence inventory for exact wheel/build |
| ONNX Runtime | MIT (verify exact release and build) | Generally permissive | Audit execution providers and linked components |
| Core ML Tools | MIT (verify exact release) | Generally permissive | Audit dependencies and model conversion artifacts |
| MLX | MIT (verify exact repository/release) | Generally permissive | Audit dependencies and model weights separately |
| Yjs | MIT | Generally permissive | Audit selected providers and server implementation |
| NATS Server | Apache-2.0 | Generally permissive | Preserve notices; review JetStream deployment configuration |
| CVAT Community | MIT core; FFmpeg component LGPL obligations may apply | Generally usable subject to component compliance | Audit optional components and FFmpeg distribution/use |
| DVC | Apache-2.0 (verify exact release) | Generally permissive | Audit plugins and storage adapters |
| MLflow | Apache-2.0 (verify exact release) | Generally permissive | Audit dependencies and chosen backend |
| OpenTelemetry | Apache-2.0 for many core components; individual components vary | Generally permissive | Check each SDK/exporter/instrumentation package |
| Docker Desktop | Product terms and eligibility apply; not simply an open-source component | Conditional | Do not make Docker Desktop mandatory; review current commercial eligibility before company use |

**Important:** “Generally permissive” is not a substitute for a release-specific software bill of materials (SBOM), notice collection and dependency audit.

## 3. Dataset provider register

| Provider | What it offers | Licence risk | Acceptance rule |
|---|---|---|---|
| Hugging Face Datasets/Hub | Dataset repositories and dataset cards | Each dataset has its own metadata/terms; metadata can be incomplete or inaccurate | Inspect exact card, source, licence and restrictions; record commit/hash |
| Kaggle Datasets | Community datasets and competitions | Dataset-specific terms, competition rules and external source rights | Check dataset page, competition rules and underlying source; no blanket commercial permission assumption |
| Roboflow Universe | CV datasets, annotations and model assets | Licence varies by project and asset; platform terms also apply | Verify project-level licence and export terms before download/use |
| Zenodo | Research datasets with versioned records/DOIs | Record-specific licence; uploader may not own all content | Inspect record, DOI version, rights statement and source paper |
| Mendeley Data | Research datasets | Record-level licence and publisher rights | Verify exact version and licence |
| OpenML | Datasets and experiment metadata | Platform metadata licence does not automatically override individual dataset licence | Inspect dataset-level licence and source |
| data.gov.in | Indian government open data | Government Open Data License applies to eligible shareable datasets, subject to conditions and exceptions | Verify dataset is covered and follow attribution/terms |
| University/institution repositories | Research datasets and supplementary material | Rights frequently vary; publication access does not equal data reuse rights | Obtain explicit licence/permission and record provenance |
| GitHub repositories | Code, annotations and datasets | Public visibility does not equal licence grant | Require explicit licence for the relevant files; otherwise quarantine |

## 4. Dataset licence policy

| Licence/status | Internal research | Commercial product training | Redistribution |
|---|---:|---:|---:|
| CC0 | Allowed after provenance check | Candidate allowed | Allowed subject to no third-party rights issues |
| CC BY 4.0 | Allowed with attribution | Candidate allowed with attribution and conditions | Allowed with attribution and notices |
| CC BY-SA | Allowed | Legal review required for dataset derivatives and downstream obligations | Legal review required |
| CC BY-NC | Non-commercial research only | Not allowed absent separate permission | Not allowed commercially absent permission |
| CC BY-ND | Review exact activity; avoid derivative transformations | Not approved by default | Not approved by default |
| ODbL | Only if data type/terms fit; assess database obligations | Legal review required | Share-alike/database obligations may apply |
| Government Open Data License (India) | Allowed for covered data under terms | Candidate allowed for covered shareable data with attribution and exceptions checked | Follow licence terms |
| MIT/Apache/BSD | Applies to software/code, not automatically to image datasets | Depends on what the licence actually covers | Preserve notices |
| Custom research licence | Per terms | Only if commercial rights explicit | Per terms |
| Missing/unknown | Quarantine | Prohibited | Prohibited |

Do not treat “non-commercial research” as permission to train a model that will later be sold. If a dataset's licence is non-commercial, it must remain outside any commercial training/evaluation pipeline unless separate permission is obtained.

## 5. Model-weight register requirements

For every model used, store:

- Model name, publisher and exact revision/commit.
- Model card and original download URL.
- Weight file SHA-256.
- Architecture/code licence.
- Weight licence (separate field).
- Training data disclosure and restrictions, if available.
- Intended use and prohibited use.
- Commercial-use permission status.
- Export/quantization/derivative permission.
- Runtime compatibility and benchmark record.

A permissively licensed inference library does not make a restricted model commercially usable.

## 6. Dataset registry record schema

Required fields:

```yaml
dataset_id: particle-sand-001
version: 1.0.0
name: Example internally captured sand/rice dataset
source_type: internal_capture | public_repository | institutional_permission
source_url: null
source_doi: null
source_commit_or_record_version: null
acquired_at: YYYY-MM-DD
publisher_or_creator: null
license_spdx_or_custom_name: null
license_url: null
commercial_use: allowed | prohibited | conditional | unknown
redistribution: allowed | prohibited | conditional | unknown
attribution_text: null
privacy_review: not_required | pending | approved | rejected
content_hash_manifest: sha256sums.txt
annotation_format: COCO | YOLO | masks | custom
label_schema_version: 1.0.0
capture_devices: []
capture_conditions: []
ground_truth_method: null
train_validation_test_split: null
review_status: quarantined | research_only | commercial_candidate | approved
reviewer: null
review_notes: null
```

## 7. Dataset creation and synthetic data

- User-created images require clear ownership/consent and a capture record.
- For images containing identifiable people, obtain appropriate consent and avoid collecting unnecessary personal data.
- Synthetic images generated by our own code should record generator version, random seed, parameters and generated ground-truth masks/labels.
- Synthetic data must not be presented as real-world validation.
- Keep a real-world holdout dataset captured under conditions not used during training/tuning.
- For material measurement, establish physical reference measurements (e.g. calibrated scale, sieve fractions or instrument measurement) and record the method.

## 8. Dataset approval workflow

1. Discover candidate dataset.
2. Record exact source URL, record version and acquisition date.
3. Inspect licence and source ownership.
4. Review privacy, consent and sensitive content.
5. Hash original files and retain provenance.
6. Validate annotations and data quality.
7. Assign research-only or commercial-candidate status.
8. Keep a separate approved list for production training.
9. Re-review when licence, source or model usage changes.

## 9. Primary licence references

- OpenCV licence: https://opencv.org/license/
- PostgreSQL licence: https://www.postgresql.org/about/licence/
- CVAT licence overview: https://docs.cvat.ai/docs/getting_started/overview/
- Hugging Face dataset cards: https://huggingface.co/docs/hub/datasets-cards
- Zenodo: https://about.zenodo.org/policies/
- Government Open Data License (India): https://data.gov.in/government-open-data-license-india
- NATS JetStream docs: https://docs.nats.io/concepts/jetstream
- PyTorch licence and third-party inventory: https://github.com/pytorch/pytorch/blob/main/LICENSE

## 10. Release gate

No model or dataset can be included in a commercial release until its exact artefact, version, licence, attribution, privacy status and provenance have been reviewed and recorded. A project-level licence field alone is insufficient.
