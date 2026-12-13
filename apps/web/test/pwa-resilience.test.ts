import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ApiClientError, getCurrentSession } from '../src/lib/api.js';

const webRoot = path.resolve(import.meta.dirname, '..');

describe('PWA resilience, proxy configuration & error handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps network failures and non-JSON proxy responses into structured ApiClientError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(getCurrentSession()).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 0,
      code: 'NETWORK_UNREACHABLE'
    } satisfies Partial<ApiClientError>);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<html><body>404 Not Found</body></html>', {
          status: 404,
          headers: { 'content-type': 'text/html' }
        })
      )
    );
    await expect(getCurrentSession()).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 404,
      code: 'INVALID_API_RESPONSE'
    } satisfies Partial<ApiClientError>);
  });

  it('provides manifest icons, offline shell service worker bypassing /api, and Vite preview proxy', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(webRoot, 'public/manifest.webmanifest'), 'utf8')
    ) as { icons?: Array<{ src: string; sizes: string }> };
    expect(
      manifest.icons?.some((i) => i.src === '/pwa-icon-192.png' && i.sizes === '192x192')
    ).toBe(true);
    expect(
      manifest.icons?.some((i) => i.src === '/pwa-icon-512.png' && i.sizes === '512x512')
    ).toBe(true);
    expect(fs.existsSync(path.join(webRoot, 'public/pwa-icon-192.png'))).toBe(true);
    expect(fs.existsSync(path.join(webRoot, 'public/pwa-icon-512.png'))).toBe(true);

    const swSource = fs.readFileSync(path.join(webRoot, 'public/sw.js'), 'utf8');
    expect(swSource).toContain("url.pathname.startsWith('/api/')");
    expect(swSource).toContain("url.pathname.startsWith('/health')");

    const viteConfig = fs.readFileSync(path.join(webRoot, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toContain('proxy: apiProxy');
    expect(viteConfig).toContain('preview:');
    expect(viteConfig).toContain('xfwd: true');
  });
});
