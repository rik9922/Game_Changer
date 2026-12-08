# Model Training, Evaluation & Signing Infrastructure (`M18` / `P18`)

## 1. Reproducible Classical ML Training Pipeline

`services/vision_worker/training_engine.py` trains deterministic CPU-native models (`numpy` + `cv2`, zero paid services or discrete GPU requirements) from published `P17` dataset snapshots (`training_dataset_versions`):

- **Supported Architectures:**
  - `classical_logreg_features`: L2-regularized multinomial softmax logistic regression trained on 51 deterministic HSV/spatial/contrast/sharpness features.
  - `classical_mlp_features`: 2-layer ReLU MLP trained with gradient updates on standardized 51-dimensional features.
- **Zero-Leakage & Train-Only Augmentation:** Seeded horizontal flips and brightness jitter (`train_augment`) apply strictly to `train` split samples. Feature standardization (`scaler_mean`, `scaler_std`) is fitted solely on the `train` split.
- **Deterministic Weight Artifacts:** Model parameters are serialized into canonical compact JSON (`p18.classical_weights.v1`, no `pickle`) under `var/data/media/models/weights/<modelId>.json`, guaranteeing bit-for-bit identical `sha256` digests for identical snapshots, hyperparameters, and `seed`.
- **Independent Split Evaluation:** After training completes, `val` and `test` splits are evaluated once without modifying weights or scalers, persisting `accuracy`, `macro_precision`, `macro_recall`, `macro_f1`, `per_class` metrics, `confusion_or_error`, and inference `latency_benchmark` (`mean_ms`, `p50_ms`, `p95_ms`) in `model_evaluations`.
- **Training Lifecycle Guard:** Newly trained weights register in `model_artifacts` with `artifact_kind = 'classical_trained_model'` and `lifecycle_status = 'awaiting_approval'` (`P19` owns approval & deployment promotion).

## 2. Dataset Compliance Gate

`POST /api/v1/projects/:projectId/training-jobs` requires:

1. Published immutable snapshot (`status = 'published'`, non-null `snapshot_sha256`).
2. `dataset_compliance_status.compliance_state !== 'withdrawal_affected'` — otherwise rejected with **`409 DATASET_WITHDRAWAL_AFFECTED`**, unless an `owner` or `admin` supplies `allow_withdrawal_affected_override: true` and a documented `override_rationale`.

## 3. Cross-Process Resource Slot Coordination (`heavy_compute_slot_0`)

Training workers and inference workers share PostgreSQL `runtime_resource_slots` (`slot_class = 'heavy_compute'`, `heavy_compute_slot_0`):

- Both `JobOrchestrationService.claimNextJob` and `TrainingService.claimNextTrainingJob` acquire `heavy_compute_slot_0` using PostgreSQL `NOW()` **before** locking queued job rows (`FOR UPDATE SKIP LOCKED`), guaranteeing mutual exclusion within the target 16 GB unified-memory budget.
- Heartbeats, completions, and failure/cancellation reports validate both slot and job lease tokens against `NOW()`; stale expired workers receive **`409 LEASE_LOST`** without corrupting `models/weights/` or recording `training_runs`.
- Cancelling a queued or running training job unlinks temporary files and releases `heavy_compute_slot_0`.

- `GET /api/v1/projects/:projectId/training-jobs` & `POST /api/v1/projects/:projectId/training-jobs`
- `GET /api/v1/training-jobs/:jobId`
- `POST /api/v1/training-jobs/:jobId/run-local` & `POST /api/v1/training-jobs/:jobId/cancel`
- `POST /api/v1/worker/training-jobs/{claim, :jobId/heartbeat, :jobId/complete, :jobId/fail}`

## 4. Checksums vs. Optional Ed25519 Cryptographic Signatures (`R8`)

- **Mandatory Integrity (`sha256`):** All non-builtin model artifacts enforce `storage_key IS NOT NULL AND length(sha256) = 64`. Every live inspection (`GET /api/v1/trained-models` / `GET /api/v1/trained-models/:modelId`) re-hashes the weight file on disk (`checksum_intact`).
- **Optional Cryptographic Authenticity (`Ed25519`):** Unsigned weights clearly report `signature_status = 'unsigned_checksum_only'`. Workspaces can register public keys in `trusted_signing_keys` (`POST /api/v1/signing-keys`), sign weight files offline via [sign-model.mjs](../../scripts/models/sign-model.mjs) (private keys stay offline outside the repo and DB), and attach verified signatures (`POST /api/v1/trained-models/:modelId/signature`):

```bash
node scripts/models/sign-model.mjs keygen --out-dir /tmp/keys --prefix lab-key
node scripts/models/sign-model.mjs sign --key /tmp/keys/lab-key.private.pem --file var/data/media/models/weights/<id>.json
```

Revoking a key (`POST /api/v1/signing-keys/:keyId/revoke`) immediately transitions live `signature_status` to `'revoked_key'`; file tampering fails both `checksum_intact` and `'invalid_signature'`.
