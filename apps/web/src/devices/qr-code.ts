import { renderSVG } from 'uqr';

/** Render a pairing URL into a standalone SVG string. */
export function buildPairingQrSvg(pairingUrl: string): string {
  return renderSVG(pairingUrl, {
    ecc: 'M',
    border: 2,
    pixelSize: 6
  });
}

/** Render a pairing URL into a self-contained SVG data URL for safe `<img src>` display. */
export function buildPairingQrDataUrl(pairingUrl: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(buildPairingQrSvg(pairingUrl))}`;
}
