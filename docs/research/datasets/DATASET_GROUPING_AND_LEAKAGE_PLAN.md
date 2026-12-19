# Dataset Grouping & Anti-Leakage Split Plan (`P58`)

**Platform Contract Reuse:** This plan maps every `P58` approved dataset directly onto the repository's existing immutable snapshot schema [`p17.dataset_snapshot.v1`](../../../apps/api/src/modules/datasets/snapshot-hash.ts) and near-duplicate heuristic [`p17.perceptual.v1`](../../../services/vision_worker/dataset_hashing.py). No competing dataset split manifest format is introduced.

---

## 1. Anti-Leakage Core Rules (`p17.dataset_snapshot.v1`)

1. **Group-level assignment (`acquisition_group_key`):** No derived crop, optical magnification sibling, multi-frame capture burst, or physical specimen sheet may span across `train`, `val`, and `test`. Splitting executes at `acquisition_group_key` granularity (`apps/api/src/modules/datasets/datasets.service.ts`).
2. **Versioned annotation immutability:** Training jobs consume `assetAnnotationVersions` (`annotation_version_id` + `annotation_payload_sha256`) frozen inside `snapshotSha256` (`apps/api/src/modules/training/snapshot-loader.ts`), preventing label drift across experiments.
3. **Near-duplicate gate (`p17.perceptual.v1`):** Before publishing any snapshot built from public datasets, run `compute_perceptual_hashes` + `compare_perceptual_hashes` (`hamming_threshold=8`, `hsv_distance_threshold=0.08`). Flagged pairs must either share an `acquisition_group_key` or be quarantined (`split=null`, `excluded_reason`) prior to publication.

---

## 2. Dataset-Specific Grouping Rules

| Dataset | Physical / Optical Leakage Risk | Canonical `acquisition_group_key` Rule | Split Strategy for `P59`–`P62` |
|---|---|---|---|
| **Amazon VisA (`amazon_visa_20220922`)** | Identical backgrounds, repeated camera rigs, multi-object layouts across normal & anomalous captures of the same category; official `split_csv` benchmarks exist. | `visa:{category}:{split_source}:{batch_or_cluster}` where normal-vs-anomaly images in each category follow VisA's official `split_csv` (`1cls` / `2cls_fewshot`) for cross-paper comparability, AND any visually near-duplicate frames within `hamming <= 8` share one `acquisition_group_key`. | Always isolate by category (`candle`, `capsules`, `cashew`, `chewinggum`, `fryum`, `macaroni1`, `macaroni2`, `pcb1`–`pcb4`, `pipe_fryum`). Never tune thresholds on test-split anomaly frames; calibrate `normal_patch_memory_anomaly_onnx` exclusively on `train` normal frames. |
| **Zenodo SEM Particles (`zenodo_sem_particles_23498332`)** | Multiple crops/tiles or magnification variations captured from the same physical SEM stub/sample preparation. | `zenodo23498332:{sample_or_stub_prefix}:{magnification_group}` (grouped by source sample identifier/folder rather than individual crop/tile). | Assign entire sample stubs to `train`, `val`, or `test` so test evaluation never sees a neighbor crop or zoomed tile from a training micrograph. |
| **Zenodo Optical Grain Size (`zenodo_optical_grains_12572878`)** | Overlapping/multi-standoff MAHLI photographs of the same sedimentary outcrop target or overlapping ImageJ ROI crops within one target scene. | `zenodo12572878:{outcrop_or_sol_target}:{image_stem}` (bind all ROI measurements and focal crops from one source target photograph under one `acquisition_group_key`). | Split strictly by target scene/sol capture; never place crops/ROIs from the same source photograph across `train`, `val`, and `test`. |
| **GRAIN V1.0 (`grain_v1_0`, once locally supplied)** | Same physical sand sample imaged at two orthogonal views/crops or consecutive silhouettes within one sieve/sand tray run (`capecod`, `fijipink`, `hawaii`, `ottawa1220`, `peaceriver`, `vieques`). | `grain:{sand_type}:{particle_id}` (and when orthogonal-view pairs share filename stem `<sand>_<id>_A/B`, bind both views under one `<sand>_<id>` group; optionally hold out an entire sand origin in Leave-One-Sand-Out validation). | Keep orthogonal silhouettes of the same grain together; run both in-sand grouped splits and Leave-One-Sand-Out generalization checks in `P59`. |
| **Barchan Dune Videos (`barchan_obstacles_v1` / `v2`, once locally supplied)** | High temporal redundancy: consecutive frames inside one MP4 video differ by small sand-ripple displacement. | `barchan:{dataset_key}:{experimental_run_or_mp4_stem}` (each full video run + its paired `.xlsx` row belongs atomically to a single split). | Temporal tracking evaluation runs per complete held-out video clip (`P62`); never place odd frames in `train` and even frames in `test`. |
| **Strathclyde PVM Sample (`strathclyde_pvm_sample`, once locally supplied)** | Continuous time-series probe captures with rapid focus sweep over stationary or slowly circulating suspension. | `strathclyde:{run_session}:{sweep_batch}` grouped by timestamp/capture run folder. | Group by experimental batch/sweep before splitting focus-sharpness vs defocus examples. |

---

## 3. Non-Conflation Verification Checklist

- Public Tier 1 datasets imported for benchmarking **must never** be tagged `physical_qualification_passed`.
- `is_synthetic_only` stays `False` for real/public imagery, while `source_origin` / model cards explicitly distinguish `public_benchmark_tier1` (`Amazon VisA`, `Zenodo SEM 23498332`, `GRAIN`) from `physical_product_tier2`.
