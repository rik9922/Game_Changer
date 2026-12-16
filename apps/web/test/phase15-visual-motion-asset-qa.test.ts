import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const webRoot = path.resolve(import.meta.dirname, '..');
const srcDir = path.join(webRoot, 'src');
const publicDir = path.join(webRoot, 'public');

function extractBlock(css: string, selectorStart: string): string {
  const startIdx = css.indexOf(selectorStart);
  if (startIdx < 0) {
    throw new Error(`Selector block not found: ${selectorStart}`);
  }
  const openBrace = css.indexOf('{', startIdx);
  if (openBrace < 0) {
    throw new Error(`Opening brace not found for: ${selectorStart}`);
  }
  let depth = 0;
  for (let i = openBrace; i < css.length; i += 1) {
    const ch = css[i];
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return css.slice(openBrace + 1, i);
      }
    }
  }
  throw new Error(`Unclosed brace for: ${selectorStart}`);
}

function parseHexTokens(blockBody: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const match of blockBody.matchAll(/(--cip-[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    map[match[1]!] = match[2]!;
  }
  return map;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6);
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r8, g8, b8] = hexToRgb(hex);
  const toLinear = (c8: number) => {
    const srgb = c8 / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

const CONTRAST_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['--cip-text-primary', '--cip-bg-canvas'],
  ['--cip-text-primary', '--cip-surface'],
  ['--cip-text-primary', '--cip-surface-soft'],
  ['--cip-text-secondary', '--cip-bg-canvas'],
  ['--cip-text-secondary', '--cip-surface'],
  ['--cip-text-secondary', '--cip-surface-soft'],
  ['--cip-text-muted', '--cip-bg-canvas'],
  ['--cip-text-muted', '--cip-surface'],
  ['--cip-text-on-primary', '--cip-action-primary'],
  ['--cip-text-on-nav', '--cip-nav-bg'],
  ['--cip-text-on-nav-muted', '--cip-nav-bg'],
  ['--cip-nav-active-text', '--cip-nav-active-bg'],
  ['--cip-status-success', '--cip-status-success-bg'],
  ['--cip-status-info', '--cip-status-info-bg'],
  ['--cip-status-violet', '--cip-status-violet-bg'],
  ['--cip-status-warning', '--cip-status-warning-bg'],
  ['--cip-status-danger', '--cip-status-danger-bg'],
  ['--cip-status-success', '--cip-surface'],
  ['--cip-status-info', '--cip-surface'],
  ['--cip-status-violet', '--cip-surface'],
  ['--cip-status-warning', '--cip-surface'],
  ['--cip-status-danger', '--cip-surface']
];

function validateAssetSignature(relPath: string): void {
  const cleanRel = relPath.replace(/^\//, '');
  const fullPath = path.join(publicDir, cleanRel);
  expect(fs.existsSync(fullPath), `Missing public asset: ${relPath}`).toBe(true);
  const buf = fs.readFileSync(fullPath);
  expect(buf.byteLength, `Empty public asset: ${relPath}`).toBeGreaterThan(0);

  if (cleanRel.endsWith('.png')) {
    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(buf.subarray(0, 8).equals(pngMagic), `Invalid PNG magic bytes: ${relPath}`).toBe(true);
  } else if (cleanRel.endsWith('.jpg') || cleanRel.endsWith('.jpeg')) {
    expect(
      buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
      `Invalid JPEG magic bytes: ${relPath}`
    ).toBe(true);
  } else if (cleanRel.endsWith('.svg')) {
    const text = buf.toString('utf8');
    expect(text, `Invalid SVG root tag: ${relPath}`).toContain('<svg');
    expect(text, `Missing closing SVG tag: ${relPath}`).toContain('</svg>');
  } else if (cleanRel.endsWith('.webmanifest')) {
    const parsed = JSON.parse(buf.toString('utf8')) as {
      name?: string;
      short_name?: string;
      start_url?: string;
      icons?: Array<{ src: string }>;
    };
    expect(typeof parsed.name).toBe('string');
    expect(typeof parsed.short_name).toBe('string');
    expect(parsed.start_url).toBe('/');
    expect(Array.isArray(parsed.icons) && parsed.icons.length).toBeGreaterThan(0);
  }
}

describe('Phase 15 (P56) Visual, Motion & Asset QA', () => {
  it('enforces WCAG 2.1 AA >= 4.5 contrast for all Light and Dark semantic token pairs', () => {
    const tokensCss = fs.readFileSync(path.join(srcDir, 'styles/tokens.css'), 'utf8');
    const lightTokens = parseHexTokens(extractBlock(tokensCss, ':root,'));
    const darkTokens = parseHexTokens(extractBlock(tokensCss, ':root[data-theme="dark"]'));

    const failures: Array<{ theme: string; fg: string; bg: string; ratio: number }> = [];

    for (const [themeName, tokens] of [
      ['light', lightTokens],
      ['dark', darkTokens]
    ] as const) {
      for (const [fgKey, bgKey] of CONTRAST_PAIRS) {
        const fgHex = tokens[fgKey];
        const bgHex = tokens[bgKey];
        if (!fgHex || !bgHex) {
          failures.push({ theme: themeName, fg: fgKey, bg: bgKey, ratio: 0 });
          continue;
        }
        const ratio = contrastRatio(fgHex, bgHex);
        if (ratio < 4.5) {
          failures.push({
            theme: themeName,
            fg: `${fgKey} (${fgHex})`,
            bg: `${bgKey} (${bgHex})`,
            ratio: Number(ratio.toFixed(2))
          });
        }
      }
    }

    expect(failures).toEqual([]);
  });

  it('verifies every referenced image, hero lens, icon, and webmanifest asset has valid binary headers', () => {
    const assetPaths = new Set<string>();

    const indexHtml = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    for (const match of indexHtml.matchAll(
      /(?:content|href)="(\/(?:assets\/[^"]+|favicon\.svg|pwa-icon-\d+\.png|manifest\.webmanifest))"/g
    )) {
      assetPaths.add(match[1]!);
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.join(publicDir, 'manifest.webmanifest'), 'utf8')
    ) as { icons?: Array<{ src: string }> };
    for (const icon of manifest.icons ?? []) {
      assetPaths.add(icon.src);
    }

    const catalogTs = fs.readFileSync(path.join(srcDir, 'public/publicCatalogData.ts'), 'utf8');
    for (const match of catalogTs.matchAll(/coverImage:\s*'([^']+)'/g)) {
      assetPaths.add(match[1]!);
    }

    const landingTsx = fs.readFileSync(path.join(srcDir, 'public/PublicLandingPage.tsx'), 'utf8');
    for (const match of landingTsx.matchAll(/'(\/assets\/[^']+)'/g)) {
      assetPaths.add(match[1]!);
    }

    expect(assetPaths.size).toBeGreaterThanOrEqual(11);
    for (const assetPath of assetPaths) {
      validateAssetSignature(assetPath);
    }
  });

  it('enforces reduced-motion CSS overrides and fixes Part A hardcoded transition & contrast defects', () => {
    const tokensCss = fs.readFileSync(path.join(srcDir, 'styles/tokens.css'), 'utf8');
    const stylesCss = fs.readFileSync(path.join(srcDir, 'styles.css'), 'utf8');
    const workspaceTeamTsx = fs.readFileSync(
      path.join(srcDir, 'governance/WorkspaceTeamPage.tsx'),
      'utf8'
    );

    expect(tokensCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(tokensCss).toContain('--cip-motion-fast: 0ms');
    expect(stylesCss).toContain('@media (prefers-reduced-motion: reduce)');
    expect(stylesCss).toContain('animation-duration: 0.01ms !important');
    expect(stylesCss).toContain('transition-duration: 0.01ms !important');
    expect(stylesCss).not.toContain('0.14s ease');
    expect(stylesCss).not.toContain('background: var(--cip-info);\n  color: #ffffff;');
    expect(workspaceTeamTsx).not.toContain("color: '#fff'");
    expect(workspaceTeamTsx).toContain("color: 'var(--cip-text-on-primary)'");
  });
});
