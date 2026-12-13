import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { validateAnnotationPayloadForProblem } from '../src/modules/datasets/annotation-validation.js';
import {
  buildDatasetSnapshotManifest,
  canonicalJsonSha256
} from '../src/modules/datasets/snapshot-hash.js';
import { reconstructAndValidateSnapshotForTraining } from '../src/modules/training/snapshot-loader.js';

function makeFixture() {
  const assetSha1 = crypto.createHash('sha256').update('img-1').digest('hex');
  const assetSha2 = crypto.createHash('sha256').update('img-2').digest('hex');
  const payload1 = { label: 'quartz' };
  const payload2 = { label: 'mica' };
  const annSha1 = canonicalJsonSha256(payload1);
  const annSha2 = canonicalJsonSha256(payload2);

  const splitConfig = {
    train_ratio: 0.7,
    val_ratio: 0.15,
    test_ratio: 0.15,
    seed: 42,
    near_duplicate_hamming_threshold: 8,
    require_verified_annotation: true
  };

  const samples = [
    {
      datasetVersionId: 'dver_1',
      assetId: 'ast_1',
      inputSourceType: 'original',
      assetSha256: assetSha1,
      annotationVersionId: 'annv_1',
      annotationPayloadSha256: annSha1,
      authorizationId: 'auth_1',
      acquisitionGroupKey: 'specimen:s1',
      split: 'train',
      excludedReason: null
    },
    {
      datasetVersionId: 'dver_1',
      assetId: 'ast_2',
      inputSourceType: 'original',
      assetSha256: assetSha2,
      annotationVersionId: 'annv_2',
      annotationPayloadSha256: annSha2,
      authorizationId: 'auth_1',
      acquisitionGroupKey: 'specimen:s2',
      split: 'val',
      excludedReason: null
    }
  ];

  const { manifest, snapshotSha256 } = buildDatasetSnapshotManifest({
    datasetId: 'ds_1',
    datasetVersion: 1,
    problemType: 'classification',
    splitConfig,
    samples: samples.map((s) => ({
      split: s.split as 'train' | 'val',
      asset_id: s.assetId,
      asset_sha256: s.assetSha256,
      input_source_type: 'original',
      acquisition_group_key: s.acquisitionGroupKey,
      annotation_version_id: s.annotationVersionId,
      annotation_payload_sha256: s.annotationPayloadSha256,
      authorization_id: s.authorizationId
    })),
    excludedSamples: []
  });

  const annotationVersions = new Map([
    [
      'annv_1',
      {
        id: 'annv_1',
        annotationId: 'ann_1',
        assetId: 'ast_1',
        version: 1,
        annotationType: 'classification',
        sourceOrigin: 'human',
        payloadJson: payload1,
        payloadSha256: annSha1
      }
    ],
    [
      'annv_2',
      {
        id: 'annv_2',
        annotationId: 'ann_2',
        assetId: 'ast_2',
        version: 1,
        annotationType: 'classification',
        sourceOrigin: 'human',
        payloadJson: payload2,
        payloadSha256: annSha2
      }
    ]
  ]);

  const parentAnnotations = new Map([
    ['ann_1', { id: 'ann_1', currentVersion: 1, verificationStatus: 'approved' }],
    ['ann_2', { id: 'ann_2', currentVersion: 1, verificationStatus: 'approved' }]
  ]);

  const assets = new Map([
    [
      'ast_1',
      {
        id: 'ast_1',
        storageKey: 'originals/a1.png',
        sha256: assetSha1,
        state: 'ready',
        verifiedProbedAt: new Date(),
        retentionMode: 'project_standard',
        softDeletedAt: null,
        purgedAt: null
      }
    ],
    [
      'ast_2',
      {
        id: 'ast_2',
        storageKey: 'originals/a2.png',
        sha256: assetSha2,
        state: 'ready',
        verifiedProbedAt: new Date(),
        retentionMode: 'project_standard',
        softDeletedAt: null,
        purgedAt: null
      }
    ]
  ]);

  return {
    dataset: { id: 'ds_1', name: 'minerals', problemType: 'classification' },
    version: {
      id: 'dver_1',
      version: 1,
      status: 'published',
      splitConfigJson: splitConfig,
      snapshotManifestJson: manifest as unknown as Record<string, unknown>,
      snapshotSha256
    },
    samples,
    annotationVersions,
    parentAnnotations,
    assets,
    withdrawnAuthorizationIds: new Set<string>(),
    complianceState: 'clean',
    allowWithdrawalOverride: false,
    architecture: 'classical_logreg_features',
    resolveMediaPath: (k: string) => `/tmp/${k}`,
    verifyDiskAssetSha256: async (k: string) => (k.endsWith('a1.png') ? assetSha1 : assetSha2)
  };
}

describe('P32 Immutable Dataset-to-Training Snapshot Integrity unit tests', () => {
  it('reconstructs frozen annotation_version_id payloads even when parent annotation moves to v2 draft', async () => {
    const fx = makeFixture();
    // Simulate parent annotation edited AFTER publish (v2 draft with changed label)
    fx.parentAnnotations.set('ann_1', {
      id: 'ann_1',
      currentVersion: 2,
      verificationStatus: 'draft'
    });

    const verified = await reconstructAndValidateSnapshotForTraining(fx);
    expect(verified.dataset_snapshot_sha256).toBe(fx.version.snapshotSha256);
    expect(verified.samples.map((s) => s.label)).toEqual(['quartz', 'mica']);
    expect(verified.annotation_version_ids).toEqual(['annv_1', 'annv_2']);
  });

  it('rejects annotation payload hash mismatch (both stored mismatch and tampered payloadJson)', async () => {
    const fx1 = makeFixture();
    fx1.annotationVersions.get('annv_1')!.payloadJson = { label: 'tampered_label' };
    await expect(reconstructAndValidateSnapshotForTraining(fx1)).rejects.toMatchObject({
      code: 'ANNOTATION_HASH_MISMATCH'
    });

    const fx2 = makeFixture();
    fx2.annotationVersions.get('annv_1')!.payloadSha256 = '0'.repeat(64);
    await expect(reconstructAndValidateSnapshotForTraining(fx2)).rejects.toMatchObject({
      code: 'ANNOTATION_HASH_MISMATCH'
    });
  });

  it('rejects missing annotation_version_id or missing frozen version row without substituting unlabeled', async () => {
    const fxNull = makeFixture();
    fxNull.samples[0]!.annotationVersionId = null;
    // Re-seal snapshot to specifically isolate MISSING_ANNOTATION_VERSION check
    const rebuilt = buildDatasetSnapshotManifest({
      datasetId: 'ds_1',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: fxNull.version.splitConfigJson as never,
      samples: fxNull.samples.map((s) => ({
        split: s.split as 'train' | 'val',
        asset_id: s.assetId,
        asset_sha256: s.assetSha256,
        input_source_type: 'original',
        acquisition_group_key: s.acquisitionGroupKey,
        annotation_version_id: s.annotationVersionId,
        annotation_payload_sha256: s.annotationPayloadSha256,
        authorization_id: s.authorizationId!
      })),
      excludedSamples: []
    });
    fxNull.version.snapshotManifestJson = rebuilt.manifest as unknown as Record<string, unknown>;
    fxNull.version.snapshotSha256 = rebuilt.snapshotSha256;
    await expect(reconstructAndValidateSnapshotForTraining(fxNull)).rejects.toMatchObject({
      code: 'MISSING_ANNOTATION_VERSION'
    });

    const fxMissingRow = makeFixture();
    fxMissingRow.annotationVersions.delete('annv_1');
    await expect(reconstructAndValidateSnapshotForTraining(fxMissingRow)).rejects.toMatchObject({
      code: 'MISSING_ANNOTATION_VERSION'
    });
  });

  it('rejects cross-split exact duplicate SHA-256 and cross-split physical acquisition groups', async () => {
    const fxDup = makeFixture();
    fxDup.samples[1]!.assetSha256 = fxDup.samples[0]!.assetSha256;
    fxDup.assets.get('ast_2')!.sha256 = fxDup.samples[0]!.assetSha256;
    const rebuiltDup = buildDatasetSnapshotManifest({
      datasetId: 'ds_1',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: fxDup.version.splitConfigJson as never,
      samples: fxDup.samples.map((s) => ({
        split: s.split as 'train' | 'val',
        asset_id: s.assetId,
        asset_sha256: s.assetSha256,
        input_source_type: 'original',
        acquisition_group_key: s.acquisitionGroupKey,
        annotation_version_id: s.annotationVersionId,
        annotation_payload_sha256: s.annotationPayloadSha256,
        authorization_id: s.authorizationId!
      })),
      excludedSamples: []
    });
    fxDup.version.snapshotManifestJson = rebuiltDup.manifest as unknown as Record<string, unknown>;
    fxDup.version.snapshotSha256 = rebuiltDup.snapshotSha256;
    await expect(reconstructAndValidateSnapshotForTraining(fxDup)).rejects.toMatchObject({
      code: 'DATASET_LEAKAGE_DETECTED'
    });

    const fxGrp = makeFixture();
    fxGrp.samples[1]!.acquisitionGroupKey = fxGrp.samples[0]!.acquisitionGroupKey;
    const rebuiltGrp = buildDatasetSnapshotManifest({
      datasetId: 'ds_1',
      datasetVersion: 1,
      problemType: 'classification',
      splitConfig: fxGrp.version.splitConfigJson as never,
      samples: fxGrp.samples.map((s) => ({
        split: s.split as 'train' | 'val',
        asset_id: s.assetId,
        asset_sha256: s.assetSha256,
        input_source_type: 'original',
        acquisition_group_key: s.acquisitionGroupKey,
        annotation_version_id: s.annotationVersionId,
        annotation_payload_sha256: s.annotationPayloadSha256,
        authorization_id: s.authorizationId!
      })),
      excludedSamples: []
    });
    fxGrp.version.snapshotManifestJson = rebuiltGrp.manifest as unknown as Record<string, unknown>;
    fxGrp.version.snapshotSha256 = rebuiltGrp.snapshotSha256;
    await expect(reconstructAndValidateSnapshotForTraining(fxGrp)).rejects.toMatchObject({
      code: 'DATASET_LEAKAGE_DETECTED'
    });
  });

  it('rejects snapshot manifest tamper, rejected frozen annotations, and unsupported task/annotation combinations', async () => {
    const fxTamper = makeFixture();
    (fxTamper.version.snapshotManifestJson as { dataset_version: number }).dataset_version = 99;
    await expect(reconstructAndValidateSnapshotForTraining(fxTamper)).rejects.toMatchObject({
      code: 'DATASET_SNAPSHOT_INTEGRITY_MISMATCH'
    });

    const fxRejected = makeFixture();
    fxRejected.parentAnnotations.set('ann_1', {
      id: 'ann_1',
      currentVersion: 1,
      verificationStatus: 'rejected'
    });
    await expect(reconstructAndValidateSnapshotForTraining(fxRejected)).rejects.toMatchObject({
      code: 'ANNOTATION_REJECTED'
    });

    const bboxRejected = validateAnnotationPayloadForProblem({
      problemType: 'classification',
      annotationType: 'bbox',
      payload: { bbox: [1, 2, 10, 10], label: 'quartz' }
    });
    expect(bboxRejected.valid).toBe(false);
    if (!bboxRejected.valid) {
      expect(bboxRejected.code).toBe('UNSUPPORTED_TASK_ANNOTATION_COMBINATION');
    }

    const unlabeledRejected = validateAnnotationPayloadForProblem({
      problemType: 'classification',
      annotationType: 'classification',
      payload: { label: 'unlabeled' }
    });
    expect(unlabeledRejected.valid).toBe(false);
  });
});
