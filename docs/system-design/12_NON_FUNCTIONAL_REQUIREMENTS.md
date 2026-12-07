# 12 — Non-Functional Requirements

These are initial design targets. Numeric thresholds marked **TBD by POC** must be established on actual target hardware.

## 12.1 Performance

- Capture preview should remain responsive while the user interacts.
- Large uploads must stream with bounded memory.
- Analysis jobs must not block API request handling.
- Job latency must be measured by Task Pack, input size and runtime.
- Report cold-start and warm-run latency separately.
- Bound concurrent inference based on measured memory/thermal behaviour.
- UI must remain usable while a job runs.

## 12.2 Reliability

- No acknowledged media upload may be silently lost.
- Upload retry must be idempotent.
- Job state must survive API/worker restart.
- Worker lease expiry must recover abandoned jobs.
- Result publication must be atomic.
- Original media must survive analysis failure.
- WebSocket disconnection must not lose durable state.
- Backup/restore must be tested before claiming recoverability.

## 12.3 Availability

Initial node availability depends on the workstation being powered, awake and connected. The product must communicate this clearly. Do not promise 24/7 availability from a laptop.

## 12.4 Scalability

Initial scale is one workstation and a small number of devices. Architecture should support:
- More capture devices.
- Bounded parallel worker processes.
- Separate worker hosts later.
- Multiple local edge nodes later.
- Optional central coordination later.

Each expansion requires throughput, network, security and operational testing.

## 12.5 Portability

- Primary target: macOS Apple silicon.
- Browser capture targets: current supported desktop and mobile browsers, validated individually.
- Keep API and worker contracts OS-agnostic where practical.
- Do not assume all Python ML acceleration backends are available on all platforms.

## 12.6 Accessibility and usability

- Keyboard-operable controls.
- Semantic labels and accessible status announcements.
- Sufficient contrast.
- Clear error explanations.
- Avoid colour-only state indicators.
- Touch targets appropriate for mobile capture.

## 12.7 Maintainability

- Strict TypeScript.
- Typed and versioned API/worker contracts.
- Small bounded modules.
- Explicit migrations.
- Lockfiles.
- Automated tests.
- Decision records for material changes.
- No hidden side effects or untracked runtime files.

## 12.8 Privacy

- Local processing by default.
- No private-media telemetry.
- Explicit camera consent.
- Configurable EXIF handling.
- Workspace-scoped access.
- Retention and deletion.
- Audited export and permission changes.

## 12.9 Observability

Capture:
- API request latency/error counts.
- Worker queue depth and job age.
- Job duration by Task Pack/input class.
- Worker heartbeat and lease recovery.
- Memory and CPU pressure.
- Disk capacity and upload backlog.
- Storage integrity/hash failures.
- Database health and connection saturation.

Logs must be structured and privacy-safe. Avoid logging image contents, tokens or unnecessary personal data.

## 12.10 Resource budget policy

The initial 16 GB Mac target requires:
- One heavy inference job initially.
- Bounded queue and frame sampling.
- Model load/unload controls.
- No simultaneous large model training and live inference by default.
- CPU fallback if accelerator backend fails.
- Monitor macOS memory pressure and thermal throttling.
- Keep enough disk for OS, development tools, database, originals, derivatives and models; establish actual quota after measuring the available free space.
