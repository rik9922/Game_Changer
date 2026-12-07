export const MAX_VIDEO_DURATION_MS = 60_000;
export const MIN_RECOMMENDED_WIDTH = 640;
export const MIN_RECOMMENDED_HEIGHT = 480;

export interface VideoMimeSelection {
  recorderMimeType: string;
  normalizedMimeType: 'video/webm' | 'video/mp4';
}

export interface CameraCapabilities {
  isSecureContext: boolean;
  hasGetUserMedia: boolean;
  hasEnumerateDevices: boolean;
  hasMediaRecorder: boolean;
  preferredVideoMimeType: VideoMimeSelection | null;
}

export interface CameraErrorInfo {
  code: string;
  message: string;
  guidance: string;
  canUseFallback: true;
}

export type CaptureQualityWarningCode = 'low_resolution' | 'underexposed' | 'overexposed' | 'blur';

export interface CaptureQualityWarning {
  code: CaptureQualityWarningCode;
  message: string;
}

export interface ImageQualityReport {
  width: number;
  height: number;
  meanLuminance: number;
  sharpnessScore: number;
  warnings: CaptureQualityWarning[];
}

export interface StoppableTrack {
  stop: () => void;
}

export interface StoppableMediaStream {
  getTracks: () => StoppableTrack[];
}

const CANDIDATE_VIDEO_MIMES: Array<{
  recorderMimeType: string;
  normalizedMimeType: 'video/webm' | 'video/mp4';
}> = [
  { recorderMimeType: 'video/webm;codecs=vp9', normalizedMimeType: 'video/webm' },
  { recorderMimeType: 'video/webm;codecs=vp8', normalizedMimeType: 'video/webm' },
  { recorderMimeType: 'video/webm', normalizedMimeType: 'video/webm' },
  { recorderMimeType: 'video/mp4', normalizedMimeType: 'video/mp4' }
];

export function selectPreferredVideoMimeType(
  isTypeSupported?: (mimeType: string) => boolean
): VideoMimeSelection | null {
  if (!isTypeSupported) {
    return null;
  }
  for (const candidate of CANDIDATE_VIDEO_MIMES) {
    try {
      if (isTypeSupported(candidate.recorderMimeType)) {
        return { ...candidate };
      }
    } catch {
      // Ignore MIME probes that throw in strict browsers
    }
  }
  return null;
}

export function checkCameraCapabilities(env?: {
  isSecureContext?: boolean;
  mediaDevices?: {
    getUserMedia?: unknown;
    enumerateDevices?: unknown;
  };
  MediaRecorder?: {
    isTypeSupported?: (mimeType: string) => boolean;
  };
}): CameraCapabilities {
  const target =
    env ??
    (typeof globalThis !== 'undefined'
      ? {
          isSecureContext: (globalThis as { isSecureContext?: boolean }).isSecureContext,
          mediaDevices: (
            globalThis as {
              navigator?: {
                mediaDevices?: {
                  getUserMedia?: unknown;
                  enumerateDevices?: unknown;
                };
              };
            }
          ).navigator?.mediaDevices,
          MediaRecorder: (
            globalThis as {
              MediaRecorder?: {
                isTypeSupported?: (mimeType: string) => boolean;
              };
            }
          ).MediaRecorder
        }
      : {});

  const isSecureContext = Boolean(target.isSecureContext);
  const hasGetUserMedia = typeof target.mediaDevices?.getUserMedia === 'function';
  const hasEnumerateDevices = typeof target.mediaDevices?.enumerateDevices === 'function';
  const hasMediaRecorder = typeof target.MediaRecorder === 'function';
  const preferredVideoMimeType =
    hasMediaRecorder && typeof target.MediaRecorder?.isTypeSupported === 'function'
      ? selectPreferredVideoMimeType((mime) =>
          Boolean(target.MediaRecorder?.isTypeSupported?.(mime))
        )
      : null;

  return {
    isSecureContext,
    hasGetUserMedia,
    hasEnumerateDevices,
    hasMediaRecorder,
    preferredVideoMimeType
  };
}

export function classifyCameraError(err: unknown, isSecureContext: boolean): CameraErrorInfo {
  if (!isSecureContext) {
    return {
      code: 'INSECURE_CONTEXT',
      message: 'Live camera access requires a secure origin (HTTPS or localhost).',
      guidance:
        'Open this node over https:// (see LAN HTTPS setup) or use the file picker fallback below.',
      canUseFallback: true
    };
  }

  const name =
    err && typeof err === 'object' && 'name' in err && typeof err.name === 'string'
      ? err.name
      : 'UnknownError';
  const rawMessage =
    err && typeof err === 'object' && 'message' in err && typeof err.message === 'string'
      ? err.message
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Camera permission was denied or dismissed.',
      guidance:
        'Allow camera access in your browser site settings and retry, or use the file picker fallback below.',
      canUseFallback: true
    };
  }

  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      code: 'NO_CAMERA_FOUND',
      message: 'No compatible camera device was detected.',
      guidance:
        'Connect or enable a camera and retry, or upload an image/video using the fallback picker.',
      canUseFallback: true
    };
  }

  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      code: 'CAMERA_BUSY',
      message: 'Camera is currently busy or unavailable at the OS/hardware layer.',
      guidance:
        'Close other apps or tabs using the camera and retry, or use the file picker fallback.',
      canUseFallback: true
    };
  }

  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return {
      code: 'CONSTRAINTS_UNSUPPORTED',
      message: 'The selected camera could not satisfy the requested facing mode or device.',
      guidance: 'Try switching cameras or restarting capture with default constraints.',
      canUseFallback: true
    };
  }

  if (name === 'SecurityError') {
    return {
      code: 'SECURITY_ERROR',
      message: 'Browser security policy blocked live camera access.',
      guidance:
        'Verify HTTPS/localhost origin and browser permissions, or use the fallback file picker.',
      canUseFallback: true
    };
  }

  return {
    code: 'CAMERA_UNAVAILABLE',
    message: rawMessage || 'Could not access the camera stream.',
    guidance: 'Retry starting the camera or use the file picker fallback below.',
    canUseFallback: true
  };
}

export function stopMediaStream(stream: StoppableMediaStream | null | undefined): void {
  if (!stream) {
    return;
  }
  const tracks = stream.getTracks();
  for (const track of tracks) {
    try {
      track.stop();
    } catch {
      // Ensure every track stop is attempted even if one throws
    }
  }
}

function lumaAt(data: Uint8ClampedArray, pixelIndex: number): number {
  const offset = pixelIndex * 4;
  const r = data[offset] ?? 0;
  const g = data[offset + 1] ?? 0;
  const b = data[offset + 2] ?? 0;
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * Compute lightweight, read-only quality diagnostics (resolution, exposure, blur)
 * from an RGBA frame without mutating any captured pixel bytes.
 */
export function analyzeImageQuality(frame: {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}): ImageQualityReport {
  const { width, height, data } = frame;
  const warnings: CaptureQualityWarning[] = [];

  if (width < MIN_RECOMMENDED_WIDTH || height < MIN_RECOMMENDED_HEIGHT) {
    warnings.push({
      code: 'low_resolution',
      message: `Resolution ${width}x${height} is below recommended ${MIN_RECOMMENDED_WIDTH}x${MIN_RECOMMENDED_HEIGHT}.`
    });
  }

  if (width < 3 || height < 3 || data.length < width * height * 4) {
    return {
      width,
      height,
      meanLuminance: 0,
      sharpnessScore: 0,
      warnings
    };
  }

  // Keep stride odd when > 1 so alternating pixel grids (checkerboards) keep parity balance.
  let step = Math.max(1, Math.floor(Math.max(width, height) / 320));
  if (step > 1 && step % 2 === 0) {
    step += 1;
  }

  let lumaSum = 0;
  let lumaCount = 0;
  let darkCount = 0;
  let brightCount = 0;

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;

  for (let y = 0; y < height; y += step) {
    const rowOffset = y * width;
    for (let x = 0; x < width; x += step) {
      const idx = rowOffset + x;
      const center = lumaAt(data, idx);
      lumaSum += center;
      lumaCount += 1;
      if (center < 35) darkCount += 1;
      if (center > 240) brightCount += 1;

      if (x > 0 && x < width - 1 && y > 0 && y < height - 1) {
        const up = lumaAt(data, idx - width);
        const down = lumaAt(data, idx + width);
        const left = lumaAt(data, idx - 1);
        const right = lumaAt(data, idx + 1);
        const lap = 4 * center - up - down - left - right;
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount += 1;
      }
    }
  }

  const meanLuminance = lumaCount > 0 ? lumaSum / lumaCount : 0;
  const darkFraction = lumaCount > 0 ? darkCount / lumaCount : 0;
  const brightFraction = lumaCount > 0 ? brightCount / lumaCount : 0;

  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const sharpnessScore = lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  if (meanLuminance < 45 || darkFraction > 0.65) {
    warnings.push({
      code: 'underexposed',
      message: 'Scene appears dark/underexposed; increase lighting before saving if possible.'
    });
  } else if (meanLuminance > 220 || brightFraction > 0.5) {
    warnings.push({
      code: 'overexposed',
      message: 'Scene appears overexposed/washed out; reduce glare or exposure.'
    });
  }

  if (sharpnessScore < 45) {
    warnings.push({
      code: 'blur',
      message: 'Low edge contrast / possible blur detected; check focus and camera steadiness.'
    });
  }

  return {
    width,
    height,
    meanLuminance: Math.round(meanLuminance * 10) / 10,
    sharpnessScore: Math.round(sharpnessScore * 10) / 10,
    warnings
  };
}

export function buildCaptureFilename(
  kind: 'image' | 'video',
  mimeType: string,
  capturedAtIso: string
): string {
  const stamp = capturedAtIso.replace(/[:.]/g, '').replace(/-/g, '').slice(0, 15);
  const baseMime = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  let ext = kind === 'image' ? 'png' : 'webm';
  if (baseMime === 'image/jpeg') ext = 'jpg';
  else if (baseMime === 'image/webp') ext = 'webp';
  else if (baseMime === 'video/mp4') ext = 'mp4';
  else if (baseMime === 'video/quicktime') ext = 'mov';
  const prefix = kind === 'image' ? 'capture-still' : 'capture-clip';
  return `${prefix}-${stamp || 'now'}.${ext}`;
}
