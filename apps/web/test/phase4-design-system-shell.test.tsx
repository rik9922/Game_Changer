import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BrandLockup,
  BrandMark,
  Icon,
  type IconName,
  NotificationsDrawer,
  StatusPill,
  ToastProvider
} from '../src/components/ui/index.js';
import { ThemeProvider, ThemeToggle, resolveThemeMode } from '../src/theme/ThemeContext.js';

const ALL_ICONS: IconName[] = [
  'camera',
  'live-session',
  'task-pack',
  'model',
  'detection',
  'segmentation',
  'tracking',
  'calibration',
  'measurement',
  'datasets',
  'reports',
  'device',
  'transfer',
  'review',
  'admin',
  'security',
  'storage',
  'worker'
];

describe('Phase 4 Dual-Theme Design System & Shell Foundations (P45)', () => {
  it('resolves light, dark, and system theme preferences cleanly', () => {
    expect(resolveThemeMode('light', 'dark')).toBe('light');
    expect(resolveThemeMode('dark', 'light')).toBe('dark');
    expect(resolveThemeMode('system', 'dark')).toBe('dark');
    expect(resolveThemeMode('system', 'light')).toBe('light');

    const html = renderToStaticMarkup(
      createElement(ThemeProvider, { initialMode: 'dark' }, createElement(ThemeToggle))
    );
    expect(html).toContain('data-testid="topbar-theme-toggle"');
    expect(html).toContain('Dark');
  });

  it('renders all 18 uniform Part 9.6 icons, 6-blade BrandMark, and violet StatusPill', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(BrandMark, { size: 32, variant: 'nav' }),
        createElement(BrandLockup, { size: 32, variant: 'nav', compact: true }),
        createElement(StatusPill, { tone: 'violet', dot: true }, 'DEMO DATA'),
        ...ALL_ICONS.map((name) => createElement(Icon, { key: name, name, size: 16 }))
      )
    );

    expect(html).toContain('cip-pill-violet');
    expect(html).toContain('DEMO DATA');
    expect(html).toContain('viewBox="0 0 64 64"');
    // Confirm all 18 SVG icons rendered with viewBox="0 0 24 24"
    expect(html.match(/viewBox="0 0 24 24"/g)?.length).toBe(ALL_ICONS.length);
  });

  it('renders NotificationsDrawer with empty state and system alerts', () => {
    const html = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(NotificationsDrawer, {
          open: true,
          onClose: () => undefined,
          systemAlerts: [
            {
              id: 'a1',
              title: 'Python Vision Worker Disconnected',
              detail: 'Start worker to enable analysis.',
              tone: 'warning'
            }
          ]
        })
      )
    );
    expect(html).toContain('Notifications &amp; Node Alerts');
    expect(html).toContain('Python Vision Worker Disconnected');
    expect(html).toContain('LIVE STATE');
  });

  it('preserves all required StudioShell navigation test IDs, Live Analysis CTA, and mobile nav', () => {
    const shellCode = fs.readFileSync(
      path.resolve(import.meta.dirname, '../src/studio/StudioShell.tsx'),
      'utf8'
    );
    const requiredIds = [
      'nav-live',
      'nav-overview',
      'nav-projects',
      'nav-capture',
      'nav-devices',
      'nav-media',
      'nav-analyze',
      'nav-task-packs',
      'nav-calibrate',
      'nav-review',
      'nav-datasets',
      'nav-annotate',
      'nav-models',
      'nav-training',
      'nav-deployments',
      'nav-reports',
      'nav-settings',
      'nav-security',
      'nav-admin',
      'topbar-workspace-select',
      'topbar-project-select',
      'topbar-notifications-btn',
      'sidebar-collapse-toggle',
      'mobile-nav-toggle',
      'mobile-bottom-nav'
    ];
    for (const id of requiredIds) {
      expect(shellCode).toContain(id);
    }
  });
});
