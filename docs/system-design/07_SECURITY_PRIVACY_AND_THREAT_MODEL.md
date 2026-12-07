# 07 — Security, Privacy and Threat Model

## 7.1 Security objectives

- Confidentiality of private media and workspace data.
- Integrity of originals, results, model assets and audit records.
- Availability and safe recovery of local workflows.
- Authenticity of user/device/job actions.
- Least privilege across API, worker and Task Pack runtime.
- Transparent user control over camera and data retention.

Use OWASP ASVS 5.0 as a security verification reference, especially architecture, authentication, access control, validation, data protection, communications, file handling, API and configuration areas. ASVS 5.0.0 is documented as a stable release dated 30 May 2025. Source: https://asvs.owasp.org/

## 7.2 Threat actors and abuse cases

- Unauthorised person on same Wi-Fi attempts to pair.
- Stolen or replayed QR pairing token.
- Malicious browser client forges another user's identity/role.
- User uploads malformed or oversized media to exhaust storage/CPU.
- Malicious media exploits decoder/parser.
- WebSocket subscription bypasses workspace scope.
- Task Pack/model asset is replaced or tampered with.
- Local user accesses another workspace's files.
- Export endpoint leaks private media or EXIF location.
- Worker compromise reads unrelated files or secrets.

## 7.3 Controls

### Identity and access
- Server-side authorisation on every resource.
- Workspace membership and role checks.
- Secure password/session handling or carefully selected local identity mechanism.
- Session revocation and device revocation.
- Rate limits and audit events.

### Pairing
- High-entropy one-time token.
- Short expiry.
- Store token hash, not raw token.
- Single-use consumption transaction.
- Attempt throttling.
- Explicit device label and node identity.
- Revoke paired device.

### Media pipeline
- Allowlisted media formats.
- Maximum byte size, duration, dimensions, frame count and decode resource budgets.
- File signature validation and safe probing.
- Streaming upload.
- Temporary quarantine until verification.
- Hash verification.
- Decoder/worker isolation where practical.
- No user-controlled path names.
- Retention and cleanup for abandoned uploads.

OWASP ASVS file handling requirements explicitly call for documented permitted file types and maximum sizes and controls against malicious uploads, denial of service and storage exhaustion. Source: https://github.com/OWASP/ASVS/blob/master/5.0/en/0x14-V5-File-Handling.md

### Network
- TLS for authenticated sessions.
- Strict CORS/origin policy.
- CSRF defence for cookie sessions.
- WebSocket origin/authentication/authorisation.
- Do not expose PostgreSQL or worker control ports to untrusted LAN clients.
- Do not assume local network is trusted.

### Worker and Task Pack
- Least-privilege OS account.
- Restrict accessible directories.
- No shell interpolation from parameters.
- No arbitrary third-party code execution in initial release.
- Verify asset checksums.
- Limit CPU, memory, runtime, input size and output size.
- Worker can access only authorised assets for the claimed job.

### Privacy
- Camera access only after user action.
- Clear camera/recording state.
- No automatic media upload to external services.
- EXIF GPS handling must be configurable and visible.
- No sensitive media in logs/telemetry.
- Explicit retention and deletion.
- Export metadata minimisation.

W3C Media Capture and Streams specifies user-consent and privacy considerations for camera/microphone access and discusses device-use indicators. Source: https://www.w3.org/TR/mediacapture-streams/

## 7.4 Local node security caveat

A local-first application is not automatically secure. Other users or malware with access to the workstation may access files unless OS permissions, disk encryption, application authentication and workspace boundaries are correctly configured.

## 7.5 Security verification

- Threat-model review for each new data flow.
- Dependency and licence inventory.
- Static analysis and dependency vulnerability checks.
- API authz tests across workspace boundaries.
- Pairing expiry/replay tests.
- Upload fuzz/limit tests.
- WebSocket authz tests.
- Backup/restore and deletion tests.
- Manual security review before external LAN exposure.
