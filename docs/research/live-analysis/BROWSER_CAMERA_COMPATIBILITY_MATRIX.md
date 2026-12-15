# Browser Camera & Live API Compatibility Matrix (Part 4.1)

**Research Date:** 2026-12-15  
**Primary Sources Verified:**
- MDN `MediaDevices.getUserMedia()`: https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- MDN `HTMLVideoElement.requestVideoFrameCallback()`: https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/requestVideoFrameCallback
- MDN `MediaStreamTrackProcessor`: https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor
- MDN `WebCodecs API` (`VideoFrame`): https://developer.mozilla.org/en-US/docs/Web/API/WebCodecs_API
- MDN `OffscreenCanvas`: https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas
- Local measurement (`POC-01`, `POC-03`): Google Chrome `158.0.8127.108` (`HeadlessChrome/159.0.0.0`) on macOS arm64 Apple M5.

---

## 1. Browser & Environment Support Matrix

| API / Capability | macOS Chrome (`158+`) | macOS Safari (`27.2`) | macOS Firefox | Android Chrome | iOS Safari (`15.4+` / `18+`) | Installed PWA (`display: standalone`) | Fallback / Policy |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`getUserMedia()` + `enumerateDevices()`** | Supported (`POC-01` **Verified**) | Supported | Supported | Supported | Supported | Supported (`HTTPS` required on non-localhost LAN) | Explicit click gesture; file-picker fallback (`CAMERA_CAPTURE_AND_LAN_HTTPS.md`) |
| **`requestVideoFrameCallback()`** | Supported (`POC-01` **Verified**) | Supported | Supported (FF 132+) | Supported | Supported (`iOS 15.4+`) | Same as host engine | `requestAnimationFrame()` throttled delta sampler |
| **`MediaStreamTrackProcessor`** | Supported (`POC-01` **Verified**) | Supported (`WebKit 18+`) | Unsupported / Partial | Supported | Supported (`iOS 18+`) | Same as host engine | Do **not** depend on it as sole path; use `rVFC` + `createImageBitmap(<video>)` |
| **`OffscreenCanvas` (Worker 2D)** | Supported (`POC-03` **Verified**) | Supported (`Safari 16.4+`) | Supported (`FF 105+`) | Supported | Supported (`iOS 16.4+`) | Same as host engine | Hidden main-thread `<canvas>` fallback when `typeof OffscreenCanvas !== 'function'` |
| **WASM + WASM SIMD128** | Supported (`POC-03` **Verified**) | Supported (`Safari 16.4+`) | Supported | Supported | Supported (`iOS 16.4+`) | Same as host engine | JS typed-array fallback if validation fails |
| **SharedArrayBuffer (WASM Threads)** | Requires `COOP` + `COEP` (`false` by default in `POC-03`) | Requires `COOP` + `COEP` | Requires `COOP` + `COEP` | Requires `COOP` + `COEP` | Requires `COOP` + `COEP` | Strict cross-origin isolation breaks 3P popups if enabled | Single-threaded WASM SIMD inside worker by default; workstation handles heavy compute |
| **WebGPU (ORT-Web EP)** | Adapter exposed (`POC-03` **Verified**, Metal backend) | Experimental / **Unsupported by ORT-Web** | Experimental / Behind flag | Partial GPU dependent | **Unsupported by ORT-Web** | Same as host engine | **Do NOT require WebGPU**; treat as future Chrome-only acceleration |
| **`MediaStreamTrack.getCapabilities()` (torch/zoom/focus)** | Partial (varies by hardware UVC driver) | Limited / often hidden | Limited | Good for rear camera (`torch`, `facingMode`) | Restricted on WebKit | Same as host engine | Already handled honestly (`DEV-05`: show `"Hardware-controlled"` when absent) |
| **`<video playsinline muted autoplay>`** | Optional | Recommended | Optional | Recommended | **Mandatory (`playsinline`)** to avoid fullscreen hijack | Mandatory on iOS PWA | Always render `playsInline muted autoPlay` |

---

## 2. Operational Scenario & Lifecycle Behaviour

| Scenario | Browser Behaviour | Required Platform Handling |
| :--- | :--- | :--- |
| **Desktop / External USB Camera Switching** | `devicechange` event fires or new `getUserMedia({ deviceId: { exact } })` needed | Stop all existing `MediaStreamTrack`s *before* opening new device (`CameraCapturePanel` already prevents busy-camera lockups); `POC-01` measured `56.1 ms` switch/restart. |
| **Mobile Front/Rear Switch** | Needs `facingMode: 'environment'` -> `'user'` or exact `deviceId`; iOS locks single camera active at once | Release previous stream completely before requesting opposite facing camera; expose switch only when >1 `videoinput` or mobile `facingMode` capability exists. |
| **Tab Backgrounding / Visibility Hidden** | `rVFC` & `rAF` are throttled/suspended by browsers when `document.hidden === true`; camera LED stays lit | Transition active live session cleanly to `Paused (tab backgrounded)` (configurable) or warn clearly that frame cadence stopped while hidden; never pretend stale counts are live. |
| **Device Unplug / OS Revocation** | Fires `track.onended` asynchronously | Listen on every active `MediaStreamTrack.onended`, stop scheduler immediately, transition session to `Degraded` / `Interrupted` with clear reconnect CTA. |
| **LAN Origin Security (`192.168.x.x`)** | Non-HTTPS LAN origins set `navigator.mediaDevices === undefined` (`INSECURE_CONTEXT`) | Enforce `scripts/dev/setup-lan-https.sh` (`mkcert`) documented in `CAMERA_CAPTURE_AND_LAN_HTTPS.md` + retain upload fallback. |
