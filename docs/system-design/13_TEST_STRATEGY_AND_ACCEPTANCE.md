# 13 — Test Strategy and Acceptance Criteria

## 13.1 Test layers

- Unit: domain invariants, state transitions, validation, geometry and parameter rules.
- Component: UI interactions and state handling.
- API integration: authentication, authorisation, persistence and storage.
- Worker integration: job claim, lease, cancellation, output contract and recovery.
- End-to-end: capture, upload, analysis, review and export.
- Device: actual Mac browser and at least one mobile browser/device.
- Vision evaluation: held-out real samples with independent ground truth.
- Security: pairing replay, workspace boundary, malicious upload, WebSocket access.
- Performance: latency, memory, throughput and thermal tests.
- Recovery: process restart, interrupted transfer, disk full and backup restore.

## 13.2 POC acceptance

### POC-01 Camera capture
- User grants/denies camera permission and UI handles both.
- Still image and short video captured on target browser(s).
- Original bytes retained.
- Metadata and SHA-256 recorded.
- Capture can be reviewed/retaken.
- Upload failure does not lose local pending capture.
- At least one laptop browser and one mobile browser tested.

### POC-02 Wireless
- One-time QR pairing succeeds.
- Expired and replayed token rejected.
- Upload of multiple images succeeds over LAN.
- Interrupted transfer resumes without corruption.
- Server confirms final hash.
- WebSocket reconnect recovers current status.
- Wi-Fi client isolation failure is detected/documented.

### POC-03 Particle
- Test protocol and manual ground truth documented.
- Train/tune/test separation by independent physical batch.
- Real and synthetic data reported separately.
- Precision/recall/F1 and count error reported.
- False positives, false negatives and abstentions reported.
- Controlled-demo gate: target >=90% recall for defined foreign-object class, with FP rate reported.
- Controlled-demo gate: target median absolute visible-count error <=5% under qualified conditions.
- At least 95% of test inputs return a valid result or explicit abstention rather than silent invalid output.
- These are provisional experimental gates, not universal claims.

### POC-04 Measurement
- Calibration protocol and reference target documented.
- Known reference dimensions measured.
- Repeatability and error reported.
- Distance/tilt/out-of-plane effects tested.
- Missing/invalid calibration causes pixel-only output or abstention.
- <=2% error on controlled planar reference lengths is a provisional target only.

### POC-05 Runtime
- Same inputs benchmarked across supported runtimes.
- CPU baseline available.
- MPS/Core ML/ONNX only enabled when supported and verified.
- Cold/warm latency, memory, throughput and thermal behaviour recorded.
- Worker restart and cancellation tested.
- Accuracy parity and output schema checked.

### POC-06 Collaboration
- Concurrent draft annotations converge in tested scenarios.
- Offline/reconnect behaviour tested.
- Permission revocation blocks subsequent operations.
- Official measurements/reviews do not silently merge.
- Server restart and duplicate operation tests pass.

## 13.3 Release gate

No feature is release-ready unless:
- Acceptance criteria pass.
- Tests and commands are recorded.
- Known limitations are documented.
- Security/privacy impact is reviewed.
- Scientific claims are supported.
- No paid requirement has been introduced without explicit approval.
- Backup/deletion implications are understood.
