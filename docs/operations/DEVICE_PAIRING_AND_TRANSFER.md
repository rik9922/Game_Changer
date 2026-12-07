# Device Pairing & Wireless Transfer (`P06` / `M06`)

## 1. Pairing & Security Model

- **Short-lived, single-use pairing tokens:**
  - `POST /api/v1/workspaces/:workspaceId/pairing-sessions` generates 32 random bytes (`base64url`) scoped to one workspace (and optional project), stores only its SHA-256 hash in `pairing_sessions`, defaults to `300s` TTL (`60s`–`600s`), and rejects `viewer` accounts (`403`).
  - `POST /api/v1/device-pairing/exchange` uses an atomic `UPDATE pairing_sessions SET state = 'consumed' ... WHERE token_hash = $1 AND state = 'pending'` inside a database transaction. Reused tokens return `409 PAIRING_TOKEN_USED` and record `device.pairing.replay_rejected`; expired tokens return `410 PAIRING_TOKEN_EXPIRED`.
  - Pairing requires explicit user confirmation on the companion view (**Approve & Pair Device**) and clears `?pair=` from the browser URL via `history.replaceState` immediately after exchange.
- **Scoped paired-device Bearer sessions:**
  - Exchange creates a `devices` record (`dev_...`) and a `device_sessions` row storing only the SHA-256 hash of `devtok_...` (`24h` TTL).
  - Paired devices can list projects in their paired workspace (`GET /api/v1/device/me`), start/end capture sessions, and run resumable chunked uploads (`POST /projects/:id/uploads`, `GET /uploads/:id`, `PUT /uploads/:id/chunks/:idx`, `POST /uploads/:id/finalize`). They cannot access other workspaces (`404`) or manage workspace members/devices (`401`).
  - Revoking a device (`DELETE /api/v1/devices/:deviceId`) sets `devices.status = 'revoked'` and revokes all active `device_sessions` immediately (`401 DEVICE_UNAUTHORIZED` on subsequent calls).

---

## 2. Resumable HTTP vs WebRTC Boundary (`CIA-POC-02`)

- **Authoritative baseline:** Resumable HTTP chunked uploads (`uploadWithResume`) with `x-chunk-sha256` per chunk, whole-file `expected_sha256`, `GET /api/v1/uploads/:uploadId` resume inspection, and `Retry-After` / exponential backoff retry.
- **Bounded concurrency:** `UploadConcurrencyLimiter` bounds simultaneous chunk disk writes (default `4` per node), returning `429 TOO_MANY_CONCURRENT_UPLOADS` with `Retry-After: 1` under saturation so multi-device LAN bursts cannot exhaust memory on the 16 GB local node.
- **WebSocket status channel:** `GET /api/v1/workspaces/:workspaceId/events/ws` (cookie-authenticated + origin-checked) pushes live `device.paired`, `device.revoked`, `upload.initiated`, `upload.chunk_received`, and `upload.completed` events with monotonic per-workspace `sequence` numbers and `?after_seq=` replay on reconnect.
- **WebRTC boundary:** Per `POC-02`, WebRTC is **not** required for reliable still/video ingestion and is omitted here so zero STUN/TURN infrastructure or cloud relay is required.

---

## 3. Physical Phone LAN Verification Checklist (Owner)

1. Ensure CA trust is initialized once: `mkcert -install` and `bash scripts/dev/setup-lan-https.sh`.
2. Start local services:
   ```bash
   pnpm dev:api
   VITE_HTTPS_CERT=certs/lan-cert.pem VITE_HTTPS_KEY=certs/lan-key.pem pnpm --filter @camera-intel/web dev:lan
   ```
   (Set `WEB_ORIGIN=https://<mac-lan-ip>:5173` in `.env` so generated QR pairing URLs point at the LAN HTTPS origin.)
3. Sign in on MacBook desktop, open a workspace, click **Generate Pairing QR**, and scan the QR code from mobile Safari / Android Chrome.
4. Approve pairing on the phone, capture a photo, toggle Wi-Fi off/on during a large upload to verify **Resume Interrupted Upload**, confirm the asset appears live on desktop and passes **Verify SHA-256**, then click **Revoke** on desktop to confirm the phone is immediately blocked (`401`).
