---
name: camera-workflow-testing
description: Verify browser camera permissions, device enumeration, capture quality warnings, pairing tokens, and resumable LAN upload recovery.
---

# Camera Workflow Testing

Use when building or testing `P05` (Camera Capture) and `P06` (Device Pairing & Transfer):

1. **Permissions & indicators:** Verify camera stream starts only after explicit user action; test granted, denied, revoked, and camera-busy states; confirm tracks stop on cancel/close.
2. **Device matrix:** Test laptop camera (Safari/Chrome) and at least one physical mobile device over LAN HTTPS (`mkcert`), including front/rear selection and `<input type="file" capture>` fallback.
3. **Quality diagnostics:** Test low-light, blur, and low-resolution warnings without mutating original captured bytes.
4. **Resumable transfer & pairing:** Test short-lived QR pairing token expiry and replay rejection, chunk retry after network drop, SHA-256 verification, duplicate upload detection, and bounded concurrency.
5. **Evidence:** Record exact tested browsers, devices, OS versions, and raw failure observations.
