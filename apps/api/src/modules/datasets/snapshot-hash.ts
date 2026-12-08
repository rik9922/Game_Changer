import crypto from 'node:crypto';
import type { DatasetProblemType, SplitConfig } from '@camera-intel/api-contracts';

export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('Cannot canonicalize non-finite number');
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value
      .map((item) => canonicalJsonStringify(item === undefined ? null : item))
      .join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys
      .map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`)
      .join(',')}}`;
  }
  throw new Error(`Unsupported value type for canonical JSON: ${typeof value}`);
}

export function canonicalJsonSha256(value: unknown): string {
  return crypto.createHash('sha256').update(canonicalJsonStringify(value), 'utf8').digest('hex');
}

export interface SnapshotSampleEntry {
  split: 'train' | 'val' | 'test';
  asset_id: string;
  asset_sha256: string;
  input_source_type: 'original';
  acquisition_group_key: string;
  annotation_version_id: string | null;
  annotation_payload_sha256: string | null;
  authorization_id: string;
}

export interface SnapshotExcludedEntry {
  asset_id: string;
  excluded_reason: string;
}

export interface DatasetSnapshotManifest {
  snapshot_schema_version: 'p17.dataset_snapshot.v1';
  dataset_id: string;
  dataset_version: number;
  problem_type: DatasetProblemType;
  split_config: SplitConfig;
  samples: SnapshotSampleEntry[];
  excluded_samples: SnapshotExcludedEntry[];
}

function compareCodePoint(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildDatasetSnapshotManifest(input: {
  datasetId: string;
  datasetVersion: number;
  problemType: DatasetProblemType;
  splitConfig: SplitConfig;
  samples: SnapshotSampleEntry[];
  excludedSamples: SnapshotExcludedEntry[];
}): { manifest: DatasetSnapshotManifest; snapshotSha256: string } {
  const sortedSamples = [...input.samples]
    .map((s) => ({
      split: s.split,
      asset_id: s.asset_id,
      asset_sha256: s.asset_sha256,
      input_source_type: 'original' as const,
      acquisition_group_key: s.acquisition_group_key,
      annotation_version_id: s.annotation_version_id,
      annotation_payload_sha256: s.annotation_payload_sha256,
      authorization_id: s.authorization_id
    }))
    .sort((a, b) => {
      const bySplit = compareCodePoint(a.split, b.split);
      if (bySplit !== 0) return bySplit;
      return compareCodePoint(a.asset_id, b.asset_id);
    });

  const sortedExcluded = [...input.excludedSamples]
    .map((e) => ({
      asset_id: e.asset_id,
      excluded_reason: e.excluded_reason
    }))
    .sort((a, b) => compareCodePoint(a.asset_id, b.asset_id));

  const manifest: DatasetSnapshotManifest = {
    snapshot_schema_version: 'p17.dataset_snapshot.v1',
    dataset_id: input.datasetId,
    dataset_version: input.datasetVersion,
    problem_type: input.problemType,
    split_config: {
      train_ratio: input.splitConfig.train_ratio,
      val_ratio: input.splitConfig.val_ratio,
      test_ratio: input.splitConfig.test_ratio,
      seed: input.splitConfig.seed,
      near_duplicate_hamming_threshold: input.splitConfig.near_duplicate_hamming_threshold,
      require_verified_annotation: input.splitConfig.require_verified_annotation
    },
    samples: sortedSamples,
    excluded_samples: sortedExcluded
  };

  return {
    manifest,
    snapshotSha256: canonicalJsonSha256(manifest)
  };
}
