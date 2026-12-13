import { describe, expect, it } from 'vitest';
import { isOriginAllowedForLocalApp, resolvePairingBaseOrigin } from '../src/common/origin.js';

describe('local & LAN origin resolution', () => {
  const webOrigin = 'http://localhost:5173';

  it('allows configured webOrigin, loopback variants, preview port, and private LAN IPs', () => {
    expect(isOriginAllowedForLocalApp('http://localhost:5173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://127.0.0.1:5173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://127.0.0.1:4173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://192.168.1.42:5173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://10.0.0.15:5173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://172.16.4.8:4173', webOrigin)).toBe(true);
    expect(isOriginAllowedForLocalApp('http://macbook.local:5173', webOrigin)).toBe(true);
  });

  it('rejects public internet origins and malformed schemes', () => {
    expect(isOriginAllowedForLocalApp('https://evil.example', webOrigin)).toBe(false);
    expect(isOriginAllowedForLocalApp('http://8.8.8.8:5173', webOrigin)).toBe(false);
    expect(isOriginAllowedForLocalApp('http://172.32.0.1:5173', webOrigin)).toBe(false);
    expect(isOriginAllowedForLocalApp('javascript:alert(1)', webOrigin)).toBe(false);
    expect(isOriginAllowedForLocalApp('not a url', webOrigin)).toBe(false);
  });

  it('resolves pairing base origin from trusted headers and rejects untrusted headers', () => {
    expect(resolvePairingBaseOrigin({ origin: 'http://127.0.0.1:5173' }, webOrigin)).toBe(
      'http://127.0.0.1:5173'
    );

    expect(
      resolvePairingBaseOrigin(
        { 'x-forwarded-host': '192.168.1.50:5173', 'x-forwarded-proto': 'http' },
        webOrigin
      )
    ).toBe('http://192.168.1.50:5173');

    expect(resolvePairingBaseOrigin({ origin: 'https://phishing.example' }, webOrigin)).toBe(
      webOrigin
    );
  });
});
