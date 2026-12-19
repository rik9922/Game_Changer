import type { MediaAsset, TaskPackSummary } from '@camera-intel/api-contracts';
import type { StatusTone } from '../components/ui/index.js';

const LIVE_CANDIDATE_PACKS = new Set([
  'baseline-inspection',
  'particle-inspection',
  'manufacturing-surface-inspection',
  'microscopy-materials-morphology',
  'sample-color-stats'
]);

export interface AssetVerificationPartition {
  verified: MediaAsset[];
  verifyingOrQuarantined: MediaAsset[];
  legacyUnverified: MediaAsset[];
  failedOrBlocked: MediaAsset[];
  imageCount: number;
  videoCount: number;
  totalCount: number;
  readinessPercent: number;
}

export interface TaskPackExecutionModes {
  supportsBatch: true;
  supportsLive: boolean;
  modeBadge: 'LIVE + BATCH' | 'BATCH ONLY';
  maxLiveFps: number | null;
  version: string;
  supportsCalibration: boolean;
  supportedInputKinds: string[];
}

export interface VideoSamplingConfig {
  enabled: boolean;
  sample_fps: number;
  max_frames: number;
  strategy: 'uniform' | 'keyframe_hint';
  estimatedWindowSec: number;
}

export function partitionAssetsByVerification(assets: MediaAsset[]): AssetVerificationPartition {
  const verified: MediaAsset[] = [];
  const verifyingOrQuarantined: MediaAsset[] = [];
  const legacyUnverified: MediaAsset[] = [];
  const failedOrBlocked: MediaAsset[] = [];
  let imageCount = 0;
  let videoCount = 0;

  for (const asset of assets) {
    if (asset.asset_kind === 'video') {
      videoCount += 1;
    } else {
      imageCount += 1;
    }

    if (
      asset.state === 'purged' ||
      asset.verification_status === 'purged' ||
      asset.state === 'verification_failed' ||
      asset.verification_status === 'verification_failed' ||
      asset.state === 'soft_deleted' ||
      asset.state === 'deleted'
    ) {
      failedOrBlocked.push(asset);
    } else if (asset.verification_status === 'legacy_unverified') {
      legacyUnverified.push(asset);
    } else if (
      asset.verification_status === 'verified' &&
      asset.state !== 'quarantined' &&
      asset.state !== 'verifying'
    ) {
      verified.push(asset);
    } else {
      verifyingOrQuarantined.push(asset);
    }
  }

  const totalCount = assets.length;
  const readinessPercent = totalCount > 0 ? Math.round((verified.length / totalCount) * 100) : 0;

  return {
    verified,
    verifyingOrQuarantined,
    legacyUnverified,
    failedOrBlocked,
    imageCount,
    videoCount,
    totalCount,
    readinessPercent
  };
}

export function getAssetVerificationBadge(asset: MediaAsset): {
  label: string;
  tone: StatusTone;
  canVerify: boolean;
} {
  if (
    asset.state === 'verification_failed' ||
    asset.verification_status === 'verification_failed'
  ) {
    return { label: 'FAILED VERIFICATION', tone: 'danger', canVerify: true };
  }
  if (asset.state === 'purged' || asset.verification_status === 'purged') {
    return { label: 'PURGED', tone: 'neutral', canVerify: false };
  }
  if (asset.verification_status === 'legacy_unverified') {
    return { label: 'LEGACY UNVERIFIED', tone: 'warning', canVerify: true };
  }
  if (
    asset.verification_status === 'pending_verification' ||
    asset.state === 'quarantined' ||
    asset.state === 'verifying' ||
    asset.state === 'pending'
  ) {
    return {
      label: asset.state === 'verifying' ? 'VERIFYING' : 'QUARANTINED',
      tone: 'warning',
      canVerify: asset.state === 'quarantined'
    };
  }
  return { label: 'P15 VERIFIED', tone: 'success', canVerify: false };
}

export function resolveTaskPackExecutionModes(
  pack: TaskPackSummary | undefined,
  fallbackId?: string
): TaskPackExecutionModes {
  const manifest = pack?.latest_version?.manifest;
  const liveBlock = manifest?.live as
    | { supports_live_input?: boolean; max_fps?: number; cadence?: { max_fps?: number } }
    | undefined;
  const idToCheck = pack?.id ?? fallbackId ?? '';
  const supportsLive =
    typeof liveBlock?.supports_live_input === 'boolean'
      ? liveBlock.supports_live_input
      : LIVE_CANDIDATE_PACKS.has(idToCheck);
  const rawMaxFps =
    typeof liveBlock?.cadence?.max_fps === 'number'
      ? liveBlock.cadence.max_fps
      : liveBlock?.max_fps;
  const maxLiveFps =
    supportsLive && typeof rawMaxFps === 'number' && Number.isFinite(rawMaxFps)
      ? rawMaxFps
      : supportsLive
        ? 10
        : null;
  const supportedInputKinds = Array.isArray(manifest?.supported_input_kinds)
    ? (manifest.supported_input_kinds as string[])
    : ['image'];
  const reqCal = (manifest?.requirements as { calibration?: string } | undefined)?.calibration;
  const schemaProps = (
    manifest?.parameters_schema as { properties?: Record<string, unknown> } | undefined
  )?.properties;
  const supportsCalibration =
    Boolean(manifest?.supports_calibration) ||
    (typeof reqCal === 'string' && !reqCal.toLowerCase().includes('none')) ||
    Boolean(
      schemaProps && ('calibration' in schemaProps || 'stage_micrometer_um_per_px' in schemaProps)
    );

  return {
    supportsBatch: true,
    supportsLive,
    modeBadge: supportsLive ? 'LIVE + BATCH' : 'BATCH ONLY',
    maxLiveFps,
    version: pack?.latest_version?.version ?? '0.1.0',
    supportsCalibration,
    supportedInputKinds
  };
}

export function buildVideoSamplingConfig(input: {
  enabled: boolean;
  sampleFps: number;
  maxFrames: number;
  strategy: 'uniform' | 'keyframe_hint';
}): VideoSamplingConfig {
  const safeFps = Number.isFinite(input.sampleFps)
    ? Math.max(0.5, Math.min(5, Math.round(input.sampleFps * 2) / 2))
    : 1;
  const safeFrames = Number.isFinite(input.maxFrames)
    ? Math.max(1, Math.min(60, Math.round(input.maxFrames)))
    : 12;

  return {
    enabled: Boolean(input.enabled),
    sample_fps: safeFps,
    max_frames: safeFrames,
    strategy: input.strategy === 'keyframe_hint' ? 'keyframe_hint' : 'uniform',
    estimatedWindowSec: Math.round((safeFrames / safeFps) * 10) / 10
  };
}

export function packDeclaresVideoSampling(pack: TaskPackSummary | undefined): boolean {
  const schema = pack?.latest_version?.manifest?.parameters_schema as
    | { properties?: Record<string, unknown> }
    | undefined;
  return Boolean(
    schema?.properties && Object.prototype.hasOwnProperty.call(schema.properties, 'video_sampling')
  );
}
