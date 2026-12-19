# Dataset Card — University of Strathclyde PVM Sample Dataset

- **Dataset ID:** `strathclyde_pvm_sample`
- **Title:** Data for: "Image analysis framework with focus evaluation for in situ characterisation of particle size and shape attributes" (sample)
- **DOI:** `10.15129/b38fa44b-8d12-46ff-ae59-d6b31e6602a0`
- **Official URL:** `https://pureportal.strath.ac.uk/en/datasets/data-for-image-analysis-framework-with-focus-evaluation-for-in-si/`
- **Verified Licence:** `CC BY 4.0` (`http://creativecommons.org/licenses/by/4.0`)
- **Reported Sizes (DataCite API):** `["1926MB", "1KB"]`
- **P58 Approval Status:** **`APPROVED_WITH_CONDITIONS`**
- **P58 Acquisition Status:** Metadata recorded in [`strathclyde_pvm_sample.json`](../../../../data/manifests/datasets/strathclyde_pvm_sample.json); archive download **`BLOCKED_BY_EXTERNAL_INPUT`** (`HTTP 403 cf-mitigated: challenge` on `pureportal.strath.ac.uk`).

## Scope Condition (`512 GB` Local Hardware Protection)

- Ingest **ONLY** the `~1.93 GB` (`1926MB`) sample archive (`--strathclyde-local-zip`) after manual browser download.
- **NEVER** request or mirror the complete `28 TB` full dataset collection on target `512 GB` Apple Silicon hardware.

## Intended Tier 1 Use (`P59`–`P62`)

- Evaluate blur/focus-quality separation (`classify_quality_vs_defect_separation` in [`training_p37.py`](../../../../services/vision_worker/training_p37.py)) and suspended-particle in-situ segmentation behavior across defocused vs in-focus frames.

## Non-Claims

- Particle Vision and Measurement (PVM) probe optics differ substantially from dry-tray benchtop macro cameras; results apply strictly to Tier 1 focus/blur and segmentation testing.
