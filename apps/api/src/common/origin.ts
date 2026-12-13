function normalizeHostname(rawHost: string): string {
  return rawHost.replace(/^\[|\]$/g, '').toLowerCase();
}

export function isLoopbackHostname(rawHost: string): boolean {
  const host = normalizeHostname(rawHost);
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export function isPrivateLanHostname(rawHost: string): boolean {
  const host = normalizeHostname(rawHost);
  if (isLoopbackHostname(host)) {
    return true;
  }
  if (/^[a-z0-9-]+\.local$/.test(host)) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) {
    return false;
  }
  const octets = ipv4Match.slice(1).map(Number);
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = octets as [number, number, number, number];
  if (a === 10) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  return false;
}

function effectivePort(url: URL): string {
  if (url.port) return url.port;
  return url.protocol === 'https:' ? '443' : '80';
}

/**
 * Validate whether an incoming HTTP CORS or WebSocket `Origin` header is trusted for this
 * local-first platform: allows configured `WEB_ORIGIN`, loopback equivalents (`localhost`,
 * `127.0.0.1`, `[::1]`), matching proxy/forwarded hosts, and RFC1918 / `.local` LAN UI origins.
 * Public internet origins remain strictly rejected.
 */
export function isOriginAllowedForLocalApp(
  originHeader: string | undefined,
  webOrigin: string,
  requestHost?: string,
  forwardedHost?: string
): boolean {
  if (!originHeader) {
    return true;
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsedOrigin.protocol !== 'http:' && parsedOrigin.protocol !== 'https:') {
    return false;
  }

  let allowedPortSet = new Set<string>(['5173', '4173']);
  try {
    const allowed = new URL(webOrigin);
    if (parsedOrigin.origin === allowed.origin) {
      return true;
    }
    const allowedPort = effectivePort(allowed);
    allowedPortSet = new Set([allowedPort, '5173', '4173']);
    if (
      isLoopbackHostname(parsedOrigin.hostname) &&
      isLoopbackHostname(allowed.hostname) &&
      allowedPortSet.has(effectivePort(parsedOrigin))
    ) {
      return true;
    }
  } catch {
    // Ignore malformed webOrigin
  }

  const normalizedFwd = forwardedHost?.split(',')[0]?.trim();
  if (normalizedFwd && parsedOrigin.host === normalizedFwd) {
    return true;
  }
  if (requestHost && parsedOrigin.host === requestHost) {
    return true;
  }

  if (
    isPrivateLanHostname(parsedOrigin.hostname) &&
    allowedPortSet.has(effectivePort(parsedOrigin))
  ) {
    return true;
  }

  return false;
}

/**
 * Resolve the base web origin used inside QR pairing links so desktop access via
 * `127.0.0.1`, `localhost`, `vite preview (:4173)`, or a LAN IP produces a matching reachable link.
 */
export function resolvePairingBaseOrigin(
  headers: Record<string, string | string[] | undefined>,
  configuredWebOrigin: string
): string {
  const firstHeader = (key: string): string | undefined => {
    const val = headers[key];
    const raw = Array.isArray(val) ? val[0] : val;
    return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : undefined;
  };

  const requestHost = firstHeader('host');
  const forwardedHost = firstHeader('x-forwarded-host')?.split(',')[0]?.trim();
  const forwardedProto = firstHeader('x-forwarded-proto')?.split(',')[0]?.trim();

  const candidates: string[] = [];
  const originHeader = firstHeader('origin');
  if (originHeader) {
    candidates.push(originHeader);
  }
  if (forwardedHost) {
    const proto = forwardedProto === 'https' ? 'https' : 'http';
    candidates.push(`${proto}://${forwardedHost}`);
  }
  const refererHeader = firstHeader('referer');
  if (refererHeader) {
    try {
      candidates.push(new URL(refererHeader).origin);
    } catch {
      // Ignore invalid referer
    }
  }

  for (const candidate of candidates) {
    if (isOriginAllowedForLocalApp(candidate, configuredWebOrigin, requestHost, forwardedHost)) {
      return candidate.replace(/\/+$/, '');
    }
  }

  return configuredWebOrigin.replace(/\/+$/, '');
}
