# Security & Threat Model Review (`M14` — OWASP ASVS 5.0 Alignment)

**Reference Threat Model:** `docs/system-design/07_SECURITY_PRIVACY_AND_THREAT_MODEL.md`  
**Release Candidate:** `v0.1.0` (`P00`–`P14`)

---

## 1. Threat Controls Verification Matrix

| Threat / Attack Surface | Implemented Server-Side Control | Verified By |
| :--- | :--- | :--- |
| Unauthenticated / forged client roles | Cookie sessions stored as SHA-256 hashes; `HttpOnly`, `SameSite=Lax`; RBAC enforced strictly from `memberships.role` (`owner`/`admin`/`member`/`viewer`) | `identity-workspace.integration.test.ts` |
| Cross-workspace enumeration / data leak | Every project, media, job, calibration, review, annotation, draft, export & presence lookup returns uniform `404 RESOURCE_NOT_FOUND` to non-members | `media-ingestion`, `reviews-exports`, `collaboration-sync`, `security-hardening.integration.test.ts` |
| CSRF on state-changing routes | `x-csrf-token` verified on mutating cookie-authenticated requests including `POST /exports`, `PUT /draft`, and `POST /sync/batch` | `security-hardening.integration.test.ts` |
| LAN QR pairing hijack or replay | High-entropy CSPRNG tokens stored hashed (`sha256`), single-use transactional consumption, 5-min TTL, rate-limited endpoints (`max: 20` / `max: 10` per min) | `device-pairing.integration.test.ts` |
| Malicious or oversized upload / path traversal | MIME + magic-byte validation, byte caps, opaque storage keys, `resolveSafePath` containment checks, quarantine staging prior to atomic finalize | `media-validation.test.ts`, `media-storage.test.ts`, `security-hardening.integration.test.ts` |
| Cross-site WebSocket / mutation bypass | `isOriginAllowedForWs` origin validation + cookie auth + active membership check (`1008` reject); WS mutation frames rejected (`WS_MUTATIONS_NOT_ALLOWED`) | `device-pairing.integration.test.ts`, `collaboration-sync.integration.test.ts` |
| Untrusted Task Pack code or model tamper | Declarative JSON manifests only, strict allowlisted local adapters, `manifest_sha256` & `checksum_sha256` verification, arbitrary code prohibited | `task-packs-validator.test.ts`, `task-packs.integration.test.ts` |
| Export XSS or EXIF GPS / PII leaks | Default GPS/serial/IP/PII metadata redaction (`redact_sensitive_metadata: true`), strict HTML escaping, CSV formula neutralization, sandboxed HTML export CSP header (`default-src 'none'`) | `export-render.test.ts`, `security-hardening.integration.test.ts` |
| Tampered source media or export artifacts | Live on-disk SHA-256 re-verification (`verified`/`mismatch`/`missing`) on provenance & `409 EXPORT_INTEGRITY_ERROR` on download tamper | `reviews-exports.integration.test.ts` |
| Missing defensive headers / brute-force floods | Global `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Resource-Policy`; route rate limits on auth, pairing, uploads, jobs, exports, sync | `security-hardening.integration.test.ts` |

## 2. Automated Static & Supply-Chain Security Scans

- **`gitleaks`:** Scans full Git history for accidentally committed secrets/keys (`0` leaks).
- **`osv-scanner` & `pnpm audit --prod`:** Upgraded `drizzle-orm` to `^0.45.2` (resolving `GHSA-gpj5-g38j-94v9`) and `vitest` to `^4.1.12` (resolving `tinypool` / `@vitest/mocker` advisories) -> **0 Critical/High/Medium/Low vulnerabilities**.
- **`bandit` & `pip-audit`:** Clean scan of `services/vision_worker` and active Python `.venv` -> **0 findings**.
- **Privacy & Secret Hygiene:** `.env` and `var/` excluded from Git; pino logger redacts `cookie`, `authorization`, `x-csrf-token`, `x-worker-token`, `x-lease-token`, tokens, passwords, and secrets.
