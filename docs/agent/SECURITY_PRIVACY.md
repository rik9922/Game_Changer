# Security, Privacy and Local Data Protection

## 1. Threat model

Assume:
- A phone may connect over an untrusted or shared Wi-Fi network.
- A pairing QR/token may be photographed or replayed.
- Browser clients can be modified and requests forged.
- Uploads may be interrupted, duplicated, oversized or malicious.
- A worker may crash or process malformed media.
- Local device storage may be lost or accessed by another user.
- A collaborator may lose workspace access while connected.
- Model/Task Pack assets may be tampered with.

## 2. Device pairing

- Pairing tokens must be short-lived, single-use, high entropy and scoped to the intended workspace/node.
- Store token hashes where practical; never log raw tokens.
- Enforce expiry and replay prevention server-side.
- Allow device revocation.
- Show the user which workstation/workspace they are pairing with.
- Do not treat QR possession as permanent identity or broad authorisation.

## 3. Network and browser security

- Camera APIs require a secure context in supported browsers; validate the local HTTPS strategy.
- Use TLS for authenticated sessions and sensitive LAN traffic.
- Apply origin/CSRF protections appropriate to the chosen authentication model.
- Rate-limit pairing, authentication, upload initialisation and expensive job submission.
- Validate WebSocket authentication and authorisation at connection and message boundaries.
- Do not expose database or worker ports to the LAN unless required.
- Do not assume LAN means trusted.

## 4. Upload and media handling

- Enforce size, duration, dimensions, frame-count and content-type limits.
- Inspect actual file signatures; do not trust extensions or client MIME declarations.
- Stream large uploads and support resumable integrity checks.
- Generate server-side storage names; never use untrusted path segments directly.
- Store originals immutably; create derivatives separately.
- Consider malware scanning where appropriate and feasible.
- Parse EXIF cautiously; define whether location metadata is retained, stripped or access-restricted.
- Verify hashes after transfer and before analysis.
- Clean temporary files safely after failed/expired uploads.

## 5. Authorisation and audit

- Enforce workspace and resource permissions on every API operation.
- Re-check authorisation for WebSocket subscriptions and collaboration updates.
- Never trust client-supplied user IDs, role names, reviewer identity or approval status.
- Audit pairing, access changes, exports, deletions, approvals and model/Task Pack changes.
- Support revocation and retention/deletion workflows.
- Keep audit events separate from mutable draft collaboration data.

## 6. Model and Task Pack supply chain

- Verify checksums/signatures for downloaded model and Task Pack assets.
- Record origin, version, licence and compatibility.
- Do not execute arbitrary third-party code in the initial release.
- Prefer declarative manifests and a constrained set of approved execution adapters.
- Treat model files and datasets as untrusted inputs until validated.

## 7. Privacy defaults

- Local processing by default.
- No automatic cloud upload or telemetry containing private media.
- Explicit camera permission and clear capture indicators.
- Data minimisation and configurable retention.
- Provide export and deletion pathways.
- Avoid retaining unnecessary EXIF location or identity metadata.
- Do not expose private media in logs, analytics or crash reports.
