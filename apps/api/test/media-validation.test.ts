import { describe, expect, it } from 'vitest';
import {
  getAllowedMediaSpec,
  sanitizeFilename,
  validateMediaSignature
} from '../src/modules/media/media-validation.js';

describe('media validation', () => {
  it('validates magic bytes for allowed image and video formats', () => {
    expect(validateMediaSignature(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image/jpeg')).toBe(true);
    expect(
      validateMediaSignature(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        'image/png'
      )
    ).toBe(true);
    expect(validateMediaSignature(Buffer.from('RIFF1234WEBP', 'ascii'), 'image/webp')).toBe(true);
    expect(validateMediaSignature(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f]), 'video/webm')).toBe(
      true
    );
    expect(
      validateMediaSignature(
        Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]),
        'video/mp4'
      )
    ).toBe(true);
  });

  it('rejects spoofed signatures and unsupported MIME types', () => {
    expect(validateMediaSignature(Buffer.from('<html>not png</html>', 'utf8'), 'image/png')).toBe(
      false
    );
    expect(validateMediaSignature(Buffer.from([0xff, 0xd8, 0xff]), 'image/png')).toBe(false);
    expect(getAllowedMediaSpec('application/x-msdownload')).toBeNull();
    expect(getAllowedMediaSpec('image/jpeg; charset=utf-8')?.ext).toBe('jpg');
  });

  it('sanitizes filenames safely', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('...hidden\nname?.png')).toBe('hidden_name_.png');
  });
});
