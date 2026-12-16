import { useEffect } from 'react';

export interface RouteSeoMeta {
  title: string;
  description: string;
  robots: 'index, follow' | 'noindex, nofollow';
  ogType: 'website' | 'article';
  canonicalPath: string;
  jsonLd?: Record<string, unknown>;
}

const SOFTWARE_APPLICATION_JSON_LD: Record<string, unknown> = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'Camera Intelligence Platform',
  applicationCategory: 'ScientificApplication',
  operatingSystem: 'macOS (Apple Silicon / CPU), Linux, Windows, Mobile Web PWA',
  license: 'https://opensource.org/licenses/MIT',
  isAccessibleForFree: true,
  offers: {
    '@type': 'Offer',
    price: '0',
    priceCurrency: 'USD'
  },
  description:
    'Local-first camera visual intelligence platform for continuous live analysis, versioned OpenCV/ONNX Task Packs, planar calibration, and SHA-256 traceable evidence.'
};

const EXACT_PUBLIC_PATHS = new Set([
  '/landing',
  '/platform',
  '/industries',
  '/task-packs',
  '/docs',
  '/security',
  '/licensing',
  '/about',
  '/contact',
  '/status'
]);

const PUBLIC_PREFIXES = ['/product/', '/industries/', '/task-packs/', '/docs/', '/legal/'];

const PRIVATE_PREFIXES = [
  '/overview',
  '/live',
  '/projects',
  '/capture',
  '/devices',
  '/reports',
  '/settings',
  '/admin',
  '/pair',
  '/setup',
  '/login',
  '/create-workspace',
  '/notifications',
  '/help'
];

export function isPublicMarketingPath(pathname: string): boolean {
  if (EXACT_PUBLIC_PATHS.has(pathname)) return true;
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function isPrivateAppPath(pathname: string): boolean {
  return PRIVATE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function getRouteSeoMeta(pathname: string, isAuthenticated = false): RouteSeoMeta {
  if (pathname === '/' && isAuthenticated) {
    return {
      title: 'Workspace Overview — Camera Intelligence Studio',
      description: 'Authenticated local workspace overview and pipeline metrics.',
      robots: 'noindex, nofollow',
      ogType: 'website',
      canonicalPath: '/overview'
    };
  }

  if (isPrivateAppPath(pathname)) {
    return {
      title: 'Camera Intelligence Studio — Local Workspace',
      description:
        'Private local-first workspace session for camera capture, analysis, datasets, training, and administration.',
      robots: 'noindex, nofollow',
      ogType: 'website',
      canonicalPath: pathname
    };
  }

  if (pathname === '/' || pathname === '/landing') {
    return {
      title: 'Camera Intelligence Platform — Local-First Live Visual Intelligence',
      description:
        'Connect laptop or paired mobile cameras locally, execute versioned OpenCV/ONNX Task Packs with bounded backpressure, and produce calibrated, human-reviewed evidence.',
      robots: 'index, follow',
      ogType: 'website',
      canonicalPath: pathname,
      jsonLd: SOFTWARE_APPLICATION_JSON_LD
    };
  }

  if (pathname === '/platform') {
    return {
      title: 'Platform Architecture — Camera Intelligence Platform',
      description:
        'Three-plane local-first visual intelligence architecture spanning React PWA, Fastify + PostgreSQL control plane, and bounded Python Vision Worker.',
      robots: 'index, follow',
      ogType: 'website',
      canonicalPath: '/platform',
      jsonLd: SOFTWARE_APPLICATION_JSON_LD
    };
  }

  if (pathname.startsWith('/product/')) {
    const slug = pathname.replace('/product/', '');
    return {
      title: `${slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} — Camera Intelligence Platform`,
      description:
        'Capability details, operating envelope, and traceability guarantees for the Camera Intelligence Platform runtime.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: pathname
    };
  }

  if (pathname === '/industries' || pathname.startsWith('/industries/')) {
    return {
      title: 'Industry Domains & Readiness — Camera Intelligence Platform',
      description:
        'Honest domain readiness across granular materials, manufacturing QC, agriculture, civil engineering, and non-clinical scientific research.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: pathname
    };
  }

  if (pathname === '/task-packs' || pathname.startsWith('/task-packs/')) {
    return {
      title: 'Task Pack Catalogue — Camera Intelligence Platform',
      description:
        'Inspect built-in versioned MIT/Apache-2.0 Task Packs, declarative parameter schemas, intended use, and limitations.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: pathname
    };
  }

  if (pathname === '/docs' || pathname.startsWith('/docs/')) {
    return {
      title: 'Documentation & Local Runbooks — Camera Intelligence Platform',
      description:
        'Operator guides for live camera streaming, LAN device pairing, planar calibration, Task Packs, and local backups.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: pathname
    };
  }

  if (pathname === '/security') {
    return {
      title: 'Security, Evidence Integrity & Data Ownership — Camera Intelligence Platform',
      description:
        'Local-first storage, SHA-256 quarantine probing, role-based access control, and explicit training authorization governance.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: '/security'
    };
  }

  if (pathname === '/licensing') {
    return {
      title: 'Open Source Licensing & Zero-Budget Design — Camera Intelligence Platform',
      description:
        'MIT-licensed core with Apache-2.0 and BSD-3-Clause vision dependencies and zero mandatory paid cloud APIs.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: '/licensing'
    };
  }

  if (pathname === '/about') {
    return {
      title: 'About & Scientific Integrity — Camera Intelligence Platform',
      description:
        'Engineering principles, Apple Silicon target constraints, and strict separation of observed, measured, and inferred outputs.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: '/about'
    };
  }

  if (pathname === '/contact') {
    return {
      title: 'Contact & Local Issue Diagnostics — Camera Intelligence Platform',
      description:
        'Generate structured local node diagnostics and issue reports without silent external telemetry.',
      robots: 'index, follow',
      ogType: 'website',
      canonicalPath: '/contact'
    };
  }

  if (pathname.startsWith('/legal/')) {
    return {
      title: 'Governance, Retention & Legal Policies — Camera Intelligence Platform',
      description:
        'Local node privacy policy, operating terms, retention rules, third-party licences, and browser UI preferences.',
      robots: 'index, follow',
      ogType: 'article',
      canonicalPath: pathname
    };
  }

  if (pathname === '/status') {
    return {
      title: 'Local Node Health Status — Camera Intelligence Platform',
      description:
        'Real-time readiness check for the local Fastify API daemon, PostgreSQL metadata store, and Python Vision Worker.',
      robots: 'index, follow',
      ogType: 'website',
      canonicalPath: '/status'
    };
  }

  return {
    title: 'Page Not Found (404) — Camera Intelligence Platform',
    description: 'The requested page does not exist on this Camera Intelligence node.',
    robots: 'noindex, nofollow',
    ogType: 'website',
    canonicalPath: pathname
  };
}

function upsertMetaTag(attrName: 'name' | 'property', key: string, content: string) {
  if (typeof document === 'undefined') return;
  const selector = `meta[${attrName}="${key}"]`;
  let el = document.head.querySelector<HTMLMetaElement>(selector);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attrName, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export function useDocumentSeo(pathname: string, isAuthenticated = false) {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const meta = getRouteSeoMeta(pathname, isAuthenticated);
    document.title = meta.title;
    upsertMetaTag('name', 'description', meta.description);
    upsertMetaTag('name', 'robots', meta.robots);
    upsertMetaTag('property', 'og:title', meta.title);
    upsertMetaTag('property', 'og:description', meta.description);
    upsertMetaTag('property', 'og:type', meta.ogType);

    const existingJsonLd = document.getElementById('cip-jsonld');
    if (meta.jsonLd) {
      const script = existingJsonLd ?? document.createElement('script');
      script.id = 'cip-jsonld';
      script.setAttribute('type', 'application/ld+json');
      script.textContent = JSON.stringify(meta.jsonLd);
      if (!existingJsonLd) {
        document.head.appendChild(script);
      }
    } else if (existingJsonLd) {
      existingJsonLd.remove();
    }
  }, [pathname, isAuthenticated]);
}
