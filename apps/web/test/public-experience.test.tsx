import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  AuthSamplePreviewCard,
  HeroSampleCanvasSvg,
  InlineAuthPasswordField,
  MiniWorkspacePreviewArtwork,
  PublicInfoModal,
  WorkspaceSetupNoticeBanner
} from '../src/public/PublicShared.js';

describe('Phase 2 Public Experience artwork, modals, and auth controls', () => {
  it('renders landing hero SVG, auth evidence preview card, and mini setup artwork', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(HeroSampleCanvasSvg),
        createElement(AuthSamplePreviewCard),
        createElement(MiniWorkspacePreviewArtwork, { projectCount: 2, taskPackCount: 4 })
      )
    );
    expect(html).toContain('3.42 mm');
    expect(html).toContain('Verified');
    expect(html).toContain('SHA-256');
    expect(html).toContain('ORIGINAL');
    expect(html).toContain('02');
    expect(html).toContain('04');
  });

  it('renders accessible password field, local recovery disclosure, and setup notice', () => {
    const html = renderToStaticMarkup(
      createElement(
        'div',
        null,
        createElement(InlineAuthPasswordField, {
          id: 'pw-1',
          name: 'password',
          label: 'Password',
          value: 'secret123',
          onChange: () => undefined,
          autoComplete: 'current-password'
        }),
        createElement(PublicInfoModal, { topic: 'recovery', onClose: () => undefined }),
        createElement(WorkspaceSetupNoticeBanner)
      )
    );
    expect(html).toContain('Show password');
    expect(html).toContain('Local Account Password Recovery');
    expect(html).toContain('pnpm auth:reset-password');
    expect(html).toContain('Local node already initialized');
  });
});
