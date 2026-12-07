import { describe, expect, it } from 'vitest';
import { buildPairingQrDataUrl } from '../src/devices/qr-code.js';

describe('P06 QR code generator', () => {
  it('renders a valid self-contained SVG data URL for a pairing URL', () => {
    const dataUrl = buildPairingQrDataUrl('https://macbook.local:5173/?pair=sample_token_123');
    expect(dataUrl.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    const decoded = decodeURIComponent(dataUrl.replace('data:image/svg+xml;charset=utf-8,', ''));
    expect(decoded).toContain('<svg');
    expect(decoded).toContain('</svg>');
  });
});
