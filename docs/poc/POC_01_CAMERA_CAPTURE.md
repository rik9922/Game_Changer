# POC-01 — Camera Capture and Media Ingestion

**ID:** CIA-POC-01  
**Priority:** P0 / foundational  
**Goal:** Prove reliable capture from the laptop camera and mobile cameras, with correct permissions, metadata, quality checks and local persistence.

## 1. Hypothesis

A browser-based PWA can capture still images and short video clips from supported laptop/mobile browsers and transfer them to a local intelligence node without a paid cloud service.

## 2. Scope

Included:
- Enumerate available cameras after permission.
- Capture still images.
- Record short clips where browser support allows.
- Select front/rear camera on mobile where exposed.
- Record dimensions, MIME type, timestamp, device/browser metadata where available.
- Show capture quality warnings for blur, exposure and resolution.
- Save original media to local node and record SHA-256.
- Provide a fallback file picker if camera API is unavailable.

Excluded:
- Continuous multi-camera surveillance.
- Cloud upload.
- Facial recognition or identity inference.
- Clinical or industrial certification.

## 3. Candidate technologies

- MediaDevices `getUserMedia()` and `enumerateDevices()`.
- MediaRecorder for browser video where supported.
- React PWA client.
- Fastify multipart upload endpoint.
- Local filesystem asset store.
- PostgreSQL metadata record.
- OpenCV quality diagnostics as an optional server-side pass.

## 4. Experimental setup

- MacBook Air M5, 16 GB.
- At least one mobile phone with rear/front cameras.
- Same Wi-Fi LAN.
- Current stable Safari/Chrome on laptop and mobile.
- Local HTTPS origin for secure-context API access; test certificate installation/trust on phone.
- No external storage or paid API.

## 5. Test cases

1. Permission granted, denied and revoked.
2. No camera present / camera busy in another application.
3. Front/rear camera selection on mobile.
4. Still capture at multiple supported resolutions.
5. Video recording for 10, 30 and 60 seconds.
6. Network interruption during upload and retry.
7. Duplicate upload detection by content hash.
8. Large image and clip streaming without loading the entire file into application memory.
9. Device orientation and EXIF rotation behavior.
10. Low-light and out-of-focus capture warning.
11. Browser refresh during capture and recovery behavior.
12. Local data deletion and export.

## 6. Measurements

- Capture success rate by device/browser.
- Permission flow success/failure.
- Effective image dimensions and file size.
- Upload throughput and retry success.
- Peak client and server memory.
- Time to preview and persist asset.
- Quality-warning false positive/negative observations.

## 7. Acceptance criteria

- Still capture works on the selected laptop browser and at least one mobile browser.
- A user can capture, preview, cancel and save without a cloud account.
- Original media is retained unmodified; derived copies are separate assets.
- Asset metadata and SHA-256 are stored.
- Failed uploads can resume/retry without duplicate asset records.
- Permission denial produces a clear fallback path.
- Camera access is only active after explicit user action and permission.
- No claim of universal browser support; publish tested device/browser matrix.

## 8. Risks

- Secure-context restrictions for camera APIs.
- Browser-specific MediaRecorder codecs.
- Mobile browser background suspension.
- Local HTTPS trust configuration.
- Device-specific camera controls and resolution reporting.

## 9. Deliverables

- Minimal capture PWA.
- Fastify upload endpoint.
- Local asset store and metadata schema.
- Test matrix and raw measurements.
- Short demonstration recording.
- Decision: proceed / constrain supported browsers / consider native companion.

## 10. References

- https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia
- https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder
- https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/enumerateDevices
