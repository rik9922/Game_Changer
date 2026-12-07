import path from 'node:path';
import type { AssetKind } from '@camera-intel/api-contracts';

export interface AllowedMediaSpec {
  assetKind: AssetKind;
  ext: string;
  maxBytes: number;
}

export const MAX_CHUNK_BYTES = 5 * 1024 * 1024; // 5 MiB per chunk

const IMAGE_MAX_BYTES = 25 * 1024 * 1024; // 25 MiB
const VIDEO_MAX_BYTES = 200 * 1024 * 1024; // 200 MiB

const ALLOWED_MEDIA_MIMES: Record<string, AllowedMediaSpec> = {
  'image/jpeg': { assetKind: 'image', ext: 'jpg', maxBytes: IMAGE_MAX_BYTES },
  'image/png': { assetKind: 'image', ext: 'png', maxBytes: IMAGE_MAX_BYTES },
  'image/webp': { assetKind: 'image', ext: 'webp', maxBytes: IMAGE_MAX_BYTES },
  'video/mp4': { assetKind: 'video', ext: 'mp4', maxBytes: VIDEO_MAX_BYTES },
  'video/webm': { assetKind: 'video', ext: 'webm', maxBytes: VIDEO_MAX_BYTES },
  'video/quicktime': { assetKind: 'video', ext: 'mov', maxBytes: VIDEO_MAX_BYTES }
};

export const ALLOWED_DERIVATIVE_MIMES: Record<string, AllowedMediaSpec> = {
  'image/jpeg': { assetKind: 'image', ext: 'jpg', maxBytes: IMAGE_MAX_BYTES },
  'image/png': { assetKind: 'image', ext: 'png', maxBytes: IMAGE_MAX_BYTES },
  'image/webp': { assetKind: 'image', ext: 'webp', maxBytes: IMAGE_MAX_BYTES }
};

export function normalizeMimeType(raw: string): string {
  return raw.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function getAllowedMediaSpec(mimeType: string): AllowedMediaSpec | null {
  const normalized = normalizeMimeType(mimeType);
  return ALLOWED_MEDIA_MIMES[normalized] ?? null;
}

export function getAllowedDerivativeSpec(mimeType: string): AllowedMediaSpec | null {
  const normalized = normalizeMimeType(mimeType);
  return ALLOWED_DERIVATIVE_MIMES[normalized] ?? null;
}

/** Verify leading file magic bytes match the declared MIME type. */
export function validateMediaSignature(headerBytes: Buffer, mimeType: string): boolean {
  const normalized = normalizeMimeType(mimeType);

  if (normalized === 'image/jpeg') {
    return (
      headerBytes.length >= 3 &&
      headerBytes[0] === 0xff &&
      headerBytes[1] === 0xd8 &&
      headerBytes[2] === 0xff
    );
  }

  if (normalized === 'image/png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return headerBytes.length >= 8 && headerBytes.subarray(0, 8).equals(pngSig);
  }

  if (normalized === 'image/webp') {
    return (
      headerBytes.length >= 12 &&
      headerBytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      headerBytes.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  if (normalized === 'video/webm') {
    return (
      headerBytes.length >= 4 &&
      headerBytes[0] === 0x1a &&
      headerBytes[1] === 0x45 &&
      headerBytes[2] === 0xdf &&
      headerBytes[3] === 0xa3
    );
  }

  if (normalized === 'video/mp4' || normalized === 'video/quicktime') {
    return headerBytes.length >= 8 && headerBytes.subarray(4, 8).toString('ascii') === 'ftyp';
  }

  return false;
}

/** Sanitize user-supplied filename for safe storage metadata and Content-Disposition headers. */
export function sanitizeFilename(raw: string): string {
  const base = path.posix.basename(raw.replace(/\\/g, '/'));
  const cleaned = base
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/^\.+/, '')
    .trim();
  return (cleaned || 'capture').slice(0, 200);
}
