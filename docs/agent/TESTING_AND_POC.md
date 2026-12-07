# Testing Strategy and Proof-of-Concept Gates

## 1. POC sequence

The approved initial sequence is:

1. **POC-01 Camera Capture** — laptop and mobile capture, metadata, quality checks and durable local ingest.
2. **POC-02 Wireless Connectivity** — QR pairing, resumable LAN transfer and progress/reconnect.
3. **POC-03 Particle Intelligence** — controlled visible-particle detection/counting baseline.
4. **POC-04 Calibrated Measurement** — calibration and known-reference measurement.
5. **POC-05 Local AI Runtime** — compare CPU, MPS, Core ML and ONNX options on actual hardware.
6. **POC-06 Collaboration Sync** — draft annotation collaboration and offline reconciliation.

Do not skip foundations simply to start training models or polishing broad UI.

## 2. POC-01 Camera Capture

Validate:
- Camera permission and denial states.
- Camera selection and front/rear camera behaviour where available.
- Still capture and short video capture.
- Original media preserved without destructive transformation.
- Capture metadata and SHA-256 hash.
- Blur/lighting/quality warnings.
- Local ingest, large-file streaming and retry.
- Duplicate detection and safe deletion/export.
- Laptop browser and at least one mobile browser.

Pass condition: capture and persist real media locally with traceable metadata and reliable failure handling. Document unsupported browsers/devices.

## 3. POC-02 Wireless Connectivity

Validate:
- Short-lived one-time QR pairing.
- Expiry and replay rejection.
- Phone-to-local-node upload over LAN.
- Resumable upload and integrity verification.
- WebSocket progress and reconnect.
- Multiple files and bounded concurrent uploads.
- Wi-Fi interruption and recovery.
- WebRTC only as a separate optional experiment, including relay limitations.

Do not claim global peer connectivity without tested STUN/TURN infrastructure.

## 4. POC-03 Particle Intelligence

Start with a controlled OpenCV baseline:
- Controlled lighting/background.
- Thresholding and colour/contrast normalisation where appropriate.
- Morphology and connected components.
- Watershed or other separation method for touching particles.
- Learned instance segmentation only if classical methods fail the measured requirement.

Use independent physical batches and manually verified counts. Keep synthetic data separate.

Suggested controlled-demo gates from the baseline research:
- At least 90% recall for the defined foreign-object target, with false-positive rate also reported.
- Median absolute visible-count error no greater than 5% under qualified controlled conditions.
- At least 95% of test inputs produce either a valid result or an explicit abstention, rather than a silent invalid output.

These are experimental gates, not universal product guarantees. Revisit them if the test protocol or use case changes.

## 5. POC-04 Calibrated Measurement

Validate:
- Checkerboard/ChArUco camera calibration.
- Lens distortion handling.
- Known planar reference dimensions.
- Pixel-to-unit conversion only under valid calibrated geometry.
- Position, distance, tilt and out-of-plane parallax effects.
- Repeatability and uncertainty reporting.
- Abstention when reference/calibration is absent or invalid.

A <=2% error target on controlled planar reference lengths is a provisional experiment target, not a general guarantee.

## 6. POC-05 Local AI Runtime

Compare, where supported:
- OpenCV CPU.
- PyTorch CPU and MPS.
- ONNX Runtime CPU and Core ML execution provider.
- Core ML native execution.

Use the same inputs and comparable model artefacts. Measure cold/warm latency, throughput, memory, accuracy parity, model load/unload, crash recovery, CPU fallback and sustained thermals.

Initial scheduler: bounded queue and one heavy inference job at a time unless benchmarks justify more.

## 7. POC-06 Collaboration

Validate:
- Multiple users and concurrent draft annotations.
- Presence and reconnect.
- Offline edits and reconciliation.
- Duplicate operations and browser close.
- Server restart and schema version changes.
- Permission revocation.
- Official measurement/review conflicts as explicit revisions, not automatic CRDT merges.

## 8. General test pyramid

- Unit tests for domain rules, schemas, state transitions and geometry.
- Integration tests for database, media storage, API and worker contracts.
- Browser tests for capture, upload, offline and review flows.
- Device tests on actual laptop/mobile combinations.
- Vision evaluation on held-out real samples with ground truth.
- Security tests for pairing replay, authorisation boundaries, upload abuse and WebSocket permissions.
- Recovery tests for worker crash, interrupted upload, database restart and disk-full conditions.

Keep test evidence, scripts, fixtures and benchmark metadata versioned where licence and privacy permit.
