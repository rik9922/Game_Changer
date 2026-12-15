import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const srcDir = path.resolve(import.meta.dirname, '../src');

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else if (
      entry.name.endsWith('.ts') ||
      entry.name.endsWith('.tsx') ||
      entry.name.endsWith('.css')
    ) {
      out.push(full);
    }
  }
  return out;
}

describe('Phase 8 Complete Visual, Route & Token Consistency QA', () => {
  it('defines every referenced --cip-* CSS token in styles/tokens.css', () => {
    const tokens = fs.readFileSync(path.join(srcDir, 'styles/tokens.css'), 'utf8');
    const defined = new Set([...tokens.matchAll(/(--cip-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));

    const missing: Array<{ token: string; file: string }> = [];
    for (const file of walkFiles(srcDir)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(/var\((--cip-[a-z0-9-]+)\)/g)) {
        if (!defined.has(match[1]!)) {
          missing.push({ token: match[1]!, file: path.relative(srcDir, file) });
        }
      }
    }

    expect(missing).toEqual([]);
  });

  it('contains zero HTML entity escapes leaked inside quoted TSX attribute strings', () => {
    const leaks: Array<{ file: string; match: string }> = [];
    for (const file of walkFiles(srcDir)) {
      if (!file.endsWith('.tsx')) continue;
      const text = fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(
        /[a-zA-Z0-9_-]+="[^"]*&(?:amp|ldquo|rdquo|ndash|mdash);[^"]*"/g
      )) {
        leaks.push({ file: path.relative(srcDir, file), match: match[0] });
      }
    }
    expect(leaks).toEqual([]);
  });

  it('contains zero off-palette default Tailwind hex colors in apps/web/src', () => {
    const bannedHexes = [
      '#2563eb',
      '#1d4ed8',
      '#0284c7',
      '#7c3aed',
      '#059669',
      '#cbd5e1',
      '#f8fafc',
      '#0f172a',
      '#334155',
      '#e2e8f0',
      '#64748b',
      '#94a3b8',
      '#d97706'
    ];
    const hits: Array<{ file: string; hex: string }> = [];
    for (const file of walkFiles(srcDir)) {
      const text = fs.readFileSync(file, 'utf8').toLowerCase();
      for (const hex of bannedHexes) {
        if (text.includes(hex)) {
          hits.push({ file: path.relative(srcDir, file), hex });
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('wires all 31 Figma screen routes cleanly in router.tsx and Figma colors in manifest', () => {
    const routerCode = fs.readFileSync(path.join(srcDir, 'router.tsx'), 'utf8');
    const expectedRoutes = [
      "path: '/'",
      "path: '/landing'",
      "path: '/live'",
      "path: '/login'",
      "path: '/create-workspace'",
      "path: '/setup'",
      "path: '/overview'",
      "path: '/projects'",
      "path: '/projects/$projectId'",
      "path: '/capture'",
      "path: '/devices'",
      "path: '/projects/$projectId/media'",
      "path: '/projects/$projectId/media/$assetId'",
      "path: '/projects/$projectId/media/$assetId/quality'",
      "path: '/projects/$projectId/task-packs'",
      "path: '/projects/$projectId/analyze'",
      "path: '/projects/$projectId/calibrate'",
      "path: '/projects/$projectId/review'",
      "path: '/projects/$projectId/results/$resultId'",
      "path: '/projects/$projectId/datasets'",
      "path: '/projects/$projectId/datasets/$datasetId/annotate'",
      "path: '/projects/$projectId/training'",
      "path: '/projects/$projectId/models'",
      "path: '/projects/$projectId/deployments'",
      "path: '/reports'",
      "path: '/settings'",
      "path: '/settings/security'",
      "path: '/settings/node'",
      "path: '/pair'"
    ];
    for (const route of expectedRoutes) {
      expect(routerCode).toContain(route);
    }

    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(srcDir, '../public/manifest.webmanifest'), 'utf8')
    ) as { theme_color?: string; background_color?: string };
    expect(manifest.theme_color).toBe('#0B1B33');
    expect(manifest.background_color).toBe('#F2F6FC');
  });
});
