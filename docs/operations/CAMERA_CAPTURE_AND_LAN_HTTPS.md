# Camera Capture & Local LAN HTTPS Operations (`P05` / `M05`)

## 1. Architecture & Privacy Guarantees

- **Explicit activation only:** Browser camera hardware (`navigator.mediaDevices.getUserMedia()`) is never requested on page load or workspace selection. Capture starts only when the operator clicks **Start Camera**.
- **Visible hardware indicator:** The capture panel maintains an accessible `aria-live="polite"` indicator showing `CAMERA OFF`, `CAMERA ACTIVE`, or `RECORDING (mm:ss / 01:00)`.
- **Strict resource cleanup:** All `MediaStreamTrack` instances are stopped on **Stop Camera**, project change, browser `pagehide`, or React unmount. Any open API capture session is closed via `POST /api/v1/capture-sessions/:sessionId/end`.
- **No silent pixel mutation:** Still captures read pixel values into an offscreen `<canvas>` solely to compute local quality warnings (`low_resolution`, `underexposed`, `overexposed`, `blur`) and export original lossless PNG bytes into `P04` chunked storage (`POST /api/v1/projects/:projectId/uploads`, chunk upload, `POST /api/v1/uploads/:uploadId/finalize`).
- **Capture session linkage:** Each live camera or fallback-picker capture links its ingested `media_assets` record to a `capture_sessions` row (`POST /api/v1/projects/:projectId/capture-sessions`) with audit events (`capture.session.started`, `capture.session.ended`, `media.asset.ingested`).
- **Fallback path:** When running in an insecure HTTP origin on LAN, when permission is denied, or when `MediaRecorder` / `getUserMedia` is unavailable, operators can use the native `<input type="file" accept="image/*,video/*" capture="environment">` picker.

---

## 2. Optional Local LAN HTTPS Setup (`mkcert`)

Browsers restrict `navigator.mediaDevices.getUserMedia()` to **secure contexts**:
- `http://localhost:5173` / `http://127.0.0.1:5173` works immediately on the MacBook host.
- Mobile phones on Wi-Fi LAN require `https://<mac-lan-ip>:5173`.

### Setup Steps (Human Operator)

1. Install local Root CA (one-time interactive macOS Keychain authorization):
   ```bash
   mkcert -install
   ```
2. Generate gitignored SAN certificates under `certs/` for `localhost`, `.local`, and LAN IP:
   ```bash
   bash scripts/dev/setup-lan-https.sh
   ```
3. Start the API (`http://127.0.0.1:4000`) and Vite LAN HTTPS proxy:
   ```bash
   pnpm dev:api
   VITE_HTTPS_CERT=certs/lan-cert.pem VITE_HTTPS_KEY=certs/lan-key.pem pnpm --filter @camera-intel/web dev:lan
   ```
   Vite proxies `/api` and `/health` directly to the local Fastify API so mobile browsers only need to trust the Vite HTTPS certificate.
4. On your test phone (same Wi-Fi LAN), install/trust `$(mkcert -CAROOT)/rootCA.pem` and browse to `https://<mac-lan-ip>:5173` (alternatively, use Vite's `<input type="file" capture="environment">` fallback).

---

## 3. Browser & Device Verification Matrix

| Target | Mode | Expected Checks |
| :--- | :--- | :--- |
| Chrome Headless (`MacBook Air`) | Synthetic `--use-fake-device-for-media-stream` | No auto-start; explicit **Start Camera** -> active indicator -> still capture -> preview -> **Save to Project** -> `capture_session_id` + SHA-256 verified -> **Stop Camera** clears tracks. |
| Safari / Chrome Interactive (`MacBook Air`) | Physical `MacBook Air Camera` on `localhost:5173` | OS/browser permission prompt, deny/grant recovery, still + 10s clip capture, quality warning check. |
| Mobile Safari / Android Chrome | Physical phone over `https://<lan-ip>:5173` (`mkcert`) | Rear/front camera switch (`environment` / `user`), `capture="environment"` fallback, LAN upload + SHA-256 verification. |
