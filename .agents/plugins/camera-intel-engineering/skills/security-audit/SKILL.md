---
name: security-audit
description: Audit authentication, workspace isolation, CSRF, pairing tokens, upload validation, filesystem path safety, secrets, and dependency vulnerabilities.
---

# Security Audit

Use `docs/system-design/07_SECURITY_PRIVACY_AND_THREAT_MODEL.md` as the verification checklist:

1. **Authn & authz:** Confirm server-side authentication, active workspace membership checks, and `404` non-disclosure across workspace boundaries.
2. **CSRF & sessions:** Confirm `HttpOnly`, `SameSite=Lax`, token hashing (`sha256`), expiry/revocation, and `x-csrf-token` enforcement on state-changing routes.
3. **Media & path safety:** Confirm allowlisted MIME/file signatures, size/dimension caps, opaque storage keys, path-traversal rejection, and quarantine-before-promote.
4. **Static & supply-chain scans:** Run `gitleaks`, `semgrep`, `osv-scanner`, `bandit`, and `pip-audit`; verify `.env` and `var/` are untracked and logs redact cookies/tokens/passwords.
