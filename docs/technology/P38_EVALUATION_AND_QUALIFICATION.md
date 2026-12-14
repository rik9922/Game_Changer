# P38 — Independent Evaluation, Robustness and Model Qualification (`§6.8`)

## 1. Objective & Design Separation

P38 establishes an independent evaluation, robustness verification, Model Card generation, and predeclared qualification gate (`§6.8.1`–`§6.8.6`) that operates strictly on frozen candidate model artifacts **after** training completes, without modifying training weights or fitting thresholds on test splits.

## 2. Independent Evaluation & Statistical Reporting (`§6.8.1`, `§6.8.3`)

Evaluations run against immutable candidate model files (`.onnx` or classical `.json`, verified via live disk SHA-256) on:
- Held-out `val` and untouched `test` splits,
- `external` / `cross_device` validation assets (`is_synthetic_debug` / origin provenance checked server-side),
- `negative_oos` (negative / out-of-scope examples expected to abstain or remain below threshold),
- `robustness` perturbation conditions (`§6.8.2`).

Every statistical report includes:
- Sample counts and per-class support / precision / recall / F1 (or regression MAE / RMSE / R² / ±2σ coverage; anomaly AUROC / FPR / threshold),
- Closed-form **95% Wilson score confidence intervals** (`wilson_ci_95`) without heavy external statistical packages,
- Overall False Positive Rate (`fpr`) and False Negative Rate (`fnr`),
- **Selective risk-coverage curve** across candidate confidence cutoffs (`0.50`, `0.70`, `0.85`, `0.90`) reporting `coverage` and `selective_accuracy`,
- **Calibration metrics (`ece`, `brier_score`, `mce`)** paired with `ece_sufficiency_note` warning explicitly that low ECE alone never proves generalization or calibration reliability on small/imbalanced or shifted domains,
- **Device-stratified breakdown** grouped by capture device/camera label,
- Structured **failure-case gallery** capturing misclassifications, false positives, false negatives, high-residual regressions, and OOS overconfidence.

## 3. Robustness Conditions (`§6.8.2`)

Across clean evaluation images, deterministic perturbations measure stability under:
- `lighting_bright` (`+35%` gain / `+25` brightness) & `lighting_dark` (`0.65x` gain),
- `defocus_blur` (`5x5` Gaussian blur `sigma=1.2`),
- `camera_noise` (`sigma=12` zero-mean Gaussian sensor noise),
- `jpeg_compression` (JPEG quality `45`),
- `distance_scale` (`0.5x` downsample + bilinear restore simulating range shift),
- `perspective_tilt` (subtle affine keystone warp),
- Plus explicit `capture_quality_failure` abstention checks verifying optical failures abstain cleanly instead of being misreported as product defects.

## 4. Lifecycle Qualification, Model Cards & Synthetic-Only Guard (`§6.8.4`–`§6.8.6`)

- Supports explicit qualification lifecycle progression:
  `experimental -> evaluating -> awaiting_approval -> approved -> deployed`.
- A failed qualification (`failed_qualification`) **unconditionally blocks approval and deployment** (`422 QUALIFICATION_GATE_FAILED`).
- Evaluation protocols (`model_evaluation_protocols`) are predeclared with an immutable `protocol_sha256` before evaluation runs (preventing post-hoc test-set threshold shopping).
- **Synthetic-only prohibition (`§6.8.6`):** Evaluations performed exclusively on synthetic/debug media are marked `is_synthetic_only = true`, receive verdict `blocked_synthetic_only`, and **never** mark a model `qualified` for production deployment.
- Every model generates a complete structured **Model Card (`§6.8.5`)** covering intended use, non-goals, dataset sources/hashes, training config, weight provenance, evaluation results, known limitations, hardware requirements, licence, and approval status.
