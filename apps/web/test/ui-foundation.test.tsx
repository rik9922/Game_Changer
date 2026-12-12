import fs from 'node:fs';
import path from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BrandLockup,
  Button,
  DataTable,
  EmptyState,
  ErrorAlert,
  MetricCard,
  PageHeader,
  StatusPill,
  Tabs
} from '../src/components/ui/index.js';

describe('Figma design foundation tokens and UI primitives (Phase 1)', () => {
  it('defines canonical Figma palette, spacing, and typography tokens in tokens.css', () => {
    const tokensPath = path.resolve(import.meta.dirname, '../src/styles/tokens.css');
    const css = fs.readFileSync(tokensPath, 'utf8');
    expect(css).toContain('#1e2a25');
    expect(css).toContain('#21483c');
    expect(css).toContain('#b8c8b8');
    expect(css).toContain('#f3f4ef');
    expect(css).toContain('#fafbf8');
    expect(css).toContain('#e1e6df');
    expect(css).toContain('#347a58');
    expect(css).toContain('#4c7892');
    expect(css).toContain('#a96f2b');
    expect(css).toContain('--cip-sidebar-width: 236px');
    expect(css).toContain('--cip-topbar-height: 72px');
    expect(css).toContain('Geist Variable');
    expect(css).toContain('Geist Mono Variable');
  });

  it('renders shared Figma primitive components cleanly with semantic markup', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(BrandLockup, { subtitle: 'PRODUCT DESIGN SYSTEM' }),
        createElement(PageHeader, {
          context: 'MATERIALS RESEARCH LAB',
          title: 'Workspace overview',
          subtitle: 'Current state of your visual work.',
          actions: createElement(Button, { variant: 'primary' }, 'Open workspace')
        }),
        createElement(MetricCard, {
          label: 'Media assets',
          value: '1,284',
          detail: 'Verified evidence'
        }),
        createElement(StatusPill, { tone: 'success', dot: true }, 'READY'),
        createElement(Tabs, {
          activeId: 'overview',
          onChange: () => undefined,
          items: [
            { id: 'overview', label: 'Overview', count: 4 },
            { id: 'assets', label: 'Assets' }
          ]
        }),
        createElement(DataTable<{ id: string; name: string }>, {
          columns: [{ key: 'name', header: 'PROJECT', render: (r) => r.name }],
          rows: [{ id: '1', name: 'Grain purity study' }],
          getRowKey: (r) => r.id
        }),
        createElement(EmptyState, { title: 'No captures yet' }),
        createElement(ErrorAlert, { message: 'Worker offline' })
      )
    );

    expect(html).toContain('CAMERA');
    expect(html).toContain('INTELLIGENCE');
    expect(html).toContain('cip-btn-primary');
    expect(html).toContain('cip-pill-success');
    expect(html).toContain('Workspace overview');
    expect(html).toContain('Grain purity study');
    expect(html).toContain('No captures yet');
    expect(html).toContain('Worker offline');
  });
});
