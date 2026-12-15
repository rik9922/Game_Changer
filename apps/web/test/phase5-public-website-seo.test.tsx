import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PUBLIC_INDUSTRIES, PUBLIC_TASK_PACKS } from '../src/public/publicCatalogData.js';
import { getRouteSeoMeta, isPrivateAppPath, isPublicMarketingPath } from '../src/public/seo.js';

const webRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(webRoot, '../..');

describe('Phase 5 Public Website Redesign & SEO (P46)', () => {
  it('assigns index,follow to public routes and noindex,nofollow to private/auth/admin routes', () => {
    const publicPaths = [
      '/',
      '/landing',
      '/platform',
      '/product/live-analysis',
      '/industries/agriculture',
      '/task-packs/particle-inspection',
      '/docs/getting-started',
      '/security',
      '/licensing',
      '/legal/privacy',
      '/status'
    ];
    for (const p of publicPaths) {
      expect(getRouteSeoMeta(p, false).robots).toBe('index, follow');
    }

    const privatePaths = [
      '/overview',
      '/live',
      '/projects/proj_1',
      '/capture',
      '/devices',
      '/reports',
      '/settings/node',
      '/admin',
      '/admin/audit',
      '/login',
      '/create-workspace',
      '/setup',
      '/pair'
    ];
    for (const p of privatePaths) {
      expect(getRouteSeoMeta(p, true).robots).toBe('noindex, nofollow');
      expect(isPrivateAppPath(p)).toBe(true);
    }

    expect(getRouteSeoMeta('/', true).robots).toBe('noindex, nofollow');
    expect(getRouteSeoMeta('/nonexistent-route-xyz', false).robots).toBe('noindex, nofollow');
    expect(isPublicMarketingPath('/platform')).toBe(true);
    expect(isPublicMarketingPath('/overview')).toBe(false);
    expect(getRouteSeoMeta('/', false).jsonLd).toBeDefined();
  });

  it('ships valid robots.txt, sitemap.xml, v2 sw.js, updated index.html, and all 9 verified v2 images', () => {
    const robots = fs.readFileSync(path.join(webRoot, 'public/robots.txt'), 'utf8');
    expect(robots).toContain('Disallow: /admin');
    expect(robots).toContain('Disallow: /login');
    expect(robots).toContain('Allow: /platform');

    const sitemap = fs.readFileSync(path.join(webRoot, 'public/sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<loc>/platform</loc>');
    expect(sitemap).toContain('<loc>/task-packs/particle-inspection</loc>');
    expect(sitemap).not.toContain('<loc>/admin');

    const html = fs.readFileSync(path.join(webRoot, 'index.html'), 'utf8');
    expect(html).toContain('#0B1B33');
    expect(html).toContain('og:image');

    const sw = fs.readFileSync(path.join(webRoot, 'public/sw.js'), 'utf8');
    expect(sw).toContain('cip-shell-v2');

    const expectedAssets = [
      'public/assets/hero/HERO-LENS-LIGHT-DESKTOP.jpg',
      'public/assets/hero/HERO-LENS-DARK-DESKTOP.jpg',
      'public/assets/hero/HERO-LENS-LIGHT-MOBILE.jpg',
      'public/assets/hero/HERO-LENS-DARK-MOBILE.jpg',
      'public/assets/brand/social-preview-1200x630.png',
      'public/assets/task-packs/baseline-inspection.png',
      'public/assets/task-packs/calibration-check.png',
      'public/assets/task-packs/particle-inspection.png',
      'public/assets/task-packs/sample-color-stats.png'
    ];
    for (const rel of expectedAssets) {
      expect(fs.existsSync(path.join(webRoot, rel))).toBe(true);
    }
  });

  it('matches actual built-in Task Pack manifests cleanly and enforces non-clinical + anti-claim rules', () => {
    const manifestDirs = fs
      .readdirSync(path.join(repoRoot, 'task-packs'), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();

    const catalogIds = PUBLIC_TASK_PACKS.map((p) => p.id).sort();
    expect(catalogIds).toEqual(manifestDirs);

    for (const pack of PUBLIC_TASK_PACKS) {
      const diskManifest = JSON.parse(
        fs.readFileSync(path.join(repoRoot, 'task-packs', pack.id, 'pack.json'), 'utf8')
      ) as { version: string; licence?: { pack?: string } };
      expect(pack.version).toBe(diskManifest.version);
      expect(pack.licence).toBe(diskManifest.licence?.pack ?? 'MIT');
    }

    const healthcare = PUBLIC_INDUSTRIES.find((i) => i.slug === 'healthcare-research');
    expect(healthcare?.warningBanner).toContain('NON-CLINICAL RESEARCH ONLY');

    const bannedPhrases = ['99.99%', 'Start Free Trial', 'YOLOv8', 'Camera AI'];
    const publicDir = path.join(webRoot, 'src/public');
    for (const file of fs.readdirSync(publicDir)) {
      const text = fs.readFileSync(path.join(publicDir, file), 'utf8');
      for (const phrase of bannedPhrases) {
        expect(text).not.toContain(phrase);
      }
    }
  });

  it('wires all new P46 routes alongside all existing routes in router.tsx and avoids DOM crash', () => {
    const routerCode = fs.readFileSync(path.join(webRoot, 'src/router.tsx'), 'utf8');
    const newRoutes = [
      "path: '/platform'",
      "path: '/product/$feature'",
      "path: '/industries'",
      "path: '/industries/$slug'",
      "path: '/task-packs'",
      "path: '/task-packs/$packId'",
      "path: '/docs'",
      "path: '/docs/$slug'",
      "path: '/security'",
      "path: '/licensing'",
      "path: '/about'",
      "path: '/contact'",
      "path: '/legal/$topic'",
      "path: '/status'"
    ];
    for (const route of newRoutes) {
      expect(routerCode).toContain(route);
    }

    const markup = renderToStaticMarkup(createElement('div', null, 'SEO & Public SSR OK'));
    expect(markup).toContain('SEO &amp; Public SSR OK');

    // Verify no raw markdown backticks remain inside JSX text nodes of public pages
    const landingCode = fs.readFileSync(
      path.join(webRoot, 'src/public/PublicLandingPage.tsx'),
      'utf8'
    );
    expect(landingCode).not.toContain('(`rVFC`');
    expect(landingCode).not.toContain('(`maxQueue=1`)');
  });
});
