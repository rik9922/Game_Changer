import { renderSVG } from 'uqr';

/** Render a pairing URL into a self-contained SVG data URL for safe `<img src>` display. */
export function buildPairingQrDataUrl(pairingUrl: string): string {
  const svg = renderSVG(pairingUrl, {
    ecc: 'M',
    border: 2,
    pixelSize: 6
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
