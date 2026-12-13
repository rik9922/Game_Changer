import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  MobileCompanionView,
  PAIRED_DEVICE_STORAGE_KEY,
  extractPairingTokenInput
} from '../src/devices/MobileCompanionView.js';

describe('Phase 7 Mobile Companion (390x844, Figma Mobile 23–26)', () => {
  it('parses raw pairing codes and full ?pair= URLs cleanly', () => {
    expect(extractPairingTokenInput('7K4P-92LM')).toBe('7K4P-92LM');
    expect(extractPairingTokenInput('http://192.168.1.10:5173/pair?pair=tok_abc123')).toBe(
      'tok_abc123'
    );
    expect(extractPairingTokenInput('  ')).toBe('');
  });

  it('renders Figma Mobile Secure Pairing shell & 4-tab bottom navigation in SSR', () => {
    const html = renderToStaticMarkup(
      createElement(MobileCompanionView, {
        initialPairingToken: '7K4P-92LM',
        onExitCompanion: () => undefined
      })
    );
    expect(PAIRED_DEVICE_STORAGE_KEY).toBe('ci_paired_device_v1');
    expect(html).toContain('Pair your workspace');
    expect(html).toContain('ALIGN QR CODE WITHIN FRAME');
    expect(html).toContain('Enter the one-time code');
    expect(html).toContain('Connect device');
    expect(html).toContain('Mobile Companion Navigation');
    expect(html).toContain('Home');
    expect(html).toContain('Capture');
    expect(html).toContain('Transfers');
  });
});
