---
name: computer-vision-evaluation
description: Enforce scientific validity for CV pipelines: classical baselines, batch-level dataset splits, licence audits, error metrics, and abstention gates.
---

# Computer Vision Evaluation

Follow `docs/agent/SCIENTIFIC_INTEGRITY.md` and `docs/licensing/OPEN_SOURCE_AND_DATASET_LICENCE_REGISTER.md` for every vision pipeline:

1. **Baseline first:** Build and measure an OpenCV / scikit-image baseline before training or deploying a neural model.
2. **Dataset provenance & licences:** Record source URL/DOI, commit/version, SHA-256 manifest, and licence; quarantine unknown or `NC` datasets from commercial pipelines.
3. **Leakage-free splits:** Split by physical sample/batch/session—never random adjacent video frames—and keep synthetic debugging data separate from real holdouts.
4. **Metrics & stratification:** Report precision/recall/F1, IoU/AP, MAE/RMSE, and count error stratified by lighting, device, distance, and overlap.
5. **Abstention & prohibited claims:** Explicitly abstain on blur/defocus/low-resolution/missing scale; never infer chemical composition, mass, purity by mass, hidden objects, or clinical diagnoses from a single ordinary image.
