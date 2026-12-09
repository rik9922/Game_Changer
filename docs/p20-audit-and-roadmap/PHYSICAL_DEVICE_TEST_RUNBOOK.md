# Physical Mobile Device LAN HTTPS Verification Runbook (`P24`)

This runbook lets the project owner verify **Physical iOS Safari & Android Chrome** wireless camera capture, QR pairing, and resumable LAN transfer on the local Apple Silicon host without any paid service or cloud tunnel.

---

## 1. Prerequisites (Free Local Tooling)
- Local Wi-Fi shared between macOS host and test phone(s).
- `mkcert` installed locally (`brew install mkcert`, MIT/BSD open-source).
- One-time local Root CA trust initialized: `mkcert -install`.
- Generate LAN certificate for `localhost`, macOS mDNS `.local`, and active LAN IP:
  ```bash
  bash scripts/dev/setup-lan-https.sh
  ```

---

## 2. Launch Local HTTPS Vite + API/Worker Stack
1. Start backend & Vite stack (`just dev`) or run Vite with LAN TLS:
   ```bash
   VITE_HTTPS_CERT=certs/lan-cert.pem VITE_HTTPS_KEY=certs/lan-key.pem pnpm --filter @camera-intel/web dev:lan
   ```
2. Install read-only `rootCA.pem` (printed by `setup-lan-https.sh` via `mkcert -CAROOT`) on the iPhone (`Settings -> General -> VPN & Device Management -> Certificate Trust Settings`) or Android device (`Settings -> Security -> Encryption & credentials -> Install a certificate -> CA certificate`).

---

## 3. Structured Verification Checklist (Record Outcome per OS)

| Step | Check | iOS Safari Expected | Android Chrome Expected |
| :--- | :--- | :--- | :--- |
| 1 | Open `/capture` on desktop -> click `Generate Pairing QR`, scan `/pair?pair=...` on phone | Opens over `https://<lan-ip>:5173/pair?pair=...` without TLS error | Same |
| 2 | Approve device pairing & tap `Start Camera` | Camera permission prompt succeeds; video preview streams inline (`playsInline`, `muted`) | Same |
| 3 | Inspect `Reported Track Capabilities` & controls | Shows only browser-exposed resolution/facing/torch controls (`torch` omitted on iOS Safari WebRTC track) | Shows resolution presets & rear/front switch (`torch` if hardware exposes) |
| 4 | Tap `Capture Photo` -> `Retake` -> `Capture Photo` -> `Confirm & Save` | Transitions cleanly through `1. Pending -> 2. Uploading -> 3. Quarantined -> 4. Verified` | Same |
| 5 | Toggle Wi-Fi OFF mid-upload (or airplane mode) -> reload tab -> Wi-Fi ON -> tap `Resume Upload` | Pending capture persists across Safari tab reload in IndexedDB and resumes to matching SHA-256 | Pending capture persists in Chrome IndexedDB and resumes cleanly |
| 6 | Tap `Start Video` clip test (if supported) | Records `video/mp4` via `selectPreferredVideoMimeType()` or shows clear still-capture notice on older iOS | Records `video/webm` (`vp9`/`vp8`) cleanly |
| 7 | Check `390x844` mobile layout (`Capture & Devices`, `MobileCompanionView`) | `0 px` horizontal overflow; all action buttons reachable | Same |
